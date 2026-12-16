extern crate std;

use ml_dsa::{ExpandedSigningKey, MlDsa44};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::ToXdr,
    Address, BytesN, Env, IntoVal, TryFromVal, Vec,
};

use crate::{history::fold, *};

const NOW: u64 = 1_800_000_000;

struct World {
    env: Env,
    drive: DriveContractClient<'static>,
    owner: Address,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);
        let drive = DriveContractClient::new(&env, &env.register(DriveContract, ()));
        let owner = Address::generate(&env);
        World { env, drive, owner }
    }

    fn someone(&self) -> Address {
        Address::generate(&self.env)
    }

    fn hash(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    /// A folder of the owner's own.
    fn top(&self, n: u8) -> Id {
        self.drive.create(&self.owner, &self.hash(n), &Home::Top(self.owner.clone(), self.hash(0)), &false, &self.hash(n));
        self.hash(n)
    }

    fn inside(&self, above: &Id, n: u8, follows: bool) -> Id {
        self.drive.create(&self.owner, &self.hash(n), &Home::Inside(above.clone()), &follows, &self.hash(n));
        self.hash(n)
    }

    fn grant(&self, role: Role, until: Option<u64>) -> Grant {
        Grant { role, from: 0, until, note: self.hash(9) }
    }

    fn share(&self, id: &Id, who: &Address, role: Role, until: Option<u64>) {
        self.drive.share(&self.owner, id, who, &self.grant(role, until), &None);
    }

    fn revoke(&self, id: &Id, who: &Address) {
        self.drive.revoke(&self.owner, id, &vec![&self.env, who.clone()], &vec![&self.env]);
    }

    fn role(&self, id: &Id, who: &Address) -> Role {
        self.drive.view(id, who).access.role
    }

    fn key(&self, id: &Id) -> BytesN<32> {
        self.drive.view(id, &self.owner).key
    }

    fn token(&self, holder: &Address, amount: i128) -> TokenClient<'static> {
        let token = self.env.register_stellar_asset_contract_v2(self.someone()).address();
        StellarAssetClient::new(&self.env, &token).mint(holder, &amount);
        TokenClient::new(&self.env, &token)
    }
}

/// The contract's own error from a call that should fail.
macro_rules! refused {
    ($call:expr) => {
        $call.unwrap_err().unwrap()
    };
}

#[test]
fn only_named_people_get_in() {
    let w = World::new();
    let id = w.top(1);
    let [friend, stranger] = [w.someone(), w.someone()];
    w.share(&id, &friend, Role::Viewer, None);
    assert_eq!(w.role(&id, &w.owner), Role::Owner);
    assert_eq!(w.role(&id, &friend), Role::Viewer);
    assert_eq!(w.role(&id, &stranger), Role::None);
    assert_eq!(refused!(w.drive.try_commit(&friend, &id, &1, &w.hash(2))), Error::NotAllowed);
}

#[test]
fn two_people_cannot_overwrite_each_other() {
    let w = World::new();
    let id = w.top(1);
    let editor = w.someone();
    w.share(&id, &editor, Role::Editor, None);
    w.drive.commit(&editor, &id, &1, &w.hash(2));
    assert_eq!(refused!(w.drive.try_commit(&w.owner, &id, &1, &w.hash(3))), Error::Stale);
    w.drive.commit(&w.owner, &id, &2, &w.hash(3));
    let folder = w.drive.view(&id, &w.owner).folder;
    assert_eq!((folder.version, folder.content), (3, w.hash(3)));
}

#[test]
fn access_starts_and_ends_on_time() {
    let w = World::new();
    let id = w.top(1);
    let friend = w.someone();
    let grant = Grant { from: NOW + 10, ..w.grant(Role::Editor, Some(NOW + 20)) };
    w.drive.share(&w.owner, &id, &friend, &grant, &None);
    for (time, role) in [(0, Role::None), (9, Role::None), (10, Role::Editor), (19, Role::Editor), (20, Role::None)] {
        w.env.ledger().set_timestamp(NOW + time);
        assert_eq!(w.role(&id, &friend), role, "after {time} s");
    }
}

