//! The rules of a drive. Files live on IPFS, encrypted. This contract records who owns each folder, who may open it and
//! until when, and the fingerprint of what is in it. The keeper asks it before helping anyone decrypt.

#![no_std]

mod access;
mod guard;
mod history;
mod store;
mod types;

use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env, Map, Vec};

pub use access::Policy;
pub use types::*;

use access::MAX_DEPTH;
use history::record;
use store::{Data, Guard, Listed, NextOwner, Pass};

const MAX_PEOPLE: u32 = 60;
const MAX_TEAMS: u32 = 8;
const MAX_PAYEES: u32 = 10;
const ALL_SHARES: u32 = 10_000;
const DAY: u64 = 24 * 60 * 60;

#[contract]
pub struct DriveContract;

#[contractimpl]
impl DriveContract {
    /// In a folder somebody shared, an editor can add folders too. They belong to the folder's owner.
    pub fn create(env: Env, by: Address, id: Id, home: Home, follows: bool, content: BytesN<32>) -> Result<(), Error> {
        by.require_auth();
        make(&env, by, id, home, follows, content)
    }

    /// Makes a folder and lets the first person in, in one step. A folder with a guard needs its approval, which
    /// covers the folder's history, so there the two steps stay apart.
    pub fn create_shared(env: Env, by: Address, id: Id, home: Home, follows: bool, content: BytesN<32>, who: Address, grant: Grant) -> Result<(), Error> {
        by.require_auth();
        make(&env, by.clone(), id.clone(), home, follows, content)?;
        invite(&env, by, id, who, grant, None)
    }

    /// Replaces the folder's document. `version` is the one the change was based on, so nobody overwrites anybody. `lock`
    /// is the key it's locked with, which has to be today's, so nobody who lost access in the meantime can read it.
    pub fn commit(env: Env, by: Address, id: Id, version: u32, lock: BytesN<32>, content: BytesN<32>) -> Result<(), Error> {
        by.require_auth();
        change(&env, by, id.clone(), Role::Editor, |folder| {
            if folder.version != version || lock != access::key(&env, &id, folder)? {
                return Err(Error::Stale);
            }
            folder.version += 1;
            folder.lock = lock;
            folder.content = content.clone();
            Ok(Action::Changed(folder.version, content))
        })
    }

    /// Puts a folder inside another one of the same owner. It keeps its own people, and takes the rest from there. The
    /// key changes, because people who could open the folder it was in can't follow it.
    pub fn relocate(env: Env, by: Address, id: Id, to: Id, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        let who = by.clone();
        widen(&env, by, id.clone(), Role::Owner, approval, Action::Moved(to.clone()), |folder, _| {
            let above = store::folder(&env, &to)?;
            allow(access::owner(&env, &above)? == who && !access::is_under(&env, &to, &id)?)?;
            if access::depth(&env, &above)? + 1 >= MAX_DEPTH {
                return Err(Error::TooDeep);
            }
            folder.home = Home::Inside(to);
            folder.turn += 1;
            Ok(())
        })
    }

    pub fn share(env: Env, by: Address, id: Id, who: Address, grant: Grant, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        invite(&env, by, id, who, grant, approval)
    }

    /// A team is a folder whose people are its members. A guarded folder only takes teams with the same guard, because
    /// letting somebody into the team lets them in here too.
    pub fn share_team(env: Env, by: Address, id: Id, team: Id, grant: Grant, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        widen(&env, by, id.clone(), Role::Manager, approval, Action::SharedWithTeam(team.clone(), grant.clone()), |folder, role| {
            let guard = guard::of(&env, &id, folder)?;
            if guard.is_some() && guard != guard::of(&env, &team, &store::folder(&env, &team)?)? {
                return Err(Error::UnguardedTeam);
            }
            check_grant(&env, &grant, role)?;
            let mut teams = store::teams(&env, &id);
            if let Some(before) = teams.get(team.clone()) {
                replace(folder, &before, role)?;
            }
            teams.set(team, grant);
            limit(teams.len(), MAX_TEAMS)?;
            store::set(&env, Data::Teams(id), &teams);
            Ok(())
        })
    }

