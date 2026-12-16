//! Sensitive folders can ask for a second signature before anyone new gets in. It uses ML-DSA, so breaking the
//! owner's ordinary key with a quantum computer wouldn't be enough.

use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Env};

use crate::{
    access::owner,
    history::fold,
    store,
    types::{Action, Approval, Error, Folder, Home, Id},
};

/// Signatures for one app must not count in another.
const CONTEXT: &[u8] = b"meridio";

/// The guard of this folder, or of the nearest folder above that has one.
pub fn of(env: &Env, id: &Id, folder: &Folder) -> Result<Option<BytesN<32>>, Error> {
    let owner = owner(env, folder)?;
    let mut id = id.clone();
    let mut home = folder.home.clone();
    loop {
        if let Some(guard) = store::guard(env, &id, &owner) {
            return Ok(Some(guard));
        }
        let Home::Inside(above) = home else { return Ok(None) };
        home = store::folder(env, &above)?.home;
        id = above;
    }
}

/// The signature covers the folder's history so far, so it can't be used twice.
pub fn check(env: &Env, id: &Id, folder: &Folder, action: &Action, approval: Option<Approval>) -> Result<(), Error> {
    let Some(guard) = of(env, id, folder)? else { return Ok(()) };
    let Approval { key, signature } = approval.ok_or(Error::NeedsApproval)?;
    if BytesN::from(env.crypto().sha256(&key.clone().into())) != guard {
        return Err(Error::NeedsApproval);
    }
    let message = fold(env, &folder.history, action.clone().to_xdr(env));
    env.crypto().ml_dsa_44_verify(&key, &message.into(), &signature, &Bytes::from_slice(env, CONTEXT));
    Ok(())
}
