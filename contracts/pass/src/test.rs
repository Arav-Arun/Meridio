extern crate std;

use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    testutils::{storage::Temporary as _, Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env,
};

use crate::{message, Error, Key, Pass, PassContract, PassContractClient, Sale, Terms, MAX_LIFETIME, SETTLE_WINDOW};

const NOW: u64 = 1_800_000_000;
const DAY: u64 = 86_400;

struct World {
    env: Env,
    client: PassContractClient<'static>,
    creator: SigningKey,
    pass_key: SigningKey,
    half: BytesN<32>,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        let client = PassContractClient::new(&env, &env.register(PassContract, ()));
        let half = BytesN::from_array(&env, &[7; 32]);
        World { client, creator: key(1), pass_key: key(2), half, env }
    }

    fn id(&self) -> BytesN<32> {
        public(&self.env, &self.pass_key)
    }

    fn reader(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    fn rules(&self) -> Pass {
        Pass {
            content: BytesN::from_array(&self.env, &[9; 32]),
            creator: public(&self.env, &self.creator),
            ends_at: NOW + DAY,
            lock: self.env.crypto().sha256(&self.half.clone().into()).to_bytes(),
            opens_left: 1,
            terms: Terms::Free,
        }
    }

    fn sign(&self, key: &SigningKey, build: impl FnOnce() -> Bytes) -> BytesN<64> {
        let bytes = self.env.as_contract(&self.client.address, build);
        let raw: std::vec::Vec<u8> = bytes.iter().collect();
        BytesN::from_array(&self.env, &key.sign(&raw).to_bytes())
    }

    fn create(&self, pass: &Pass) -> Result<(), Error> {
        let build = || message::create(&self.env, &self.id(), pass);
        let (a, b) = (self.sign(&self.creator, build), self.sign(&self.pass_key, build));
        flat(self.client.try_create(&self.id(), pass, &a, &b))
    }

    fn open_sig(&self, reader: &BytesN<32>) -> BytesN<64> {
        self.sign(&self.pass_key, || message::open(&self.env, &self.id(), reader))
    }

    fn open(&self, n: u8) -> Result<(), Error> {
        let reader = self.reader(n);
        flat(self.client.try_open(&self.id(), &reader, &self.open_sig(&reader)))
    }

    fn cancel(&self) -> Result<(), Error> {
        let sig = self.sign(&self.creator, || message::cancel(&self.env, &self.id()));
        flat(self.client.try_cancel(&self.id(), &sig))
    }

    fn later(&self, seconds: u64) {
        self.env.ledger().set_timestamp(self.env.ledger().timestamp() + seconds);
    }
}

type Call<E> = Result<Result<(), E>, Result<Error, soroban_sdk::InvokeError>>;

/// Keeps contract errors; a host failure, such as a bad signature, panics with "host".
fn flat<E: std::fmt::Debug>(call: Call<E>) -> Result<(), Error> {
    match call {
        Ok(_) => Ok(()),
        Err(Ok(error)) => Err(error),
        Err(Err(error)) => panic!("host: {error:?}"),
    }
}

fn key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}

fn public(env: &Env, key: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &key.verifying_key().to_bytes())
}

#[test]
fn opens_once_for_one_device() {
    let w = World::new();
    w.create(&w.rules()).unwrap();
    assert!(!w.client.may_read(&w.id(), &w.reader(1)));
    w.open(1).unwrap();
    assert!(w.client.may_read(&w.id(), &w.reader(1)));
    assert_eq!(w.open(1), Ok(()), "the same device can repeat its open");
    assert_eq!(w.open(2), Err(Error::NoOpensLeft));
    assert!(!w.client.may_read(&w.id(), &w.reader(2)));
}

#[test]
fn counts_several_devices() {
    let w = World::new();
    w.create(&Pass { opens_left: 2, ..w.rules() }).unwrap();
    w.open(1).unwrap();
    w.open(1).unwrap();
    w.open(2).unwrap();
    assert_eq!(w.open(3), Err(Error::NoOpensLeft));
}

