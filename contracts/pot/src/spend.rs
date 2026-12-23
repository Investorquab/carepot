//! Money leaving the pot: what may be paid without asking, and the payment itself.

use crate::{
    events::Paid,
    store::{
        balance, config, emergency_used, find_payee, is_member, payee_spend_of, save_bill,
        save_emergency_used, save_payee_spend, save_spend, spend_of, token_client,
    },
    Bill, BillStatus, Error, HoldReason, Member, Role,
};
use soroban_sdk::{panic_with_error, Env, MuxedAddress};

/// Decides whether `me` may pay `to` alone, and if so counts it against the limit
/// it used. Anything but `HoldReason::None` waits for the family.
pub fn try_alone(env: &Env, me: &Member, to: &MuxedAddress, amount: i128) -> HoldReason {
    if is_member(env, &to.address()) {
        return HoldReason::ToMember;
    }
    if find_payee(env, to).is_none() {
        return HoldReason::NewPayee;
    }
    let keeps_reserve = balance(env) - amount >= config(env).reserve;

    // A payee's own limit is for the people who spend (parents and carers), and
    // comes first: a hospital bill that fits it leaves their own limits alone.
    if me.role != Role::Sibling && amount <= payee_left(env, to) {
        if !keeps_reserve {
            return HoldReason::UsesReserve;
        }
        charge_payee(env, to, amount);
        return HoldReason::None;
    }

    let mut spent = spend_of(env, &me.addr);
    if spent.day_spent + amount > me.day_limit {
        return HoldReason::OverDayLimit;
    }
    if spent.period_spent + amount > me.period_limit {
        return HoldReason::OverPeriodLimit;
    }
    if !keeps_reserve {
        return HoldReason::UsesReserve;
    }
    spent.day_spent += amount;
    spent.period_spent += amount;
    save_spend(env, &me.addr, &spent);
    HoldReason::None
}

/// What is left this period of a payee's own limit. Zero for anyone the family
/// hasn't trusted, and for trusted payees with no limit of their own.
pub fn payee_left(env: &Env, to: &MuxedAddress) -> i128 {
    match find_payee(env, to) {
        // A vote can lower the limit below what was already paid.
        Some(p) => (p.limit - payee_spend_of(env, to).spent).max(0),
        None => 0,
    }
}

fn charge_payee(env: &Env, to: &MuxedAddress, amount: i128) {
    let mut s = payee_spend_of(env, to);
    s.spent += amount;
    save_payee_spend(env, to, &s);
}

/// What is left of the reserve this period for emergencies that fewer people than
/// usual agreed to: those paid on one yes, and those nobody answered.
pub fn emergency_left(env: &Env) -> i128 {
    (config(env).reserve - emergency_used(env)).max(0)
}

/// Takes an emergency out of what is left of the reserve, if it fits.
pub fn charge_reserve(env: &Env, amount: i128) -> bool {
    let fits = amount <= emergency_left(env);
    if fits {
        save_emergency_used(env, emergency_used(env) + amount);
    }
    fits
}

/// How many approvals an emergency needs. One is enough if it fits what the family
/// lets this payee receive on its own, or what is left of the reserve. Anything
/// bigger needs the usual number, so a single yes never moves more than the family
/// already decided it may.
pub fn emergency_approvals(env: &Env, to: &MuxedAddress, amount: i128) -> u32 {
    if amount <= payee_left(env, to) || amount <= emergency_left(env) {
        1
    } else {
        config(env).approvals_needed
    }
}

/// Is `bill` approved, now that `approvals` people have said yes? An emergency that
/// got through with fewer than usual is counted against what let it through.
pub fn is_approved(env: &Env, bill: &Bill, approvals: u32) -> bool {
    if approvals >= config(env).approvals_needed {
        return true;
    }
    if bill.reason != HoldReason::Emergency
        || approvals < emergency_approvals(env, &bill.to, bill.amount)
    {
        return false;
    }
    if bill.amount <= payee_left(env, &bill.to) {
        charge_payee(env, &bill.to, bill.amount);
        true
    } else {
        charge_reserve(env, bill.amount)
    }
}

/// Pays a bill out of the pot and records it.
pub fn pay_out(env: &Env, bill: &mut Bill, approved: bool) {
    if balance(env) < bill.amount {
        panic_with_error!(env, Error::InsufficientFunds);
    }
    bill.status = BillStatus::Paid;
    bill.settled_at = env.ledger().timestamp();
    save_bill(env, bill);
    token_client(env).transfer(&env.current_contract_address(), &bill.to, &bill.amount);
    Paid {
        bill_id: bill.id,
        requester: bill.requester.clone(),
        to: bill.to.clone(),
        amount: bill.amount,
        category: bill.category.clone(),
        approved,
    }
    .publish(env);
}