#[test]
fn the_key_changes_whenever_access_shrinks() {
    let w = World::new();
    let id = w.top(1);
    let [brief, lasting] = [w.someone(), w.someone()];
    w.share(&id, &brief, Role::Viewer, Some(NOW + 10));
    w.share(&id, &lasting, Role::Viewer, None);
    let start = w.key(&id);
    w.env.ledger().set_timestamp(NOW + 9);
    assert_eq!(w.key(&id), start);
    // Nobody sends anything here. Time alone changes the key.
    w.env.ledger().set_timestamp(NOW + 10);
    let after_end = w.key(&id);
    assert_ne!(after_end, start);
    w.revoke(&id, &lasting);
    let after_revoke = w.key(&id);
    assert!(after_revoke != after_end && after_revoke != start);
    // Clearing the ended grant must not bring the first key back.
    w.revoke(&id, &brief);
    assert!(![start, after_end, after_revoke].contains(&w.key(&id)));
}

#[test]
fn shortening_access_changes_the_key() {
    let w = World::new();
    let id = w.top(1);
    let friend = w.someone();
    w.share(&id, &friend, Role::Viewer, None);
    let before = w.key(&id);
    w.share(&id, &friend, Role::Viewer, Some(NOW + 5));
    assert_ne!(w.key(&id), before);
}

#[test]
fn folders_inside_take_people_from_above() {
    let w = World::new();
    let top = w.top(1);
    let open = w.inside(&top, 2, true);
    let closed = w.inside(&top, 3, false);
    let deep = w.inside(&open, 4, true);
    let friend = w.someone();
    w.share(&top, &friend, Role::Editor, None);
    assert_eq!(w.role(&deep, &friend), Role::Editor);
    assert_eq!(w.role(&closed, &friend), Role::None);
    assert_eq!(w.role(&closed, &w.owner), Role::Owner);
    let [deep_key, closed_key] = [w.key(&deep), w.key(&closed)];
    w.revoke(&top, &friend);
    assert_eq!(w.role(&deep, &friend), Role::None);
    assert_ne!(w.key(&deep), deep_key);
    assert_eq!(w.key(&closed), closed_key);
}

#[test]
fn editors_can_add_folders_that_the_owner_owns() {
    let w = World::new();
    let top = w.top(1);
    let [editor, viewer] = [w.someone(), w.someone()];
    w.share(&top, &editor, Role::Editor, None);
    w.share(&top, &viewer, Role::Viewer, None);
    let home = Home::Inside(top);
    w.drive.create(&editor, &w.hash(2), &home, &true, &w.hash(2));
    assert_eq!(w.drive.view(&w.hash(2), &editor).owner, w.owner);
    assert_eq!(refused!(w.drive.try_create(&viewer, &w.hash(3), &home, &true, &w.hash(3))), Error::NotAllowed);
    // A folder that hides from others can't be made by somebody who isn't the owner.
    assert_eq!(refused!(w.drive.try_create(&editor, &w.hash(3), &home, &false, &w.hash(3))), Error::NotAllowed);
    assert_eq!(refused!(w.drive.try_create(&w.owner, &w.hash(2), &home, &true, &w.hash(3))), Error::Exists);
    let theirs = Home::Top(w.owner.clone(), w.hash(0));
    assert_eq!(refused!(w.drive.try_create(&viewer, &w.hash(5), &theirs, &false, &w.hash(5))), Error::NotAllowed);
}

#[test]
fn folders_go_six_deep() {
    let w = World::new();
    let mut above = w.top(1);
    for n in 2..=6 {
        above = w.inside(&above, n, true);
    }
    let home = Home::Inside(above.clone());
    assert_eq!(refused!(w.drive.try_create(&w.owner, &w.hash(7), &home, &true, &w.hash(7))), Error::TooDeep);
    assert_eq!(w.role(&above, &w.owner), Role::Owner);
}

