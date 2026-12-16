//! Where things are kept, and for how long.

use soroban_sdk::{contracttype, Address, BytesN, Env, IntoVal, Map, TryFromVal, Val};

use crate::types::{Error, Folder, Grant, Id, Offer, Rule};

const LEDGERS_PER_DAY: u32 = 24 * 60 * 60 / 5;
/// Data that nobody uses for this long is archived. Stellar brings it back by itself the next time it's needed.
const KEEP_FOR: u32 = 30 * LEDGERS_PER_DAY;
const RENEW_BELOW: u32 = 15 * LEDGERS_PER_DAY;

#[contracttype]
#[derive(Clone)]
pub enum Data {
    Folder(Id),
    People(Id),
    Teams(Id),
    Rule(Id),
    Offer(Id),
    /// Until when somebody's purchase lasts.
    Pass(Id, Address),
    /// When the last purchase runs out.
    SoldUntil(Id),
    NextOwner(Id),
    Guard(Id),
}

/// What an owner set up stops counting once the folder, or one above it, belongs to somebody else. So these three
/// remember whose they are.
#[contracttype]
#[derive(Clone)]
pub struct Listed {
    pub offer: Offer,
    pub by: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct NextOwner {
    pub account: Address,
    pub note: BytesN<32>,
    pub by: Address,
    /// The folder's guard when the offer was made.
    pub guard: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone)]
pub struct Guard {
    pub key: BytesN<32>,
    pub by: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Pass {
    pub until: Option<u64>,
}

pub fn get<T: TryFromVal<Env, Val>>(env: &Env, key: Data) -> Option<T> {
    env.storage().persistent().get(&key)
}

pub fn set<T: IntoVal<Env, Val>>(env: &Env, key: Data, value: &T) {
    env.storage().persistent().set(&key, value);
    env.storage().persistent().extend_ttl(&key, RENEW_BELOW, KEEP_FOR);
    // The contract itself is kept for as long as people use it.
    env.storage().instance().extend_ttl(RENEW_BELOW, KEEP_FOR);
}

pub fn remove(env: &Env, key: Data) {
    env.storage().persistent().remove(&key);
}

pub fn folder(env: &Env, id: &Id) -> Result<Folder, Error> {
    get(env, Data::Folder(id.clone())).ok_or(Error::NotFound)
}

pub fn people(env: &Env, id: &Id) -> Map<Address, Grant> {
    get(env, Data::People(id.clone())).unwrap_or(Map::new(env))
}

pub fn teams(env: &Env, id: &Id) -> Map<Id, Grant> {
    get(env, Data::Teams(id.clone())).unwrap_or(Map::new(env))
}

pub fn rule(env: &Env, id: &Id) -> Rule {
    get(env, Data::Rule(id.clone())).unwrap_or(Rule::Closed)
}

pub fn offer(env: &Env, id: &Id, owner: &Address) -> Option<Offer> {
    get(env, Data::Offer(id.clone())).filter(|listed: &Listed| listed.by == *owner).map(|listed| listed.offer)
}

pub fn next_owner(env: &Env, id: &Id, owner: &Address) -> Option<NextOwner> {
    get(env, Data::NextOwner(id.clone())).filter(|next: &NextOwner| next.by == *owner)
}

pub fn guard(env: &Env, id: &Id, owner: &Address) -> Option<BytesN<32>> {
    get(env, Data::Guard(id.clone())).filter(|guard: &Guard| guard.by == *owner).map(|guard| guard.key)
}

pub fn sold_until(env: &Env, id: &Id) -> u64 {
    get(env, Data::SoldUntil(id.clone())).unwrap_or(0)
}

/// Keeps a folder from being archived. Anyone can pay for that, so nobody's files depend on one company.
pub fn renew(env: &Env, id: &Id) {
    let store = env.storage().persistent();
    for key in [
        Data::Folder,
        Data::People,
        Data::Teams,
        Data::Rule,
        Data::Offer,
        Data::SoldUntil,
        Data::NextOwner,
        Data::Guard,
    ] {
        let key = key(id.clone());
        if store.has(&key) {
            store.extend_ttl(&key, RENEW_BELOW, KEEP_FOR);
        }
    }
}
