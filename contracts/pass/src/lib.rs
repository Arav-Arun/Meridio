#![no_std]
//! The rules for opening a Meridio file.
//!
//! A pass is named by a one-time ed25519 key derived from the secret the sender hands over. The contract never sees
//! the file, its name or either half of its key. It stores the rules, plus a fingerprint of Half B (`lock`), and
//! records each open. A keeper releases Half B only for opens recorded here.

mod message;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, Address, BytesN, Env,
};

pub const MAX_LIFETIME: u64 = 30 * 24 * 60 * 60;
/// How long the keeper has to unlock a paid file before the buyer can take the money back.
pub const SETTLE_WINDOW: u64 = 60 * 60;
const MAX_OPENS: u32 = 1_000;
/// Stored entries must outlive the rules in them, so assume ledgers close faster than they do (about 5 seconds).
const SECONDS_PER_LEDGER: u64 = 3;
const LEDGER_MARGIN: u32 = 1_000;
const ORDER_LEDGERS: u32 = (MAX_LIFETIME / SECONDS_PER_LEDGER) as u32;

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Sale {
    pub price: i128,
    pub seller: Address,
    pub token: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Terms {
    Free,
    Sale(Sale),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Pass {
    /// sha256 of the sealed envelope that describes the file.
    pub content: BytesN<32>,
    /// One-time key that can cancel this pass. It says nothing about who the sender is.
    pub creator: BytesN<32>,
    pub ends_at: u64,
    /// sha256 of Half B.
    pub lock: BytesN<32>,
    pub opens_left: u32,
    pub terms: Terms,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Order {
    pub buyer: Address,
    pub lock: BytesN<32>,
    pub reader: BytesN<32>,
    pub refund_at: u64,
    pub sale: Sale,
}

#[contracttype]
enum Key {
    Pass(BytesN<32>),
    Opened(BytesN<32>, BytesN<32>),
    Order(BytesN<32>),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyExists = 1,
    BadRules = 2,
    NotFound = 3,
    Ended = 4,
    NoOpensLeft = 5,
    NeedsPayment = 6,
    NotForSale = 7,
    WrongHalf = 8,
    TooEarly = 9,
    TooLate = 10,
}

#[contractevent]
pub struct Created {
    #[topic]
    pub id: BytesN<32>,
    pub ends_at: u64,
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub id: BytesN<32>,
    pub reader: BytesN<32>,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub id: BytesN<32>,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub id: BytesN<32>,
    pub reader: BytesN<32>,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub id: BytesN<32>,
    pub half: BytesN<32>,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub id: BytesN<32>,
}

#[contract]
pub struct PassContract;

#[contractimpl]
impl PassContract {
    /// Saves the rules. Signed by the creator key, so a relayer can't change them, and by the pass itself, so nobody
    /// who merely sees the request can take its place.
    pub fn create(
        env: Env,
        id: BytesN<32>,
        pass: Pass,
        creator_sig: BytesN<64>,
        pass_sig: BytesN<64>,
    ) -> Result<(), Error> {
        let store = env.storage().temporary();
        let key = Key::Pass(id.clone());
        if store.has(&key) {
            return Err(Error::AlreadyExists);
        }
        let now = env.ledger().timestamp();
        let terms_ok = match &pass.terms {
            // Half B becomes public when a sale settles, so a paid pass serves exactly one buyer.
            Terms::Sale(sale) => sale.price > 0 && pass.opens_left == 1,
            Terms::Free => true,
        };
        if !terms_ok
            || pass.ends_at <= now
            || pass.ends_at - now > MAX_LIFETIME
            || pass.opens_left == 0
            || pass.opens_left > MAX_OPENS
        {
            return Err(Error::BadRules);
        }
        let message = message::create(&env, &id, &pass);
        env.crypto().ed25519_verify(&pass.creator, &message, &creator_sig);
        env.crypto().ed25519_verify(&id, &message, &pass_sig);

        save(&env, &key, &pass, pass.ends_at);
        Created { id, ends_at: pass.ends_at }.publish(&env);
        Ok(())
    }

    /// Records an open for one device. Repeating it from the same device changes nothing.
    pub fn open(env: Env, id: BytesN<32>, reader: BytesN<32>, pass_sig: BytesN<64>) -> Result<(), Error> {
        let mut pass = live_pass(&env, &id)?;
        if pass.terms != Terms::Free {
            return Err(Error::NeedsPayment);
        }
        env.crypto().ed25519_verify(&id, &message::open(&env, &id, &reader), &pass_sig);

        let opened = Key::Opened(id.clone(), reader.clone());
        if env.storage().temporary().has(&opened) {
            return Ok(());
        }
        use_one_open(&env, &id, &mut pass)?;
        save(&env, &opened, &true, pass.ends_at);
        Opened { id, reader }.publish(&env);
        Ok(())
    }

    /// Locks the price in this contract until the keeper settles or the buyer takes it back.
    pub fn pay(
        env: Env,
        id: BytesN<32>,
        reader: BytesN<32>,
        buyer: Address,
        pass_sig: BytesN<64>,
    ) -> Result<(), Error> {
        let mut pass = live_pass(&env, &id)?;
        let Terms::Sale(sale) = pass.terms.clone() else {
            return Err(Error::NotForSale);
        };
        env.crypto().ed25519_verify(&id, &message::open(&env, &id, &reader), &pass_sig);
        buyer.require_auth();
        use_one_open(&env, &id, &mut pass)?;

        let order = Order {
            buyer: buyer.clone(),
            lock: pass.lock,
            reader: reader.clone(),
            refund_at: env.ledger().timestamp() + SETTLE_WINDOW,
            sale: sale.clone(),
        };
        // Money is at stake here, so the order must never be deleted by the network.
        let key = Key::Order(id.clone());
        env.storage().persistent().set(&key, &order);
        env.storage().persistent().extend_ttl(&key, ORDER_LEDGERS, ORDER_LEDGERS);
        TokenClient::new(&env, &sale.token).transfer(&buyer, &env.current_contract_address(), &sale.price);
        Paid { id, reader }.publish(&env);
        Ok(())
    }

    /// Reveals Half B and pays the seller together. Half B is useless without the half that was handed over.
    pub fn settle(env: Env, id: BytesN<32>, half: BytesN<32>) -> Result<(), Error> {
        let key = Key::Order(id.clone());
        let order: Order = env.storage().persistent().get(&key).ok_or(Error::NotFound)?;
        if env.ledger().timestamp() >= order.refund_at {
            return Err(Error::TooLate);
        }
        if env.crypto().sha256(&half.clone().into()).to_bytes() != order.lock {
            return Err(Error::WrongHalf);
        }
        env.storage().persistent().remove(&key);
        if let Ok(pass) = live_pass(&env, &id) {
            // Lets the buyer open the file again on the same device.
            save(&env, &Key::Opened(id.clone(), order.reader), &true, pass.ends_at);
        }
        TokenClient::new(&env, &order.sale.token).transfer(
            &env.current_contract_address(),
            &order.sale.seller,
            &order.sale.price,
        );
        Settled { id, half }.publish(&env);
        Ok(())
    }

    /// Returns the money if the file was never unlocked. Anyone may call it; only the buyer is paid.
    pub fn refund(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let key = Key::Order(id.clone());
        let order: Order = env.storage().persistent().get(&key).ok_or(Error::NotFound)?;
        if env.ledger().timestamp() < order.refund_at {
            return Err(Error::TooEarly);
        }
        env.storage().persistent().remove(&key);
        TokenClient::new(&env, &order.sale.token).transfer(
            &env.current_contract_address(),
            &order.buyer,
            &order.sale.price,
        );
        Refunded { id }.publish(&env);
        Ok(())
    }

    /// Ends the pass now and keeps its count of opens. The entry itself stays until its original end date, so the first
    /// `create` can't be replayed to revive it.
    pub fn cancel(env: Env, id: BytesN<32>, creator_sig: BytesN<64>) -> Result<(), Error> {
        let mut pass = live_pass(&env, &id)?;
        env.crypto().ed25519_verify(&pass.creator, &message::cancel(&env, &id), &creator_sig);
        pass.ends_at = env.ledger().timestamp();
        env.storage().temporary().set(&Key::Pass(id.clone()), &pass);
        Cancelled { id }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Option<Pass> {
        env.storage().temporary().get(&Key::Pass(id))
    }

    pub fn order(env: Env, id: BytesN<32>) -> Option<Order> {
        env.storage().persistent().get(&Key::Order(id))
    }

    /// Whether the keeper may release Half B to this device now.
    pub fn may_read(env: Env, id: BytesN<32>, reader: BytesN<32>) -> bool {
        live_pass(&env, &id).is_ok() && env.storage().temporary().has(&Key::Opened(id, reader))
    }
}

fn live_pass(env: &Env, id: &BytesN<32>) -> Result<Pass, Error> {
    let pass: Pass = env.storage().temporary().get(&Key::Pass(id.clone())).ok_or(Error::NotFound)?;
    // Stored entries can outlast the end date, so the clock decides and not the entry's presence.
    if env.ledger().timestamp() >= pass.ends_at {
        return Err(Error::Ended);
    }
    Ok(pass)
}

fn use_one_open(env: &Env, id: &BytesN<32>, pass: &mut Pass) -> Result<(), Error> {
    pass.opens_left = pass.opens_left.checked_sub(1).ok_or(Error::NoOpensLeft)?;
    env.storage().temporary().set(&Key::Pass(id.clone()), pass);
    Ok(())
}

fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V, ends_at: u64) {
    let seconds = ends_at - env.ledger().timestamp();
    let ledgers = (seconds / SECONDS_PER_LEDGER) as u32 + LEDGER_MARGIN;
    env.storage().temporary().set(key, value);
    env.storage().temporary().extend_ttl(key, ledgers, ledgers);
}
