//! A Stellar account that a person owns with a passkey, MetaMask or a Stellar wallet. There is no secret phrase.
//!
//! It can have several owners, such as a passkey and a wallet. Each can do everything, so losing one isn't the end.
//!
//! An owner can hand out smaller keys. A device key handles everyday work in the drive without asking each time. An
//! assistant key can only do the actions, in the folders and the number of times, that were agreed to beforehand.

#![no_std]

mod keys;
mod owner;

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractclient, contracterror, contractimpl, contracttype,
    crypto::Hash,
    panic_with_error,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Map, Symbol,
};

pub use keys::{Key, Limit, Reach};
pub use owner::{MessageProof, Owner, OwnerProof, PasskeyProof, Signed};

const LEDGERS_PER_DAY: u32 = 24 * 60 * 60 / 5;
/// An account that nobody uses for this long is archived. Stellar brings it back by itself the next time it's needed.
const KEEP_FOR: u32 = 30 * LEDGERS_PER_DAY;
const RENEW_BELOW: u32 = 15 * LEDGERS_PER_DAY;
/// Enough for a few devices and wallets, while the account stays cheap to use.
const MAX_OWNERS: u32 = 5;

#[contracttype]
enum Data {
    Owners,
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

/// The part of the directory that leads an added owner to this account.
#[contractclient(name = "DirectoryClient")]
pub trait Directory {
    fn remember(env: Env, account: Address, finder: BytesN<32>, lock: Bytes, proof: BytesN<64>);
    fn forget(env: Env, account: Address, finder: BytesN<32>);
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
    Owner(OwnerProof),
    Key(KeyProof),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// This isn't an owner, or somebody else made the proof.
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
    AlreadyOwner = 8,
    TooManyOwners = 9,
    /// Without an owner, nobody could ever approve anything again.
    LastOwner = 10,
}

#[contract]
pub struct AccountContract;

#[contractimpl]
impl AccountContract {
    /// `keys` can hold the first device, so that signing up takes a single tap. Only a new passkey's account may start
    /// that way, and the person's device reads it back. Anyone can know a wallet's address, so whoever publishes its
    /// account could otherwise slip in a key of their own, long before the person comes.
    pub fn __constructor(env: Env, owner: Owner, home: Home, keys: Map<BytesN<32>, Key>) {
        if !keys.is_empty() && !matches!(owner, Owner::Passkey(_)) {
            panic_with_error!(&env, Error::NotAllowed);
        }
        let store = env.storage().instance();
        // The first owner leads here by itself: the account's address comes from it.
        store.set(&Data::Owners, &Map::<Owner, Option<BytesN<32>>>::from_array(&env, [(owner, None)]));
        store.set(&Data::Home, &home);
        store.set(&Data::Keys, &keys);
    }

    /// Everyone who can approve anything, with the name of their entry in the directory.
    pub fn owners(env: Env) -> Map<Owner, Option<BytesN<32>>> {
        env.storage().instance().get(&Data::Owners).unwrap()
    }

    /// Lets one more passkey or wallet own this account. Both sides have to agree: an owner approves the call, and the
    /// new one signs `proof`. Otherwise somebody could lead a stranger's wallet into an account of their own making.
    ///
    /// `finder` is how the new owner finds the account, with a proof for the directory that it's theirs. `lock` holds the
    /// person's secret, which only the new owner can open.
    pub fn add_owner(env: Env, proof: OwnerProof, finder: BytesN<32>, lock: Bytes, finder_proof: BytesN<64>) -> Result<(), Error> {
        let account = env.current_contract_address();
        account.require_auth();
        let mut owners = Self::owners(env.clone());
        if owners.contains_key(proof.owner.clone()) {
            return Err(Error::AlreadyOwner);
        }
        if owners.len() >= MAX_OWNERS {
            return Err(Error::TooManyOwners);
        }
        let agreed = (Symbol::new(&env, "add_owner"), env.ledger().network_id(), account.clone(), finder.clone(), lock.clone());
        owner::check(&env, &proof, &env.crypto().sha256(&agreed.to_xdr(&env)))?;
        owners.set(proof.owner, Some(finder.clone()));
        env.storage().instance().set(&Data::Owners, &owners);
        directory(&env).remember(&account, &finder, &lock, &finder_proof);
        Ok(())
    }

    /// For a lost phone or wallet. Every device is signed out too, apart from `device`, because the lost one may be
    /// among them.
    pub fn remove_owner(env: Env, owner: Owner, device: BytesN<32>) -> Result<(), Error> {
        let account = env.current_contract_address();
        account.require_auth();
        let mut owners = Self::owners(env.clone());
        let finder = owners.get(owner.clone()).ok_or(Error::WrongOwner)?;
        if owners.len() == 1 {
            return Err(Error::LastOwner);
        }
        owners.remove(owner);
        let store = env.storage().instance();
        store.set(&Data::Owners, &owners);
        store.set(&Data::Keys, &keys::only(&env, Self::keys(env.clone()), device));
        if let Some(finder) = finder {
            directory(&env).forget(&account, &finder);
        }
        Ok(())
    }

    /// Every key that can act for this account, with its limits.
    pub fn keys(env: Env) -> Map<BytesN<32>, Key> {
        env.storage().instance().get(&Data::Keys).unwrap()
    }

    /// An owner can add any key. A device can only add assistant keys that end before its own, and that go when
    /// it goes.
    pub fn add_key(env: Env, id: BytesN<32>, key: Key) {
        env.current_contract_address().require_auth();
        let keys = keys::add(&env, Self::keys(env.clone()), id, key);
        env.storage().instance().set(&Data::Keys, &keys);
    }

    pub fn remove_key(env: Env, id: BytesN<32>) {
        env.current_contract_address().require_auth();
        let keys = keys::remove(&env, Self::keys(env.clone()), id);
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
        match proof {
            Proof::Owner(proof) if !Self::owners(env.clone()).contains_key(proof.owner.clone()) => return Err(Error::WrongOwner),
            Proof::Owner(proof) => owner::check(&env, &proof, &payload)?,
            Proof::Key(KeyProof { key: id, signature }) => {
                env.crypto().ed25519_verify(&id, &payload.to_bytes().into(), &signature);
                let mut keys = Self::keys(env.clone());
                let key = keys.get(id.clone()).ok_or(Error::UnknownKey)?;
                if let Some(used) = keys::check(&env, &id, key, &home(&env), &contexts)? {
                    keys.set(id, used);
                    env.storage().instance().set(&Data::Keys, &keys);
                }
            }
        }
        // Only this account's own data. Everyone shares the code, and whoever published it keeps that alive.
        let account = env.current_contract_address();
        env.deployer().extend_ttl_for_contract_instance(account, RENEW_BELOW, KEEP_FOR);
        Ok(())
    }
}

fn home(env: &Env) -> Home {
    env.storage().instance().get(&Data::Home).unwrap()
}

fn directory(env: &Env) -> DirectoryClient<'static> {
    DirectoryClient::new(env, &home(env).directory)
}

#[cfg(test)]
mod test;
