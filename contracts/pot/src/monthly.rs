//! Money that comes in by itself: a member signs once, and the pot may take the same
//! amount from their own account once a month. The token holds the permission (an
//! allowance for this pot alone), so the most the pot could ever take is what was signed.

use crate::{
    events::Contributed,
    store::{bump, config, current_period, token_client},
    DataKey, Monthly,
};
use soroban_sdk::{Address, Env, Vec};

/// Every member's monthly payment, also the ones that have ended.
pub fn all(env: &Env) -> Vec<Monthly> {
    env.storage()
        .instance()
        .get(&DataKey::Monthly)
        .unwrap_or(Vec::new(env))
}

pub fn of(env: &Env, who: &Address) -> Option<Monthly> {
    all(env).iter().find(|m| &m.by == who)
}

pub fn save(env: &Env, m: Monthly) {
    let mut ms = all(env);
    match ms.iter().position(|x| x.by == m.by) {
        Some(i) => ms.set(i as u32, m),
        None => ms.push_back(m),
    }
    env.storage().instance().set(&DataKey::Monthly, &ms);
}

/// Someone who has left the family gives nothing more.
pub fn forget(env: &Env, who: &Address) {
    let mut ms = all(env);
    if let Some(i) = ms.iter().position(|m| &m.by == who) {
        ms.remove(i as u32);
        env.storage().instance().set(&DataKey::Monthly, &ms);
    }
}

/// Moves one month's money from its giver into the pot. The next one can be taken a whole
/// month from now, so nobody pays twice in a month, and a month that nobody collected
/// is not made up for later.
pub fn take(env: &Env, mut m: Monthly) {
    let pot = env.current_contract_address();
    m.left -= 1;
    m.next = env.ledger().timestamp() + config(env).period_secs;
    save(env, m.clone());
    token_client(env).transfer_from(&pot, &m.by, &pot, &m.amount);
    credit(env, m.by, m.amount, true);
}

/// Counts what a member paid in from their own account as theirs.
pub fn credit(env: &Env, from: Address, amount: i128, monthly: bool) {
    let period = current_period(env);
    let p = env.storage().persistent();
    for key in [
        DataKey::Given(from.clone(), period),
        DataKey::GivenTotal(from.clone()),
    ] {
        let before: i128 = p.get(&key).unwrap_or(0);
        p.set(&key, &(before + amount));
        bump(env, &key);
    }
    Contributed {
        from,
        amount,
        period,
        monthly,
    }
    .publish(env);
}
