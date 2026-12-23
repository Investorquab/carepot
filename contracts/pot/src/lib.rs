#![no_std]
//! Carepot family pot.
//!
//! One contract per family. Siblings pay in (through the app, or to their own
//! W deposit address on this contract); the parent and the carer pay bills
//! within limits fixed at creation; anything over a limit, or paid to a
//! member's own address or to someone the family hasn't trusted, is held until
//! enough other siblings approve. A payee can be a Stellar address or, through an
//! anchor's muxed address, one bank account; either can have its own limit (a
//! hospital the parent may pay beyond their own limits). If the family chose a
//! wait and nobody answers an emergency in time, it can be paid from the reserve.
//!
//! The rule everything else keeps to: when a held bill needs `approvals_needed`
//! approvals, moving money outside the limits takes that many people plus the one
//! who asks. No other way round takes fewer. A vote that could let more money out
//! needs as many yes votes, and an emergency paid on one yes, or on none, is
//! bounded by the payee's own limit and the reserve (see `attack_test.rs`).
//!
//! There is no admin and no upgrade: nobody, including whoever deployed it, can
//! move money outside these rules.

mod error;
mod events;
mod monthly;
mod spend;
mod store;
mod types;
mod votes;

#[cfg(test)]
mod attack_test;
#[cfg(test)]
mod edges_test;
#[cfg(test)]
mod monthly_test;
#[cfg(test)]
mod test;

pub use error::Error;
pub use types::*;

use events::{
    Approved, Cancelled, CareLogged, Declined, Held, HelperSet, MonthlySet, Proposed, Released,
    Voted,
};
use soroban_sdk::{
    contract, contractimpl, panic_with_error, symbol_short, Address, BytesN, Env, MuxedAddress,
    String, Symbol, Vec,
};
use spend::{charge_reserve, is_approved, pay_out, try_alone};
use store::*;
use votes::{
    change_kind, check_change, check_new_member, check_new_payee, member_from, settle, yes_needed,
};

/// A parent, and two people who can approve for each other.
const MIN_MEMBERS: u32 = 3;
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
/// Most months one signature can cover.
const MAX_MONTHS: u32 = 12;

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