    /// Ends access and changes the folder's key. People can always remove themselves.
    pub fn revoke(env: Env, by: Address, id: Id, people: Vec<Address>, teams: Vec<Id>) -> Result<(), Error> {
        by.require_auth();
        let leaving = teams.is_empty() && people.len() == 1 && people.contains(&by);
        let needs = if leaving { Role::Viewer } else { Role::Manager };
        let who = by.clone();
        change(&env, by, id.clone(), needs, |folder| {
            let role = access::given(&env, &id, folder, &who)?.role;
            let mut left = store::people(&env, &id);
            for person in people.iter() {
                let grant = left.get(person.clone()).ok_or(Error::NotFound)?;
                allow(leaving || role > grant.role)?;
                left.remove(person);
            }
            let mut left_teams = store::teams(&env, &id);
            for team in teams.iter() {
                let grant = left_teams.get(team.clone()).ok_or(Error::NotFound)?;
                allow(role > grant.role)?;
                left_teams.remove(team);
            }
            store::set(&env, Data::People(id.clone()), &left);
            store::set(&env, Data::Teams(id), &left_teams);
            folder.turn += 1;
            Ok(Action::Removed(people, teams))
        })
    }

    /// Removes everyone and ends every rule and offer. What people paid for stays theirs until it runs out.
    pub fn lock(env: Env, by: Address, id: Id) -> Result<(), Error> {
        by.require_auth();
        change(&env, by, id.clone(), Role::Owner, |folder| {
            for key in [Data::People, Data::Teams, Data::Rule, Data::Offer, Data::NextOwner] {
                store::remove(&env, key(id.clone()));
            }
            folder.turn += 1;
            Ok(Action::Locked)
        })
    }

    pub fn set_rule(env: Env, by: Address, id: Id, rule: Rule, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        widen(&env, by, id.clone(), Role::Owner, approval, Action::RuleSet(rule.clone()), |folder, _| {
            folder.turn += 1;
            store::set(&env, Data::Rule(id), &rule);
            Ok(())
        })
    }

    pub fn sell(env: Env, by: Address, id: Id, offer: Offer, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        let who = by.clone();
        widen(&env, by, id.clone(), Role::Owner, approval, Action::OfferSet(offer.clone()), |_, _| {
            let shares = offer.payees.iter().try_fold(0u32, |sum, payee| sum.checked_add(payee.share));
            if offer.price <= 0 || offer.payees.len() > MAX_PAYEES || shares != Some(ALL_SHARES) {
                return Err(Error::BadOffer);
            }
            store::set(&env, Data::Offer(id), &Listed { offer, by: who });
            Ok(())
        })
    }

    pub fn stop_selling(env: Env, by: Address, id: Id) -> Result<(), Error> {
        by.require_auth();
        change(&env, by, id.clone(), Role::Owner, |_| {
            store::remove(&env, Data::Offer(id));
            Ok(Action::OfferEnded)
        })
    }

    /// Pays every payee and lets the buyer in, in one step. Buying again before the end adds to the time left.
    /// The buyer names the price and the days they agreed to, so a seller can't change either at the last moment.
    pub fn buy(env: Env, by: Address, id: Id, price: i128, days: u32) -> Result<(), Error> {
        by.require_auth();
        purchase(&env, by, id, price, days)
    }

    /// The same for a program that pays over x402. There, a buyer signs the payment itself and nothing around it, so
    /// anyone may bring that payment here. The token still asks for the buyer's signature, and it only fits this price
    /// and this seller. Without it nothing is paid, and nobody gets in.
    pub fn buy_x402(env: Env, by: Address, id: Id, price: i128, days: u32) -> Result<(), Error> {
        // This contract never needs a signature to move its own money, so it can't be the buyer.
        if by == env.current_contract_address() {
            return Err(Error::NotAllowed);
        }
        purchase(&env, by, id, price, days)
    }

    /// The other person has to accept. `note` is the IPFS address of the folder's key half, sealed for them.
    pub fn offer_ownership(env: Env, by: Address, id: Id, to: Address, note: BytesN<32>, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        let who = by.clone();
        widen(&env, by, id.clone(), Role::Owner, approval, Action::OwnershipOffered(to.clone(), note.clone()), |folder, _| {
            let guard = guard::of(&env, &id, folder)?;
            store::set(&env, Data::NextOwner(id), &NextOwner { account: to, note, by: who, guard });
            Ok(())
        })
    }

