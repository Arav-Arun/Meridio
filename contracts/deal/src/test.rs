extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, Val, Vec,
};

use crate::{DealContract, DealContractClient, Error, Terms, DAY, GRACE, MAX_LASTS, MAX_REVIEW};

const NOW: u64 = 1_800_000_000;
const START: i128 = 1_000;

struct World {
    env: Env,
    deals: DealContractClient<'static>,
    client: Address,
    terms: Terms,
}

type Call<T, E> = Result<Result<T, E>, Result<Error, soroban_sdk::InvokeError>>;

/// Keeps contract errors; a missing signature panics with "host".
fn flat<T, E: std::fmt::Debug>(call: Call<T, E>) -> Result<T, Error> {
    match call {
        Ok(value) => Ok(value.unwrap()),
        Err(Ok(error)) => Err(error),
        Err(Err(error)) => panic!("host: {error:?}"),
    }
}

impl World {
    /// A deal worth 500: 100 now, then stages of 150 and 250.
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        env.mock_all_auths();
        let deals = DealContractClient::new(&env, &env.register(DealContract, ()));
        let client = Address::generate(&env);
        let token = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
        StellarAssetClient::new(&env, &token).mint(&client, &START);
        let terms = Terms {
            agreement: BytesN::from_array(&env, &[1; 32]),
            deposit: 100,
            lasts: 30 * DAY,
            maker: Address::generate(&env),
            review: 3 * DAY,
            sign_by: NOW + DAY,
            stages: vec![&env, 150, 250],
            token,
        };
        World { env, deals, client, terms }
    }

    fn signed() -> (Self, BytesN<32>) {
        let world = World::new();
        let id = world.sign(&world.terms).unwrap();
        (world, id)
    }

    fn sign(&self, terms: &Terms) -> Result<BytesN<32>, Error> {
        flat(self.deals.try_sign(terms, &self.client))
    }

    fn bytes(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    /// Delivers content `n`, locked with half `n`.
    fn deliver(&self, id: &BytesN<32>, n: u8) -> Result<(), Error> {
        let lock = self.env.crypto().sha256(&self.bytes(n).into()).to_bytes();
        flat(self.deals.try_deliver(id, &self.bytes(n), &lock))
    }

    fn release(&self, id: &BytesN<32>, n: u8) -> Result<(), Error> {
        flat(self.deals.try_release(id, &self.bytes(n)))
    }

    fn later(&self, seconds: u64) {
        self.env.ledger().set_timestamp(self.env.ledger().timestamp() + seconds);
    }

    /// Client, maker, contract.
    fn balances(&self) -> [i128; 3] {
        let token = TokenClient::new(&self.env, &self.terms.token);
        [&self.client, &self.terms.maker, &self.deals.address].map(|who| token.balance(who))
    }

    /// Accepts only this signature from now on.
    fn only(&self, who: &Address, method: &'static str, args: Vec<Val>) {
        let invoke = MockAuthInvoke { contract: &self.deals.address, fn_name: method, args, sub_invokes: &[] };
        self.env.mock_auths(&[MockAuth { address: who, invoke: &invoke }]);
    }
}

#[test]
fn signing_pays_the_deposit_and_holds_the_rest() {
    let (w, id) = World::signed();
    assert_eq!(w.balances(), [500, 100, 400]);
    assert_eq!(id, w.deals.id(&w.terms));
    let deal = w.deals.get(&id).unwrap();
    assert_eq!((deal.held, deal.paid, deal.ends_at), (400, 0, NOW + 30 * DAY));
    assert_eq!(w.sign(&w.terms), Err(Error::AlreadySigned));
}

#[test]
fn each_release_pays_for_one_stage() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    assert_eq!(w.balances(), [500, 100, 400], "delivering alone moves no money");
    w.release(&id, 5).unwrap();
    assert_eq!(w.balances(), [500, 250, 250]);
    assert_eq!(w.release(&id, 5), Err(Error::NothingDelivered));
    w.deliver(&id, 6).unwrap();
    w.release(&id, 6).unwrap();
    assert_eq!(w.balances(), [500, 500, 0]);
    assert_eq!(w.deliver(&id, 7), Err(Error::Over));
    w.later(MAX_LASTS);
    assert_eq!(flat(w.deals.try_refund(&id)), Err(Error::Over));
}

#[test]
#[should_panic(expected = "host")]
fn no_money_moves_without_the_maker() {
    let w = World::new();
    let transfer = MockAuthInvoke {
        contract: &w.terms.token,
        fn_name: "transfer",
        args: (&w.client, &w.deals.address, 500i128).into_val(&w.env),
        sub_invokes: &[],
    };
    let invoke = MockAuthInvoke {
        contract: &w.deals.address,
        fn_name: "sign",
        args: (&w.terms, &w.client).into_val(&w.env),
        sub_invokes: &[transfer],
    };
    w.env.mock_auths(&[MockAuth { address: &w.client, invoke: &invoke }]);
    let _ = w.sign(&w.terms);
}

#[test]
#[should_panic(expected = "host")]
fn no_money_moves_without_the_client() {
    let w = World::new();
    w.only(&w.terms.maker, "sign", (&w.terms,).into_val(&w.env));
    let _ = w.sign(&w.terms);
}

#[test]
#[should_panic(expected = "host")]
fn the_makers_signature_covers_every_term() {
    let w = World::new();
    w.only(&w.terms.maker, "sign", (&w.terms,).into_val(&w.env));
    let _ = w.sign(&Terms { deposit: 1, ..w.terms.clone() });
}

#[test]
fn a_client_without_the_money_signs_nothing() {
    let w = World::new();
    let result = w.deals.try_sign(&Terms { deposit: START, ..w.terms.clone() }, &w.client);
    assert!(result.is_err());
    assert_eq!(w.balances(), [START, 0, 0]);
}