/// The ids one page of a list covers: from `from_id` up, at most `limit` and never more than 50.
fn page(from_id: u64, limit: u32, next: u64) -> core::ops::Range<u64> {
    let first = from_id.max(1);
    first..next.min(first.saturating_add(limit.min(MAX_PAGE) as u64))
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
            check_new_member(&env, &stored, &m);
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
            check_new_payee(&env, &stored, &trusted, &p);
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
        monthly::credit(&env, from, amount, false);
        bump_instance(&env);
    }

    /// One signature, and `by` gives `amount` every month: now, and once in each month
    /// after, `months` times in all. The token lets this pot take that much from them and
    /// no more, until `until_ledger`. Setting it again replaces it but keeps its day, so
    /// changing the amount never makes anyone pay twice in a month.
    pub fn give_monthly(env: Env, by: Address, amount: i128, months: u32, until_ledger: u32) {
        by.require_auth();
        member_of(&env, &by);
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if months == 0 || months > MAX_MONTHS {
            panic_with_error!(&env, Error::BadMonths);
        }
        let all = amount * months as i128;
        token_client(&env).approve(&by, &env.current_contract_address(), &all, &until_ledger);
        let now = env.ledger().timestamp();
        let m = Monthly {
            by: by.clone(),
            amount,
            left: months,
            next: monthly::of(&env, &by).map_or(now, |old| old.next),
        };
        MonthlySet { by, amount, months }.publish(&env);
        if m.next <= now {
            monthly::take(&env, m);
        } else {
            monthly::save(&env, m);
        }
        bump_instance(&env);
    }

    /// Takes a monthly payment that is due. Anyone may call it and nobody has to sign:
    /// it can only do what the giver agreed to, so a family doesn't depend on our server.
    pub fn collect(env: Env, from: Address) {
        let m = giving(&env, &from);
        if env.ledger().timestamp() < m.next {
            panic_with_error!(&env, Error::NotDue);
        }
        monthly::take(&env, m);
        bump_instance(&env);
    }

    /// Ends a monthly payment, and the token's permission with it.
    pub fn stop_monthly(env: Env, by: Address) {
        by.require_auth();
        let mut m = giving(&env, &by);
        token_client(&env).approve(&by, &env.current_contract_address(), &0, &0);
        m.left = 0;
        MonthlySet {
            by,
            amount: m.amount,
            months: 0,
        }
        .publish(&env);
        monthly::save(&env, m);
        bump_instance(&env);
    }

    /// Everyone's monthly payment. One with nothing left has ended.
    pub fn monthly(env: Env) -> Vec<Monthly> {
        monthly::all(&env)
    }

    // --------------------------------------------------------------- money out

    /// Pay a bill. Within the spender's limits it pays at once; otherwise it is
    /// held for the family. Payments to a member's own address are always held.
    /// `to` may be muxed: an anchor's address plus the id of one bank account.
    pub fn pay(
        env: Env,
        spender: Address,
        to: MuxedAddress,
        amount: i128,
        category: Symbol,
        note: String,
        receipt: Option<BytesN<32>>,
    ) -> PayOutcome {
        spender.require_auth();
        let me = member_of(&env, &spender);
        if !categories().contains(&category) {
            panic_with_error!(&env, Error::BadCategory);
        }
        check_payment(&env, &to, amount, &note);

        let reason = try_alone(&env, &me, &to, amount);
        let mut bill = new_bill(&env, spender, to, amount, category, note, receipt, reason);
        if reason == HoldReason::None {
            pay_out(&env, &mut bill, false);
        } else {
            hold(&env, &bill);
        }
        bump_instance(&env);
        PayOutcome {
            bill_id: bill.id,
            status: bill.status,
            reason,
        }
    }

    /// A sibling (or the carer) approves someone else's held bill. When it has
    /// enough approvals it is paid. Approved bills don't use the requester's limits.
    pub fn approve(env: Env, approver: Address, bill_id: u64) -> BillStatus {
        approver.require_auth();
        if member_of(&env, &approver).role == Role::Parent {
            panic_with_error!(&env, Error::NotSibling);
        }
        let mut bill = load_held_bill(&env, bill_id);
        // Nobody approves what they asked for, or a payment to themselves.
        if bill.requester == approver || bill.to.address() == approver {
            panic_with_error!(&env, Error::OwnBill);
        }
        if bill.approvals.contains(&approver) {
            panic_with_error!(&env, Error::AlreadyApproved);
        }
        bill.approvals.push_back(approver.clone());
        let approvals = still_voters(&env, &bill.approvals);
        Approved {
            bill_id,
            by: approver,
            approvals,
        }
        .publish(&env);

        if is_approved(&env, &bill, approvals) {
            pay_out(&env, &mut bill, true);
        } else {
            save_bill(&env, &bill);
        }
        bump_instance(&env);
        bill.status
    }

    /// A sibling (or the carer) declines someone else's held bill.
    pub fn decline(env: Env, by: Address, bill_id: u64) {
        by.require_auth();
        if member_of(&env, &by).role == Role::Parent {
            panic_with_error!(&env, Error::NotSibling);
        }
        let mut bill = load_held_bill(&env, bill_id);
        if bill.requester == by {
            panic_with_error!(&env, Error::OwnBill);
        }
        close(&env, &mut bill, BillStatus::Declined);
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
        close(&env, &mut bill, BillStatus::Cancelled);
        Cancelled { bill_id, by }.publish(&env);
    }

    /// An emergency (a hospital bill): held for the family like any big bill, but
    /// it may use the reserve, and one yes pays it if it fits the payee's own limit
    /// or what is left of the reserve this period (see `emergency_approvals`).
    pub fn emergency(
        env: Env,
        requester: Address,
        to: MuxedAddress,
        amount: i128,
        note: String,
    ) -> PayOutcome {
        requester.require_auth();
        member_of(&env, &requester);
        check_payment(&env, &to, amount, &note);
        // Nobody routes an emergency to a family member.
        if is_member(&env, &to.address()) {
            panic_with_error!(&env, Error::BadChange);
        }
        let bill = new_bill(
            &env,
            requester,
            to,
            amount,
            symbol_short!("hospital"),
            note,
            None,
            HoldReason::Emergency,
        );
        hold(&env, &bill);
        bump_instance(&env);
        PayOutcome {
            bill_id: bill.id,
            status: bill.status,
            reason: bill.reason,
        }
    }

    /// Pays an emergency that nobody answered within the family's wait, so a
    /// parent in hospital isn't stuck when the siblings are asleep or offline.
    /// Any member can call it. Only for a trusted payee, and only from what is left
    /// of the reserve this period, which it shares with emergencies paid on one yes.
    /// Until the wait is over, any sibling can still approve or decline it.
    pub fn release(env: Env, by: Address, bill_id: u64) -> BillStatus {
        by.require_auth();
        member_of(&env, &by);
        let mut bill = load_held_bill(&env, bill_id);
        if bill.reason != HoldReason::Emergency {
            panic_with_error!(&env, Error::BillNotHeld);
        }
        let wait = config(&env).emergency_wait;
        if wait == 0 || env.ledger().timestamp() < bill.created_at.saturating_add(wait) {
            panic_with_error!(&env, Error::TooEarly);
        }
        if find_payee(&env, &bill.to).is_none() {
            panic_with_error!(&env, Error::NotTrusted);
        }
        if !charge_reserve(&env, bill.amount) {
            panic_with_error!(&env, Error::OverReserve);
        }
        pay_out(&env, &mut bill, false);
        bump_instance(&env);
        Released { bill_id, by }.publish(&env);
        bill.status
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
    /// vote, and the asker's own yes counts if they vote. See `votes_needed`.
    pub fn propose(env: Env, by: Address, change: Change) -> u64 {
        by.require_auth();
        let me = member_of(&env, &by);
        check_change(&env, &change);
        let id = next_proposal_id(&env);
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
        if me.role != Role::Parent {
            p.yes.push_back(by.clone());
            Voted { id, by, yes: true }.publish(&env);
            settle(&env, &mut p);
        }
        save_proposal(&env, &p);
        bump_instance(&env);
        id
    }

    /// A sibling or carer votes. When enough agree, the change is applied at once;
    /// when it can no longer get enough, it is closed.
    pub fn vote(env: Env, by: Address, id: u64, yes: bool) -> ProposalStatus {
        by.require_auth();
        if members(&env)
            .iter()
            .all(|m| m.addr != by || m.role == Role::Parent)
        {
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
        for id in page(from_id, limit, next) {
            out.push_back(load_bill(&env, id));
        }
        out
    }

    /// What `who` can still pay alone today and this period.
    pub fn allowance(env: Env, who: Address) -> Allowance {
        let me = member_of(&env, &who);
        let s = spend_of(&env, &who);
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

    /// How many yes votes `change` would need today: a majority, and at least as many
    /// people as it takes to pay a held bill unless it only makes a rule stricter.
    pub fn votes_needed(env: Env, change: Change) -> u32 {
        yes_needed(&env, &change)
    }

    /// Proposals from `from_id` upward, at most `limit` (capped at 50).
    pub fn proposals(env: Env, from_id: u64, limit: u32) -> Vec<Proposal> {
        let next: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextProposal)
            .unwrap();
        let mut out = Vec::new(&env);
        for id in page(from_id, limit, next) {
            out.push_back(load_proposal(&env, id));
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

    /// What is left of the reserve this period for emergencies paid on one yes, or
    /// on none. Bigger ones need the usual approvals.
    pub fn emergency_left(env: Env) -> i128 {
        spend::emergency_left(&env)
    }

    /// How many approvals an emergency of `amount` to `to` would need now: one if it
    /// fits the payee's own limit or what is left of the reserve, else the family's
    /// usual number.
    pub fn emergency_approvals(env: Env, to: MuxedAddress, amount: i128) -> u32 {
        spend::emergency_approvals(&env, &to, amount)
    }

    /// What the pot can still pay `payee` this period under its own limit.
    pub fn payee_left(env: Env, payee: MuxedAddress) -> i128 {
        spend::payee_left(&env, &payee)
    }

    pub fn period_now(env: Env) -> u64 {
        current_period(&env)
    }

    pub fn categories(env: Env) -> Vec<Symbol> {
        Vec::from_array(&env, categories())
    }
}

// --------------------------------------------------------------------- helpers

/// The monthly payment of `who`, if it still has months to run.
fn giving(env: &Env, who: &Address) -> Monthly {
    match monthly::of(env, who) {
        Some(m) if m.left > 0 => m,
        _ => panic_with_error!(env, Error::NoMonthly),
    }
}

/// What every payment out has to get right, whoever asks for it.
fn check_payment(env: &Env, to: &MuxedAddress, amount: i128, note: &String) {
    if amount <= 0 {
        panic_with_error!(env, Error::BadAmount);
    }
    if note.len() > MAX_TEXT {
        panic_with_error!(env, Error::TextTooLong);
    }
    if to.address() == env.current_contract_address() {
        panic_with_error!(env, Error::PayToPot);
    }
    if balance(env) < amount {
        panic_with_error!(env, Error::InsufficientFunds);
    }
}

#[allow(clippy::too_many_arguments)]
fn new_bill(
    env: &Env,
    requester: Address,
    to: MuxedAddress,
    amount: i128,
    category: Symbol,
    note: String,
    receipt: Option<BytesN<32>>,
    reason: HoldReason,
) -> Bill {
    Bill {
        id: next_bill_id(env),
        requester,
        to,
        amount,
        category,
        note,
        receipt,
        status: BillStatus::Held,
        reason,
        approvals: Vec::new(env),
        created_at: env.ledger().timestamp(),
        settled_at: 0,
    }
}

/// Keeps a bill waiting and tells the family.
fn hold(env: &Env, bill: &Bill) {
    save_bill(env, bill);
    Held {
        bill_id: bill.id,
        requester: bill.requester.clone(),
        to: bill.to.clone(),
        amount: bill.amount,
        category: bill.category.clone(),
        reason: bill.reason as u32,
    }
    .publish(env);
}

/// Ends a held bill without paying it.
fn close(env: &Env, bill: &mut Bill, status: BillStatus) {
    bill.status = status;
    bill.settled_at = env.ledger().timestamp();
    save_bill(env, bill);
    bump_instance(env);
}
