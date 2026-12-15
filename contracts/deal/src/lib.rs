#![no_std]
//! An agreement that pays itself.
//!
//! The maker signs the terms first, away from the chain. When the client signs too, one transaction pays the deposit
//! and holds the rest here. Each delivery arrives locked, and the money for it moves in the same transaction that
//! reveals its key, so neither side can end up with both the files and the money.
//!
//! The contract never sees the agreement or the files, only their fingerprints.

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, vec, xdr::ToXdr, Address,
    BytesN, Env, IntoVal, Vec,
};

const DAY: u64 = 24 * 60 * 60;
pub const MAX_LASTS: u64 = 90 * DAY;
pub const MAX_REVIEW: u64 = 7 * DAY;
/// How long a finished review waits for its key before the client can take the money back.
pub const GRACE: u64 = 3 * DAY;
const MAX_STAGES: u32 = 12;
/// Assumes ledgers close faster than they do (about 5 seconds), so a deal is never archived while it holds money.
const SECONDS_PER_LEDGER: u64 = 3;
const DEAL_LEDGERS: u32 = ((MAX_LASTS + MAX_REVIEW + GRACE) / SECONDS_PER_LEDGER) as u32;

/// What both sides sign. A deal is named by the fingerprint of these terms, so they can't change afterwards.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Terms {
    /// sha256 of the sealed agreement.
    pub agreement: BytesN<32>,
    /// Paid to the maker as soon as both have signed. Can be zero.
    pub deposit: i128,
    /// Seconds the work may take, counted from signing.
    pub lasts: u64,
    pub maker: Address,
    /// Seconds the client has to answer each delivery. Silence counts as a yes.
    pub review: u64,
    /// The client can't sign after this time.
    pub sign_by: u64,
    /// What each delivery is worth, in order.
    pub stages: Vec<i128>,
    pub token: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Delivery {
    /// sha256 of the sealed envelope that describes the files.
    pub content: BytesN<32>,
    /// sha256 of Half B, the part of the file key that a release reveals.
    pub lock: BytesN<32>,
    pub review_ends: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Working,
    Review(Delivery),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Deal {
    pub client: Address,
    pub ends_at: u64,
    /// Money still held here. Zero means the deal is over.
    pub held: i128,
    /// How many stages have been paid.
    pub paid: u32,
    pub step: Step,
    pub terms: Terms,
}

#[contracttype]
enum Key {
    Deal(BytesN<32>),
    Withdrawn(BytesN<32>),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadySigned = 1,
    BadTerms = 2,
    NotFound = 3,
    TooLate = 4,
    Withdrawn = 5,
    Over = 6,
    NothingDelivered = 7,
    WrongDelivery = 8,
    WrongHalf = 9,
    TooEarly = 10,
    BadSplit = 11,
}

#[contractevent]
pub struct Signed {
    #[topic]
    pub id: BytesN<32>,
    pub ends_at: u64,
}

#[contractevent]
pub struct Delivered {
    #[topic]
    pub id: BytesN<32>,
    pub stage: u32,
    pub content: BytesN<32>,
}

#[contractevent]
pub struct ChangesAsked {
    #[topic]
    pub id: BytesN<32>,
    pub stage: u32,
}

#[contractevent]
pub struct Released {
    #[topic]
    pub id: BytesN<32>,
    pub stage: u32,
    pub half: BytesN<32>,
}

#[contractevent]
pub struct Closed {
    #[topic]
    pub id: BytesN<32>,
    pub to_client: i128,
    pub to_maker: i128,
}

#[contract]
pub struct DealContract;

#[contractimpl]
impl DealContract {
    /// Needs both signatures at once. The maker signs only the terms, since they can't know the client's address yet.
    /// The client also signs the payment, so either everything here happens or nothing does.
    pub fn sign(env: Env, terms: Terms, client: Address) -> Result<BytesN<32>, Error> {
        let id = deal_id(&env, &terms);
        if env.storage().persistent().has(&Key::Deal(id.clone())) {
            return Err(Error::AlreadySigned);
        }
        if env.storage().temporary().has(&Key::Withdrawn(id.clone())) {
            return Err(Error::Withdrawn);
        }
        let held = check_terms(&terms)?;
        let now = env.ledger().timestamp();
        if now >= terms.sign_by {
            return Err(Error::TooLate);
        }
        if client == terms.maker {
            return Err(Error::BadTerms);
        }
        terms.maker.require_auth_for_args(vec![&env, terms.into_val(&env)]);
        client.require_auth();

        let ends_at = now + terms.lasts;
        save(&env, &id, &Deal { client: client.clone(), ends_at, held, paid: 0, step: Step::Working, terms: terms.clone() });
        let token = TokenClient::new(&env, &terms.token);
        token.transfer(&client, &env.current_contract_address(), &(held + terms.deposit));
        pay(&env, &terms.token, &terms.maker, terms.deposit);
        Signed { id: id.clone(), ends_at }.publish(&env);
        Ok(id)
    }

    /// Takes back an offer nobody has signed. The maker's signature would otherwise stay usable until `sign_by`.
    pub fn withdraw(env: Env, terms: Terms) -> Result<(), Error> {
        terms.maker.require_auth();
        let id = deal_id(&env, &terms);
        if env.storage().persistent().has(&Key::Deal(id.clone())) {
            return Err(Error::AlreadySigned);
        }
        let now = env.ledger().timestamp();
        if now >= terms.sign_by || terms.sign_by - now > MAX_LASTS {
            return Err(Error::TooLate);
        }
        let key = Key::Withdrawn(id);
        env.storage().temporary().set(&key, &true);
        env.storage().temporary().extend_ttl(&key, DEAL_LEDGERS, DEAL_LEDGERS);
        Ok(())
    }

    /// Hands in the next stage. Doing it again replaces the files and restarts the client's review.
    pub fn deliver(env: Env, id: BytesN<32>, content: BytesN<32>, lock: BytesN<32>) -> Result<(), Error> {
        let mut deal = open_deal(&env, &id)?;
        let now = env.ledger().timestamp();
        if now >= deal.ends_at {
            return Err(Error::TooLate);
        }
        deal.terms.maker.require_auth();
        deal.step = Step::Review(Delivery { content: content.clone(), lock, review_ends: now + deal.terms.review });
        save(&env, &id, &deal);
        Delivered { id, stage: deal.paid, content }.publish(&env);
        Ok(())
    }

    /// Sends the delivery back, unpaid and still locked. `content` names it, so a replacement can't be refused unseen.
    pub fn ask_changes(env: Env, id: BytesN<32>, content: BytesN<32>) -> Result<(), Error> {
        let mut deal = open_deal(&env, &id)?;
        let delivery = take_delivery(&mut deal)?;
        if delivery.content != content {
            return Err(Error::WrongDelivery);
        }
        if env.ledger().timestamp() >= delivery.review_ends {
            return Err(Error::TooLate);
        }
        deal.client.require_auth();
        save(&env, &id, &deal);
        ChangesAsked { id, stage: deal.paid }.publish(&env);
        Ok(())
    }

    /// Reveals the key and pays for the delivery together. During the review this needs the client's signature, given
    /// for this exact delivery. After it, anyone holding the key may call.
    pub fn release(env: Env, id: BytesN<32>, half: BytesN<32>) -> Result<(), Error> {
        let mut deal = open_deal(&env, &id)?;
        let delivery = take_delivery(&mut deal)?;
        if env.crypto().sha256(&half.clone().into()).to_bytes() != delivery.lock {
            return Err(Error::WrongHalf);
        }
        if env.ledger().timestamp() < delivery.review_ends {
            deal.client.require_auth_for_args(vec![&env, id.into_val(&env), delivery.content.into_val(&env)]);
        }
        let stage = deal.paid;
        let amount = deal.terms.stages.get_unchecked(stage);
        deal.paid += 1;
        deal.held -= amount;
        save(&env, &id, &deal);
        pay(&env, &deal.terms.token, &deal.terms.maker, amount);
        Released { id, stage, half }.publish(&env);
        Ok(())
    }

    /// Returns what is left once time is up. Anyone may call it; only the client is paid. A delivery still under review
    /// comes first, with extra time for its key to arrive.
    pub fn refund(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let deal = open_deal(&env, &id)?;
        let from = match &deal.step {
            Step::Review(delivery) => deal.ends_at.max(delivery.review_ends + GRACE),
            Step::Working => deal.ends_at,
        };
        if env.ledger().timestamp() < from {
            return Err(Error::TooEarly);
        }
        let held = deal.held;
        close(&env, id, deal, held, 0);
        Ok(())
    }

    /// Ends the deal early, dividing what is left however both sides agree.
    pub fn split(env: Env, id: BytesN<32>, to_maker: i128) -> Result<(), Error> {
        let deal = open_deal(&env, &id)?;
        if to_maker < 0 || to_maker > deal.held {
            return Err(Error::BadSplit);
        }
        deal.client.require_auth();
        deal.terms.maker.require_auth();
        let to_client = deal.held - to_maker;
        close(&env, id, deal, to_client, to_maker);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Option<Deal> {
        env.storage().persistent().get(&Key::Deal(id))
    }

    pub fn id(env: Env, terms: Terms) -> BytesN<32> {
        deal_id(&env, &terms)
    }
}

fn deal_id(env: &Env, terms: &Terms) -> BytesN<32> {
    env.crypto().sha256(&terms.clone().to_xdr(env)).to_bytes()
}

/// Returns the money to hold, which is everything except the deposit.
fn check_terms(terms: &Terms) -> Result<i128, Error> {
    let mut held: i128 = 0;
    for amount in terms.stages.iter() {
        if amount <= 0 {
            return Err(Error::BadTerms);
        }
        held = held.checked_add(amount).ok_or(Error::BadTerms)?;
    }
    let fits = held.checked_add(terms.deposit).is_some();
    if !fits
        || terms.deposit < 0
        || terms.stages.is_empty()
        || terms.stages.len() > MAX_STAGES
        || terms.lasts == 0
        || terms.lasts > MAX_LASTS
        || terms.review == 0
        || terms.review > MAX_REVIEW
    {
        return Err(Error::BadTerms);
    }
    Ok(held)
}

fn open_deal(env: &Env, id: &BytesN<32>) -> Result<Deal, Error> {
    let deal: Deal = env.storage().persistent().get(&Key::Deal(id.clone())).ok_or(Error::NotFound)?;
    if deal.held == 0 {
        return Err(Error::Over);
    }
    Ok(deal)
}

fn take_delivery(deal: &mut Deal) -> Result<Delivery, Error> {
    match core::mem::replace(&mut deal.step, Step::Working) {
        Step::Review(delivery) => Ok(delivery),
        Step::Working => Err(Error::NothingDelivered),
    }
}

fn save(env: &Env, id: &BytesN<32>, deal: &Deal) {
    let key = Key::Deal(id.clone());
    env.storage().persistent().set(&key, deal);
    env.storage().persistent().extend_ttl(&key, DEAL_LEDGERS, DEAL_LEDGERS);
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        TokenClient::new(env, token).transfer(&env.current_contract_address(), to, &amount);
    }
}

fn close(env: &Env, id: BytesN<32>, mut deal: Deal, to_client: i128, to_maker: i128) {
    deal.step = Step::Working;
    deal.held = 0;
    save(env, &id, &deal);
    pay(env, &deal.terms.token, &deal.client, to_client);
    pay(env, &deal.terms.token, &deal.terms.maker, to_maker);
    Closed { id, to_client, to_maker }.publish(env);
}