#[test]
fn managers_cannot_outrank_the_owner() {
    let w = World::new();
    let id = w.top(1);
    let [manager, other, friend] = [w.someone(), w.someone(), w.someone()];
    w.share(&id, &manager, Role::Manager, None);
    w.share(&id, &other, Role::Manager, None);
    let share = |role| w.drive.try_share(&manager, &id, &friend, &w.grant(role, None), &None);
    assert_eq!(share(Role::Editor), Ok(Ok(())));
    assert_eq!(refused!(share(Role::Manager)), Error::NotAllowed);
    assert_eq!(refused!(share(Role::Owner)), Error::NotAllowed);
    let nobody = vec![&w.env];
    let revoke = |who: &Address| w.drive.try_revoke(&manager, &id, &vec![&w.env, who.clone()], &nobody);
    assert_eq!(refused!(revoke(&other)), Error::NotAllowed);
    assert_eq!(revoke(&friend), Ok(Ok(())));
    assert_eq!(refused!(w.drive.try_share(&manager, &id, &other, &w.grant(Role::Viewer, None), &None)), Error::NotAllowed);
    assert_eq!(refused!(w.drive.try_lock(&manager, &id)), Error::NotAllowed);
}

#[test]
fn people_can_leave() {
    let w = World::new();
    let id = w.top(1);
    let [friend, other] = [w.someone(), w.someone()];
    w.share(&id, &friend, Role::Viewer, None);
    w.share(&id, &other, Role::Viewer, None);
    let nobody = vec![&w.env];
    assert_eq!(refused!(w.drive.try_revoke(&friend, &id, &vec![&w.env, other.clone()], &nobody)), Error::NotAllowed);
    w.drive.revoke(&friend, &id, &vec![&w.env, friend.clone()], &nobody);
    assert_eq!(w.role(&id, &friend), Role::None);
    assert_eq!(w.role(&id, &other), Role::Viewer);
}

#[test]
fn bad_dates_are_refused() {
    let w = World::new();
    let id = w.top(1);
    let friend = w.someone();
    for (from, until) in [(0, Some(NOW)), (NOW + 10, Some(NOW + 10)), (NOW + 10, Some(NOW + 5))] {
        let grant = Grant { from, ..w.grant(Role::Viewer, until) };
        assert_eq!(refused!(w.drive.try_share(&w.owner, &id, &friend, &grant, &None)), Error::BadGrant);
    }
    let nothing = w.grant(Role::None, None);
    assert_eq!(refused!(w.drive.try_share(&w.owner, &id, &friend, &nothing, &None)), Error::BadGrant);
}

#[test]
fn a_team_gets_in_together() {
    let w = World::new();
    let [folder, team] = [w.top(1), w.top(2)];
    let [member, late] = [w.someone(), w.someone()];
    w.share(&team, &member, Role::Viewer, None);
    w.drive.share_team(&w.owner, &folder, &team, &w.grant(Role::Editor, Some(NOW + 100)), &None);
    assert_eq!(w.role(&folder, &member), Role::Editor);
    assert_eq!(w.role(&folder, &late), Role::None);
    w.share(&team, &late, Role::Viewer, Some(NOW + 50));
    assert_eq!(w.role(&folder, &late), Role::Editor);

    let before = w.key(&folder);
    w.env.ledger().set_timestamp(NOW + 50);
    assert_eq!(w.role(&folder, &late), Role::None);
    let after_late = w.key(&folder);
    assert_ne!(after_late, before);
    w.revoke(&team, &member);
    assert_eq!(w.role(&folder, &member), Role::None);
    assert_ne!(w.key(&folder), after_late);
}

#[test]
fn locking_removes_everyone_at_once() {
    let w = World::new();
    let [folder, team] = [w.top(1), w.top(2)];
    let [friend, member] = [w.someone(), w.someone()];
    w.share(&team, &member, Role::Viewer, None);
    w.share(&folder, &friend, Role::Manager, None);
    w.drive.share_team(&w.owner, &folder, &team, &w.grant(Role::Viewer, None), &None);
    let before = w.key(&folder);
    w.drive.lock(&w.owner, &folder);
    assert_eq!([w.role(&folder, &friend), w.role(&folder, &member)], [Role::None, Role::None]);
    assert_ne!(w.key(&folder), before);
}

#[contract]
struct OpenPolicy;

#[contractimpl]
impl Policy for OpenPolicy {
    fn allows(env: Env, _folder: BytesN<32>, who: Address) -> bool {
        env.storage().instance().get(&symbol_short!("guest")) == Some(who)
    }
}

