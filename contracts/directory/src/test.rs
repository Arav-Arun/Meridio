extern crate std;

use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{testutils::Address as _, vec, xdr::ToXdr, Address, Bytes, BytesN, Env, String, Symbol};

use crate::{DirectoryContract, DirectoryContractClient, Error, Profile, Way};

struct World {
    env: Env,
    directory: DirectoryContractClient<'static>,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let directory = DirectoryContractClient::new(&env, &env.register(DirectoryContract, ()));
        World { env, directory }
    }

    fn claim(&self, account: &Address, name: &str) -> Result<(), Error> {
        let keys = BytesN::from_array(&self.env, &[1; 32]);
        match self.directory.try_claim(account, &self.name(name), &keys) {
            Ok(_) => Ok(()),
            Err(error) => Err(error.unwrap()),
        }
    }

    fn name(&self, name: &str) -> String {
        String::from_str(&self.env, name)
    }
}

#[test]
fn a_name_leads_to_its_account_and_keys() {
    let w = World::new();
    let account = Address::generate(&w.env);
    assert_eq!(w.claim(&account, "rahul-7"), Ok(()));
    let profile = Profile { account: account.clone(), keys: BytesN::from_array(&w.env, &[1; 32]), name: w.name("rahul-7") };
    assert_eq!(w.directory.find(&w.name("rahul-7")), Some(profile.clone()));
    assert_eq!(w.directory.profile(&account), Some(profile));
    assert_eq!(w.directory.find(&w.name("nobody")), None);
}

#[test]
fn a_name_belongs_to_whoever_took_it_first() {
    let w = World::new();
    let [first, second] = [Address::generate(&w.env), Address::generate(&w.env)];
    assert_eq!(w.claim(&first, "priya"), Ok(()));
    assert_eq!(w.claim(&second, "priya"), Err(Error::NameTaken));
    assert_eq!(w.claim(&first, "priya2"), Err(Error::AlreadyNamed));
}

#[test]
fn look_alike_names_are_refused() {
    let w = World::new();
    let account = Address::generate(&w.env);
    for name in ["ab", "Rahul", "rahul ", "ra--hul", "-rahul", "rahul-", "rаhul", "a.b.c", "aaaaaaaaaaaaaaaaaaaaaaaaa"] {
        assert_eq!(w.claim(&account, name), Err(Error::BadName), "{name}");
    }
}

#[test]
fn keys_can_be_replaced() {
    let w = World::new();
    let account = Address::generate(&w.env);
    w.claim(&account, "meera").unwrap();
    let keys = BytesN::from_array(&w.env, &[2; 32]);
    w.directory.set_keys(&account, &keys);
    assert_eq!(w.directory.profile(&account).unwrap().keys, keys);
}

#[test]
fn nobody_can_lead_an_owner_elsewhere() {
    let w = World::new();
    let [mine, theirs] = [Address::generate(&w.env), Address::generate(&w.env)];
    let key = SigningKey::from_bytes(&[3; 32]);
    let finder = BytesN::from_array(&w.env, &key.verifying_key().to_bytes());
    let lock = Bytes::from_array(&w.env, &[4; 92]);
    let sign = |account: &Address, lock: &Bytes| {
        let (network, directory) = (w.env.ledger().network_id(), w.directory.address.clone());
        let parts = vec![&w.env, Symbol::new(&w.env, "way").to_val(), network.to_val(), directory.to_val(), account.to_val(), lock.to_val()];
        let parts: std::vec::Vec<u8> = parts.to_xdr(&w.env).iter().collect();
        BytesN::from_array(&w.env, &key.sign(&parts).to_bytes())
    };
    let proof = sign(&mine, &lock);
    assert!(w.directory.try_remember(&theirs, &finder, &lock, &proof).is_err(), "it agreed to another account");
    assert!(w.directory.try_remember(&mine, &finder, &Bytes::new(&w.env), &proof).is_err(), "another lock");
    w.directory.remember(&mine, &finder, &lock, &proof);
    assert_eq!(w.directory.try_remember(&theirs, &finder, &lock, &sign(&theirs, &lock)), Err(Ok(Error::BadWay)));
    assert_eq!(w.directory.try_forget(&theirs, &finder), Err(Ok(Error::NotFound)));
    assert_eq!(w.directory.way(&finder), Some(Way { account: mine.clone(), lock: lock.clone() }));
    w.directory.forget(&mine, &finder);
    assert_eq!(w.directory.way(&finder), None);
    assert!(w.directory.try_remember(&theirs, &finder, &lock, &proof).is_err(), "free again, but still not theirs");
    let long = Bytes::from_array(&w.env, &[0; 129]);
    assert_eq!(w.directory.try_remember(&mine, &finder, &long, &sign(&mine, &long)), Err(Ok(Error::BadWay)));
}
