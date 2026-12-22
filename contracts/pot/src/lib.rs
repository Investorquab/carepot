#![no_std]
//! Carepot family pot.
//!
//! One contract per family. Siblings pay in (through the app, or to their own
//! W deposit address on this contract); the parent and the carer pay bills
//! within limits fixed at creation; anything over a limit, or paid to a
//! member's own address or to someone the family hasn't trusted, is held until
//! enough other siblings approve. A payee the family trusts can have its own
//! limit (a hospital the parent may pay beyond their own limits). An emergency
//! needs one approval; if the family chose a wait and nobody answers in time,
//! an emergency to a trusted payee pays itself from the reserve. Rules change
//! only by a majority vote of the siblings and carers.
//! There is no admin: nobody, including whoever deployed it, can move money
//! outside these rules.

mod error;
mod events;
mod types;

#[cfg(test)]
mod test;

pub use error::Error;
pub use types::*;

use events::{
    Approved, Cancelled, CareLogged, Contributed, Decided, Declined, Held, HelperSet, Paid,
    Proposed, Released, Voted,
};
use soroban_sdk::{
    contract, contractimpl, panic_with_error, symbol_short, token, Address, BytesN, Env, String,
    Symbol, Vec,
};

const MIN_MEMBERS: u32 = 2;
const MAX_MEMBERS: u32 = 10;
const MAX_TEXT: u32 = 140;
const MAX_PAGE: u32 = 50;
const MAX_PAYEES: u32 = 20;
/// Votes stay open for this many days.
const VOTE_DAYS: u64 = 7;
/// Most care one entry can log: a full day, in minutes.
const MAX_CARE_MINUTES: u32 = 1_440;
/// Longest wait a family can set before an unanswered emergency pays itself.
const MAX_EMERGENCY_WAIT: u64 = 7 * 86_400;

// About 30 days of ledgers at 5 s; storage is bumped on every write.
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 518_400;

fn categories() -> [Symbol; 7] {
    [
        symbol_short!("medicine"),
        symbol_short!("hospital"),
        symbol_short!("food"),
        symbol_short!("bills"),
        symbol_short!("school"),
        symbol_short!("transport"),
        symbol_short!("other"),
    ]
}

fn care_kinds() -> [Symbol; 5] {
    [
        symbol_short!("visit"),
        symbol_short!("night"),
        symbol_short!("trip"),
        symbol_short!("errand"),
        symbol_short!("other"),
    ]
}

#[contract]
pub struct Pot;

#[contractimpl]
impl Pot {
    /// Create the pot. Members get W deposit ids 1, 2, 3... in the order given.
    /// `payees` are the people the family already trusts (pharmacy, clinic...).
    pub fn __constructor(
        env: Env,
        token: Address,
        config: Config,
        members: Vec<MemberInput>,
        payees: Vec<Payee>,
    ) {
        let n = members.len();
        if n < MIN_MEMBERS {
            panic_with_error!(&env, Error::TooFewMembers);
        }
        if n > MAX_MEMBERS {
            panic_with_error!(&env, Error::TooManyMembers);
        }
        if config.day_secs == 0 || config.period_secs < config.day_secs {
            panic_with_error!(&env, Error::BadPeriods);
        }
        if config.name.is_empty() || config.name.len() > MAX_TEXT {
            panic_with_error!(&env, Error::TextTooLong);
        }
        if config.reserve < 0 {
            panic_with_error!(&env, Error::BadLimits);
        }
        if config.emergency_wait > MAX_EMERGENCY_WAIT {
            panic_with_error!(&env, Error::BadPeriods);
        }

        let mut stored: Vec<Member> = Vec::new(&env);
        for (i, m) in members.iter().enumerate() {
            check_member_input(&env, &stored, &m);
            stored.push_back(member_from(&m, (i as u64) + 1));
        }
        if !stored.iter().any(|m| m.role == Role::Parent) {
            panic_with_error!(&env, Error::NoParent);
        }
        // A sibling or carer who asks needs `approvals_needed` others to approve.
        if config.approvals_needed == 0 || config.approvals_needed + 1 > voters(&stored) {
            panic_with_error!(&env, Error::BadApprovals);
        }

        let s = env.storage().instance();
        s.set(&DataKey::Config, &config);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Start, &env.ledger().timestamp());
        s.set(&DataKey::Members, &stored);
        s.set(&DataKey::NextBill, &1u64);
        s.set(&DataKey::NextMux, &((n as u64) + 1));
        s.set(&DataKey::NextProposal, &1u64);