#[test]
fn rules_let_people_look_but_not_touch() {
    let w = World::new();
    let id = w.top(1);
    let [holder, guest, stranger] = [w.someone(), w.someone(), w.someone()];
    let token = w.token(&holder, 10);
    w.drive.set_rule(&w.owner, &id, &Rule::Holds(token.address.clone(), 10), &None);
    assert_eq!(w.role(&id, &holder), Role::Viewer);
    assert_eq!(refused!(w.drive.try_commit(&holder, &id, &1, &w.hash(2))), Error::NotAllowed);
    token.transfer(&holder, &stranger, &1);
    assert_eq!(w.role(&id, &holder), Role::None);
    let today = w.key(&id);
    w.env.ledger().set_timestamp(NOW + DAY);
    assert_ne!(w.key(&id), today);

    let policy = w.env.register(OpenPolicy, ());
    w.env.as_contract(&policy, || w.env.storage().instance().set(&symbol_short!("guest"), &guest));
    w.drive.set_rule(&w.owner, &id, &Rule::Asks(policy), &None);
    assert_eq!([w.role(&id, &guest), w.role(&id, &stranger)], [Role::Viewer, Role::None]);
    // A contract that can't answer lets nobody in, and doesn't break the folder.
    w.drive.set_rule(&w.owner, &id, &Rule::Asks(w.someone()), &None);
    assert_eq!([w.role(&id, &guest), w.role(&id, &w.owner)], [Role::None, Role::Owner]);
}

#[test]
fn buying_pays_everyone_exactly() {
    let w = World::new();
    let id = w.top(1);
    let [buyer, author, editor] = [w.someone(), w.someone(), w.someone()];
    let token = w.token(&buyer, 1000);
    let payee = |to: &Address, share| Payee { to: to.clone(), share };
    let offer = |price, shares: [u32; 2]| Offer {
        token: token.address.clone(),
        price,
        days: 30,
        payees: vec![&w.env, payee(&author, shares[0]), payee(&editor, shares[1])],
    };
    for bad in [offer(0, [5000, 5000]), offer(10, [5000, 4999]), offer(10, [u32::MAX, 2])] {
        assert_eq!(refused!(w.drive.try_sell(&w.owner, &id, &bad, &None)), Error::BadOffer);
    }
    assert_eq!(refused!(w.drive.try_buy(&buyer, &id, &101, &30)), Error::NotForSale);
    w.drive.sell(&w.owner, &id, &offer(101, [3333, 6667]), &None);
    assert_eq!(refused!(w.drive.try_buy(&buyer, &id, &100, &30)), Error::OfferChanged);
    assert_eq!(refused!(w.drive.try_buy(&buyer, &id, &101, &0)), Error::OfferChanged);
    let before = w.key(&id);
    w.drive.buy(&buyer, &id, &101, &30);
    assert_eq!([token.balance(&buyer), token.balance(&author), token.balance(&editor)], [899, 33, 68]);
    assert_eq!(w.drive.view(&id, &buyer).access, Access { role: Role::Viewer, until: Some(NOW + 30 * DAY) });
    // Being invited for a shorter time doesn't hide what was paid for.
    w.share(&id, &buyer, Role::Viewer, Some(NOW + DAY));
    assert_eq!(w.drive.view(&id, &buyer).access.until, Some(NOW + 30 * DAY));

    // Paying again adds to the time left, and ending the sale or locking the folder takes nothing away.
    w.drive.buy(&buyer, &id, &101, &30);
    w.drive.stop_selling(&w.owner, &id);
    w.drive.lock(&w.owner, &id);
    assert_eq!(w.drive.view(&id, &buyer).access.until, Some(NOW + 60 * DAY));
    let during = w.key(&id);
    w.env.ledger().set_timestamp(NOW + 60 * DAY);
    assert_eq!(w.role(&id, &buyer), Role::None);
    assert!(![before, during].contains(&w.key(&id)));
}

