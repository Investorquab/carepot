use soroban_sdk::{contracttype, Address, BytesN, MuxedAddress, String, Symbol, Vec};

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

/// Set when the pot is created; changed only by a family vote.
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
    /// A floor the pot keeps for emergencies. Everyday payments that would
    /// dip below it wait for the family; an approved bill may use it.
    pub reserve: i128,
    /// Seconds after which an emergency nobody answered can be paid anyway, if it is
    /// to a trusted payee and fits in the reserve. 0: emergencies wait for an approval.
    pub emergency_wait: u64,
}

/// Someone the family has agreed to pay: the pharmacy, the clinic, the landlord.
/// Payments to anyone else always wait for the family.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payee {
    /// A Stellar address, or an anchor's address with the id it gave one bank
    /// account (a muxed address). Each id is a payee of its own.
    pub addr: MuxedAddress,
    pub name: String,
    /// Most the pot pays this payee per period without asking, whoever pays,
    /// on top of the spender's own limits (a hospital, say). 0: only the
    /// spender's own limits apply. i128::MAX: no cap.
    pub limit: i128,
}

/// A sibling's recovery helper key: a plain Stellar key kept on their phone.
/// A member's own account can name pairs of these keys as able to restore it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Helper {
    pub member: Address,
    pub key: Address,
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

/// What a member lets the pot take from their own account, once a month.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Monthly {
    pub by: Address,
    pub amount: i128,
    /// How many more times. 0: it has run its months, or was stopped.
    pub left: u32,
    /// The earliest it can be taken again. A new one from the same person keeps this.
    pub next: u64,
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
    /// Payments to someone the family hasn't trusted yet always need the family.
    NewPayee = 4,
    /// Paying it now would dip into the emergency reserve.
    UsesReserve = 5,
    /// An emergency: it may use the reserve, and one approval can be enough.
    Emergency = 6,
}

/// Every payment out of the pot, paid at once or held.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bill {
    pub id: u64,
    pub requester: Address,
    pub to: MuxedAddress,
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
    pub payees: Vec<Payee>,
    pub next_bill_id: u64,
    pub next_proposal_id: u64,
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

/// A rule change the family votes on. Nobody can make one alone.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Change {
    /// A spender's daily and monthly limits.
    SetLimits(Address, i128, i128),
    /// A sibling's agreed share weight.
    SetWeight(Address, u32),
    /// Trust a payee, with its own limit per period (see Payee::limit).
    TrustPayee(MuxedAddress, String, i128),
    RemovePayee(MuxedAddress),
    SetPayeeLimit(MuxedAddress, i128),
    /// Seconds before an unanswered emergency pays itself (0 turns it off).
    SetEmergencyWait(u64),
    SetReserve(i128),
    SetApprovals(u32),
    AddMember(MemberInput),
    RemoveMember(Address),
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ProposalStatus {
    Open = 0,
    /// Enough people said yes; the change is in force.
    Passed = 1,
    /// Too many said no for it to pass.
    Rejected = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub id: u64,
    pub by: Address,
    pub change: Change,
    pub yes: Vec<Address>,
    pub no: Vec<Address>,
    pub status: ProposalStatus,
    pub created_at: u64,
    /// Votes are accepted until this time.
    pub closes_at: u64,
    pub settled_at: u64,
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
    Payees,
    NextMux,
    NextProposal,
    Proposal(u64),
    /// Minutes of care by member and period, and in all.
    CareGiven(Address, u64),
    CareTotal(Address),
    /// A sibling's recovery helper key, held on their phone.
    HelperKey(Address),
    /// What the pot paid a payee this period under the payee's own limit. The two
    /// parts of its address, because a muxed address can't be a key.
    PayeeSpend(Address, Option<u64>),
    /// What emergencies took from the reserve in a period, on one yes or on none.
    EmergencyUsed(u64),
    /// Everyone's monthly payments, kept with the pot itself.
    Monthly,
}

/// What the pot has paid a payee this period under the payee's own limit.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct PayeeSpend {
    pub period: u64,
    pub spent: i128,
}
