//! Who may do what, and which key a folder uses right now.

use soroban_sdk::{contractclient, token, Address, Bytes, BytesN, Env, Map};

use crate::{
    store::{self, Data, Pass},
    types::{Access, Error, Folder, Grant, Home, Id, Role, Rule},
};

/// Every check walks from a folder up to the top, so the distance is limited.
pub const MAX_DEPTH: u32 = 6;

const DAY: u64 = 24 * 60 * 60;

/// What a contract must offer to decide who may open a folder.
#[contractclient(name = "PolicyClient")]
pub trait Policy {
    fn allows(env: Env, folder: BytesN<32>, who: Address) -> bool;
}

const NOBODY: Access = Access { role: Role::None, until: None };

impl Access {
    /// The stronger role wins. Between equal ones, the one that lasts longer.
    fn or(self, other: Access) -> Access {
        let longer = match (self.until, other.until) {
            (Some(mine), Some(theirs)) => theirs > mine,
            (mine, theirs) => mine.is_some() && theirs.is_none(),
        };
        if other.role > self.role || (other.role == self.role && longer) {
            other
        } else {
            self
        }
    }
}

impl Grant {
    fn active(&self, now: u64) -> bool {
        self.from <= now && self.until.is_none_or(|until| until > now)
    }

    fn access(&self, now: u64) -> Access {
        if self.active(now) {
            Access { role: self.role, until: self.until }
        } else {
            NOBODY
        }
    }
}

pub fn owner(env: &Env, folder: &Folder) -> Result<Address, Error> {
    let mut home = folder.home.clone();
    loop {
        match home {
            Home::Top(owner, _) => return Ok(owner),
            Home::Inside(above) => home = store::folder(env, &above)?.home,
        }
    }
}

/// Whether `id` is this folder or one of the folders above it.
pub fn is_under(env: &Env, folder: &Id, id: &Id) -> Result<bool, Error> {
    let mut at = folder.clone();
    loop {
        if at == *id {
            return Ok(true);
        }
        let Home::Inside(above) = store::folder(env, &at)?.home else { return Ok(false) };
        at = above;
    }
}

/// How many folders are above this one.
pub fn depth(env: &Env, folder: &Folder) -> Result<u32, Error> {
    let mut depth = 0;
    let mut home = folder.home.clone();
    while let Home::Inside(above) = home {
        depth += 1;
        home = store::folder(env, &above)?.home;
    }
    Ok(depth)
}

/// What somebody was given by name: as the owner, directly, through a team, or from a folder above.
pub fn given(env: &Env, id: &Id, folder: &Folder, who: &Address) -> Result<Access, Error> {
    if owner(env, folder)? == *who {
        return Ok(Access { role: Role::Owner, until: None });
    }
    let now = env.ledger().timestamp();
    let mut best = NOBODY;
    each_level(env, id, folder, |id, _| {
        if let Some(grant) = store::people(env, id).get(who.clone()) {
            best = best.clone().or(grant.access(now));
        }
        for (team, grant) in store::teams(env, id).iter() {
            if grant.active(now) && in_team(env, &team, who, now)? {
                best = best.clone().or(grant.access(now));
            }
        }
        Ok(())
    })?;
    Ok(best)
}

/// Adds what somebody bought, and what a rule gives to anyone who meets it. Those only ever let people look.
pub fn full(env: &Env, id: &Id, folder: &Folder, who: &Address) -> Result<Access, Error> {
    let mut best = given(env, id, folder, who)?;
    // Nothing bought could beat this.
    if best.role > Role::Viewer || (best.role == Role::Viewer && best.until.is_none()) {
        return Ok(best);
    }
    let now = env.ledger().timestamp();
    each_level(env, id, folder, |id, _| {
        let viewer = |until| Access { role: Role::Viewer, until };
        match store::get::<Pass>(env, Data::Pass(id.clone(), who.clone())) {
            Some(pass) if pass.until.is_none_or(|until| until > now) => best = best.clone().or(viewer(pass.until)),
            _ => {}
        }
        if meets(env, &store::rule(env, id), id, who) {
            best = best.clone().or(viewer(None));
        }
        Ok(())
    })?;
    Ok(best)
}

