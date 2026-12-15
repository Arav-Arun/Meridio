extern crate std;

use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, String};

use crate::{DirectoryContract, DirectoryContractClient, Error, Profile};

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