#[test]
fn stops_exactly_at_the_end_date() {
    let w = World::new();
    w.create(&Pass { opens_left: 5, ..w.rules() }).unwrap();
    w.later(DAY - 1);
    w.open(1).unwrap();
    w.later(1);
    assert_eq!(w.open(2), Err(Error::Ended));
    assert!(!w.client.may_read(&w.id(), &w.reader(1)), "the keeper stops too");
}

#[test]
fn cancel_blocks_everyone_and_cannot_be_undone() {
    let w = World::new();
    w.create(&Pass { opens_left: 5, ..w.rules() }).unwrap();
    w.open(1).unwrap();
    w.cancel().unwrap();
    assert_eq!(w.client.get(&w.id()).unwrap().opens_left, 4, "cancelling isn't counted as an open");
    assert!(!w.client.may_read(&w.id(), &w.reader(1)));
    assert_eq!(w.open(2), Err(Error::Ended));
    assert_eq!(w.cancel(), Err(Error::Ended));
    assert_eq!(w.create(&Pass { opens_left: 5, ..w.rules() }), Err(Error::AlreadyExists));
}

#[test]
fn rejects_bad_rules() {
    let w = World::new();
    let token = Address::generate(&w.env);
    let sale = |price| Terms::Sale(Sale { price, seller: Address::generate(&w.env), token: token.clone() });
    for bad in [
        Pass { ends_at: NOW, ..w.rules() },
        Pass { ends_at: NOW + MAX_LIFETIME + 1, ..w.rules() },
        Pass { opens_left: 0, ..w.rules() },
        Pass { opens_left: 1_001, ..w.rules() },
        Pass { terms: sale(0), ..w.rules() },
        Pass { terms: sale(-5), ..w.rules() },
        Pass { terms: sale(5), opens_left: 2, ..w.rules() },
    ] {
        assert_eq!(w.create(&bad), Err(Error::BadRules));
    }
}

#[test]
#[should_panic(expected = "host")]
fn relayer_cannot_change_the_rules() {
    let w = World::new();
    let build = || message::create(&w.env, &w.id(), &w.rules());
    let (a, b) = (w.sign(&w.creator, build), w.sign(&w.pass_key, build));
    let _ = flat(w.client.try_create(&w.id(), &Pass { opens_left: 9, ..w.rules() }, &a, &b));
}

#[test]
#[should_panic(expected = "host")]
fn create_needs_the_pass_itself() {
    let w = World::new();
    let build = || message::create(&w.env, &w.id(), &w.rules());
    let a = w.sign(&w.creator, build);
    let _ = flat(w.client.try_create(&w.id(), &w.rules(), &a, &a));
}

#[test]
#[should_panic(expected = "host")]
fn open_signature_is_bound_to_one_device() {
    let w = World::new();
    w.create(&w.rules()).unwrap();
    let sig = w.open_sig(&w.reader(1));
    let _ = flat(w.client.try_open(&w.id(), &w.reader(2), &sig));
}

#[test]
#[should_panic(expected = "host")]
fn receiver_cannot_cancel() {
    let w = World::new();
    w.create(&w.rules()).unwrap();
    let sig = w.sign(&w.pass_key, || message::cancel(&w.env, &w.id()));
    let _ = flat(w.client.try_cancel(&w.id(), &sig));
}

#[test]
#[should_panic(expected = "host")]
fn signatures_do_not_work_on_another_contract() {
    let w = World::new();
    let build = || message::create(&w.env, &w.id(), &w.rules());
    let (a, b) = (w.sign(&w.creator, build), w.sign(&w.pass_key, build));
    let other = PassContractClient::new(&w.env, &w.env.register(PassContract, ()));
    let _ = flat(other.try_create(&w.id(), &w.rules(), &a, &b));
}

