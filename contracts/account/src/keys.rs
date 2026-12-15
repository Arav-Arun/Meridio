//! Keys the owner hands out, and what each may do.

use soroban_sdk::{
    auth::{Context, ContractContext},
    contracttype, BytesN, Env, Map, Symbol, TryFromVal, Vec,
};

use crate::{Error, Home};

const MAX_KEYS: u32 = 16;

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
    pub actions: Vec<Symbol>,
    pub folders: Vec<BytesN<32>>,
    pub uses: u32,
}

pub fn add(env: &Env, keys: Map<BytesN<32>, Key>, id: BytesN<32>, key: Key) -> Result<Map<BytesN<32>, Key>, Error> {
    let now = env.ledger().timestamp();
    let mut kept = Map::new(env);
    for (id, key) in keys.iter() {
        let used_up = matches!(&key.reach, Reach::Assistant(limit) if limit.uses == 0);
        if key.until > now && !used_up {
            kept.set(id, key);
        }
    }
    kept.set(id, key);
    if kept.len() > MAX_KEYS {
        return Err(Error::TooManyKeys);
    }
    Ok(kept)
}

/// Checks every call a key signed for. Returns the key with its uses counted, if it has a limit.
pub fn check(env: &Env, key: Key, home: &Home, contexts: &Vec<Context>) -> Result<Option<Key>, Error> {
    if key.until <= env.ledger().timestamp() {
        return Err(Error::KeyEnded);
    }
    for context in contexts.iter() {
        let Context::Contract(call) = context else { return Err(Error::NotAllowed) };
        let allowed = match &key.reach {
            Reach::Device => device_may(env, &key, home, &call),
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

fn device_may(env: &Env, device: &Key, home: &Home, call: &ContractContext) -> bool {
    let is = |name: &str| call.fn_name == Symbol::new(env, name);
    if call.contract == home.drive {
        !OWNER_ONLY.iter().any(|name| is(name))
    } else if call.contract == home.directory {
        is("claim")
    } else if call.contract == env.current_contract_address() {
        is("remove_key") || (is("add_key") && adds_assistant(env, device, call))
    } else {
        false
    }
}

fn adds_assistant(env: &Env, device: &Key, call: &ContractContext) -> bool {
    argument::<Key>(env, call, 1).is_some_and(|new| matches!(new.reach, Reach::Assistant(_)) && new.until <= device.until)
}

/// Every drive action takes the person first and the folder second.
fn assistant_may(env: &Env, limit: &Limit, home: &Home, call: &ContractContext) -> bool {
    call.contract == home.drive
        && limit.actions.contains(&call.fn_name)
        && !OWNER_ONLY.iter().any(|name| call.fn_name == Symbol::new(env, name))
        && argument::<BytesN<32>>(env, call, 1).is_some_and(|folder| limit.folders.contains(&folder))
}

fn argument<T: TryFromVal<Env, soroban_sdk::Val>>(env: &Env, call: &ContractContext, at: u32) -> Option<T> {
    T::try_from_val(env, &call.args.get(at)?).ok()
}