        let mut trusted: Vec<Payee> = Vec::new(&env);
        for p in payees.iter() {
            check_new_payee(&env, &stored, &trusted, &p.addr, &p.name, p.limit);
            trusted.push_back(p);
        }
        s.set(&DataKey::Payees, &trusted);
        bump_instance(&env);
    }

    // ---------------------------------------------------------------- money in

    /// Pay into the pot from the app. Credited to `from` on chain.
    pub fn contribute(env: Env, from: Address, amount: i128) {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        member_of(&env, &from);
        token_client(&env).transfer(&from, env.current_contract_address(), &amount);

        let period = current_period(&env);
        let p = env.storage().persistent();
        let key = DataKey::Given(from.clone(), period);
        let given: i128 = p.get(&key).unwrap_or(0);
        p.set(&key, &(given + amount));
        bump(&env, &key);
        let tkey = DataKey::GivenTotal(from.clone());
        let total: i128 = p.get(&tkey).unwrap_or(0);
        p.set(&tkey, &(total + amount));
        bump(&env, &tkey);
        bump_instance(&env);

        Contributed {
            from,
            amount,
            period,
        }
        .publish(&env);
    }

    // --------------------------------------------------------------- money out

    /// Pay a bill. Within the spender's limits it pays at once; otherwise it is
    /// held for the family. Payments to a member's own address are always held.
    pub fn pay(
        env: Env,
        spender: Address,
        to: Address,
        amount: i128,
        category: Symbol,
        note: String,
        receipt: Option<BytesN<32>>,
    ) -> PayOutcome {
        spender.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if !categories().contains(&category) {
            panic_with_error!(&env, Error::BadCategory);
        }
        if note.len() > MAX_TEXT {
            panic_with_error!(&env, Error::TextTooLong);
        }
        if to == env.current_contract_address() {
            panic_with_error!(&env, Error::PayToPot);
        }
        let me = member_of(&env, &spender);
        if balance(&env) < amount {
            panic_with_error!(&env, Error::InsufficientFunds);
        }

        let mut spend = rolled_spend(&env, &spender);
        let keeps_reserve = balance(&env) - amount >= config(&env).reserve;
        // Set when the payment fits the payee's own limit instead of the spender's.
        let mut under_payee: Option<PayeeSpend> = None;
        let reason = if is_member(&env, &to) {
            HoldReason::ToMember
        } else if let Some(p) = find_payee(&env, &to) {
            let ps = rolled_payee_spend(&env, &to);
            // A payee's own limit is for the people who spend (parents and carers).
            if me.role != Role::Sibling && p.limit > 0 && amount <= p.limit - ps.spent {
                under_payee = Some(ps);
                if keeps_reserve {
                    HoldReason::None
                } else {
                    HoldReason::UsesReserve
                }
            } else if spend.day_spent + amount > me.day_limit {
                HoldReason::OverDayLimit
            } else if spend.period_spent + amount > me.period_limit {
                HoldReason::OverPeriodLimit
            } else if !keeps_reserve {
                HoldReason::UsesReserve
            } else {
                HoldReason::None
            }
        } else {
            HoldReason::NewPayee
        };

        let id = next_bill_id(&env);
        let now = env.ledger().timestamp();
        let mut bill = Bill {
            id,
            requester: spender.clone(),
            to: to.clone(),
            amount,
            category: category.clone(),
            note,
            receipt,
            status: BillStatus::Held,
            reason,
            approvals: Vec::new(&env),
            created_at: now,
            settled_at: 0,
        };

        if reason == HoldReason::None {
            token_client(&env).transfer(&env.current_contract_address(), &to, &amount);
            if let Some(mut ps) = under_payee {
                ps.spent += amount;
                let key = DataKey::PayeeSpend(to.clone());
                env.storage().persistent().set(&key, &ps);
                bump(&env, &key);
            } else {
                spend.day_spent += amount;
                spend.period_spent += amount;
                let key = DataKey::Spend(spender.clone());
                env.storage().persistent().set(&key, &spend);
                bump(&env, &key);
            }
            bill.status = BillStatus::Paid;
            bill.settled_at = now;
            Paid {
                bill_id: id,
                requester: spender,
                to,
                amount,
                category,
                approved: false,
            }
            .publish(&env);
        } else {
            Held {
                bill_id: id,
                requester: spender,
                to,
                amount,
                category,
                reason: reason as u32,
            }
            .publish(&env);
        }
        save_bill(&env, &bill);
        bump_instance(&env);
        PayOutcome {
            bill_id: id,
            status: bill.status,
            reason,
        }
    }

    /// A sibling (or the carer) approves someone else's held bill. When it has
    /// enough approvals it is paid. Approved bills don't use the requester's limits.
    pub fn approve(env: Env, approver: Address, bill_id: u64) -> BillStatus {
        approver.require_auth();
        let me = member_of(&env, &approver);
        if me.role == Role::Parent {
            panic_with_error!(&env, Error::NotSibling);
        }
        let mut bill = load_bill(&env, bill_id);
        if bill.status != BillStatus::Held {
            panic_with_error!(&env, Error::BillNotHeld);
        }
        if bill.requester == approver {
            panic_with_error!(&env, Error::OwnBill);
        }
        // Nobody approves a payment to themselves.
        if bill.to == approver {
            panic_with_error!(&env, Error::OwnBill);
        }
        if bill.approvals.contains(&approver) {
            panic_with_error!(&env, Error::AlreadyApproved);
        }
        bill.approvals.push_back(approver.clone());
        let count = bill.approvals.len();
        Approved {
            bill_id,
            by: approver,
            approvals: count,
        }
        .publish(&env);

        // An emergency pays on the first approval when it goes to a payee the
        // family trusts, or fits what is left of the reserve this period for
        // one-yes emergencies to other payees. Otherwise it needs the usual
        // approvals, so two people can't empty the pot through an emergency.
        let usual = config(&env).approvals_needed;
        let trusted = is_payee(&env, &bill.to);
        let quick = bill.reason == HoldReason::Emergency
            && (trusted || bill.amount <= emergency_left_now(&env));
        let needed = if quick { 1 } else { usual };
        if count >= needed {
            if quick && !trusted && count < usual {
                let key = DataKey::QuickPaid(current_period(&env));
                let used: i128 = env.storage().persistent().get(&key).unwrap_or(0);
                env.storage().persistent().set(&key, &(used + bill.amount));
                bump(&env, &key);
            }
            if balance(&env) < bill.amount {
                panic_with_error!(&env, Error::InsufficientFunds);
            }
            token_client(&env).transfer(&env.current_contract_address(), &bill.to, &bill.amount);
            bill.status = BillStatus::Paid;
            bill.settled_at = env.ledger().timestamp();
            Paid {
                bill_id,
                requester: bill.requester.clone(),
                to: bill.to.clone(),
                amount: bill.amount,
                category: bill.category.clone(),
                approved: true,
            }
            .publish(&env);
        }
        save_bill(&env, &bill);
        bump_instance(&env);
        bill.status
    }

    /// A sibling (or the carer) declines someone else's held bill.
    pub fn decline(env: Env, by: Address, bill_id: u64) {
        by.require_auth();
        let me = member_of(&env, &by);
        if me.role == Role::Parent {
            panic_with_error!(&env, Error::NotSibling);
        }
        let mut bill = load_bill(&env, bill_id);
        if bill.status != BillStatus::Held {
            panic_with_error!(&env, Error::BillNotHeld);
        }
        if bill.requester == by {
            panic_with_error!(&env, Error::OwnBill);
        }
        bill.status = BillStatus::Declined;
        bill.settled_at = env.ledger().timestamp();
        save_bill(&env, &bill);
        bump_instance(&env);
        Declined { bill_id, by }.publish(&env);
    }

    /// The person who asked withdraws a held bill.
    pub fn cancel(env: Env, by: Address, bill_id: u64) {
        by.require_auth();
        let mut bill = load_bill(&env, bill_id);
        if bill.requester != by {
            panic_with_error!(&env, Error::NotRequester);
        }
        if bill.status != BillStatus::Held {
            panic_with_error!(&env, Error::BillNotHeld);
        }
        bill.status = BillStatus::Cancelled;
        bill.settled_at = env.ledger().timestamp();
        save_bill(&env, &bill);
        bump_instance(&env);
        Cancelled { bill_id, by }.publish(&env);
    }

    /// Pays an emergency that nobody answered within the family's wait, so a
    /// parent in hospital isn't stuck when the siblings are asleep or offline.
    /// Any member can call it. Only for a trusted payee, and self-paying
    /// emergencies together use no more than the reserve in a period.
    /// Until the wait is over, any sibling can still approve or decline it.
    pub fn release(env: Env, by: Address, bill_id: u64) -> BillStatus {
        by.require_auth();
        member_of(&env, &by);
        let mut bill = load_bill(&env, bill_id);
        if bill.status != BillStatus::Held || bill.reason != HoldReason::Emergency {
            panic_with_error!(&env, Error::BillNotHeld);
        }
        let cfg = config(&env);
        let now = env.ledger().timestamp();
        if cfg.emergency_wait == 0 || now < bill.created_at.saturating_add(cfg.emergency_wait) {
            panic_with_error!(&env, Error::TooEarly);
        }
        if !is_payee(&env, &bill.to) {
            panic_with_error!(&env, Error::NotTrusted);
        }
        let key = DataKey::Released(current_period(&env));
        let used: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if bill.amount > cfg.reserve - used {
            panic_with_error!(&env, Error::OverReserve);
        }
        if balance(&env) < bill.amount {
            panic_with_error!(&env, Error::InsufficientFunds);
        }
        token_client(&env).transfer(&env.current_contract_address(), &bill.to, &bill.amount);
        env.storage().persistent().set(&key, &(used + bill.amount));
        bump(&env, &key);
        bill.status = BillStatus::Paid;
        bill.settled_at = now;
        save_bill(&env, &bill);
        bump_instance(&env);
        Paid {
            bill_id,
            requester: bill.requester.clone(),
            to: bill.to.clone(),
            amount: bill.amount,
            category: bill.category.clone(),
            approved: false,
        }
        .publish(&env);
        Released { bill_id, by }.publish(&env);
        bill.status
    }

    /// An emergency (a hospital bill): held for the family like any big bill,
    /// but one yes pays it if it goes to a trusted payee or fits the reserve's
    /// one-yes budget (see `approve`), and it may use the reserve.
    pub fn emergency(
        env: Env,
        requester: Address,
        to: Address,
        amount: i128,
        note: String,
    ) -> PayOutcome {
        requester.require_auth();
        member_of(&env, &requester);
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if note.len() > MAX_TEXT {
            panic_with_error!(&env, Error::TextTooLong);
        }
        if to == env.current_contract_address() {
            panic_with_error!(&env, Error::PayToPot);
        }
        // Nobody routes an emergency to a family member.
        if is_member(&env, &to) {
            panic_with_error!(&env, Error::BadChange);
        }
        if balance(&env) < amount {
            panic_with_error!(&env, Error::InsufficientFunds);
        }
        let id = next_bill_id(&env);
        let category = symbol_short!("hospital");
        let bill = Bill {
            id,
            requester: requester.clone(),
            to: to.clone(),
            amount,
            category: category.clone(),
            note,
            receipt: None,
            status: BillStatus::Held,
            reason: HoldReason::Emergency,
            approvals: Vec::new(&env),
            created_at: env.ledger().timestamp(),
            settled_at: 0,
        };
        save_bill(&env, &bill);
        bump_instance(&env);
        Held {
            bill_id: id,
            requester,
            to,
            amount,
            category,
            reason: HoldReason::Emergency as u32,
        }
        .publish(&env);
        PayOutcome {
            bill_id: id,
            status: BillStatus::Held,
            reason: HoldReason::Emergency,
        }
    }

    // --------------------------------------------------------------------- care

    /// Log care given in kind: a visit, a night, a trip, an errand. Siblings and
    /// carers log their own; it shows next to money in the family's view.
    pub fn log_care(env: Env, by: Address, kind: Symbol, minutes: u32, note: String) {
        by.require_auth();
        let me = member_of(&env, &by);
        if me.role == Role::Parent {
            panic_with_error!(&env, Error::NotSibling);
        }
        if minutes == 0 || minutes > MAX_CARE_MINUTES || !care_kinds().contains(&kind) {
            panic_with_error!(&env, Error::BadCare);
        }
        if note.len() > MAX_TEXT {
            panic_with_error!(&env, Error::TextTooLong);
        }
        let period = current_period(&env);
        let p = env.storage().persistent();
        let key = DataKey::CareGiven(by.clone(), period);
        let given: u64 = p.get(&key).unwrap_or(0);
        p.set(&key, &(given + minutes as u64));
        bump(&env, &key);
        let tkey = DataKey::CareTotal(by.clone());
        let total: u64 = p.get(&tkey).unwrap_or(0);
        p.set(&tkey, &(total + minutes as u64));
        bump(&env, &tkey);
        bump_instance(&env);
        CareLogged {
            by,
            kind,
            minutes,
            note,
            period,
        }
        .publish(&env);
    }

    // ----------------------------------------------------------------- recovery

    /// A sibling names the key on their phone that can help restore a family
    /// member's account after a lost phone (or clears it with None). The pot
    /// only records who vouches for which key; each member's own account decides
    /// which pairs of helpers may restore it.
    pub fn set_helper_key(env: Env, by: Address, key: Option<Address>) {
        by.require_auth();
        let me = member_of(&env, &by);
        if me.role != Role::Sibling {
            panic_with_error!(&env, Error::NotSibling);
        }
        let p = env.storage().persistent();
        let dkey = DataKey::HelperKey(by.clone());
        match &key {
            Some(k) => {
                if k == &by || is_member(&env, k) || k == &env.current_contract_address() {
                    panic_with_error!(&env, Error::BadHelperKey);
                }
                if members(&env).iter().any(|m| {
                    m.addr != by
                        && p.get::<_, Address>(&DataKey::HelperKey(m.addr.clone()))
                            .as_ref()
                            == Some(k)
                }) {
                    panic_with_error!(&env, Error::BadHelperKey);
                }
                p.set(&dkey, k);
                bump(&env, &dkey);
            }
            None => p.remove(&dkey),
        }
        bump_instance(&env);
        HelperSet { by, key }.publish(&env);
    }

    /// Every sibling's helper key, in member order.
    pub fn helpers(env: Env) -> Vec<Helper> {
        let p = env.storage().persistent();
        let mut out = Vec::new(&env);
        for m in members(&env).iter() {
            if let Some(key) = p.get::<_, Address>(&DataKey::HelperKey(m.addr.clone())) {
                out.push_back(Helper {
                    member: m.addr,
                    key,
                });
            }
        }
        out
    }

    // -------------------------------------------------------------------- votes

    /// Ask the family to change a rule. Any member may ask; siblings and carers
    /// vote, and the asker's own yes counts if they vote. A majority decides.
    pub fn propose(env: Env, by: Address, change: Change) -> u64 {
        by.require_auth();
        member_of(&env, &by);
        check_change(&env, &change);
        let s = env.storage().instance();
        let id: u64 = s.get(&DataKey::NextProposal).unwrap();
        s.set(&DataKey::NextProposal, &(id + 1));
        let now = env.ledger().timestamp();
        let mut p = Proposal {
            id,
            by: by.clone(),
            change: change.clone(),
            yes: Vec::new(&env),
            no: Vec::new(&env),
            status: ProposalStatus::Open,
            created_at: now,
            closes_at: now + VOTE_DAYS * config(&env).day_secs,
            settled_at: 0,
        };
        Proposed {
            id,
            by: by.clone(),
            kind: change_kind(&change),
        }
        .publish(&env);
        if is_voter(&env, &by) {
            p.yes.push_back(by.clone());
            Voted { id, by, yes: true }.publish(&env);
            settle(&env, &mut p);
        }
        save_proposal(&env, &p);
        bump_instance(&env);
        id
    }

    /// A sibling or carer votes. When a majority agrees, the change is applied.
    pub fn vote(env: Env, by: Address, id: u64, yes: bool) -> ProposalStatus {
        by.require_auth();
        if !is_voter(&env, &by) {
            panic_with_error!(&env, Error::NotVoter);
        }
        let mut p = load_proposal(&env, id);
        if p.status != ProposalStatus::Open || env.ledger().timestamp() > p.closes_at {
            panic_with_error!(&env, Error::ProposalClosed);
        }
        if p.yes.contains(&by) || p.no.contains(&by) {
            panic_with_error!(&env, Error::AlreadyVoted);
        }
        if yes {
            p.yes.push_back(by.clone());
        } else {
            p.no.push_back(by.clone());
        }
        Voted { id, by, yes }.publish(&env);
        settle(&env, &mut p);
        save_proposal(&env, &p);
        bump_instance(&env);
        p.status
    }

    // ------------------------------------------------------------------- reads

    pub fn info(env: Env) -> PotInfo {
        let s = env.storage().instance();
        PotInfo {
            config: config(&env),
            token: s.get(&DataKey::Token).unwrap(),
            started_at: s.get(&DataKey::Start).unwrap(),
            members: members(&env),
            payees: payees(&env),
            next_bill_id: s.get(&DataKey::NextBill).unwrap(),
            next_proposal_id: s.get(&DataKey::NextProposal).unwrap(),
        }
    }

    pub fn balance(env: Env) -> i128 {
        balance(&env)
    }

    pub fn bill(env: Env, id: u64) -> Bill {
        load_bill(&env, id)
    }

    /// Bills from `from_id` upward, at most `limit` (capped at 50).
    pub fn bills(env: Env, from_id: u64, limit: u32) -> Vec<Bill> {
        let next: u64 = env.storage().instance().get(&DataKey::NextBill).unwrap();
        let mut out = Vec::new(&env);
        let mut id = if from_id == 0 { 1 } else { from_id };
        let cap = if limit > MAX_PAGE { MAX_PAGE } else { limit };
        while id < next && out.len() < cap {
            if let Some(b) = env
                .storage()
                .persistent()
                .get::<_, Bill>(&DataKey::Bill(id))
            {
                out.push_back(b);
            }
            id += 1;
        }
        out
    }

    /// What `who` can still pay alone today and this period.
    pub fn allowance(env: Env, who: Address) -> Allowance {
        let me = member_of(&env, &who);
        let s = rolled_spend(&env, &who);
        Allowance {
            day_left: (me.day_limit - s.day_spent).max(0),
            period_left: (me.period_limit - s.period_spent).max(0),
            day: s.day,
            period: s.period,
        }
    }

    /// In-app contributions by `who` in `period`.
    pub fn given(env: Env, who: Address, period: u64) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Given(who, period))
            .unwrap_or(0)
    }

    pub fn given_total(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::GivenTotal(who))
            .unwrap_or(0)
    }

    pub fn proposal(env: Env, id: u64) -> Proposal {
        load_proposal(&env, id)
    }

    /// Proposals from `from_id` upward, at most `limit` (capped at 50).
    pub fn proposals(env: Env, from_id: u64, limit: u32) -> Vec<Proposal> {
        let next: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextProposal)
            .unwrap();
        let mut out = Vec::new(&env);
        let mut id = if from_id == 0 { 1 } else { from_id };
        let cap = if limit > MAX_PAGE { MAX_PAGE } else { limit };
        while id < next && out.len() < cap {
            if let Some(p) = env
                .storage()
                .persistent()
                .get::<_, Proposal>(&DataKey::Proposal(id))
            {
                out.push_back(p);
            }
            id += 1;
        }
        out
    }

    /// Minutes of care `who` logged in `period`.
    pub fn care(env: Env, who: Address, period: u64) -> u64 {
        env.storage()
            .persistent()
            .get(&DataKey::CareGiven(who, period))
            .unwrap_or(0)
    }

    pub fn care_total(env: Env, who: Address) -> u64 {
        env.storage()
            .persistent()
            .get(&DataKey::CareTotal(who))
            .unwrap_or(0)
    }

    /// What the pot can still pay `payee` this period under its own limit.
    /// How much more emergency money this period can go on one yes to payees
    /// the family hasn't trusted (bigger ones need the usual approvals).
    pub fn emergency_left(env: Env) -> i128 {
        emergency_left_now(&env)
    }

    pub fn payee_left(env: Env, payee: Address) -> i128 {
        match find_payee(&env, &payee) {
            Some(p) if p.limit > 0 => p.limit - rolled_payee_spend(&env, &payee).spent,
            _ => 0,
        }
    }

    pub fn period_now(env: Env) -> u64 {
        current_period(&env)
    }

    pub fn categories(env: Env) -> Vec<Symbol> {
        Vec::from_array(&env, categories())
    }
}

