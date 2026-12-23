//! What the pot keeps on chain, and how long it lasts.

use crate::{
    Bill, BillStatus, Config, DataKey, Error, Member, Payee, PayeeSpend, Proposal, Role, SpendState,
};
use soroban_sdk::{panic_with_error, token, Address, Env, MuxedAddress, Vec};

/// Ledgers in a day, at 5 seconds each.
const DAY_LEDGERS: u32 = 17_280;
/// Every write renews what it touched to last 30 days. The threshold has to be
/// above the network's own minimum for new entries (7 days), or a new bill would
/// never be renewed at all.
const TTL_EXTEND: u32 = 30 * DAY_LEDGERS;
const TTL_THRESHOLD: u32 = 29 * DAY_LEDGERS;

pub fn bump(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

// ------------------------------------------------------------------ the family

pub fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

pub fn members(env: &Env) -> Vec<Member> {
    env.storage().instance().get(&DataKey::Members).unwrap()
}

pub fn payees(env: &Env) -> Vec<Payee> {
    env.storage().instance().get(&DataKey::Payees).unwrap()
}

pub fn member_of(env: &Env, who: &Address) -> Member {
    match members(env).iter().find(|m| &m.addr == who) {
        Some(m) => m,
        None => panic_with_error!(env, Error::NotMember),
    }
}

pub fn is_member(env: &Env, who: &Address) -> bool {
    members(env).iter().any(|m| &m.addr == who)
}

/// A trusted payee, matched on its whole address. For a bank account that is the
/// anchor's address and the account's own id, so trusting one bank account says
/// nothing about any other the same anchor pays out to.
pub fn find_payee(env: &Env, who: &MuxedAddress) -> Option<Payee> {
    payees(env).iter().find(|p| &p.addr == who)
}

/// Siblings and carers: the people who approve bills and vote.
pub fn voters(ms: &Vec<Member>) -> u32 {
    ms.iter().filter(|m| m.role != Role::Parent).count() as u32
}

/// How many of `people` are siblings or carers today. An approval or a vote from
/// someone the family has since removed doesn't count.
pub fn still_voters(env: &Env, people: &Vec<Address>) -> u32 {
    let ms = members(env);
    people
        .iter()
        .filter(|a| ms.iter().any(|m| &m.addr == a && m.role != Role::Parent))
        .count() as u32
}

// -------------------------------------------------------------- money and time

pub fn token_client(env: &Env) -> token::Client<'_> {
    let t: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::Client::new(env, &t)
}

pub fn balance(env: &Env) -> i128 {
    token_client(env).balance(&env.current_contract_address())
}

fn elapsed(env: &Env) -> u64 {
    let start: u64 = env.storage().instance().get(&DataKey::Start).unwrap();
    env.ledger().timestamp().saturating_sub(start)
}

pub fn current_period(env: &Env) -> u64 {
    elapsed(env) / config(env).period_secs
}

/// What `who` has spent alone today and this period, starting again from zero
/// when a new day or period has begun.
pub fn spend_of(env: &Env, who: &Address) -> SpendState {
    let day = elapsed(env) / config(env).day_secs;
    let period = current_period(env);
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

pub fn save_spend(env: &Env, who: &Address, s: &SpendState) {
    let key = DataKey::Spend(who.clone());
    env.storage().persistent().set(&key, s);
    bump(env, &key);
}

/// A muxed address can't be a storage key, so its two parts are.
fn payee_key(who: &MuxedAddress) -> DataKey {
    DataKey::PayeeSpend(who.address(), who.id())
}

/// What the pot has paid `who` this period under its own limit.
pub fn payee_spend_of(env: &Env, who: &MuxedAddress) -> PayeeSpend {
    let period = current_period(env);
    let s: PayeeSpend = env
        .storage()
        .persistent()
        .get(&payee_key(who))
        .unwrap_or_default();
    if s.period == period {
        s
    } else {
        PayeeSpend { period, spent: 0 }
    }
}

pub fn save_payee_spend(env: &Env, who: &MuxedAddress, s: &PayeeSpend) {
    let key = payee_key(who);
    env.storage().persistent().set(&key, s);
    bump(env, &key);
}

/// Emergency money that has left on one yes, or on none, this period.
pub fn emergency_used(env: &Env) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::EmergencyUsed(current_period(env)))
        .unwrap_or(0)
}

pub fn save_emergency_used(env: &Env, used: i128) {
    let key = DataKey::EmergencyUsed(current_period(env));
    env.storage().persistent().set(&key, &used);
    bump(env, &key);
}

// --------------------------------------------------------- bills and proposals

/// The next id from a counter in the pot's own entry.
fn take_id(env: &Env, counter: &DataKey) -> u64 {
    let s = env.storage().instance();
    let id: u64 = s.get(counter).unwrap();
    s.set(counter, &(id + 1));
    id
}

pub fn next_bill_id(env: &Env) -> u64 {
    take_id(env, &DataKey::NextBill)
}

pub fn next_proposal_id(env: &Env) -> u64 {
    take_id(env, &DataKey::NextProposal)
}

pub fn next_mux_id(env: &Env) -> u64 {
    take_id(env, &DataKey::NextMux)
}

pub fn load_bill(env: &Env, id: u64) -> Bill {
    match env.storage().persistent().get(&DataKey::Bill(id)) {
        Some(b) => b,
        None => panic_with_error!(env, Error::BillNotFound),
    }
}

/// A bill that is still waiting; anything else is refused.
pub fn load_held_bill(env: &Env, id: u64) -> Bill {
    let bill = load_bill(env, id);
    if bill.status != BillStatus::Held {
        panic_with_error!(env, Error::BillNotHeld);
    }
    bill
}

pub fn save_bill(env: &Env, bill: &Bill) {
    let key = DataKey::Bill(bill.id);
    env.storage().persistent().set(&key, bill);
    bump(env, &key);
}

pub fn load_proposal(env: &Env, id: u64) -> Proposal {
    match env.storage().persistent().get(&DataKey::Proposal(id)) {
        Some(p) => p,
        None => panic_with_error!(env, Error::ProposalNotFound),
    }
}

pub fn save_proposal(env: &Env, p: &Proposal) {
    let key = DataKey::Proposal(p.id);
    env.storage().persistent().set(&key, p);
    bump(env, &key);
}