    /// The folder leaves the one it was in. Its people stay, and the old owner loses access.
    pub fn accept_ownership(env: Env, by: Address, id: Id) -> Result<(), Error> {
        by.require_auth();
        let mut folder = store::folder(&env, &id)?;
        let next = store::next_owner(&env, &id, &access::owner(&env, &folder)?).ok_or(Error::NotFound)?;
        allow(next.account == by)?;
        // An offer from before the folder was guarded never had the second signature.
        if next.guard != guard::of(&env, &id, &folder)? {
            return Err(Error::NeedsApproval);
        }
        store::remove(&env, Data::NextOwner(id.clone()));
        // The old owner's offers and guards stop counting by themselves, here and in every folder inside.
        store::remove(&env, Data::Offer(id.clone()));
        store::remove(&env, Data::Guard(id.clone()));
        let mut people = store::people(&env, &id);
        people.remove(by.clone());
        store::set(&env, Data::People(id.clone()), &people);
        folder.home = Home::Top(by.clone(), next.note);
        folder.follows = false;
        folder.turn += 1;
        record(&env, &id, &mut folder, by, Action::OwnershipTaken);
        store::set(&env, Data::Folder(id), &folder);
        Ok(())
    }

    /// From now on, letting anyone in also needs a signature from this ML-DSA key, named by its fingerprint.
    pub fn guard(env: Env, by: Address, id: Id, key: Option<BytesN<32>>, approval: Option<Approval>) -> Result<(), Error> {
        by.require_auth();
        let who = by.clone();
        let action = key.clone().map_or(Action::Unguarded, Action::Guarded);
        widen(&env, by, id.clone(), Role::Owner, approval, action, |_, _| {
            match key {
                Some(key) => store::set(&env, Data::Guard(id), &Guard { key, by: who }),
                None => store::remove(&env, Data::Guard(id)),
            }
            Ok(())
        })
    }

    pub fn view(env: Env, id: Id, who: Address) -> Result<View, Error> {
        let folder = store::folder(&env, &id)?;
        Ok(View {
            owner: access::owner(&env, &folder)?,
            access: access::full(&env, &id, &folder, &who)?,
            key: access::key(&env, &id, &folder)?,
            guard: guard::of(&env, &id, &folder)?,
            folder,
        })
    }

    /// Several folders at once. Ones that don't exist are left out.
    pub fn views(env: Env, ids: Vec<Id>, who: Address) -> Map<Id, View> {
        let mut views = Map::new(&env);
        for id in ids.iter() {
            if let Ok(view) = Self::view(env.clone(), id.clone(), who.clone()) {
                views.set(id, view);
            }
        }
        views
    }

    /// Who this folder itself is shared with, not counting folders above it.
    pub fn sharing(env: Env, id: Id) -> Result<Sharing, Error> {
        let owner = access::owner(&env, &store::folder(&env, &id)?)?;
        Ok(Sharing {
            people: store::people(&env, &id),
            teams: store::teams(&env, &id),
            rule: store::rule(&env, &id),
            offer: Vec::from_iter(&env, store::offer(&env, &id, &owner)),
            next_owner: store::next_owner(&env, &id, &owner).map(|next| next.account),
        })
    }

    pub fn renew(env: Env, id: Id) -> Result<(), Error> {
        store::folder(&env, &id)?;
        store::renew(&env, &id);
        Ok(())
    }
}

/// Moves the money, then writes down until when the buyer gets in.
fn purchase(env: &Env, by: Address, id: Id, price: i128, days: u32) -> Result<(), Error> {
    let mut folder = store::folder(env, &id)?;
    let offer = store::offer(env, &id, &access::owner(env, &folder)?).ok_or(Error::NotForSale)?;
    if offer.price != price || offer.days != days {
        return Err(Error::OfferChanged);
    }
    let token = token::Client::new(env, &offer.token);
    let mut left = price;
    for (i, payee) in offer.payees.iter().enumerate() {
        // Rounding leaves a few units over. They go to the last payee, so the buyer pays the exact price.
        let last = i as u32 + 1 == offer.payees.len();
        let part = if last { left } else { share_of(price, payee.share)? };
        left -= part;
        if part > 0 {
            token.transfer(&by, &payee.to, &part);
        }
    }

    let key = Data::Pass(id.clone(), by.clone());
    let now = env.ledger().timestamp();
    let before: Option<Pass> = store::get(env, key.clone());
    let until = match before {
        Some(Pass { until: None }) => None,
        _ if offer.days == 0 => None,
        Some(Pass { until: Some(until) }) => Some(until.max(now) + u64::from(offer.days) * DAY),
        None => Some(now + u64::from(offer.days) * DAY),
    };
    store::set(env, key, &Pass { until });
    let sold_before = store::sold_until(env, &id);
    if sold_before != 0 && sold_before <= now {
        // Every earlier purchase ran out, and counting days for this one could lead back to a key those buyers had.
        folder.turn += 1;
    }
    store::set(env, Data::SoldUntil(id.clone()), &sold_before.max(until.unwrap_or(0)));
    record(env, &id, &mut folder, by, Action::Bought(price, until));
    store::set(env, Data::Folder(id), &folder);
    Ok(())
}