#[test]
fn bad_terms_are_refused() {
    let w = World::new();
    let t = || w.terms.clone();
    let bad = [
        Terms { deposit: -1, ..t() },
        Terms { deposit: i128::MAX, ..t() },
        Terms { stages: vec![&w.env], ..t() },
        Terms { stages: vec![&w.env, 1, 0], ..t() },
        Terms { stages: vec![&w.env, i128::MAX, 1], ..t() },
        Terms { stages: Vec::from_array(&w.env, [1; 13]), ..t() },
        Terms { lasts: 0, ..t() },
        Terms { lasts: MAX_LASTS + 1, ..t() },
        Terms { review: 0, ..t() },
        Terms { review: MAX_REVIEW + 1, ..t() },
        Terms { maker: w.client.clone(), ..t() },
    ];
    for terms in bad {
        assert_eq!(w.sign(&terms), Err(Error::BadTerms), "{terms:?}");
    }
}

#[test]
fn an_offer_runs_out_and_can_be_withdrawn() {
    let w = World::new();
    w.deals.withdraw(&w.terms);
    assert_eq!(w.sign(&w.terms), Err(Error::Withdrawn));
    let other = Terms { deposit: 50, ..w.terms.clone() };
    w.later(DAY);
    assert_eq!(w.sign(&other), Err(Error::TooLate));

    let (w, _) = World::signed();
    assert_eq!(flat(w.deals.try_withdraw(&w.terms)), Err(Error::AlreadySigned));
}

#[test]
#[should_panic(expected = "host")]
fn only_the_client_can_accept_during_the_review() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    w.only(&w.terms.maker, "release", (&id, w.bytes(5)).into_val(&w.env));
    let _ = w.release(&id, 5);
}

#[test]
#[should_panic(expected = "host")]
fn accepting_one_delivery_does_not_accept_its_replacement() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    w.deliver(&id, 6).unwrap();
    w.only(&w.client, "release", (&id, w.bytes(5)).into_val(&w.env));
    let _ = w.release(&id, 6);
}

#[test]
fn the_clients_yes_names_the_delivery_and_not_the_key() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    w.only(&w.client, "release", (&id, w.bytes(5)).into_val(&w.env));
    w.release(&id, 5).unwrap();
    assert_eq!(w.balances(), [500, 250, 250]);
}

#[test]
fn the_wrong_key_is_never_paid_for() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    assert_eq!(w.release(&id, 6), Err(Error::WrongHalf));
    w.later(3 * DAY);
    assert_eq!(w.release(&id, 6), Err(Error::WrongHalf));
    assert_eq!(w.balances(), [500, 100, 400]);
}

#[test]
fn silence_after_a_delivery_pays_the_maker() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    w.later(3 * DAY);
    w.env.mock_auths(&[]);
    w.release(&id, 5).unwrap();
    assert_eq!(w.balances(), [500, 250, 250]);
}

#[test]
fn asking_for_changes_keeps_the_money_held() {
    let (w, id) = World::signed();
    let ask = |n| flat(w.deals.try_ask_changes(&id, &w.bytes(n)));
    assert_eq!(ask(5), Err(Error::NothingDelivered));
    w.deliver(&id, 5).unwrap();
    assert_eq!(ask(6), Err(Error::WrongDelivery));
    ask(5).unwrap();
    assert_eq!(w.release(&id, 5), Err(Error::NothingDelivered));
    assert_eq!(w.balances(), [500, 100, 400]);
    w.deliver(&id, 6).unwrap();
    w.later(3 * DAY);
    assert_eq!(ask(6), Err(Error::TooLate));
}

#[test]
fn the_client_gets_the_rest_back_when_time_is_up() {
    let (w, id) = World::signed();
    w.deliver(&id, 5).unwrap();
    w.release(&id, 5).unwrap();
    w.later(30 * DAY - 1);
    assert_eq!(flat(w.deals.try_refund(&id)), Err(Error::TooEarly));
    w.later(1);
    assert_eq!(w.deliver(&id, 6), Err(Error::TooLate));
    w.env.mock_auths(&[]);
    w.deals.refund(&id);
    assert_eq!(w.balances(), [750, 250, 0]);
    assert_eq!(flat(w.deals.try_refund(&id)), Err(Error::Over));
}

#[test]
fn a_last_minute_delivery_is_reviewed_before_any_refund() {
    let (w, id) = World::signed();
    w.later(30 * DAY - 1);
    w.deliver(&id, 5).unwrap();
    w.later(3 * DAY);
    assert_eq!(flat(w.deals.try_refund(&id)), Err(Error::TooEarly));
    // If its key never turns up, the money isn't stuck.
    w.later(GRACE);
    w.deals.refund(&id);
    assert_eq!(w.balances(), [900, 100, 0]);
}

#[test]
fn both_sides_can_agree_to_stop_early() {
    let (w, id) = World::signed();
    let split = |amount| flat(w.deals.try_split(&id, &amount));
    assert_eq!(split(-1), Err(Error::BadSplit));
    assert_eq!(split(401), Err(Error::BadSplit));
    split(150).unwrap();
    assert_eq!(w.balances(), [750, 250, 0]);
    assert_eq!(split(0), Err(Error::Over));
}

#[test]
#[should_panic(expected = "host")]
fn one_side_cannot_split_alone() {
    let (w, id) = World::signed();
    w.only(&w.terms.maker, "split", (&id, 400i128).into_val(&w.env));
    let _ = w.deals.try_split(&id, &400).map_err(|e| flat::<(), ()>(Err(e)));
}
