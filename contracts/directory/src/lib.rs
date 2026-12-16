//! Who is who. A name points to an account, and to the fingerprint of the public keys that files are locked to.
//!
//! The keys themselves are too large to keep here, so they live on IPFS. The fingerprint is their IPFS address, which
//! means nobody can swap them for others.
//!
//! It also leads a second passkey or wallet to the account it was added to.

#![no_std]

use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, Bytes, BytesN, Env, String, Symbol};

const MIN_NAME: u32 = 3;
const MAX_NAME: u32 = 24;
const MAX_LOCK: u32 = 128;

const LEDGERS_PER_DAY: u32 = 24 * 60 * 60 / 5;
/// Data that nobody uses for this long is archived. Stellar brings it back by itself the next time it's needed.
const KEEP_FOR: u32 = 30 * LEDGERS_PER_DAY;
const RENEW_BELOW: u32 = 15 * LEDGERS_PER_DAY;

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Profile {
    pub account: Address,
    pub keys: BytesN<32>,
    pub name: String,
}

/// Where an added owner belongs. `lock` holds the person's secret, and only that owner can open it.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Way {
    pub account: Address,
    pub lock: Bytes,
}

#[contracttype]
enum Data {
    Name(String),
    Profile(Address),
    Way(BytesN<32>),
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub account: Address,
    pub keys: BytesN<32>,
    pub name: String,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Names use 3 to 24 small letters, digits and single dashes.
    BadName = 1,
    NameTaken = 2,
    AlreadyNamed = 3,
    NotFound = 4,
    /// Another account uses this finder, or the lock is too long.
    BadWay = 5,
}

#[contract]
pub struct DirectoryContract;

#[contractimpl]
impl DirectoryContract {
    pub fn claim(env: Env, account: Address, name: String, keys: BytesN<32>) -> Result<(), Error> {
        account.require_auth();
        if !valid(&name) {
            return Err(Error::BadName);
        }
        let store = env.storage().persistent();
        if store.has(&Data::Name(name.clone())) {
            return Err(Error::NameTaken);
        }
        if store.has(&Data::Profile(account.clone())) {
            return Err(Error::AlreadyNamed);
        }
        store.set(&Data::Name(name.clone()), &account);
        save(&env, Profile { account, keys, name });
        Ok(())
    }

    /// Replaces the public keys. Only an account's owner can do this, never a device or assistant key.
    pub fn set_keys(env: Env, account: Address, keys: BytesN<32>) -> Result<(), Error> {
        account.require_auth();
        let profile = Self::profile(env.clone(), account).ok_or(Error::NotFound)?;
        save(&env, Profile { keys, ..profile });
        Ok(())
    }

    pub fn find(env: Env, name: String) -> Option<Profile> {
        let account: Address = env.storage().persistent().get(&Data::Name(name))?;
        Self::profile(env, account)
    }

    pub fn profile(env: Env, account: Address) -> Option<Profile> {
        env.storage().persistent().get(&Data::Profile(account))
    }

    /// Called by an account when it gets another owner. `finder` is a public key that only the owner can work out, and
    /// `proof` is its signature. Without that, anybody could take a finder they saw here and lead its owner astray.
    pub fn remember(env: Env, account: Address, finder: BytesN<32>, lock: Bytes, proof: BytesN<64>) -> Result<(), Error> {
        account.require_auth();
        let meant = (Symbol::new(&env, "way"), env.ledger().network_id(), env.current_contract_address(), account.clone(), lock.clone());
        env.crypto().ed25519_verify(&finder, &meant.to_xdr(&env), &proof);
        if lock.len() > MAX_LOCK || Self::way(env.clone(), finder.clone()).is_some_and(|way| way.account != account) {
            return Err(Error::BadWay);
        }
        let (store, entry) = (env.storage().persistent(), Data::Way(finder));
        store.set(&entry, &Way { account, lock });
        store.extend_ttl(&entry, RENEW_BELOW, KEEP_FOR);
        Ok(())
    }

    pub fn forget(env: Env, account: Address, finder: BytesN<32>) -> Result<(), Error> {
        account.require_auth();
        Self::way(env.clone(), finder.clone()).filter(|way| way.account == account).ok_or(Error::NotFound)?;
        env.storage().persistent().remove(&Data::Way(finder));
        Ok(())
    }

    pub fn way(env: Env, finder: BytesN<32>) -> Option<Way> {
        env.storage().persistent().get(&Data::Way(finder))
    }

    /// Anyone can keep a name from being archived.
    pub fn renew(env: Env, account: Address) -> Result<(), Error> {
        let profile = Self::profile(env.clone(), account).ok_or(Error::NotFound)?;
        extend(&env, &profile);
        Ok(())
    }
}

fn save(env: &Env, profile: Profile) {
    env.storage().persistent().set(&Data::Profile(profile.account.clone()), &profile);
    extend(env, &profile);
    Claimed { account: profile.account, keys: profile.keys, name: profile.name }.publish(env);
}

fn extend(env: &Env, profile: &Profile) {
    let store = env.storage().persistent();
    store.extend_ttl(&Data::Name(profile.name.clone()), RENEW_BELOW, KEEP_FOR);
    store.extend_ttl(&Data::Profile(profile.account.clone()), RENEW_BELOW, KEEP_FOR);
    // The directory itself is kept for as long as people use it.
    env.storage().instance().extend_ttl(RENEW_BELOW, KEEP_FOR);
}

/// Look-alike names are how people get tricked into sharing with a stranger, so the alphabet is small.
fn valid(name: &String) -> bool {
    if name.len() < MIN_NAME || name.len() > MAX_NAME {
        return false;
    }
    let mut before = b'-';
    for char in Bytes::from(name.clone()).iter() {
        let ok = matches!(char, b'a'..=b'z' | b'0'..=b'9') || (char == b'-' && before != b'-');
        if !ok {
            return false;
        }
        before = char;
    }
    before != b'-'
}

#[cfg(test)]
mod test;