#[test]
fn a_signed_payment_is_enough_to_buy_over_x402() {
    let w = World::new();
    let id = w.top(1);
    let [buyer, stranger] = [w.someone(), w.someone()];
    let token = w.token(&buyer, 100);
    let payees = vec![&w.env, Payee { to: w.owner.clone(), share: 10_000 }];
    w.drive.sell(&w.owner, &id, &Offer { token: token.address.clone(), price: 10, days: 7, payees }, &None);
    let pay = |to: &Address, amount: i128| {
        w.env.mock_auths(&[MockAuth {
            address: &buyer,
            invoke: &MockAuthInvoke { contract: &token.address, fn_name: "transfer", args: (&buyer, to, amount).into_val(&w.env), sub_invokes: &[] },
        }]);
    };

    // Paying somebody else, paying less, or someone else's signature buys nothing.
    for (to, amount) in [(&stranger, 10), (&w.owner, 9)] {
        pay(to, amount);
        assert!(w.drive.try_buy_x402(&buyer, &id, &10, &7).is_err());
    }
    pay(&w.owner, 10);
    assert!(w.drive.try_buy_x402(&stranger, &id, &10, &7).is_err());
    assert_eq!(refused!(w.drive.try_buy_x402(&buyer, &id, &10, &30)), Error::OfferChanged);
    assert_eq!(refused!(w.drive.try_buy_x402(&w.drive.address, &id, &10, &7)), Error::NotAllowed);
    assert_eq!((token.balance(&buyer), w.role(&id, &buyer)), (100, Role::None));

    pay(&w.owner, 10);
    w.drive.buy_x402(&buyer, &id, &10, &7);
    assert_eq!((token.balance(&buyer), token.balance(&w.owner)), (90, 10));
    assert_eq!(w.drive.view(&id, &buyer).access, Access { role: Role::Viewer, until: Some(NOW + 7 * DAY) });
    // The payment alone doesn't stand in for the buyer's signature anywhere else.
    pay(&w.owner, 10);
    assert!(w.drive.try_buy(&buyer, &id, &10, &7).is_err());
}

#[test]
fn someone_without_the_money_gets_nothing() {
    let w = World::new();
    let id = w.top(1);
    let buyer = w.someone();
    let token = w.token(&buyer, 5);
    let payees = vec![&w.env, Payee { to: w.owner.clone(), share: 10_000 }];
    w.drive.sell(&w.owner, &id, &Offer { token: token.address.clone(), price: 6, days: 0, payees }, &None);
    assert!(w.drive.try_buy(&buyer, &id, &6, &0).is_err());
    assert_eq!((w.role(&id, &buyer), token.balance(&buyer)), (Role::None, 5));
}

#[test]
fn ownership_moves_only_when_accepted() {
    let w = World::new();
    let top = w.top(1);
    let id = w.inside(&top, 2, true);
    let [next, friend, thief] = [w.someone(), w.someone(), w.someone()];
    w.share(&id, &friend, Role::Viewer, None);
    w.drive.offer_ownership(&w.owner, &id, &next, &w.hash(7), &None);
    assert_eq!(w.drive.sharing(&id).next_owner, Some(next.clone()));
    assert_eq!(w.role(&id, &next), Role::None);
    assert_eq!(refused!(w.drive.try_accept_ownership(&thief, &id)), Error::NotAllowed);
    let before = w.key(&id);
    w.drive.accept_ownership(&next, &id);
    let view = w.drive.view(&id, &next);
    assert_eq!((view.owner, view.folder.home), (next.clone(), Home::Top(next.clone(), w.hash(7))));
    assert_ne!(view.key, before);
    assert_eq!([w.role(&id, &w.owner), w.role(&id, &friend)], [Role::None, Role::Viewer]);
    assert_eq!(refused!(w.drive.try_accept_ownership(&next, &id)), Error::NotFound);
}

#[test]
fn guarded_folders_need_a_second_signature() {
    let w = World::new();
    let top = w.top(1);
    let id = w.inside(&top, 2, true);
    let friend = w.someone();
    let keys = ExpandedSigningKey::<MlDsa44>::from_seed(&[3; 32].into());
    let public: [u8; 1312] = keys.verifying_key().encode().into();
    let public = BytesN::from_array(&w.env, &public);
    let fingerprint: BytesN<32> = w.env.crypto().sha256(&public.clone().into()).into();
    w.drive.guard(&w.owner, &top, &Some(fingerprint.clone()), &None);

    let approve = |id: &Id, action: Action| {
        let history = w.drive.view(id, &w.owner).folder.history;
        let message = fold(&w.env, &history, action.to_xdr(&w.env)).to_array();
        let signature = keys.sign_deterministic(&message, b"meridio").unwrap();
        Approval { key: public.clone(), signature: BytesN::from_array(&w.env, &signature.encode().into()) }
    };
    let grant = w.grant(Role::Viewer, None);
    let share = |approval| w.drive.try_share(&w.owner, &id, &friend, &grant, &approval);
    assert_eq!(refused!(share(None)), Error::NeedsApproval);
    let for_someone_else = approve(&id, Action::Shared(w.someone(), grant.clone()));
    assert!(share(Some(for_someone_else)).is_err());
    let approval = approve(&id, Action::Shared(friend.clone(), grant.clone()));
    assert_eq!(share(Some(approval.clone())), Ok(Ok(())));
    // Each signature works once. Removing people never needs one.
    assert!(share(Some(approval)).is_err());
    w.revoke(&id, &friend);
    assert_eq!(refused!(w.drive.try_guard(&w.owner, &top, &None, &None)), Error::NeedsApproval);
    w.drive.guard(&w.owner, &top, &None, &Some(approve(&top, Action::Unguarded)));
    assert_eq!(share(None), Ok(Ok(())));
}