#[test]
fn entries_outlive_their_rules() {
    let w = World::new();
    w.create(&Pass { ends_at: NOW + MAX_LIFETIME, ..w.rules() }).unwrap();
    let ttl = w.env.as_contract(&w.client.address, || w.env.storage().temporary().get_ttl(&Key::Pass(w.id())));
    assert!(u64::from(ttl) * 3 >= MAX_LIFETIME);
}

struct Shop {
    w: World,
    buyer: Address,
    seller: Address,
    token: TokenClient<'static>,
}

impl Shop {
    fn new() -> Self {
        let w = World::new();
        w.env.mock_all_auths();
        let asset = w.env.register_stellar_asset_contract_v2(Address::generate(&w.env)).address();
        let (buyer, seller) = (Address::generate(&w.env), Address::generate(&w.env));
        StellarAssetClient::new(&w.env, &asset).mint(&buyer, &100);
        let token = TokenClient::new(&w.env, &asset);
        let sale = Sale { price: 40, seller: seller.clone(), token: asset };
        w.create(&Pass { terms: Terms::Sale(sale), ..w.rules() }).unwrap();
        Shop { w, buyer, seller, token }
    }

    fn pay(&self) -> Result<(), Error> {
        let reader = self.w.reader(1);
        flat(self.w.client.try_pay(&self.w.id(), &reader, &self.buyer, &self.w.open_sig(&reader)))
    }

    fn settle(&self, half: &BytesN<32>) -> Result<(), Error> {
        flat(self.w.client.try_settle(&self.w.id(), half))
    }

    fn refund(&self) -> Result<(), Error> {
        flat(self.w.client.try_refund(&self.w.id()))
    }

    fn balances(&self) -> (i128, i128, i128) {
        let b = |a: &Address| self.token.balance(a);
        (b(&self.buyer), b(&self.seller), b(&self.w.client.address))
    }
}

#[test]
fn payment_reaches_the_seller_only_with_the_right_half() {
    let s = Shop::new();
    assert_eq!(s.w.open(1), Err(Error::NeedsPayment));
    s.pay().unwrap();
    assert_eq!(s.balances(), (60, 0, 40));
    assert_eq!(s.settle(&s.w.reader(3)), Err(Error::WrongHalf));
    assert!(!s.w.client.may_read(&s.w.id(), &s.w.reader(1)));
    s.settle(&s.w.half).unwrap();
    assert!(s.w.client.may_read(&s.w.id(), &s.w.reader(1)), "the buyer can open it again");
    assert_eq!(s.balances(), (60, 40, 0));
    assert_eq!(s.settle(&s.w.half), Err(Error::NotFound), "paid once");
    s.w.later(SETTLE_WINDOW);
    assert_eq!(s.refund(), Err(Error::NotFound), "no refund after delivery");
}

#[test]
fn buyer_gets_the_money_back_if_nothing_is_unlocked() {
    let s = Shop::new();
    s.pay().unwrap();
    s.w.later(SETTLE_WINDOW - 1);
    assert_eq!(s.refund(), Err(Error::TooEarly));
    s.w.later(1);
    assert_eq!(s.settle(&s.w.half), Err(Error::TooLate), "settle and refund never overlap");
    s.refund().unwrap();
    assert_eq!(s.balances(), (100, 0, 0));
    assert_eq!(s.refund(), Err(Error::NotFound));
}

#[test]
fn a_paid_pass_sells_once_and_survives_cancel() {
    let s = Shop::new();
    s.pay().unwrap();
    assert_eq!(s.pay(), Err(Error::NoOpensLeft));
    s.w.cancel().unwrap();
    s.settle(&s.w.half).unwrap();
    assert_eq!(s.balances(), (60, 40, 0));
}

#[test]
fn free_passes_cannot_be_paid_for() {
    let s = Shop::new();
    let w = World::new();
    w.env.mock_all_auths();
    w.create(&w.rules()).unwrap();
    let (reader, buyer) = (w.reader(1), Address::generate(&w.env));
    assert_eq!(flat(w.client.try_pay(&w.id(), &reader, &buyer, &w.open_sig(&reader))), Err(Error::NotForSale));
    drop(s);
}
