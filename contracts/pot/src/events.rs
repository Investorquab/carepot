use soroban_sdk::{contractevent, Address, MuxedAddress, String, Symbol};

/// A member paid into the pot through the app (credited on chain).
/// Deposits to a member's W address appear as token transfer events instead.
#[contractevent(topics = ["contributed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Contributed {
    #[topic]
    pub from: Address,
    pub amount: i128,
    pub period: u64,
    /// It came in by itself, as a monthly payment.
    pub monthly: bool,
}

/// A member set a monthly payment, or stopped it (`months` 0).
#[contractevent(topics = ["monthly"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MonthlySet {
    #[topic]
    pub by: Address,
    pub amount: i128,
    pub months: u32,
}

/// Money left the pot.
#[contractevent(topics = ["paid"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Paid {
    #[topic]
    pub bill_id: u64,
    #[topic]
    pub requester: Address,
    pub to: MuxedAddress,
    pub amount: i128,
    pub category: Symbol,
    pub approved: bool,
}

/// A bill is waiting for the family.
#[contractevent(topics = ["held"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Held {
    #[topic]
    pub bill_id: u64,
    #[topic]
    pub requester: Address,
    pub to: MuxedAddress,
    pub amount: i128,
    pub category: Symbol,
    pub reason: u32,
}

#[contractevent(topics = ["approved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approved {
    #[topic]
    pub bill_id: u64,
    #[topic]
    pub by: Address,
    pub approvals: u32,
}

#[contractevent(topics = ["declined"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Declined {
    #[topic]
    pub bill_id: u64,
    #[topic]
    pub by: Address,
}

#[contractevent(topics = ["cancelled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cancelled {
    #[topic]
    pub bill_id: u64,
    #[topic]
    pub by: Address,
}

/// Care given in kind, logged by the person who gave it.
#[contractevent(topics = ["care"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CareLogged {
    #[topic]
    pub by: Address,
    pub kind: Symbol,
    pub minutes: u32,
    pub note: String,
    pub period: u64,
}

/// A sibling set (or, with `key` None, cleared) their recovery helper key.
#[contractevent(topics = ["helper"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HelperSet {
    #[topic]
    pub by: Address,
    pub key: Option<Address>,
}

/// Someone asked the family to change a rule.
#[contractevent(topics = ["proposed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposed {
    #[topic]
    pub id: u64,
    #[topic]
    pub by: Address,
    pub kind: Symbol,
}

#[contractevent(topics = ["voted"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Voted {
    #[topic]
    pub id: u64,
    #[topic]
    pub by: Address,
    pub yes: bool,
}

/// A vote finished: `passed` true means the change is now in force.
#[contractevent(topics = ["decided"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Decided {
    #[topic]
    pub id: u64,
    pub kind: Symbol,
    pub passed: bool,
}

/// An emergency nobody answered in time paid itself (also reported as paid).
#[contractevent(topics = ["released"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Released {
    #[topic]
    pub bill_id: u64,
    pub by: Address,
}
