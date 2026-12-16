//! Keys the owner hands out, and what each may do.

use soroban_sdk::{
    auth::{Context, ContractContext},
    contracttype, BytesN, Env, Map, Symbol, TryFromVal, Val, Vec,
};

use crate::{Error, Home};

/// How many devices, and how many assistant jobs, can have a key at the same time.
const MAX_OF_A_KIND: u32 = 8;

/// Drive actions that always need the owner, however a key was set up.
const OWNER_ONLY: [&str; 3] = ["offer_ownership", "accept_ownership", "guard"];

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Key {
    /// Unix time, in seconds.
    pub until: u64,
    pub reach: Reach,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Reach {
    /// Everyday work anywhere in the drive.
    Device,
    Assistant(Limit),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Limit {
    /// The device that added this key. When that one is removed, this key goes too.
    pub device: BytesN<32>,
    pub actions: Vec<Symbol>,
    pub folders: Vec<BytesN<32>>,
    pub uses: u32,
}

/// Adds a key and clears the ones that ended. When there are too many of its kind, the one that would end first makes
/// room, so nobody is ever locked out by browsers they signed in on and forgot.
pub fn add(env: &Env, keys: Map<BytesN<32>, Key>, id: BytesN<32>, key: Key) -> Map<BytesN<32>, Key> {
    let now = env.ledger().timestamp();
    let is_device = |key: &Key| matches!(key.reach, Reach::Device);
    let mut kept = Map::new(env);
    let mut alike = 0;
    let mut ends_first: Option<(BytesN<32>, u64)> = None;
    for (other_id, other) in keys.iter() {
        let used_up = matches!(&other.reach, Reach::Assistant(limit) if limit.uses == 0);
        if other.until <= now || used_up || other_id == id {
            continue;
        }
        if is_device(&other) == is_device(&key) {
            alike += 1;
            if ends_first.as_ref().is_none_or(|(_, until)| other.until < *until) {
                ends_first = Some((other_id.clone(), other.until));
            }
        }
        kept.set(other_id, other);
    }
    if let Some((first, _)) = ends_first.filter(|_| alike >= MAX_OF_A_KIND) {
        kept = remove(env, kept, first);
    }
    kept.set(id, key);
    kept
}

/// Removes a key. A lost device can't stay behind in the assistant keys that it added.
pub fn remove(env: &Env, keys: Map<BytesN<32>, Key>, id: BytesN<32>) -> Map<BytesN<32>, Key> {
    let mut kept = Map::new(env);
    for (other_id, other) in keys.iter() {
        let added_by_it = matches!(&other.reach, Reach::Assistant(limit) if limit.device == id);
        if other_id != id && !added_by_it {
            kept.set(other_id, other);
        }
    }
    kept
}

/// What is left when everything but one device is signed out.
pub fn only(env: &Env, keys: Map<BytesN<32>, Key>, device: BytesN<32>) -> Map<BytesN<32>, Key> {
    let mut kept = Map::new(env);
    if let Some(key) = keys.get(device.clone()).filter(|key| matches!(key.reach, Reach::Device)) {
        kept.set(device, key);
    }
    kept
}

/// Checks every call a key signed for. Returns the key with its uses counted, if it has a limit.
pub fn check(env: &Env, id: &BytesN<32>, key: Key, home: &Home, contexts: &Vec<Context>) -> Result<Option<Key>, Error> {
    if key.until <= env.ledger().timestamp() {
        return Err(Error::KeyEnded);
    }
    for context in contexts.iter() {
        let Context::Contract(call) = context else { return Err(Error::NotAllowed) };
        let allowed = match &key.reach {
            Reach::Device => device_may(env, id, &key, home, &call),
            Reach::Assistant(limit) => assistant_may(env, limit, home, &call),
        };
        if !allowed {
            return Err(Error::NotAllowed);
        }
    }
    let Reach::Assistant(limit) = key.reach else { return Ok(None) };
    let uses = limit.uses.checked_sub(contexts.len()).ok_or(Error::NotAllowed)?;
    Ok(Some(Key { until: key.until, reach: Reach::Assistant(Limit { uses, ..limit }) }))
}

fn device_may(env: &Env, id: &BytesN<32>, device: &Key, home: &Home, call: &ContractContext) -> bool {
    let is = |name: &str| call.fn_name == Symbol::new(env, name);
    if call.contract == home.drive {
        !OWNER_ONLY.iter().any(|name| is(name))
    } else if call.contract == home.directory {
        is("claim")
    } else if call.contract == env.current_contract_address() {
        is("remove_key") || (is("add_key") && adds_assistant(env, id, device, call))
    } else {
        false
    }
}

fn adds_assistant(env: &Env, id: &BytesN<32>, device: &Key, call: &ContractContext) -> bool {
    argument::<Key>(env, call, 1)
        .is_some_and(|new| new.until <= device.until && matches!(&new.reach, Reach::Assistant(limit) if limit.device == *id))
}

/// Every drive action takes the person first and the folder second. Moving takes the folder it goes into third, and so
/// does making one, unless it's a folder of its own.
fn assistant_may(env: &Env, limit: &Limit, home: &Home, call: &ContractContext) -> bool {
    let is = |name: &str| call.fn_name == Symbol::new(env, name);
    let agreed = |at: u32| argument::<BytesN<32>>(env, call, at).is_some_and(|folder| limit.folders.contains(&folder));
    let makes = is("create") || is("create_shared");
    call.contract == home.drive
        && limit.actions.contains(&call.fn_name)
        && !OWNER_ONLY.iter().any(|name| is(name))
        && agreed(1)
        && (!is("relocate") || agreed(2))
        && (!makes || argument(env, call, 2).is_some_and(|home| is_agreed_home(env, limit, &home)))
}

/// A folder's home is written as `Inside(folder)` or `Top(owner, note)`.
fn is_agreed_home(env: &Env, limit: &Limit, home: &Vec<Val>) -> bool {
    let above = home.get(1).filter(|_| home.len() == 2).and_then(|id| BytesN::try_from_val(env, &id).ok());
    home.len() == 3 || above.is_some_and(|id| limit.folders.contains(&id))
}

fn argument<T: TryFromVal<Env, Val>>(env: &Env, call: &ContractContext, at: u32) -> Option<T> {
    T::try_from_val(env, &call.args.get(at)?).ok()
}
