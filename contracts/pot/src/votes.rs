//! Rule changes: which are allowed, how many yes votes each needs, and applying them.

use crate::{
    events::Decided,
    monthly,
    store::{config, find_payee, member_of, members, next_mux_id, payees, still_voters, voters},
    Change, DataKey, Error, Member, MemberInput, Payee, Proposal, ProposalStatus, Role,
    MAX_EMERGENCY_WAIT, MAX_MEMBERS, MAX_PAYEES, MAX_TEXT,
};
use soroban_sdk::{panic_with_error, symbol_short, Env, MuxedAddress, String, Symbol, Vec};

/// How many yes votes a change needs.
///
/// A held bill takes `approvals_needed` + 1 people: one asks, the others approve.
/// A rule that could let more money out must take at least as many, or a smaller
/// group could vote itself a way round the approvals: two of three siblings could
/// trust their own account and then call for an emergency. A plain majority is
/// enough to make a rule stricter, so the family can act fast on a lost phone.
pub fn yes_needed(env: &Env, c: &Change) -> u32 {
    let majority = voters(&members(env)) / 2 + 1;
    if is_stricter(env, c) {
        majority
    } else {
        majority.max(config(env).approvals_needed + 1)
    }
}

/// True only when a change can't let more money out than the rules do today.
fn is_stricter(env: &Env, c: &Change) -> bool {
    match c {
        Change::SetLimits(who, day, period) => members(env)
            .iter()
            .any(|m| &m.addr == who && *day <= m.day_limit && *period <= m.period_limit),
        // Shares say who should give what; no payment depends on them.
        Change::SetWeight(..) => true,
        Change::RemovePayee(..) => true,
        Change::SetPayeeLimit(addr, limit) => {
            find_payee(env, addr).is_some_and(|p| *limit <= p.limit)
        }
        Change::SetEmergencyWait(secs) => {
            let now = config(env).emergency_wait;
            *secs == 0 || (now != 0 && *secs >= now)
        }
        Change::SetApprovals(n) => *n >= config(env).approvals_needed,
        // A bigger reserve lets more out in emergencies, a smaller one frees more
        // for every day. Adding or removing people changes who decides.
        Change::TrustPayee(..)
        | Change::SetReserve(..)
        | Change::AddMember(..)
        | Change::RemoveMember(..) => false,
    }
}

