extern crate std;

use ed25519_dalek::Signer;
use k256::ecdsa::SigningKey as EthereumKey;
use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Signature, SigningKey as PasskeyKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short,
    testutils::{Address as _, BytesN as _, Ledger},
    vec, Address, Bytes, BytesN, Env, Map, IntoVal, InvokeError, Symbol, Val, Vec,
};
use std::{format, string::String};

use crate::{
    owner::{base64url, ethereum_address},
    AccountContract, AccountContractClient, Error, Home, Key, KeyProof, Limit, MessageProof, Owner, PasskeyProof, Proof, Reach,
};

const NOW: u64 = 1_800_000_000;
const HOUR: u64 = 3600;
const SUMMARY: &str = "Set up this device.";

type Checked = Result<(), Result<Error, InvokeError>>;

struct World {
    env: Env,
    account: Address,
    home: Home,
    device: ed25519_dalek::SigningKey,
}

impl World {
    fn owned_by(owner: impl Fn(&Env) -> Owner) -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        let home = Home { directory: Address::generate(&env), drive: Address::generate(&env) };
        let account = env.register(AccountContract, (owner(&env), home.clone(), Map::<BytesN<32>, Key>::new(&env)));
        World { env, account, home, device: ed25519_dalek::SigningKey::from_bytes(&[5; 32]) }
    }

    fn new() -> Self {
        Self::owned_by(|env| Owner::Passkey(passkey_public(env, &passkey())))
    }

    fn client(&self) -> AccountContractClient<'static> {
        AccountContractClient::new(&self.env, &self.account)
    }

    fn check(&self, payload: &BytesN<32>, proof: Proof, calls: Vec<Context>) -> Checked {
        self.env.try_invoke_contract_check_auth::<Error>(&self.account, payload, proof.into_val(&self.env), &calls)
    }

    fn add(&self, key: Key) {
        self.env.mock_all_auths();
        self.client().add_key(&self.device_id(), &key);
    }

    fn device_id(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &self.device.verifying_key().to_bytes())
    }

    /// What happens when the device's key signs for one call.
    fn with_key(&self, contract: &Address, action: &str, args: Vec<Val>) -> Checked {
        let payload = BytesN::random(&self.env);
        let signature = BytesN::from_array(&self.env, &self.device.sign(&payload.to_array()).to_bytes());
        let call = ContractContext { contract: contract.clone(), fn_name: Symbol::new(&self.env, action), args };
        let proof = Proof::Key(KeyProof { key: self.device_id(), signature });
        self.check(&payload, proof, vec![&self.env, Context::Contract(call)])
    }

    fn on_folder(&self, action: &str, folder: u8) -> Checked {
        let args = (self.account.clone(), self.folder(folder)).into_val(&self.env);
        self.with_key(&self.home.drive, action, args)
    }

    fn folder(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    fn assistant(&self, uses: u32) -> Key {
        let limit = Limit {
            actions: vec![&self.env, symbol_short!("share"), Symbol::new(&self.env, "offer_ownership")],
            folders: vec![&self.env, self.folder(1)],
            uses,
        };
        Key { until: NOW + HOUR, reach: Reach::Assistant(limit) }
    }

    fn passkey_proof(&self, key: &PasskeyKey, payload: &BytesN<32>, kind: &str, flags: u8) -> Proof {
        let challenge = String::from_utf8(base64url(&payload.to_array()).to_vec()).unwrap();
        let json = format!(r#"{{"type":"{kind}","challenge":"{challenge}","origin":"https://example.com","crossOrigin":false}}"#);
        let client_data_json = Bytes::from_slice(&self.env, json.as_bytes());
        let mut authenticator_data = Bytes::from_array(&self.env, &[9; 32]);
        authenticator_data.extend_from_array(&[flags, 0, 0, 0, 1]);
        let mut message = authenticator_data.clone();
        message.append(&self.env.crypto().sha256(&client_data_json).into());
        let digest = self.env.crypto().sha256(&message).to_array();
        let signature: P256Signature = key.sign_prehash(&digest).unwrap();
        let signature = signature.normalize_s().unwrap_or(signature);
        let signature = BytesN::from_array(&self.env, &signature.to_bytes().into());
        Proof::Passkey(PasskeyProof { authenticator_data, client_data_json, signature })
    }

    /// What MetaMask does, written from the standard (EIP-191) rather than from the contract.
    fn ethereum_proof(&self, key: &EthereumKey, payload: &BytesN<32>) -> MessageProof {
        let text = wallet_text(payload);
        let message = format!("\x19Ethereum Signed Message:\n{}{text}", text.len());
        let digest = self.env.crypto().keccak256(&Bytes::from_slice(&self.env, message.as_bytes())).to_array();
        let (signature, id) = key.sign_prehash_recoverable(&digest).unwrap();
        MessageProof {
            signature: BytesN::from_array(&self.env, &signature.to_bytes().into()),
            summary: Bytes::from_slice(&self.env, SUMMARY.as_bytes()),
            v: 27 + u32::from(id.to_byte()),
        }
    }

    /// What Stellar wallets do, written from the standard (SEP-53).
    fn stellar_proof(&self, key: &ed25519_dalek::SigningKey, payload: &BytesN<32>) -> Proof {
        let message = format!("Stellar Signed Message:\n{}", wallet_text(payload));
        let digest = self.env.crypto().sha256(&Bytes::from_slice(&self.env, message.as_bytes())).to_array();
        Proof::Stellar(MessageProof {
            signature: BytesN::from_array(&self.env, &key.sign(&digest).to_bytes()),
            summary: Bytes::from_slice(&self.env, SUMMARY.as_bytes()),
            v: 0,
        })
    }
}

fn wallet_text(payload: &BytesN<32>) -> String {
    let digits: String = payload.to_array().iter().map(|b| format!("{b:02x}")).collect();
    format!("Meridio\n\n{SUMMARY}\n\nStellar request: {digits}")
}

fn passkey() -> PasskeyKey {
    PasskeyKey::from_slice(&[7; 32]).unwrap()
}

fn passkey_public(env: &Env, key: &PasskeyKey) -> BytesN<65> {
    BytesN::from_array(env, key.verifying_key().to_encoded_point(false).as_bytes().try_into().unwrap())
}

fn ethereum_owner(env: &Env, key: &EthereumKey) -> Owner {
    let public = BytesN::from_array(env, key.verifying_key().to_encoded_point(false).as_bytes().try_into().unwrap());
    Owner::Ethereum(ethereum_address(env, &public))
}

const ALLOWED: Checked = Ok(());
const REFUSED: Checked = Err(Ok(Error::NotAllowed));

#[test]
fn base64_matches_the_standard() {
    let mut bytes = [0; 32];
    bytes.iter_mut().enumerate().for_each(|(i, b)| *b = (i * 37 + 251) as u8);
    // Made with Node: Buffer.from(bytes).toString("base64url")
    assert_eq!(&base64url(&bytes), b"-yBFao-02f4jSG2St9wBJktwlbrfBClOc5i94gcsUXY");
    assert_eq!(&base64url(&[255; 32]), b"__________________________________________8");
}

#[test]
fn ethereum_addresses_match_ethereum() {
    let env = Env::default();
    // The first account of Hardhat and Anvil, whose key is published on purpose.
    let key = [
        0xac, 0x09, 0x74, 0xbe, 0xc3, 0x9a, 0x17, 0xe3, 0x6b, 0xa4, 0xa6, 0xb4, 0xd2, 0x38, 0xff, 0x94, 0x4b, 0xac, 0xb4, 0x78,
        0xcb, 0xed, 0x5e, 0xfc, 0xae, 0x78, 0x4d, 0x7b, 0xf4, 0xf2, 0xff, 0x80,
    ];
    let address = [
        0xf3, 0x9f, 0xd6, 0xe5, 0x1a, 0xad, 0x88, 0xf6, 0xf4, 0xce, 0x6a, 0xb8, 0x82, 0x72, 0x79, 0xcf, 0xff, 0xb9, 0x22, 0x66,
    ];
    let key = EthereumKey::from_slice(&key).unwrap();
    assert_eq!(ethereum_owner(&env, &key), Owner::Ethereum(BytesN::from_array(&env, &address)));
}

#[test]
fn a_passkey_approves_only_what_it_signed() {
    let w = World::new();
    let [one, other] = [BytesN::random(&w.env), BytesN::random(&w.env)];
    let none = vec![&w.env];
    let proof = |key: &PasskeyKey, kind, flags| w.passkey_proof(key, &one, kind, flags);
    assert_eq!(w.check(&one, proof(&passkey(), "webauthn.get", 0x05), none.clone()), ALLOWED);
    assert_eq!(w.check(&other, proof(&passkey(), "webauthn.get", 0x05), none.clone()), Err(Ok(Error::WrongRequest)));
    assert_eq!(w.check(&one, proof(&passkey(), "webauthn.create", 0x05), none.clone()), Err(Ok(Error::WrongRequest)));
    for flags in [0x00, 0x01, 0x04] {
        assert_eq!(w.check(&one, proof(&passkey(), "webauthn.get", flags), none.clone()), Err(Ok(Error::NotVerified)));
    }
    let thief = PasskeyKey::from_slice(&[8; 32]).unwrap();
    assert!(w.check(&one, proof(&thief, "webauthn.get", 0x05), none).is_err());
}

#[test]
fn metamask_approves_only_what_it_signed() {
    let key = EthereumKey::from_slice(&[7; 32]).unwrap();
    let w = World::owned_by(|env| ethereum_owner(env, &key));
    let none = vec![&w.env];
    for _ in 0..8 {
        let payload = BytesN::random(&w.env);
        assert_eq!(w.check(&payload, Proof::Ethereum(w.ethereum_proof(&key, &payload)), none.clone()), ALLOWED);
    }
    let [one, other] = [BytesN::random(&w.env), BytesN::random(&w.env)];
    let good = w.ethereum_proof(&key, &one);
    let thief = w.ethereum_proof(&EthereumKey::from_slice(&[8; 32]).unwrap(), &one);
    let reworded = MessageProof { summary: Bytes::from_slice(&w.env, b"Say hello."), ..good.clone() };
    let odd = MessageProof { v: 29, ..good.clone() };
    assert_eq!(w.check(&other, Proof::Ethereum(good.clone()), none.clone()), Err(Ok(Error::WrongOwner)));
    assert_eq!(w.check(&one, Proof::Ethereum(thief), none.clone()), Err(Ok(Error::WrongOwner)));
    assert_eq!(w.check(&one, Proof::Ethereum(reworded), none.clone()), Err(Ok(Error::WrongOwner)));
    assert_eq!(w.check(&one, Proof::Ethereum(odd), none.clone()), Err(Ok(Error::BadSignature)));
    assert_eq!(w.check(&one, Proof::Stellar(good), none), Err(Ok(Error::WrongOwner)));
}

#[test]
fn a_stellar_wallet_approves_only_what_it_signed() {
    let key = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    let w = World::owned_by(|env| Owner::Stellar(BytesN::from_array(env, &key.verifying_key().to_bytes())));
    let [one, other] = [BytesN::random(&w.env), BytesN::random(&w.env)];
    let thief = ed25519_dalek::SigningKey::from_bytes(&[8; 32]);
    assert_eq!(w.check(&one, w.stellar_proof(&key, &one), vec![&w.env]), ALLOWED);
    assert!(w.check(&other, w.stellar_proof(&key, &one), vec![&w.env]).is_err());
    assert!(w.check(&one, w.stellar_proof(&thief, &one), vec![&w.env]).is_err());
}

#[test]
fn a_device_does_everyday_work_until_it_ends() {
    let w = World::new();
    assert_eq!(w.on_folder("commit", 1), Err(Ok(Error::UnknownKey)));
    w.add(Key { until: NOW + HOUR, reach: Reach::Device });
    for action in ["create", "commit", "share", "revoke"] {
        assert_eq!(w.on_folder(action, 1), ALLOWED, "{action}");
    }
    w.env.ledger().set_timestamp(NOW + HOUR);
    assert_eq!(w.on_folder("commit", 1), Err(Ok(Error::KeyEnded)));
}

#[test]
fn a_device_cannot_give_the_drive_away_or_spend() {
    let w = World::new();
    w.add(Key { until: NOW + HOUR, reach: Reach::Device });
    for action in ["offer_ownership", "accept_ownership", "guard"] {
        assert_eq!(w.on_folder(action, 1), REFUSED, "{action}");
    }
    let token = Address::generate(&w.env);
    assert_eq!(w.with_key(&token, "transfer", vec![&w.env]), REFUSED);
    assert_eq!(w.with_key(&w.home.directory, "claim", vec![&w.env]), ALLOWED);
    assert_eq!(w.with_key(&w.home.directory, "set_keys", vec![&w.env]), REFUSED);
}

#[test]
fn a_device_can_only_add_an_assistant_that_ends_first() {
    let w = World::new();
    w.add(Key { until: NOW + HOUR, reach: Reach::Device });
    let add = |key: Key| w.with_key(&w.account, "add_key", (w.folder(9), key).into_val(&w.env));
    assert_eq!(add(w.assistant(1)), ALLOWED);
    assert_eq!(add(Key { until: NOW + HOUR + 1, ..w.assistant(1) }), REFUSED);
    assert_eq!(add(Key { until: NOW + 1, reach: Reach::Device }), REFUSED);
}

#[test]
fn an_assistant_stays_inside_its_limits() {
    let w = World::new();
    w.add(w.assistant(2));
    assert_eq!(w.on_folder("revoke", 1), REFUSED);
    assert_eq!(w.on_folder("share", 2), REFUSED);
    // Listed in its limits, yet still only the owner's to do.
    assert_eq!(w.on_folder("offer_ownership", 1), REFUSED);
    assert_eq!(w.with_key(&w.account, "add_key", (w.folder(9), w.assistant(1)).into_val(&w.env)), REFUSED);
    assert_eq!(w.on_folder("share", 1), ALLOWED);
    assert_eq!(w.on_folder("share", 1), ALLOWED);
    assert_eq!(w.on_folder("share", 1), REFUSED);
}

#[test]
fn old_keys_make_room_for_new_ones() {
    let w = World::new();
    w.env.mock_all_auths();
    let add = |n: u8, until: u64| w.client().try_add_key(&w.folder(n), &Key { until, reach: Reach::Device });
    // Each ends a little later than the one before.
    for n in 0..9 {
        assert_eq!(add(n, NOW + 10 + u64::from(n)), Ok(Ok(())));
    }
    let keys = w.client().keys();
    assert_eq!(keys.len(), 8);
    assert!(!keys.contains_key(w.folder(0)) && keys.contains_key(w.folder(8)));
    // Assistant keys are counted apart, so a busy assistant never signs a device out.
    for n in 20..29 {
        w.client().add_key(&w.folder(n), &w.assistant(1));
    }
    assert_eq!(w.client().keys().len(), 16);
    assert!((1..9).all(|n| w.client().keys().contains_key(w.folder(n))));
    w.env.ledger().set_timestamp(NOW + 2 * HOUR);
    assert_eq!(add(16, NOW + 3 * HOUR), Ok(Ok(())));
    assert_eq!(w.client().keys().len(), 1);
    w.client().remove_key(&w.folder(16));
    assert_eq!(w.client().keys().len(), 0);
}

#[test]
fn an_account_can_start_with_its_first_device() {
    let mut w = World::new();
    let key = Key { until: NOW + HOUR, reach: Reach::Device };
    let keys = Map::from_array(&w.env, [(w.device_id(), key)]);
    let owner = Owner::Passkey(passkey_public(&w.env, &passkey()));
    w.account = w.env.register(AccountContract, (owner, w.home.clone(), keys));
    assert!(w.on_folder("commit", 1).is_ok());
    assert!(w.on_folder("offer_ownership", 1).is_err());
}

#[test]
fn an_assistant_moves_folders_only_between_agreed_ones() {
    let w = World::new();
    let Reach::Assistant(limit) = w.assistant(1).reach else { unreachable!() };
    let actions = vec![&w.env, Symbol::new(&w.env, "relocate")];
    let folders = vec![&w.env, w.folder(1), w.folder(2)];
    w.add(Key { until: NOW + HOUR, reach: Reach::Assistant(Limit { actions, folders, ..limit }) });
    let relocate = |to: u8| w.with_key(&w.home.drive, "relocate", (w.account.clone(), w.folder(1), w.folder(to)).into_val(&w.env));
    assert_eq!(relocate(3), REFUSED);
    assert_eq!(relocate(2), ALLOWED);
}
