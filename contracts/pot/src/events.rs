use soroban_sdk::{contractevent, Address, Symbol};

/// A member paid into the pot through the app (credited on chain).
/// Deposits to a member's W address appear as token transfer events instead.
#[contractevent(topics = ["contributed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Contributed {
    #[topic]
    pub from: Address,
    pub amount: i128,
    pub period: u64,
}

/// Money left the pot.
#[contractevent(topics = ["paid"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Paid {
    #[topic]
    pub bill_id: u64,
    #[topic]
    pub requester: Address,
    pub to: Address,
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
    pub to: Address,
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
