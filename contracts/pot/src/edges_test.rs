#![cfg(test)]
//! Every limit at its exact edge: the last value that is allowed, and the first
//! that isn't. Written after a mutation run, which changes the contract one
//! operator at a time and asks whether any test notices.
extern crate std;

use super::test::*;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    vec,
    xdr::{ContractEventBody, ScVal},
};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// What a family is created from: two siblings and their mother, unless a test changes it.
struct Plan {
    config: Config,
    members: Vec<MemberInput>,
    payees: Vec<Payee>,
}

/// Creates a pot from the plan after `edit`; returns the contract's error, if it refuses.
fn creating(edit: impl FnOnce(&Env, &mut Plan)) -> Option<u32> {
    let env = Env::default();
    env.mock_all_auths();
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let someone = || Address::generate(&env);
    let mut plan = Plan {
        config: cfg(&env, 1),
        members: vec![
            &env,
            member(&env, &someone(), "A", Role::Sibling, 1, 0, 0),
            member(&env, &someone(), "B", Role::Sibling, 1, 0, 0),
            member(&env, &someone(), "Mum", Role::Parent, 0, 10, 100),
        ],
        payees: Vec::new(&env),
    };
    edit(&env, &mut plan);
    let Plan {
        config,
        members,
        payees,
    } = plan;
    let made = catch_unwind(AssertUnwindSafe(|| {
        env.register(Pot, (token, config, members, payees));
    }));
    made.err().map(|why| {
        let text = why
            .downcast_ref::<std::string::String>()
            .expect("a contract error");
        let (_, rest) = text
            .split_once("Error(Contract, #")
            .expect("a contract error");
        rest.split(')').next().unwrap().parse().unwrap()
    })
}

const OK: Option<u32> = None;
fn no(e: Error) -> Option<u32> {
    Some(e as u32)
}

fn text(env: &Env, len: usize) -> String {
    String::from_str(env, &"x".repeat(len))
}

fn last(plan: &Plan) -> MemberInput {
    plan.members.last().unwrap()
}

fn replace_last(plan: &mut Plan, m: MemberInput) {
    plan.members.set(plan.members.len() - 1, m);
}

fn replace_first(plan: &mut Plan, edit: impl FnOnce(&mut MemberInput)) {
    let mut m = plan.members.first().unwrap();
    edit(&mut m);
    plan.members.set(0, m);
}

#[test]
fn a_family_has_three_to_ten_people_and_a_parent() {
    let with = |n: u32| {
        creating(|env, p| {
            let mum = last(p);
            p.members = Vec::new(env);
            for _ in 1..n {
                let who = Address::generate(env);
                p.members
                    .push_back(member(env, &who, "S", Role::Sibling, 1, 0, 0));
            }
            p.members.push_back(mum);
        })
    };
    assert_eq!(with(2), no(Error::TooFewMembers));
    assert_eq!(with(3), OK);
    assert_eq!(with(10), OK);
    assert_eq!(with(11), no(Error::TooManyMembers));

    let nobody_to_care_for = creating(|env, p| {
        let who = Address::generate(env);
        replace_last(p, member(env, &who, "C", Role::Sibling, 1, 0, 0));
    });
    assert_eq!(nobody_to_care_for, no(Error::NoParent));
}

#[test]
fn a_familys_settings_have_edges() {
    let set = |edit: fn(&Env, &mut Config)| creating(|env, p| edit(env, &mut p.config));
    assert_eq!(set(|_, c| c.day_secs = 0), no(Error::BadPeriods));
    assert_eq!(set(|_, c| c.period_secs = c.day_secs), OK);
    assert_eq!(
        set(|_, c| c.period_secs = c.day_secs - 1),
        no(Error::BadPeriods)
    );
    assert_eq!(set(|env, c| c.name = text(env, 0)), no(Error::TextTooLong));
    assert_eq!(set(|env, c| c.name = text(env, 140)), OK);
    assert_eq!(
        set(|env, c| c.name = text(env, 141)),
        no(Error::TextTooLong)
    );
    assert_eq!(set(|_, c| c.reserve = 1), OK);
    assert_eq!(set(|_, c| c.reserve = -1), no(Error::BadLimits));
    assert_eq!(set(|_, c| c.emergency_wait = 604_800), OK); // seven days
    assert_eq!(
        set(|_, c| c.emergency_wait = 604_801),
        no(Error::BadPeriods)
    );
    // Two siblings: one asks, so at most one can approve.
    assert_eq!(set(|_, c| c.approvals_needed = 0), no(Error::BadApprovals));
    assert_eq!(set(|_, c| c.approvals_needed = 1), OK);
    assert_eq!(set(|_, c| c.approvals_needed = 2), no(Error::BadApprovals));
}