// --------------------------------------------------------------------- helpers

fn member_from(m: &MemberInput, mux_id: u64) -> Member {
    Member {
        addr: m.addr.clone(),
        name: m.name.clone(),
        city: m.city.clone(),
        role: m.role,
        weight: m.weight,
        day_limit: m.day_limit,
        period_limit: m.period_limit,
        mux_id,
    }
}

fn check_limits(env: &Env, day: i128, period: i128) {
    if day < 0 || period < 0 || day > period {
        panic_with_error!(env, Error::BadLimits);
    }
}

fn check_member_input(env: &Env, existing: &Vec<Member>, m: &MemberInput) {
    if existing.iter().any(|x| x.addr == m.addr) {
        panic_with_error!(env, Error::DuplicateMember);
    }
    check_limits(env, m.day_limit, m.period_limit);
    if m.name.is_empty() || m.name.len() > MAX_TEXT || m.city.len() > MAX_TEXT {
        panic_with_error!(env, Error::TextTooLong);
    }
    if (m.role == Role::Sibling && m.weight == 0) || m.weight > 1_000 {
        panic_with_error!(env, Error::BadWeight);
    }
}

/// Siblings and carers: the people who approve bills and vote.
fn voters(ms: &Vec<Member>) -> u32 {
    ms.iter().filter(|m| m.role != Role::Parent).count() as u32
}

