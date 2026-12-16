use soroban_sdk::{contracterror, contracttype, Address, BytesN, Vec};

/// A folder's id, chosen at random by the browser that creates it.
pub type Id = BytesN<32>;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd)]
#[repr(u32)]
pub enum Role {
    None = 0,
    Viewer = 1,
    Editor = 2,
    Manager = 3,
    Owner = 4,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Home {
    /// A folder of its own: who owns it, and the IPFS address of the owner's sealed copy of its key half.
    Top(Address, BytesN<32>),
    /// Inside another folder, whose owner owns this one too.
    Inside(Id),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Folder {
    pub home: Home,
    /// Whether people who can open the folder above can open this one.
    pub follows: bool,
    /// SHA-256 of the folder's current document, which is also the document's IPFS address.
    pub content: BytesN<32>,
    /// Names the key that this document is locked with. All zeros for a folder's first document.
    pub lock: BytesN<32>,
    pub version: u32,
    /// Grows whenever access shrinks, which changes the folder's key.
    pub turn: u32,
    /// How many entries its history has, and one fingerprint for all of them.
    pub entries: u32,
    pub history: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Grant {
    pub role: Role,
    pub from: u64,
    pub until: Option<u64>,
    /// The IPFS address of the folder's key half, sealed for this person or team.
    pub note: BytesN<32>,
}

/// Lets in anyone who meets a condition, without being named.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Rule {
    Closed,
    /// Anyone holding at least this much of a token.
    Holds(Address, i128),
    /// Anyone another contract says yes to, through `allows(folder, who) -> bool`.
    Asks(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub token: Address,
    pub price: i128,
    /// How long a purchase lasts. 0 means it never ends.
    pub days: u32,
    pub payees: Vec<Payee>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Payee {
    pub to: Address,
    /// Hundredths of a percent.
    pub share: u32,
}

/// A signature made with ML-DSA-44, which a quantum computer isn't expected to break.
#[contracttype]
#[derive(Clone)]
pub struct Approval {
    pub key: BytesN<1312>,
    pub signature: BytesN<2420>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Created(Home, bool, BytesN<32>),
    Changed(u32, BytesN<32>),
    Shared(Address, Grant),
    SharedWithTeam(Id, Grant),
    Removed(Vec<Address>, Vec<Id>),
    /// Everyone was removed and every rule and offer ended.
    Locked,
    RuleSet(Rule),
    OfferSet(Offer),
    OfferEnded,
    Bought(i128, Option<u64>),
    OwnershipOffered(Address, BytesN<32>),
    OwnershipTaken,
    Guarded(BytesN<32>),
    Unguarded,
    /// Put inside another folder.
    Moved(Id),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub at: u64,
    pub by: Address,
    pub action: Action,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Access {
    pub role: Role,
    pub until: Option<u64>,
}

/// Everything a person's browser or the keeper needs to know about a folder.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct View {
    pub folder: Folder,
    pub owner: Address,
    pub access: Access,
    /// Names the key that the folder's next document must be locked with.
    pub key: BytesN<32>,
    pub guard: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Sharing {
    pub people: soroban_sdk::Map<Address, Grant>,
    pub teams: soroban_sdk::Map<Id, Grant>,
    pub rule: Rule,
    /// Holds one offer or none.
    pub offer: Vec<Offer>,
    pub next_owner: Option<Address>,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    /// This folder id is already used.
    Exists = 2,
    NotAllowed = 3,
    /// Somebody changed the folder first.
    Stale = 4,
    TooDeep = 5,
    TooMany = 6,
    /// The dates don't make sense, or the role can't be given away.
    BadGrant = 7,
    BadOffer = 8,
    NotForSale = 9,
    /// The price or the days changed since the buyer saw them.
    OfferChanged = 10,
    /// This folder needs its guard key's approval.
    NeedsApproval = 11,
    /// This folder has a guard, and the team doesn't have the same one.
    UnguardedTeam = 12,
}
