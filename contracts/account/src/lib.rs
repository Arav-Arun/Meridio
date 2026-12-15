//! A Stellar account owned by a passkey. Payments are approved with a fingerprint, face or device PIN, so there is no
//! wallet to install and no secret phrase to lose.

#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    symbol_short, Bytes, BytesN, Env, Symbol, Vec,
};

const KEY: Symbol = symbol_short!("KEY");

const LEDGERS_PER_DAY: u32 = 24 * 60 * 60 / 5;
const KEEP_FOR: u32 = 90 * LEDGERS_PER_DAY;
const RENEW_BELOW: u32 = 60 * LEDGERS_PER_DAY;

/// What browsers put in front of the challenge. The WebAuthn standard fixes this order, so no JSON parser is needed.
const BEFORE_CHALLENGE: &[u8] = b"{\"type\":\"webauthn.get\",\"challenge\":\"";
const CHALLENGE_LEN: usize = 43;

const FLAGS_AT: u32 = 32;
const USER_PRESENT: u8 = 0x01;
const USER_VERIFIED: u8 = 0x04;

#[contracttype]
#[derive(Clone)]
pub struct Signature {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The passkey signed something other than this payment.
    WrongChallenge = 1,
    /// The device didn't check who was using it.
    NotVerified = 2,
}

#[contract]
pub struct AccountContract;

#[contractimpl]
impl AccountContract {
    /// `key` is the passkey's public P-256 key, uncompressed.
    pub fn __constructor(env: Env, key: BytesN<65>) {
        env.storage().instance().set(&KEY, &key);
    }
}

#[contractimpl]
impl CustomAccountInterface for AccountContract {
    type Signature = Signature;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(env: Env, payload: Hash<32>, signed: Signature, _contexts: Vec<Context>) -> Result<(), Error> {
        let flags = signed.authenticator_data.get(FLAGS_AT).unwrap_or(0);
        if flags & USER_PRESENT == 0 || flags & USER_VERIFIED == 0 {
            return Err(Error::NotVerified);
        }

        let mut expected = Bytes::from_slice(&env, BEFORE_CHALLENGE);
        expected.extend_from_array(&base64url(&payload.to_array()));
        expected.push_back(b'"');
        if signed.client_data_json.len() < expected.len()
            || signed.client_data_json.slice(..expected.len()) != expected
        {
            return Err(Error::WrongChallenge);
        }

        let mut message = signed.authenticator_data;
        message.append(&env.crypto().sha256(&signed.client_data_json).into());
        let key: BytesN<65> = env.storage().instance().get(&KEY).unwrap();
        env.crypto().secp256r1_verify(&key, &env.crypto().sha256(&message), &signed.signature);

        env.storage().instance().extend_ttl(RENEW_BELOW, KEEP_FOR);
        Ok(())
    }
}

fn base64url(bytes: &[u8; 32]) -> [u8; CHALLENGE_LEN] {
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

#[cfg(test)]
mod test;