fn is_voter(env: &Env, who: &Address) -> bool {
    members(env)
        .iter()
        .any(|m| &m.addr == who && m.role != Role::Parent)
}

fn payees(env: &Env) -> Vec<Payee> {
    env.storage().instance().get(&DataKey::Payees).unwrap()
}

fn is_payee(env: &Env, who: &Address) -> bool {
    payees(env).iter().any(|p| &p.addr == who)
}

fn find_payee(env: &Env, who: &Address) -> Option<Payee> {
    payees(env).iter().find(|p| &p.addr == who)
}

fn emergency_left_now(env: &Env) -> i128 {
    let used: i128 = env
        .storage()
        .persistent()
        .get(&DataKey::QuickPaid(current_period(env)))
        .unwrap_or(0);
    (config(env).reserve - used).max(0)
}

fn rolled_payee_spend(env: &Env, who: &Address) -> PayeeSpend {
    let period = current_period(env);
    let mut s: PayeeSpend = env
        .storage()
        .persistent()
        .get(&DataKey::PayeeSpend(who.clone()))
        .unwrap_or_default();
    if s.period != period {
        s.period = period;
        s.spent = 0;
    }
    s
}

fn check_new_payee(
    env: &Env,
    ms: &Vec<Member>,
    ps: &Vec<Payee>,
    addr: &Address,
    name: &String,
    limit: i128,
) {
    if limit < 0 {
        panic_with_error!(env, Error::BadLimits);
    }
    if ms.iter().any(|m| &m.addr == addr) || addr == &env.current_contract_address() {
        panic_with_error!(env, Error::BadChange);
    }
    if ps.iter().any(|p| &p.addr == addr) {
        panic_with_error!(env, Error::PayeeExists);
    }
    if ps.len() >= MAX_PAYEES {
        panic_with_error!(env, Error::TooManyPayees);
    }
    if name.is_empty() || name.len() > MAX_TEXT {
        panic_with_error!(env, Error::TextTooLong);
    }
}

