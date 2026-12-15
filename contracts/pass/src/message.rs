//! The exact bytes each key signs. Every message names the action, network, contract and pass, so a signature can't be
//! reused anywhere else. `packages/core/src/rules.ts` must build the same bytes.

use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Env};

use crate::Pass;

fn start(env: &Env, action: &str, id: &BytesN<32>) -> Bytes {
    let mut out = Bytes::from_slice(env, action.as_bytes());
    out.append(&env.ledger().network_id().into());
    out.append(&env.current_contract_address().to_xdr(env));
    out.append(&id.clone().into());
    out
}

pub fn create(env: &Env, id: &BytesN<32>, pass: &Pass) -> Bytes {
    let mut out = start(env, "meridio:create:v1", id);
    out.append(&pass.clone().to_xdr(env));
    out
}

pub fn open(env: &Env, id: &BytesN<32>, reader: &BytesN<32>) -> Bytes {
    let mut out = start(env, "meridio:open:v1", id);
    out.append(&reader.clone().into());
    out
}

pub fn cancel(env: &Env, id: &BytesN<32>) -> Bytes {
    start(env, "meridio:cancel:v1", id)
}
