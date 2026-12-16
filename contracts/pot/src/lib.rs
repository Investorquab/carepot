#![no_std]
//! Carepot family pot.
//!
//! One contract per family. Siblings pay in (through the app, or to their own
//! W deposit address on this contract); the parent and the carer pay bills
//! within limits fixed at creation; anything over a limit, or paid to a
//! member's own address, is held until enough other siblings approve.
//! There is no admin: nobody, including whoever deployed it, can move money
//! outside these rules.

mod error;
mod events;
mod types;

#[cfg(test)]
mod test;

pub use error::Error;
pub use types::*;

use events::{Approved, Cancelled, Contributed, Declined, Held, Paid};
use soroban_sdk::{
    contract, contractimpl, panic_with_error, symbol_short, token, Address, BytesN, Env, String,
    Symbol, Vec,
};

const MIN_MEMBERS: u32 = 2;
const MAX_MEMBERS: u32 = 10;
const MAX_TEXT: u32 = 140;
const MAX_PAGE: u32 = 50;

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

#[contract]
pub struct Pot;

#[contractimpl]
impl Pot {
    /// Create the pot. Members get W deposit ids 1, 2, 3... in the order given.
    pub fn __constructor(env: Env, token: Address, config: Config, members: Vec<MemberInput>) {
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

        let mut stored: Vec<Member> = Vec::new(&env);
        let mut siblings: u32 = 0;
        let mut parents: u32 = 0;
        for (i, m) in members.iter().enumerate() {
            for prev in stored.iter() {
                if prev.addr == m.addr {
                    panic_with_error!(&env, Error::DuplicateMember);
                }
            }
            if m.day_limit < 0 || m.period_limit < 0 || m.day_limit > m.period_limit {
                panic_with_error!(&env, Error::BadLimits);
            }
            if m.name.is_empty() || m.name.len() > MAX_TEXT || m.city.len() > MAX_TEXT {
                panic_with_error!(&env, Error::TextTooLong);
            }
            match m.role {
                Role::Sibling | Role::Carer => {
                    siblings += 1;
                    if m.role == Role::Sibling && m.weight == 0 {
                        panic_with_error!(&env, Error::BadWeight);
                    }
                }
                Role::Parent => parents += 1,
            }
            if m.weight > 1_000 {
                panic_with_error!(&env, Error::BadWeight);
            }
            stored.push_back(Member {
                addr: m.addr.clone(),
                name: m.name.clone(),
                city: m.city.clone(),
                role: m.role,
                weight: m.weight,
                day_limit: m.day_limit,
                period_limit: m.period_limit,
                mux_id: (i as u64) + 1,
            });
        }
        if parents == 0 {
            panic_with_error!(&env, Error::NoParent);
        }
        // A sibling or carer who asks needs `approvals_needed` others to approve.
        if config.approvals_needed == 0 || config.approvals_needed + 1 > siblings {
            panic_with_error!(&env, Error::BadApprovals);
        }

        let s = env.storage().instance();
        s.set(&DataKey::Config, &config);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Start, &env.ledger().timestamp());
        s.set(&DataKey::Members, &stored);
        s.set(&DataKey::NextBill, &1u64);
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
        let reason = if is_member(&env, &to) {
            HoldReason::ToMember
        } else if spend.day_spent + amount > me.day_limit {
            HoldReason::OverDayLimit
        } else if spend.period_spent + amount > me.period_limit {
            HoldReason::OverPeriodLimit
        } else {
            HoldReason::None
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
            spend.day_spent += amount;
            spend.period_spent += amount;
            let key = DataKey::Spend(spender.clone());
            env.storage().persistent().set(&key, &spend);
            bump(&env, &key);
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

        let cfg = config(&env);
        if count >= cfg.approvals_needed {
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

    // ------------------------------------------------------------------- reads

    pub fn info(env: Env) -> PotInfo {
        let s = env.storage().instance();
        PotInfo {
            config: config(&env),
            token: s.get(&DataKey::Token).unwrap(),
            started_at: s.get(&DataKey::Start).unwrap(),
            members: members(&env),
            next_bill_id: s.get(&DataKey::NextBill).unwrap(),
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

    pub fn period_now(env: Env) -> u64 {
        current_period(&env)
    }

    pub fn categories(env: Env) -> Vec<Symbol> {
        Vec::from_array(&env, categories())
    }
}

// --------------------------------------------------------------------- helpers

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