fn change_kind(c: &Change) -> Symbol {
    match c {
        Change::SetLimits(..) => symbol_short!("limits"),
        Change::SetWeight(..) => symbol_short!("weight"),
        Change::TrustPayee(..) => symbol_short!("trust"),
        Change::RemovePayee(..) => symbol_short!("untrust"),
        Change::SetPayeeLimit(..) => symbol_short!("payeelim"),
        Change::SetEmergencyWait(..) => symbol_short!("emwait"),
        Change::SetReserve(..) => symbol_short!("reserve"),
        Change::SetApprovals(..) => symbol_short!("approvals"),
        Change::AddMember(..) => symbol_short!("add"),
        Change::RemoveMember(..) => symbol_short!("remove"),
    }
}

/// Checks a change against the pot as it is now; panics if it can't apply.
fn check_change(env: &Env, c: &Change) {
    let ms = members(env);
    match c {
        Change::SetLimits(who, day, period) => {
            let m = member_of(env, who);
            if m.role == Role::Sibling {
                panic_with_error!(env, Error::CannotSpend);
            }
            check_limits(env, *day, *period);
        }
        Change::SetWeight(who, w) => {
            let m = member_of(env, who);
            if m.role != Role::Sibling || *w == 0 || *w > 1_000 {
                panic_with_error!(env, Error::BadWeight);
            }
        }
        Change::TrustPayee(addr, name, limit) => {
            check_new_payee(env, &ms, &payees(env), addr, name, *limit)
        }
        Change::SetPayeeLimit(addr, limit) => {
            if !is_payee(env, addr) {
                panic_with_error!(env, Error::PayeeNotFound);
            }
            if *limit < 0 {
                panic_with_error!(env, Error::BadLimits);
            }
        }
        Change::SetEmergencyWait(w) => {
            if *w > MAX_EMERGENCY_WAIT {
                panic_with_error!(env, Error::BadChange);
            }
        }
        Change::RemovePayee(addr) => {
            if !is_payee(env, addr) {
                panic_with_error!(env, Error::PayeeNotFound);
            }
        }
        Change::SetReserve(r) => {
            if *r < 0 {
                panic_with_error!(env, Error::BadChange);
            }
        }
        Change::SetApprovals(n) => {
            if *n == 0 || *n + 1 > voters(&ms) {
                panic_with_error!(env, Error::BadApprovals);
            }
        }
        Change::AddMember(m) => {
            if ms.len() >= MAX_MEMBERS {
                panic_with_error!(env, Error::TooManyMembers);
            }
            if is_payee(env, &m.addr) {
                panic_with_error!(env, Error::BadChange);
            }
            check_member_input(env, &ms, m);
        }
        Change::RemoveMember(who) => {
            let gone = member_of(env, who);
            let mut rest: Vec<Member> = Vec::new(env);
            for m in ms.iter() {
                if &m.addr != who {
                    rest.push_back(m);
                }
            }
            if gone.role == Role::Parent && !rest.iter().any(|m| m.role == Role::Parent) {
                panic_with_error!(env, Error::NoParent);
            }
            if rest.len() < MIN_MEMBERS || config(env).approvals_needed + 1 > voters(&rest) {
                panic_with_error!(env, Error::BadApprovals);
            }
        }
    }
}

