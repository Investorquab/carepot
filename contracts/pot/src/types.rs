use soroban_sdk::{contracttype, Address, BytesN, String, Symbol, Vec};

/// What a family member does in the pot.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Role {
    /// Pays into the pot and approves held bills. Usually abroad.
    Sibling = 0,
    /// The parent the pot is for. Spends within limits.
    Parent = 1,
    /// A sibling at home who pays day-to-day bills. Spends within limits,
    /// cannot approve their own bills, and approves others' like a sibling.
    Carer = 2,
}

/// Fixed when the pot is created.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub name: String,
    /// Length of a "day" for daily limits, in seconds (86400 in a real pot).
    pub day_secs: u64,
    /// Length of a "month" for monthly limits and shares, in seconds.
    /// The demo pot uses a short period, labelled as demo months in the app.
    pub period_secs: u64,
    /// Approvals a held bill needs from siblings other than the person who asked.
    pub approvals_needed: u32,
}

/// One person as given at creation.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemberInput {
    pub addr: Address,
    pub name: String,
    pub city: String,
    pub role: Role,
    /// Share weight for contributions (0 for the parent). Shares are weight / sum of weights.
    pub weight: u32,
    /// Most this person can pay alone in one day (token units). 0 = always ask.
    pub day_limit: i128,
    /// Most this person can pay alone in one period.
    pub period_limit: i128,
}

/// A member as stored. `mux_id` is the id of their W deposit address on this pot.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Member {
    pub addr: Address,
    pub name: String,
    pub city: String,
    pub role: Role,
    pub weight: u32,
    pub day_limit: i128,
    pub period_limit: i128,
    pub mux_id: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BillStatus {
    /// Waiting for approvals.
    Held = 0,
    /// Money has left the pot.
    Paid = 1,
    /// A sibling declined it.
    Declined = 2,
    /// The person who asked withdrew it.
    Cancelled = 3,
}

/// Why a bill was held instead of paid at once.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum HoldReason {
    None = 0,
    OverDayLimit = 1,
    OverPeriodLimit = 2,
    /// Payments to a member's own address always need the family.
    ToMember = 3,
}

/// Every payment out of the pot, paid at once or held.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bill {
    pub id: u64,
    pub requester: Address,
    pub to: Address,
    pub amount: i128,
    pub category: Symbol,
    pub note: String,
    /// sha256 of the receipt photo, if one was attached.
    pub receipt: Option<BytesN<32>>,
    pub status: BillStatus,
    pub reason: HoldReason,
    pub approvals: Vec<Address>,
    pub created_at: u64,
    pub settled_at: u64,
}

/// What `pay` did.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayOutcome {
    pub bill_id: u64,
    pub status: BillStatus,
    pub reason: HoldReason,
}

/// Read view of the whole pot.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PotInfo {
    pub config: Config,
    pub token: Address,
    pub started_at: u64,
    pub members: Vec<Member>,
    pub next_bill_id: u64,
}

/// What a spender can still pay alone right now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Allowance {
    pub day_left: i128,
    pub period_left: i128,
    pub day: u64,
    pub period: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct SpendState {
    pub day: u64,
    pub day_spent: i128,
    pub period: u64,
    pub period_spent: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    Token,
    Start,
    Members,
    NextBill,
    Bill(u64),
    Spend(Address),
    /// In-app contributions by member and period.
    Given(Address, u64),
    GivenTotal(Address),
}
