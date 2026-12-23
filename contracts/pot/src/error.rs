use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    // Setup
    TooFewMembers = 1,
    TooManyMembers = 2,
    DuplicateMember = 3,
    BadLimits = 4,
    BadPeriods = 5,
    BadApprovals = 6,
    BadWeight = 7,
    NoParent = 8,
    TextTooLong = 9,
    // Use
    NotMember = 20,
    NotSibling = 21,
    BadAmount = 22,
    BadCategory = 23,
    InsufficientFunds = 24,
    BillNotFound = 25,
    BillNotHeld = 26,
    OwnBill = 27,
    AlreadyApproved = 28,
    NotRequester = 29,
    PayToPot = 30,
    CannotSpend = 31,
    PayeeExists = 32,
    PayeeNotFound = 33,
    TooManyPayees = 34,
    ProposalNotFound = 35,
    ProposalClosed = 36,
    AlreadyVoted = 37,
    NotVoter = 38,
    BadChange = 39,
    BadCare = 40,
    BadHelperKey = 41,
    /// The emergency's wait isn't over, or the family turned self-paying off.
    TooEarly = 42,
    /// Only emergencies to a trusted payee pay themselves.
    NotTrusted = 43,
    /// Self-paying emergencies can't use more than the reserve in a period.
    OverReserve = 44,
    BadMonths = 45,
    /// This person has no monthly payment running.
    NoMonthly = 46,
    /// This month's payment was taken already.
    NotDue = 47,
}