fn apply_change(env: &Env, c: &Change) {
    check_change(env, c);
    let s = env.storage().instance();
    match c {
        Change::SetLimits(who, day, period) => {
            let mut ms = members(env);
            for i in 0..ms.len() {
                let mut m = ms.get(i).unwrap();
                if &m.addr == who {
                    m.day_limit = *day;
                    m.period_limit = *period;
                    ms.set(i, m);
                }
            }
            s.set(&DataKey::Members, &ms);
        }
        Change::SetWeight(who, w) => {
            let mut ms = members(env);
            for i in 0..ms.len() {
                let mut m = ms.get(i).unwrap();
                if &m.addr == who {
                    m.weight = *w;
                    ms.set(i, m);
                }
            }
            s.set(&DataKey::Members, &ms);
        }
        Change::TrustPayee(addr, name, limit) => {
            let mut ps = payees(env);
            ps.push_back(Payee {
                addr: addr.clone(),
                name: name.clone(),
                limit: *limit,
            });
            s.set(&DataKey::Payees, &ps);
        }
        Change::SetPayeeLimit(addr, limit) => {
            let mut ps = payees(env);
            for i in 0..ps.len() {
                let mut p = ps.get(i).unwrap();
                if &p.addr == addr {
                    p.limit = *limit;
                    ps.set(i, p);
                }
            }
            s.set(&DataKey::Payees, &ps);
        }
        Change::SetEmergencyWait(w) => {
            let mut cfg = config(env);
            cfg.emergency_wait = *w;
            s.set(&DataKey::Config, &cfg);
        }
        Change::RemovePayee(addr) => {
            let mut ps: Vec<Payee> = Vec::new(env);
            for p in payees(env).iter() {
                if &p.addr != addr {
                    ps.push_back(p);
                }
            }
            s.set(&DataKey::Payees, &ps);
        }
        Change::SetReserve(r) => {
            let mut cfg = config(env);
            cfg.reserve = *r;
            s.set(&DataKey::Config, &cfg);
        }
        Change::SetApprovals(n) => {
            let mut cfg = config(env);
            cfg.approvals_needed = *n;
            s.set(&DataKey::Config, &cfg);
        }
        Change::AddMember(m) => {
            let mux: u64 = s.get(&DataKey::NextMux).unwrap();
            s.set(&DataKey::NextMux, &(mux + 1));
            let mut ms = members(env);
            ms.push_back(member_from(m, mux));
            s.set(&DataKey::Members, &ms);
        }
        Change::RemoveMember(who) => {
            let mut ms: Vec<Member> = Vec::new(env);
            for m in members(env).iter() {
                if &m.addr != who {
                    ms.push_back(m);
                }
            }
            s.set(&DataKey::Members, &ms);
        }
    }
}