/// Names the folder's key. It changes when somebody is removed, and by itself when somebody's access runs out, because
/// the last end date that has passed is part of it.
pub fn key(env: &Env, id: &Id, folder: &Folder) -> Result<BytesN<32>, Error> {
    let now = env.ledger().timestamp();
    let mut parts = Bytes::new(env);
    each_level(env, id, folder, |id, folder| {
        parts.append(&id.clone().into());
        parts.extend_from_array(&folder.turn.to_be_bytes());
        parts.extend_from_array(&last_ended(&store::people(env, id), now).to_be_bytes());
        let teams = store::teams(env, id);
        parts.extend_from_array(&last_ended(&teams, now).to_be_bytes());
        for team in teams.keys() {
            let members = store::folder(env, &team)?;
            parts.append(&team.clone().into());
            parts.extend_from_array(&members.turn.to_be_bytes());
            parts.append(&ownership(env, &team, &members)?);
            parts.extend_from_array(&last_ended(&store::people(env, &team), now).to_be_bytes());
        }
        // Nothing tells this contract that a buyer's time ran out or a token was sold, so these keys change daily.
        let ruled = store::rule(env, id) != Rule::Closed;
        parts.extend_from_array(&(if ruled { now / DAY } else { 0 }).to_be_bytes());
        parts.extend_from_array(&sale_day(store::sold_until(env, id), now).to_be_bytes());
        Ok(())
    })?;
    parts.append(&ownership(env, id, folder)?);
    Ok(env.crypto().sha256(&parts).into())
}

/// Changes whenever a folder gets another owner, even if that happened to one far above it that it takes nobody from.
fn ownership(env: &Env, id: &Id, folder: &Folder) -> Result<Bytes, Error> {
    let mut id = id.clone();
    let mut folder = folder.clone();
    while let Home::Inside(above) = folder.home {
        folder = store::folder(env, &above)?;
        id = above;
    }
    let mut parts: Bytes = id.into();
    parts.extend_from_array(&folder.turn.to_be_bytes());
    Ok(parts)
}

/// Visits the folder, then each folder above that it takes its people from.
fn each_level(
    env: &Env,
    id: &Id,
    folder: &Folder,
    mut visit: impl FnMut(&Id, &Folder) -> Result<(), Error>,
) -> Result<(), Error> {
    let mut id = id.clone();
    let mut folder = folder.clone();
    loop {
        visit(&id, &folder)?;
        match folder.home {
            Home::Inside(above) if folder.follows => {
                folder = store::folder(env, &above)?;
                id = above;
            }
            _ => return Ok(()),
        }
    }
}

/// Counts the days while somebody's purchase lasts, then stops one day later. It never goes back to an earlier number,
/// because past buyers could have the key that went with it.
fn sale_day(sold_until: u64, now: u64) -> u64 {
    match sold_until {
        0 => 0,
        _ if now < sold_until => now / DAY,
        _ => sold_until / DAY + 1,
    }
}

/// A team is a folder too: whoever can open it is in the team.
fn in_team(env: &Env, team: &Id, who: &Address, now: u64) -> Result<bool, Error> {
    let member = store::people(env, team).get(who.clone()).is_some_and(|grant| grant.active(now));
    Ok(member || owner(env, &store::folder(env, team)?)? == *who)
}

fn meets(env: &Env, rule: &Rule, folder: &Id, who: &Address) -> bool {
    match rule {
        Rule::Closed => false,
        Rule::Holds(token, least) => {
            matches!(token::Client::new(env, token).try_balance(who), Ok(Ok(balance)) if balance >= *least)
        }
        Rule::Asks(contract) => matches!(PolicyClient::new(env, contract).try_allows(folder, who), Ok(Ok(true))),
    }
}

fn last_ended<K>(grants: &Map<K, Grant>, now: u64) -> u64
where
    K: soroban_sdk::IntoVal<Env, soroban_sdk::Val> + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    grants.values().iter().filter_map(|grant| grant.until).filter(|until| *until <= now).max().unwrap_or(0)
}