#[test]
fn a_persons_details_have_edges() {
    let sibling =
        |edit: fn(&Env, &mut MemberInput)| creating(|env, p| replace_first(p, |m| edit(env, m)));
    assert_eq!(
        sibling(|env, m| m.name = text(env, 0)),
        no(Error::TextTooLong)
    );
    assert_eq!(sibling(|env, m| m.name = text(env, 140)), OK);
    assert_eq!(
        sibling(|env, m| m.name = text(env, 141)),
        no(Error::TextTooLong)
    );
    assert_eq!(sibling(|env, m| m.city = text(env, 0)), OK);
    assert_eq!(sibling(|env, m| m.city = text(env, 140)), OK);
    assert_eq!(
        sibling(|env, m| m.city = text(env, 141)),
        no(Error::TextTooLong)
    );
    assert_eq!(sibling(|_, m| m.weight = 0), no(Error::BadWeight));
    assert_eq!(sibling(|_, m| m.weight = 1_000), OK);
    assert_eq!(sibling(|_, m| m.weight = 1_001), no(Error::BadWeight));

    let limits = |day: i128, period: i128| {
        creating(|_, p| {
            let mum = MemberInput {
                day_limit: day,
                period_limit: period,
                ..last(p)
            };
            replace_last(p, mum);
        })
    };
    assert_eq!(limits(0, 0), OK);
    assert_eq!(limits(100, 100), OK);
    assert_eq!(limits(101, 100), no(Error::BadLimits));
    assert_eq!(limits(-1, 100), no(Error::BadLimits));
    assert_eq!(limits(-2, -1), no(Error::BadLimits));
}

#[test]
fn a_trusted_payees_details_have_edges() {
    let trusting = |n: usize, name: usize, limit: i128| {
        creating(|env, p| {
            for _ in 0..n {
                p.payees.push_back(Payee {
                    addr: Address::generate(env).into(),
                    name: text(env, name),
                    limit,
                });
            }
        })
    };
    assert_eq!(trusting(20, 10, 0), OK);
    assert_eq!(trusting(21, 10, 0), no(Error::TooManyPayees));
    assert_eq!(trusting(1, 0, 0), no(Error::TextTooLong));
    assert_eq!(trusting(1, 140, 0), OK);
    assert_eq!(trusting(1, 141, 0), no(Error::TextTooLong));
    assert_eq!(trusting(1, 10, i128::MAX), OK);
    assert_eq!(trusting(1, 10, -1), no(Error::BadLimits));
}

#[test]
fn rule_changes_have_the_same_edges_as_creation() {
    let f = setup();
    let ask = |c: Change| f.pot.try_propose(&f.mama, &c).err().map(|e| e.unwrap());
    let refused = |e: Error| Some(e.into());

    assert_eq!(ask(Change::SetEmergencyWait(604_800)), None);
    assert_eq!(
        ask(Change::SetEmergencyWait(604_801)),
        refused(Error::BadChange)
    );
    assert_eq!(ask(Change::SetReserve(0)), None);
    assert_eq!(ask(Change::SetReserve(-1)), refused(Error::BadChange));
    assert_eq!(ask(Change::SetPayeeLimit((&f.pharmacy).into(), 0)), None);
    assert_eq!(
        ask(Change::SetPayeeLimit((&f.pharmacy).into(), -1)),
        refused(Error::BadLimits)
    );
    assert_eq!(ask(Change::SetWeight(f.kemi.clone(), 1_000)), None);
    assert_eq!(
        ask(Change::SetWeight(f.kemi.clone(), 1_001)),
        refused(Error::BadWeight)
    );
    assert_eq!(
        ask(Change::SetWeight(f.kemi.clone(), 0)),
        refused(Error::BadWeight)
    );
    // Three siblings and a carer: one asks, so at most three can approve.
    assert_eq!(ask(Change::SetApprovals(3)), None);
    assert_eq!(ask(Change::SetApprovals(4)), refused(Error::BadApprovals));
    assert_eq!(ask(Change::SetApprovals(0)), refused(Error::BadApprovals));
}