/// Decides a proposal once a majority of the current voters agrees either way.
fn settle(env: &Env, p: &mut Proposal) {
    let majority = voters(&members(env)) / 2 + 1;
    if p.yes.len() >= majority {
        apply_change(env, &p.change);
        p.status = ProposalStatus::Passed;
    } else if p.no.len() >= majority {
        p.status = ProposalStatus::Rejected;
    } else {
        return;
    }
    p.settled_at = env.ledger().timestamp();
    Decided {
        id: p.id,
        kind: change_kind(&p.change),
        passed: p.status == ProposalStatus::Passed,
    }
    .publish(env);
}

fn load_proposal(env: &Env, id: u64) -> Proposal {
    match env.storage().persistent().get(&DataKey::Proposal(id)) {
        Some(p) => p,
        None => panic_with_error!(env, Error::ProposalNotFound),
    }
}

fn save_proposal(env: &Env, p: &Proposal) {
    let key = DataKey::Proposal(p.id);
    env.storage().persistent().set(&key, p);
    bump(env, &key);
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn members(env: &Env) -> Vec<Member> {
    env.storage().instance().get(&DataKey::Members).unwrap()
}

fn member_of(env: &Env, who: &Address) -> Member {
    for m in members(env).iter() {
        if &m.addr == who {
            return m;
        }
    }
    panic_with_error!(env, Error::NotMember)
}

fn is_member(env: &Env, who: &Address) -> bool {
    members(env).iter().any(|m| &m.addr == who)
}

fn token_client(env: &Env) -> token::Client<'_> {
    let t: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::Client::new(env, &t)
}