/// Decides a proposal as soon as it has enough yes votes, or can't get them any more.
pub fn settle(env: &Env, p: &mut Proposal) {
    let needed = yes_needed(env, &p.change);
    if still_voters(env, &p.yes) >= needed {
        apply_change(env, &p.change);
        p.status = ProposalStatus::Passed;
    } else if voters(&members(env)) - still_voters(env, &p.no) < needed {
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

pub fn change_kind(c: &Change) -> Symbol {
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

// ---------------------------------------------------------------- what is allowed

fn check_limits(env: &Env, day: i128, period: i128) {
    if day < 0 || period < 0 || day > period {
        panic_with_error!(env, Error::BadLimits);
    }
}

/// A person joining the family, at creation or by vote.
pub fn check_new_member(env: &Env, existing: &Vec<Member>, m: &MemberInput) {
    if existing.iter().any(|x| x.addr == m.addr) {
        panic_with_error!(env, Error::DuplicateMember);
    }
    check_limits(env, m.day_limit, m.period_limit);
    // Siblings pay in and approve; they never spend alone.
    if m.role == Role::Sibling && (m.day_limit != 0 || m.period_limit != 0) {
        panic_with_error!(env, Error::CannotSpend);
    }
    if m.name.is_empty() || m.name.len() > MAX_TEXT || m.city.len() > MAX_TEXT {
        panic_with_error!(env, Error::TextTooLong);
    }
    if (m.role == Role::Sibling && m.weight == 0) || m.weight > 1_000 {
        panic_with_error!(env, Error::BadWeight);
    }
}

pub fn member_from(m: &MemberInput, mux_id: u64) -> Member {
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

/// Someone the family is about to trust, at creation or by vote.
pub fn check_new_payee(env: &Env, ms: &Vec<Member>, trusted: &Vec<Payee>, p: &Payee) {
    if p.limit < 0 {
        panic_with_error!(env, Error::BadLimits);
    }
    let base = p.addr.address();
    if ms.iter().any(|m| m.addr == base) || base == env.current_contract_address() {
        panic_with_error!(env, Error::BadChange);
    }
    if trusted.iter().any(|x| x.addr == p.addr) {
        panic_with_error!(env, Error::PayeeExists);
    }
    if trusted.len() >= MAX_PAYEES {
        panic_with_error!(env, Error::TooManyPayees);
    }
    if p.name.is_empty() || p.name.len() > MAX_TEXT {
        panic_with_error!(env, Error::TextTooLong);
    }
}

fn payee_from(addr: &MuxedAddress, name: &String, limit: i128) -> Payee {
    Payee {
        addr: addr.clone(),
        name: name.clone(),
        limit,
    }
}

/// Checks a change against the pot as it is now; panics if it can't apply.
pub fn check_change(env: &Env, c: &Change) {
    let ms = members(env);
    match c {
        Change::SetLimits(who, day, period) => {
            if member_of(env, who).role == Role::Sibling {
                panic_with_error!(env, Error::CannotSpend);
            }
            check_limits(env, *day, *period);
        }
        Change::SetWeight(who, w) => {
            if member_of(env, who).role != Role::Sibling || *w == 0 || *w > 1_000 {
                panic_with_error!(env, Error::BadWeight);
            }
        }
        Change::TrustPayee(addr, name, limit) => {
            check_new_payee(env, &ms, &payees(env), &payee_from(addr, name, *limit))
        }
        Change::SetPayeeLimit(addr, limit) => {
            if find_payee(env, addr).is_none() {
                panic_with_error!(env, Error::PayeeNotFound);
            }
            if *limit < 0 {
                panic_with_error!(env, Error::BadLimits);
            }
        }
        Change::RemovePayee(addr) => {
            if find_payee(env, addr).is_none() {
                panic_with_error!(env, Error::PayeeNotFound);
            }
        }
        Change::SetEmergencyWait(secs) => {
            if *secs > MAX_EMERGENCY_WAIT {
                panic_with_error!(env, Error::BadChange);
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
            if payees(env).iter().any(|p| p.addr.address() == m.addr) {
                panic_with_error!(env, Error::BadChange);
            }
            check_new_member(env, &ms, m);
        }
        Change::RemoveMember(who) => {
            let gone = member_of(env, who);
            let rest = without(env, &ms, |m| &m.addr == who);
            if gone.role == Role::Parent && !rest.iter().any(|m| m.role == Role::Parent) {
                panic_with_error!(env, Error::NoParent);
            }
            if config(env).approvals_needed + 1 > voters(&rest) {
                panic_with_error!(env, Error::BadApprovals);
            }
        }
    }
}

// ------------------------------------------------------------------- applying it

fn without(env: &Env, ms: &Vec<Member>, gone: impl Fn(&Member) -> bool) -> Vec<Member> {
    let mut rest = Vec::new(env);
    for m in ms.iter() {
        if !gone(&m) {
            rest.push_back(m);
        }
    }
    rest
}

fn apply_change(env: &Env, c: &Change) {
    // The pot may have changed since this was proposed.
    check_change(env, c);
    let s = env.storage().instance();
    let mut cfg = config(env);
    let mut ms = members(env);
    let mut ps = payees(env);
    match c {
        Change::SetLimits(who, day, period) => {
            let i = ms.iter().position(|m| &m.addr == who).unwrap() as u32;
            let mut m = ms.get(i).unwrap();
            m.day_limit = *day;
            m.period_limit = *period;
            ms.set(i, m);
        }
        Change::SetWeight(who, w) => {
            let i = ms.iter().position(|m| &m.addr == who).unwrap() as u32;
            let mut m = ms.get(i).unwrap();
            m.weight = *w;
            ms.set(i, m);
        }
        Change::TrustPayee(addr, name, limit) => ps.push_back(payee_from(addr, name, *limit)),
        Change::SetPayeeLimit(addr, limit) => {
            let i = ps.iter().position(|p| &p.addr == addr).unwrap() as u32;
            let mut p = ps.get(i).unwrap();
            p.limit = *limit;
            ps.set(i, p);
        }
        Change::RemovePayee(addr) => {
            let i = ps.iter().position(|p| &p.addr == addr).unwrap() as u32;
            ps.remove(i);
        }
        Change::SetEmergencyWait(secs) => cfg.emergency_wait = *secs,
        Change::SetReserve(r) => cfg.reserve = *r,
        Change::SetApprovals(n) => cfg.approvals_needed = *n,
        Change::AddMember(m) => ms.push_back(member_from(m, next_mux_id(env))),
        Change::RemoveMember(who) => {
            ms = without(env, &ms, |m| &m.addr == who);
            monthly::forget(env, who);
        }
    }
    s.set(&DataKey::Config, &cfg);
    s.set(&DataKey::Members, &ms);
    s.set(&DataKey::Payees, &ps);
}
