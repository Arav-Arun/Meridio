//! The three ways to own an account, and how each one proves that the owner agreed.

use soroban_sdk::{contracttype, crypto::Hash, Bytes, BytesN, Env};

use crate::Error;

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Owner {
    /// The passkey's public P-256 key, uncompressed.
    Passkey(BytesN<65>),
    /// An Ethereum address.
    Ethereum(BytesN<20>),
    /// A Stellar wallet's public key.
    Stellar(BytesN<32>),
}

/// An owner's approval. It says which owner, because an account can have several.
#[contracttype]
#[derive(Clone)]
pub struct OwnerProof {
    pub owner: Owner,
    pub signed: Signed,
}

#[contracttype]
#[derive(Clone)]
pub enum Signed {
    Passkey(PasskeyProof),
    Message(MessageProof),
}

#[contracttype]
#[derive(Clone)]
pub struct PasskeyProof {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

/// A message signed in a wallet that shows people text.
#[contracttype]
#[derive(Clone)]
pub struct MessageProof {
    pub signature: BytesN<64>,
    /// The sentence the person read. It explains the request but doesn't limit it: the request's fingerprint does.
    pub summary: Bytes,
    /// Which of two possible keys made an Ethereum signature: 27 or 28. Stellar wallets leave it at 0.
    pub v: u32,
}

/// What browsers put in front of the challenge. The WebAuthn standard fixes this order, so no JSON parser is needed.
const BEFORE_CHALLENGE: &[u8] = b"{\"type\":\"webauthn.get\",\"challenge\":\"";
const CHALLENGE_LEN: usize = 43;
const FLAGS_AT: u32 = 32;
const PERSON_CHECKED: u8 = 0x01 | 0x04;

/// Wallets put these in front of messages, so a message can never be mistaken for a transaction.
const ETHEREUM_PREFIX: &[u8] = b"\x19Ethereum Signed Message:\n";
const STELLAR_PREFIX: &[u8] = b"Stellar Signed Message:\n";
const FIRST_RECOVERY_ID: u32 = 27;

pub fn check(env: &Env, OwnerProof { owner, signed }: &OwnerProof, payload: &Hash<32>) -> Result<(), Error> {
    match (owner, signed.clone()) {
        (Owner::Passkey(key), Signed::Passkey(proof)) => passkey(env, key, proof, payload),
        (Owner::Ethereum(address), Signed::Message(proof)) => ethereum(env, address, proof, payload),
        (Owner::Stellar(key), Signed::Message(proof)) => {
            let mut message = Bytes::from_slice(env, STELLAR_PREFIX);
            message.append(&text(env, &proof.summary, payload));
            let digest = env.crypto().sha256(&message);
            env.crypto().ed25519_verify(key, &digest.into(), &proof.signature);
            Ok(())
        }
        _ => Err(Error::WrongOwner),
    }
}

fn passkey(env: &Env, key: &BytesN<65>, proof: PasskeyProof, payload: &Hash<32>) -> Result<(), Error> {
    let flags = proof.authenticator_data.get(FLAGS_AT).unwrap_or(0);
    if flags & PERSON_CHECKED != PERSON_CHECKED {
        return Err(Error::NotVerified);
    }
    let mut expected = Bytes::from_slice(env, BEFORE_CHALLENGE);
    expected.extend_from_array(&base64url(&payload.to_array()));
    expected.push_back(b'"');
    if proof.client_data_json.len() < expected.len() || proof.client_data_json.slice(..expected.len()) != expected {
        return Err(Error::WrongRequest);
    }
    let mut message = proof.authenticator_data;
    message.append(&env.crypto().sha256(&proof.client_data_json).into());
    env.crypto().secp256r1_verify(key, &env.crypto().sha256(&message), &proof.signature);
    Ok(())
}

fn ethereum(env: &Env, address: &BytesN<20>, proof: MessageProof, payload: &Hash<32>) -> Result<(), Error> {
    let recovery_id = proof.v.checked_sub(FIRST_RECOVERY_ID).filter(|id| *id < 2).ok_or(Error::BadSignature)?;
    let text = text(env, &proof.summary, payload);
    let mut message = Bytes::from_slice(env, ETHEREUM_PREFIX);
    push_number(&mut message, text.len());
    message.append(&text);
    let digest = env.crypto().keccak256(&message);
    let key = env.crypto().secp256k1_recover(&digest, &proof.signature, recovery_id);
    if ethereum_address(env, &key) != *address {
        return Err(Error::WrongOwner);
    }
    Ok(())
}

/// What the wallet showed, rebuilt from the request in front of us.
fn text(env: &Env, summary: &Bytes, payload: &Hash<32>) -> Bytes {
    let mut text = Bytes::from_slice(env, b"Meridio\n\n");
    text.append(summary);
    text.extend_from_slice(b"\n\nStellar request: ");
    text.extend_from_array(&hex(&payload.to_array()));
    text
}

/// The last 20 bytes of the key's hash. The key's first byte only says how it is written.
pub(crate) fn ethereum_address(env: &Env, key: &BytesN<65>) -> BytesN<20> {
    let hash: BytesN<32> = env.crypto().keccak256(&Bytes::from(key).slice(1..)).into();
    Bytes::from(hash).slice(12..).try_into().unwrap()
}

fn push_number(bytes: &mut Bytes, number: u32) {
    if number >= 10 {
        push_number(bytes, number / 10);
    }
    bytes.push_back(b'0' + (number % 10) as u8);
}

fn hex(bytes: &[u8; 32]) -> [u8; 64] {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = [0; 64];
    for (pair, byte) in out.chunks_exact_mut(2).zip(bytes) {
        pair[0] = DIGITS[(byte >> 4) as usize];
        pair[1] = DIGITS[(byte & 15) as usize];
    }
    out
}

pub(crate) fn base64url(bytes: &[u8; 32]) -> [u8; CHALLENGE_LEN] {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = [0; CHALLENGE_LEN];
    for (i, char) in out.iter_mut().enumerate() {
        let bit = i * 6;
        let next = bytes.get(bit / 8 + 1).copied().unwrap_or(0);
        let pair = u16::from_be_bytes([bytes[bit / 8], next]);
        *char = ALPHABET[(pair >> (10 - bit % 8)) as usize & 63];
    }
    out
}