#[test]
fn nobody_can_be_removed_whose_approval_the_family_still_needs() {
    // Two approvals and four voters: one can go, a second can't.
    let f = setup_with(2);
    let out = |who: &Address| {
        f.pot
            .try_propose(&f.mama, &Change::RemoveMember(who.clone()))
            .err()
            .map(|e| e.unwrap())
    };
    assert_eq!(out(&f.dayo), None);
    let id = f
        .pot
        .propose(&f.tunde, &Change::RemoveMember(f.dayo.clone()));
    for who in [&f.bisi, &f.kemi] {
        f.pot.vote(who, &id, &true);
    }
    assert_eq!(f.pot.info().members.len(), 4);
    assert_eq!(out(&f.kemi), Some(Error::BadApprovals.into()));
    assert_eq!(out(&f.mama), Some(Error::NoParent.into()));
}

#[test]
fn one_of_two_parents_can_leave_the_pot() {
    let f = setup();
    let papa = Address::generate(&f.env);
    let joins = Change::AddMember(member(&f.env, &papa, "Papa", Role::Parent, 0, 10, 100));
    for change in [joins, Change::RemoveMember(papa.clone())] {
        let id = f.pot.propose(&f.tunde, &change);
        f.pot.vote(&f.bisi, &id, &true);
        assert_eq!(f.pot.vote(&f.kemi, &id, &true), ProposalStatus::Passed);
    }
    assert!(f.pot.info().members.iter().all(|m| m.addr != papa));
}

#[test]
fn notes_and_care_have_edges() {
    let f = funded();
    let pay = |len: usize| {
        let note = text(&f.env, len);
        let what = symbol_short!("food");
        f.pot
            .try_pay(&f.mama, &f.pharmacy, &1, &what, &note, &None)
            .is_ok()
    };
    assert!(pay(140));
    assert!(!pay(141));

    let care = |minutes: u32, len: usize| {
        let note = text(&f.env, len);
        f.pot
            .try_log_care(&f.dayo, &symbol_short!("visit"), &minutes, &note)
            .is_ok()
    };
    assert!(!care(0, 0));
    assert!(care(1, 140));
    assert!(care(1_440, 0));
    assert!(!care(1_441, 0));
    assert!(!care(1, 141));
}

/// The whole balance can go, and not one unit more.
#[test]
fn the_last_unit_in_the_pot_can_be_paid() {
    let f = funded(); // 2,000
    assert_eq!(
        f.pot
            .try_emergency(&f.mama, &f.pharmacy, &2_001, &s(&f.env, "")),
        Err(Ok(Error::InsufficientFunds.into()))
    );
    let all = f
        .pot
        .emergency(&f.mama, &f.pharmacy, &2_000, &s(&f.env, ""));
    f.pot.approve(&f.tunde, &all.bill_id);
    assert_eq!(f.pot.balance(), 0);
}

#[test]
fn a_day_is_a_day_and_a_period_is_a_period() {
    let f = funded();
    let start = 1_000_000;
    let left = |t: u64| {
        f.env.ledger().set_timestamp(start + t);
        let a = f.pot.allowance(&f.mama);
        (a.day_left, a.period_left)
    };
    assert_eq!(pay(&f, &f.mama, &f.pharmacy, 30).status, BillStatus::Paid);
    assert_eq!(left(1), (20, 270));
    assert_eq!(left(DAY - 1), (20, 270));
    assert_eq!(f.pot.period_now(), 0);
    assert_eq!(left(DAY), (50, 270));
    assert_eq!(left(MONTH - 1), (50, 270));
    assert_eq!(f.pot.period_now(), 0);
    assert_eq!(left(MONTH), (50, 300));
    assert_eq!(f.pot.period_now(), 1);
    assert_eq!(left(2 * MONTH), (50, 300));
    assert_eq!(f.pot.period_now(), 2);
}