fn balance(env: &Env) -> i128 {
    token_client(env).balance(&env.current_contract_address())
}

fn elapsed(env: &Env) -> u64 {
    let start: u64 = env.storage().instance().get(&DataKey::Start).unwrap();
    env.ledger().timestamp().saturating_sub(start)
}

fn current_period(env: &Env) -> u64 {
    elapsed(env) / config(env).period_secs
}

fn rolled_spend(env: &Env, who: &Address) -> SpendState {
    let cfg = config(env);
    let e = elapsed(env);
    let day = e / cfg.day_secs;
    let period = e / cfg.period_secs;
    let mut s: SpendState = env
        .storage()
        .persistent()
        .get(&DataKey::Spend(who.clone()))
        .unwrap_or_default();
    if s.day != day {
        s.day = day;
        s.day_spent = 0;
    }
    if s.period != period {
        s.period = period;
        s.period_spent = 0;
    }
    s
}

fn next_bill_id(env: &Env) -> u64 {
    let s = env.storage().instance();
    let id: u64 = s.get(&DataKey::NextBill).unwrap();
    s.set(&DataKey::NextBill, &(id + 1));
    id
}

fn load_bill(env: &Env, id: u64) -> Bill {
    match env.storage().persistent().get(&DataKey::Bill(id)) {
        Some(b) => b,
        None => panic_with_error!(env, Error::BillNotFound),
    }
}

fn save_bill(env: &Env, bill: &Bill) {
    let key = DataKey::Bill(bill.id);
    env.storage().persistent().set(&key, bill);
    bump(env, &key);
}

fn bump(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}