#[test]
fn the_history_can_be_replayed() {
    let w = World::new();
    let mut entries: Vec<(u32, Entry)> = Vec::new(&w.env);
    let mut collect = || {
        for event in w.env.events().all().filter_by_contract(&w.drive.address).events() {
            let soroban_sdk::xdr::ContractEventBody::V0(body) = &event.body;
            let data = soroban_sdk::Map::<soroban_sdk::Symbol, soroban_sdk::Val>::try_from_val(&w.env, &body.data).unwrap();
            let read = |name: &str| data.get(soroban_sdk::Symbol::new(&w.env, name)).unwrap();
            let number = u32::try_from_val(&w.env, &read("number")).unwrap();
            entries.push_back((number, Entry::try_from_val(&w.env, &read("entry")).unwrap()));
        }
    };
    let id = w.top(1);
    collect();
    w.drive.commit(&w.owner, &id, &1, &w.hash(2));
    collect();
    let friend = w.someone();
    w.share(&id, &friend, Role::Viewer, None);
    collect();
    w.revoke(&id, &friend);
    collect();

    let folder = w.drive.view(&id, &w.owner).folder;
    let replay = |entries: &Vec<(u32, Entry)>| {
        entries.iter().fold(w.hash(0), |history, (_, entry)| fold(&w.env, &history, entry.to_xdr(&w.env)))
    };
    assert_eq!((folder.entries, entries.len()), (4, 4));
    assert_eq!(entries.iter().map(|(number, _)| number).collect::<std::vec::Vec<_>>(), [1, 2, 3, 4]);
    assert_eq!(replay(&entries), folder.history);
    entries.remove(2);
    assert_ne!(replay(&entries), folder.history);
}

#[test]
fn nobody_can_act_for_somebody_else() {
    let w = World::new();
    let id = w.top(1);
    w.env.set_auths(&[]);
    assert!(w.drive.try_commit(&w.owner, &id, &1, &w.hash(2)).is_err());
    assert!(w.drive.try_share(&w.owner, &id, &w.someone(), &w.grant(Role::Viewer, None), &None).is_err());
    assert!(w.drive.try_lock(&w.owner, &id).is_err());
    assert!(w.drive.try_buy(&w.owner, &id, &1, &0).is_err());
}

#[test]
fn moving_a_folder_leaves_the_old_people_behind() {
    let w = World::new();
    let [open, private] = [w.top(1), w.top(2)];
    let letter = w.inside(&open, 3, true);
    let [neighbour, guest] = [w.someone(), w.someone()];
    w.share(&open, &neighbour, Role::Viewer, None);
    w.share(&letter, &guest, Role::Viewer, None);
    let before = w.key(&letter);
    assert_eq!(w.role(&letter, &neighbour), Role::Viewer);

    w.drive.relocate(&w.owner, &letter, &private, &None);
    assert_eq!(w.role(&letter, &neighbour), Role::None);
    assert_eq!(w.role(&letter, &guest), Role::Viewer);
    assert_ne!(w.key(&letter), before);
    // Whoever can open the new place can open it there.
    w.share(&private, &neighbour, Role::Editor, None);
    assert_eq!(w.role(&letter, &neighbour), Role::Editor);
}