#[test]
fn a_vote_stays_open_for_exactly_seven_days() {
    let f = setup();
    let ask = || f.pot.propose(&f.mama, &Change::SetReserve(5));
    let (first, second) = (ask(), ask());
    let closes = f.pot.proposal(&first).closes_at;
    assert_eq!(closes, 1_000_000 + 7 * DAY);
    f.env.ledger().set_timestamp(closes);
    assert_eq!(f.pot.vote(&f.tunde, &first, &true), ProposalStatus::Open);
    f.env.ledger().set_timestamp(closes + 1);
    assert_eq!(
        f.pot.try_vote(&f.tunde, &second, &true),
        Err(Ok(Error::ProposalClosed.into()))
    );
}

#[test]
fn the_ledger_says_whether_a_vote_passed() {
    let f = setup();
    let passed = || {
        let all = f.env.events().all();
        let ContractEventBody::V0(e) = all.events().last().unwrap().clone().body;
        let ScVal::Map(Some(fields)) = e.data else {
            panic!("no fields")
        };
        fields
            .iter()
            .find_map(|x| match (&x.key, &x.val) {
                (ScVal::Symbol(k), ScVal::Bool(v)) if k.0.as_slice() == b"passed" => Some(*v),
                _ => None,
            })
            .expect("a decision")
    };
    // Three of the four voters are needed: three yes votes pass it, two no votes close it.
    let ask = || f.pot.propose(&f.mama, &Change::SetReserve(5));
    let id = ask();
    f.pot.vote(&f.tunde, &id, &true);
    f.pot.vote(&f.bisi, &id, &true);
    f.pot.vote(&f.kemi, &id, &true);
    assert!(passed());
    let id = ask();
    f.pot.vote(&f.tunde, &id, &false);
    f.pot.vote(&f.bisi, &id, &false);
    assert!(!passed());
}

#[test]
fn lists_come_in_pages_of_at_most_fifty() {
    let f = funded();
    for i in 1..=55 {
        pay(&f, &f.mama, &f.clinic, i); // held: the clinic isn't trusted
        f.pot.propose(&f.mama, &Change::SetReserve(i));
    }
    assert_eq!(f.pot.bills(&0, &100).len(), 50);
    // Asking past the end gives nothing back, not an error.
    assert_eq!(f.pot.bills(&u64::MAX, &10).len(), 0);
    assert_eq!(f.pot.proposals(&0, &100).len(), 50);

    let page = f.pot.proposals(&2, &3);
    let ids: std::vec::Vec<u64> = page.iter().map(|p| p.id).collect();
    assert_eq!(ids, [2, 3, 4]);
    assert_eq!(f.pot.proposals(&0, &1).first().unwrap().id, 1);
    let end: std::vec::Vec<u64> = f.pot.proposals(&54, &50).iter().map(|p| p.id).collect();
    assert_eq!(end, [54, 55]);
}

/// Three approvals needed. An emergency too big for what the reserve had left waits
/// for them, until a new period refills the reserve; then the next yes is enough.
#[test]
fn a_refilled_reserve_lets_a_waiting_emergency_through() {
    let f = setup_with(3);
    f.pot.contribute(&f.tunde, &5_000);
    let id = f.pot.propose(&f.tunde, &Change::SetReserve(500));
    for who in [&f.bisi, &f.kemi, &f.dayo] {
        f.pot.vote(who, &id, &true);
    }
    let ask = |amount: i128| {
        f.pot
            .emergency(&f.mama, &f.clinic, &amount, &s(&f.env, ""))
            .bill_id
    };
    f.pot.approve(&f.tunde, &ask(300)); // 200 left
    let big = ask(400);
    assert_eq!(f.pot.approve(&f.tunde, &big), BillStatus::Held);
    f.env.ledger().set_timestamp(1_000_000 + MONTH);
    assert_eq!(f.pot.approve(&f.bisi, &big), BillStatus::Paid);
    assert_eq!(f.pot.emergency_left(), 100);
}
