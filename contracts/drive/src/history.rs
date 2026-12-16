//! A folder's history, kept as one fingerprint. Each entry is published as an event and folded into the fingerprint, so
//! anyone who replays the entries can tell whether one was changed, left out or added. It starts from the folder's id.

use soroban_sdk::{contractevent, xdr::ToXdr, Address, Bytes, BytesN, Env};

use crate::types::{Action, Entry, Folder, Id};

#[contractevent(topics = ["entry"])]
pub struct Recorded {
    #[topic]
    pub folder: Id,
    pub number: u32,
    pub entry: Entry,
}

pub fn record(env: &Env, id: &Id, folder: &mut Folder, by: Address, action: Action) {
    let entry = Entry { at: env.ledger().timestamp(), by, action };
    folder.entries += 1;
    folder.history = fold(env, &folder.history, entry.clone().to_xdr(env));
    Recorded { folder: id.clone(), number: folder.entries, entry }.publish(env);
}

pub fn fold(env: &Env, history: &BytesN<32>, next: Bytes) -> BytesN<32> {
    let mut both: Bytes = history.clone().into();
    both.append(&env.crypto().sha256(&next).into());
    env.crypto().sha256(&both).into()
}