#[test]
fn folders_only_move_where_they_fit() {
    let w = World::new();
    let [a, theirs] = [w.top(1), w.hash(50)];
    let b = w.inside(&a, 2, true);
    let c = w.inside(&b, 3, true);
    let other = w.someone();
    w.drive.create(&other, &theirs, &Home::Top(other.clone(), w.hash(0)), &false, &w.hash(50));
    w.drive.share(&other, &theirs, &w.owner, &w.grant(Role::Manager, None), &None);
    for (folder, to) in [(&a, &a), (&a, &c), (&b, &theirs)] {
        assert_eq!(refused!(w.drive.try_relocate(&w.owner, folder, to, &None)), Error::NotAllowed);
    }
    w.share(&a, &other, Role::Manager, None);
    assert_eq!(refused!(w.drive.try_relocate(&other, &b, &theirs, &None)), Error::NotAllowed);
    let deepest = (4..7).fold(c, |above, n| w.inside(&above, n, true));
    let loose = w.top(20);
    assert_eq!(refused!(w.drive.try_relocate(&w.owner, &loose, &deepest, &None)), Error::TooDeep);
}

#[test]
fn a_new_owner_is_free_of_what_the_old_one_set_up_inside() {
    let w = World::new();
    let parent = w.top(1);
    let shop = w.inside(&parent, 2, true);
    let [next, buyer, waiting] = [w.someone(), w.someone(), w.someone()];
    let token = w.token(&buyer, 100);
    let offer = |to: &Address| Offer { token: token.address.clone(), price: 10, days: 0, payees: vec![&w.env, Payee { to: to.clone(), share: 10_000 }] };
    w.drive.sell(&w.owner, &shop, &offer(&w.owner), &None);
    w.drive.offer_ownership(&w.owner, &shop, &waiting, &w.hash(8), &None);
    w.drive.guard(&w.owner, &shop, &Some(w.hash(7)), &None);
    w.drive.offer_ownership(&w.owner, &parent, &next, &w.hash(8), &None);
    w.drive.accept_ownership(&next, &parent);

    assert_eq!(refused!(w.drive.try_buy(&buyer, &shop, &10, &0)), Error::NotForSale);
    assert_eq!(refused!(w.drive.try_accept_ownership(&waiting, &shop)), Error::NotFound);
    let sharing = w.drive.sharing(&shop);
    assert!(sharing.offer.is_empty() && sharing.next_owner.is_none());
    assert_eq!(w.drive.view(&shop, &next).guard, None);
    // The new owner can sell it, and is the one who gets paid.
    w.drive.sell(&next, &shop, &offer(&next), &None);
    w.drive.buy(&buyer, &shop, &10, &0);
    assert_eq!((token.balance(&w.owner), token.balance(&next)), (0, 10));
}

#[test]
fn the_contract_stays_for_as_long_as_it_is_used() {
    use soroban_sdk::testutils::storage::Instance;
    let w = World::new();
    w.top(1);
    let days = w.env.as_contract(&w.drive.address, || w.env.storage().instance().get_ttl()) / (24 * 60 * 60 / 5);
    assert!(days >= 29, "{days} days");
}

#[test]
fn a_folder_can_start_with_its_first_guest() {
    let w = World::new();
    let parent = w.top(1);
    let [guest, editor] = [w.someone(), w.someone()];
    let home = Home::Inside(parent.clone());
    let make = |by: &Address, n: u8| w.drive.try_create_shared(by, &w.hash(n), &home, &true, &w.hash(n), &guest, &w.grant(Role::Viewer, None));
    assert_eq!(make(&w.owner, 2), Ok(Ok(())));
    let seen = w.drive.view(&w.hash(2), &guest);
    assert_eq!((seen.access.role, seen.folder.entries), (Role::Viewer, 2));
    assert_eq!(w.role(&parent, &guest), Role::None);
    // Editors may add folders, but not let anyone in.
    w.share(&parent, &editor, Role::Editor, None);
    assert_eq!(refused!(make(&editor, 3)), Error::NotAllowed);
    // Where a second signature is needed, this shortcut can't be used, and nothing is left behind.
    w.drive.guard(&w.owner, &parent, &Some(w.hash(7)), &None);
    assert_eq!(refused!(make(&w.owner, 4)), Error::NeedsApproval);
    assert_eq!(refused!(w.drive.try_view(&w.hash(4), &w.owner)), Error::NotFound);
}