fn make(env: &Env, by: Address, id: Id, home: Home, follows: bool, content: BytesN<32>) -> Result<(), Error> {
    if store::folder(env, &id).is_ok() {
        return Err(Error::Exists);
    }
    match &home {
        Home::Top(owner, _) => allow(*owner == by)?,
        Home::Inside(above) => {
            let parent = store::folder(env, above)?;
            let role = access::given(env, above, &parent, &by)?.role;
            allow(role >= if follows { Role::Editor } else { Role::Owner })?;
            if access::depth(env, &parent)? + 1 >= MAX_DEPTH {
                return Err(Error::TooDeep);
            }
        }
    }
    let action = Action::Created(home.clone(), follows, content.clone());
    let first = BytesN::from_array(env, &[0; 32]);
    // The history starts from the folder's id, so nothing signed for one folder can count for another.
    let mut folder = Folder { home, follows, content, lock: first, version: 1, turn: 0, entries: 0, history: id.clone() };
    record(env, &id, &mut folder, by, action);
    store::set(env, Data::Folder(id), &folder);
    Ok(())
}

fn invite(env: &Env, by: Address, id: Id, who: Address, grant: Grant, approval: Option<Approval>) -> Result<(), Error> {
    widen(env, by, id.clone(), Role::Manager, approval, Action::Shared(who.clone(), grant.clone()), |folder, role| {
        check_grant(env, &grant, role)?;
        let mut people = store::people(env, &id);
        if let Some(before) = people.get(who.clone()) {
            replace(folder, &before, role)?;
        }
        people.set(who, grant);
        limit(people.len(), MAX_PEOPLE)?;
        store::set(env, Data::People(id), &people);
        Ok(())
    })
}

/// Runs a change by somebody with at least this role, and adds it to the folder's history. Whoever calls this has
/// already checked that `by` agreed.
fn change(
    env: &Env,
    by: Address,
    id: Id,
    needs: Role,
    apply: impl FnOnce(&mut Folder) -> Result<Action, Error>,
) -> Result<(), Error> {
    let mut folder = store::folder(env, &id)?;
    allow(access::given(env, &id, &folder, &by)?.role >= needs)?;
    let action = apply(&mut folder)?;
    record(env, &id, &mut folder, by, action);
    store::set(env, Data::Folder(id), &folder);
    Ok(())
}

/// The same, for changes that let somebody in. A guarded folder asks for its second signature here.
fn widen(
    env: &Env,
    by: Address,
    id: Id,
    needs: Role,
    approval: Option<Approval>,
    action: Action,
    apply: impl FnOnce(&mut Folder, Role) -> Result<(), Error>,
) -> Result<(), Error> {
    let who = by.clone();
    change(env, by, id.clone(), needs, |folder| {
        guard::check(env, &id, folder, &action, approval)?;
        let role = access::given(env, &id, folder, &who)?.role;
        apply(folder, role)?;
        Ok(action)
    })
}

/// Giving somebody a new role or end date can shorten their access, so the key changes too.
fn replace(folder: &mut Folder, before: &Grant, role: Role) -> Result<(), Error> {
    allow(role > before.role)?;
    folder.turn += 1;
    Ok(())
}

/// Managers can add viewers and editors. Only the owner can add managers, and nobody can be made owner this way.
fn check_grant(env: &Env, grant: &Grant, by: Role) -> Result<(), Error> {
    allow(by > grant.role)?;
    let ends = grant.until.unwrap_or(u64::MAX);
    if grant.role == Role::None || ends <= env.ledger().timestamp() || ends <= grant.from {
        return Err(Error::BadGrant);
    }
    Ok(())
}

fn share_of(price: i128, share: u32) -> Result<i128, Error> {
    price.checked_mul(share.into()).map(|all| all / i128::from(ALL_SHARES)).ok_or(Error::BadOffer)
}

fn allow(ok: bool) -> Result<(), Error> {
    ok.then_some(()).ok_or(Error::NotAllowed)
}

fn limit(count: u32, most: u32) -> Result<(), Error> {
    if count > most {
        return Err(Error::TooMany);
    }
    Ok(())
}

#[cfg(test)]
mod test;
