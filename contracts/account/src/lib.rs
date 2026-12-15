//! A Stellar account that a person owns with a passkey, MetaMask or a Stellar wallet. There is no secret phrase.
//!
//! The owner can hand out smaller keys. A device key handles everyday work in the drive without asking each time. An
//! assistant key can only do the actions, in the folders and the number of times, that were agreed to beforehand.

#![no_std]

mod keys;
mod owner;

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    Address, BytesN, Env, Map,
};

pub use keys::{Key, Limit, Reach};
pub use owner::{MessageProof, Owner, PasskeyProof};

const LEDGERS_PER_DAY: u32 = 24 * 60 * 60 / 5;
/// An account that nobody uses for this long is archived. Stellar brings it back by itself the next time it's needed.
const KEEP_FOR: u32 = 30 * LEDGERS_PER_DAY;
const RENEW_BELOW: u32 = 15 * LEDGERS_PER_DAY;

#[contracttype]
enum Data {
    Owner,
    Home,
    Keys,
}

/// The only contracts that device and assistant keys may use.
#[contracttype]
#[derive(Clone)]
pub struct Home {
    pub directory: Address,
    pub drive: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct KeyProof {
    pub key: BytesN<32>,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
pub enum Proof {
    Passkey(PasskeyProof),
    Ethereum(MessageProof),
    Stellar(MessageProof),
    Key(KeyProof),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// This isn't the kind of proof the owner uses, or somebody else made it.
    WrongOwner = 1,
    /// The passkey signed a different request.
    WrongRequest = 2,
    /// The device didn't check who was using it.
    NotVerified = 3,
    /// The wallet's signature isn't in the usual form.
    BadSignature = 4,
    UnknownKey = 5,
    KeyEnded = 6,
    /// The key isn't allowed to do this.
    NotAllowed = 7,
    TooManyKeys = 8,
}

#[contract]
pub struct AccountContract;

#[contractimpl]
impl AccountContract {
    /// `keys` can hold the first device, so that signing up takes a single tap. Whoever publishes the account sets all of
    /// this, so the person's device reads it back before trusting the account.
    pub fn __constructor(env: Env, owner: Owner, home: Home, keys: Map<BytesN<32>, Key>) {
        let store = env.storage().instance();
        store.set(&Data::Owner, &owner);
        store.set(&Data::Home, &home);
        store.set(&Data::Keys, &keys);
    }

    pub fn owner(env: Env) -> Owner {
        env.storage().instance().get(&Data::Owner).unwrap()
    }

    /// Every key that can act for this account, with its limits.
    pub fn keys(env: Env) -> Map<BytesN<32>, Key> {
        env.storage().instance().get(&Data::Keys).unwrap()
    }

    /// The owner can add any key. A device can only add an assistant key that ends before the device's own.
    pub fn add_key(env: Env, id: BytesN<32>, key: Key) -> Result<(), Error> {
        env.current_contract_address().require_auth();
        let keys = keys::add(&env, Self::keys(env.clone()), id, key)?;
        env.storage().instance().set(&Data::Keys, &keys);
        Ok(())
    }

    pub fn remove_key(env: Env, id: BytesN<32>) {
        env.current_contract_address().require_auth();
        let mut keys = Self::keys(env.clone());
        keys.remove(id);
        env.storage().instance().set(&Data::Keys, &keys);
    }
}

#[contractimpl]
impl CustomAccountInterface for AccountContract {
    type Signature = Proof;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        payload: Hash<32>,
        proof: Proof,
        contexts: soroban_sdk::Vec<Context>,
    ) -> Result<(), Error> {
        let store = env.storage().instance();
        if let Proof::Key(KeyProof { key: id, signature }) = proof {
            env.crypto().ed25519_verify(&id, &payload.to_bytes().into(), &signature);
            let mut keys = Self::keys(env.clone());
            let key = keys.get(id.clone()).ok_or(Error::UnknownKey)?;
            let home: Home = store.get(&Data::Home).unwrap();
            if let Some(used) = keys::check(&env, key, &home, &contexts)? {
                keys.set(id, used);
                store.set(&Data::Keys, &keys);
            }
        } else {
            owner::check(&env, &Self::owner(env.clone()), proof, &payload)?;
        }
        // Only this account's own data. Everyone shares the code, and whoever published it keeps that alive.
        let account = env.current_contract_address();
        env.deployer().extend_ttl_for_contract_instance(account, RENEW_BELOW, KEEP_FOR);
        Ok(())
    }
}

#[cfg(test)]
mod test;
