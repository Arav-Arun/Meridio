extern crate std;

use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Signature, SigningKey};
use soroban_sdk::{testutils::BytesN as _, vec, Bytes, BytesN, Env, IntoVal};
use std::{format, string::String};

use crate::{base64url, AccountContract, Error, Signature};

struct World {
    env: Env,
    account: soroban_sdk::Address,
    key: SigningKey,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        let key = SigningKey::from_slice(&[7; 32]).unwrap();
        let public: [u8; 65] = key.verifying_key().to_encoded_point(false).as_bytes().try_into().unwrap();
        let account = env.register(AccountContract, (BytesN::from_array(&env, &public),));
        World { env, account, key }
    }

    fn sign(&self, key: &SigningKey, payload: &BytesN<32>, kind: &str, flags: u8) -> Signature {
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
        Signature { authenticator_data, client_data_json, signature: BytesN::from_array(&self.env, &signature.to_bytes().into()) }
    }

    fn check(&self, payload: &BytesN<32>, signature: Signature) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
        self.env.try_invoke_contract_check_auth::<Error>(&self.account, payload, signature.into_val(&self.env), &vec![&self.env])
    }
}

#[test]
fn base64_matches_the_standard() {
    let mut bytes = [0; 32];
    bytes.iter_mut().enumerate().for_each(|(i, b)| *b = (i * 37 + 251) as u8);
    // Made with Node: Buffer.from(bytes).toString("base64url")
    assert_eq!(&base64url(&bytes), b"-yBFao-02f4jSG2St9wBJktwlbrfBClOc5i94gcsUXY");
    assert_eq!(&base64url(&[255; 32]), b"__________________________________________8");
}

#[test]
fn the_passkey_can_approve() {
    let w = World::new();
    let payload = BytesN::random(&w.env);
    assert_eq!(w.check(&payload, w.sign(&w.key, &payload, "webauthn.get", 0x05)), Ok(()));
}

#[test]
fn a_signature_for_one_payment_fails_for_another() {
    let w = World::new();
    let [one, other] = [BytesN::random(&w.env), BytesN::random(&w.env)];
    assert_eq!(w.check(&other, w.sign(&w.key, &one, "webauthn.get", 0x05)), Err(Ok(Error::WrongChallenge)));
}

#[test]
fn creating_a_passkey_never_counts_as_paying() {
    let w = World::new();
    let payload = BytesN::random(&w.env);
    assert_eq!(w.check(&payload, w.sign(&w.key, &payload, "webauthn.create", 0x05)), Err(Ok(Error::WrongChallenge)));
}

#[test]
fn the_device_must_check_the_person() {
    let w = World::new();
    let payload = BytesN::random(&w.env);
    for flags in [0x00, 0x01, 0x04] {
        assert_eq!(w.check(&payload, w.sign(&w.key, &payload, "webauthn.get", flags)), Err(Ok(Error::NotVerified)));
    }
}

#[test]
fn another_passkey_is_refused() {
    let w = World::new();
    let payload = BytesN::random(&w.env);
    let thief = SigningKey::from_slice(&[8; 32]).unwrap();
    assert!(w.check(&payload, w.sign(&thief, &payload, "webauthn.get", 0x05)).is_err());
}
