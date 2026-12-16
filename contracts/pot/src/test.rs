#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, AuthorizedFunction, Events as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, String,
};

const DAY: u64 = 86_400;
const MONTH: u64 = 30 * DAY;

struct Family {
    env: Env,
    pot: PotClient<'static>,
    token: TokenClient<'static>,
    tunde: Address,
    bisi: Address,
    kemi: Address,
    dayo: Address,
    mama: Address,
    pharmacy: Address,
    /// Not trusted yet: payments to it always wait for the family.
    clinic: Address,
}

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

fn member(
    env: &Env,
    addr: &Address,
    name: &str,
    role: Role,
    weight: u32,
    day: i128,
    period: i128,
) -> MemberInput {
    MemberInput {
        addr: addr.clone(),
        name: s(env, name),
        city: s(env, "Somewhere"),
        role,
        weight,
        day_limit: day,
        period_limit: period,
    }
}

fn cfg(env: &Env, approvals: u32) -> Config {
    Config {
        name: s(env, "Adeyemi family"),
        day_secs: DAY,
        period_secs: MONTH,
        approvals_needed: approvals,
        reserve: 0,
    }
}

fn payee(env: &Env, addr: &Address, name: &str) -> Payee {
    Payee {
        addr: addr.clone(),
        name: s(env, name),
    }
}

fn setup_with(approvals: u32) -> Family {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);

    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    let token = TokenClient::new(&env, &sac.address());
    let mint = StellarAssetClient::new(&env, &sac.address());

    let tunde = Address::generate(&env);
    let bisi = Address::generate(&env);
    let kemi = Address::generate(&env);
    let dayo = Address::generate(&env);
    let mama = Address::generate(&env);
    let pharmacy = Address::generate(&env);
    let clinic = Address::generate(&env);

    let members = vec![
        &env,
        member(&env, &tunde, "Tunde", Role::Sibling, 3, 0, 0),
        member(&env, &bisi, "Bisi", Role::Sibling, 3, 0, 0),
        member(&env, &kemi, "Kemi", Role::Sibling, 2, 0, 0),
        member(&env, &dayo, "Dayo", Role::Carer, 1, 100, 500),
        member(&env, &mama, "Mama", Role::Parent, 0, 50, 300),
    ];
    let payees = vec![&env, payee(&env, &pharmacy, "Oja Pharmacy")];
    let id = env.register(Pot, (sac.address(), cfg(&env, approvals), members, payees));
    let pot = PotClient::new(&env, &id);

    for who in [&tunde, &bisi, &kemi] {
        mint.mint(who, &10_000);
    }
    Family {
        env,
        pot,
        token,
        tunde,
        bisi,
        kemi,
        dayo,
        mama,
        pharmacy,
        clinic,
    }
}

fn setup() -> Family {
    setup_with(1)
}

fn funded() -> Family {
    let f = setup();
    f.pot.contribute(&f.tunde, &1_000);
    f.pot.contribute(&f.bisi, &1_000);
    f
}

fn pay(f: &Family, who: &Address, to: &Address, amount: i128) -> PayOutcome {
    f.pot.pay(
        who,
        to,
        &amount,
        &symbol_short!("medicine"),
        &s(&f.env, "drugs"),
        &None,
    )
}

// ------------------------------------------------------------------- setup

#[test]
fn members_get_deposit_ids_in_order() {
    let f = setup();
    let info = f.pot.info();
    assert_eq!(info.members.len(), 5);
    for (i, m) in info.members.iter().enumerate() {
        assert_eq!(m.mux_id, i as u64 + 1);
    }
    assert_eq!(info.members.get(4).unwrap().role, Role::Parent);
    assert_eq!(info.next_bill_id, 1);
}

fn try_create(
    env: &Env,
    token: &Address,
    config: Config,
    members: soroban_sdk::Vec<MemberInput>,
) -> bool {
    // Constructor panics surface as a failed registration.
    let env2 = env.clone();
    let token2 = token.clone();
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        let none: soroban_sdk::Vec<Payee> = soroban_sdk::Vec::new(&env2);
        env2.register(Pot, (token2, config, members, none));
    }))
    .is_ok()
}

#[test]
fn creation_rejects_bad_families() {
    let env = Env::default();
    env.mock_all_auths();
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    let mum = Address::generate(&env);

    // A valid family, as the control.
    let ok = vec![
        &env,
        member(&env, &a, "A", Role::Sibling, 1, 0, 0),
        member(&env, &b, "B", Role::Sibling, 1, 0, 0),
        member(&env, &mum, "Mum", Role::Parent, 0, 10, 100),
    ];
    assert!(try_create(&env, &token, cfg(&env, 1), ok.clone()));

    // No parent.
    let no_parent = vec![
        &env,
        member(&env, &a, "A", Role::Sibling, 1, 0, 0),
        member(&env, &b, "B", Role::Sibling, 1, 0, 0),
    ];
    assert!(!try_create(&env, &token, cfg(&env, 1), no_parent));

    // Duplicate address.
    let dup = vec![
        &env,
        member(&env, &a, "A", Role::Sibling, 1, 0, 0),
        member(&env, &a, "A again", Role::Sibling, 1, 0, 0),
        member(&env, &mum, "Mum", Role::Parent, 0, 10, 100),
    ];
    assert!(!try_create(&env, &token, cfg(&env, 1), dup));

    // Needs 2 approvals but only 2 siblings (one asks, one left).
    assert!(!try_create(&env, &token, cfg(&env, 2), ok.clone()));
    // Zero approvals would let anyone pay anything.
    assert!(!try_create(&env, &token, cfg(&env, 0), ok.clone()));

    // Day limit above the period limit.
    let bad_limits = vec![
        &env,
        member(&env, &a, "A", Role::Sibling, 1, 0, 0),
        member(&env, &b, "B", Role::Sibling, 1, 0, 0),
        member(&env, &mum, "Mum", Role::Parent, 0, 200, 100),
    ];
    assert!(!try_create(&env, &token, cfg(&env, 1), bad_limits));

    // A sibling with no share.
    let no_share = vec![
        &env,
        member(&env, &a, "A", Role::Sibling, 0, 0, 0),
        member(&env, &b, "B", Role::Sibling, 1, 0, 0),
        member(&env, &c, "C", Role::Sibling, 1, 0, 0),
        member(&env, &mum, "Mum", Role::Parent, 0, 10, 100),
    ];
    assert!(!try_create(&env, &token, cfg(&env, 1), no_share));

    // Period shorter than a day.
    let bad_period = Config {
        name: s(&env, "x"),
        day_secs: DAY,
        period_secs: DAY - 1,
        approvals_needed: 1,
        reserve: 0,
    };
    assert!(!try_create(&env, &token, bad_period, ok));
}

// ----------------------------------------------------------------- money in

#[test]
fn contribution_is_credited_to_the_sibling() {
    let f = setup();
    f.pot.contribute(&f.tunde, &250);
    f.pot.contribute(&f.tunde, &50);
    f.pot.contribute(&f.kemi, &120);
    // The sibling, not anyone else, authorised it.
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.kemi);
    assert_eq!(f.pot.balance(), 420);
    assert_eq!(f.pot.given(&f.tunde, &0), 300);
    assert_eq!(f.pot.given_total(&f.tunde), 300);
    assert_eq!(f.pot.given(&f.kemi, &0), 120);
    assert_eq!(f.token.balance(&f.tunde), 9_700);

    // Next period counts separately.
    f.env.ledger().with_mut(|l| l.timestamp += MONTH);
    f.pot.contribute(&f.tunde, &10);
    assert_eq!(f.pot.given(&f.tunde, &1), 10);
    assert_eq!(f.pot.given_total(&f.tunde), 310);
}

#[test]
fn outsiders_cannot_contribute() {
    let f = setup();
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.pot.try_contribute(&stranger, &10),
        Err(Ok(Error::NotMember.into()))
    );
    assert_eq!(
        f.pot.try_contribute(&f.tunde, &0),
        Err(Ok(Error::BadAmount.into()))
    );
}

#[test]
fn direct_deposits_add_to_the_pot() {
    // A W-address deposit is a plain token transfer to the pot; the pot can spend it.
    let f = setup();
    f.token.transfer(&f.bisi, &f.pot.address, &400);
    assert_eq!(f.pot.balance(), 400);
    assert_eq!(pay(&f, &f.mama, &f.pharmacy, 40).status, BillStatus::Paid);
}

// ---------------------------------------------------------------- money out

#[test]
fn parent_pays_within_limit_at_once() {
    let f = funded();
    let out = pay(&f, &f.mama, &f.pharmacy, 30);
    // Mama's own signature is what authorised it.
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.mama);
    match &auths[0].1.function {
        AuthorizedFunction::Contract((addr, name, _)) => {
            assert_eq!(addr, &f.pot.address);
            assert_eq!(name, &symbol_short!("pay"));
        }
        _ => panic!("expected a contract call"),
    }
    assert_eq!(
        out,
        PayOutcome {
            bill_id: 1,
            status: BillStatus::Paid,
            reason: HoldReason::None
        }
    );
    assert_eq!(f.token.balance(&f.pharmacy), 30);
    assert_eq!(f.pot.balance(), 1_970);
    let left = f.pot.allowance(&f.mama);
    assert_eq!(left.day_left, 20);
    assert_eq!(left.period_left, 270);
}

#[test]
fn the_exact_limit_pays_and_one_more_is_held() {
    let f = funded();
    assert_eq!(pay(&f, &f.mama, &f.pharmacy, 20).status, BillStatus::Paid);
    assert_eq!(pay(&f, &f.mama, &f.pharmacy, 30).status, BillStatus::Paid); // 50 = day limit
    let held = pay(&f, &f.mama, &f.pharmacy, 1);
    assert_eq!(held.status, BillStatus::Held);
    assert_eq!(held.reason, HoldReason::OverDayLimit);
    assert_eq!(f.token.balance(&f.pharmacy), 50);
}

#[test]
fn over_limit_bill_waits_for_a_sibling_then_pays() {
    let f = funded();
    let hospital = f.pharmacy.clone(); // trusted, so only the limit holds it
    let out = f.pot.pay(
        &f.dayo,
        &hospital,
        &180,
        &symbol_short!("hospital"),
        &s(&f.env, "Admission deposit"),
        &None,
    );
    assert_eq!(out.status, BillStatus::Held);
    assert_eq!(out.reason, HoldReason::OverDayLimit);
    assert_eq!(f.token.balance(&hospital), 0);
    assert_eq!(f.pot.balance(), 2_000);

    let status = f.pot.approve(&f.kemi, &out.bill_id);
    assert_eq!(status, BillStatus::Paid);
    assert_eq!(f.token.balance(&hospital), 180);
    let bill = f.pot.bill(&out.bill_id);
    assert_eq!(bill.status, BillStatus::Paid);
    assert_eq!(bill.approvals, vec![&f.env, f.kemi.clone()]);
    assert!(bill.settled_at > 0);

    // Approved bills don't use the carer's own limit.
    assert_eq!(f.pot.allowance(&f.dayo).day_left, 100);
}

#[test]
fn two_approvals_when_the_family_asks_for_two() {
    let f = setup_with(2);
    f.pot.contribute(&f.tunde, &1_000);
    let out = pay(&f, &f.dayo, &f.pharmacy, 400);
    assert_eq!(out.status, BillStatus::Held);
    assert_eq!(f.pot.approve(&f.kemi, &out.bill_id), BillStatus::Held);
    assert_eq!(f.token.balance(&f.pharmacy), 0);
    assert_eq!(f.pot.approve(&f.bisi, &out.bill_id), BillStatus::Paid);
    assert_eq!(f.token.balance(&f.pharmacy), 400);
}

#[test]
fn nobody_approves_their_own_bill_or_twice() {
    let f = setup_with(2);
    f.pot.contribute(&f.tunde, &1_000);
    let out = pay(&f, &f.dayo, &f.pharmacy, 400);
    assert_eq!(
        f.pot.try_approve(&f.dayo, &out.bill_id),
        Err(Ok(Error::OwnBill.into()))
    );
    assert_eq!(
        f.pot.try_approve(&f.mama, &out.bill_id),
        Err(Ok(Error::NotSibling.into()))
    );
    f.pot.approve(&f.kemi, &out.bill_id);
    assert_eq!(
        f.pot.try_approve(&f.kemi, &out.bill_id),
        Err(Ok(Error::AlreadyApproved.into()))
    );
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.pot.try_approve(&stranger, &out.bill_id),
        Err(Ok(Error::NotMember.into()))
    );
    assert_eq!(
        f.pot.try_approve(&f.bisi, &99),
        Err(Ok(Error::BillNotFound.into()))
    );
}

#[test]
fn paying_a_member_always_needs_the_family() {
    // The joint-account problem: money quietly paid to a brother.
    let f = funded();
    let out = pay(&f, &f.mama, &f.dayo, 10);
    assert_eq!(out.status, BillStatus::Held);
    assert_eq!(out.reason, HoldReason::ToMember);
    // The brother being paid cannot approve it himself.
    assert_eq!(
        f.pot.try_approve(&f.dayo, &out.bill_id),
        Err(Ok(Error::OwnBill.into()))
    );
    assert_eq!(f.pot.approve(&f.tunde, &out.bill_id), BillStatus::Paid);
    assert_eq!(f.token.balance(&f.dayo), 10);
}

#[test]
fn limits_reset_each_day_and_period() {
    let f = funded();
    for _ in 0..6 {
        assert_eq!(pay(&f, &f.mama, &f.pharmacy, 50).status, BillStatus::Paid);
        f.env.ledger().with_mut(|l| l.timestamp += DAY);
    }
    // 300 spent this period: the period limit now holds even a small bill.
    let held = pay(&f, &f.mama, &f.pharmacy, 5);
    assert_eq!(held.reason, HoldReason::OverPeriodLimit);
    // Next period, spending is allowed again.
    f.env.ledger().with_mut(|l| l.timestamp += MONTH);
    assert_eq!(pay(&f, &f.mama, &f.pharmacy, 50).status, BillStatus::Paid);
}

#[test]
fn siblings_with_no_limit_always_ask() {
    let f = funded();
    let out = pay(&f, &f.tunde, &f.pharmacy, 1);
    assert_eq!(out.status, BillStatus::Held);
    assert_eq!(f.pot.approve(&f.bisi, &out.bill_id), BillStatus::Paid);
}

#[test]
fn decline_and_cancel() {
    let f = funded();
    let a = pay(&f, &f.dayo, &f.pharmacy, 400);
    assert_eq!(
        f.pot.try_decline(&f.dayo, &a.bill_id),
        Err(Ok(Error::OwnBill.into()))
    );
    assert_eq!(
        f.pot.try_decline(&f.mama, &a.bill_id),
        Err(Ok(Error::NotSibling.into()))
    );
    f.pot.decline(&f.bisi, &a.bill_id);
    assert_eq!(f.pot.bill(&a.bill_id).status, BillStatus::Declined);
    assert_eq!(
        f.pot.try_approve(&f.kemi, &a.bill_id),
        Err(Ok(Error::BillNotHeld.into()))
    );

    let b = pay(&f, &f.dayo, &f.pharmacy, 400);
    assert_eq!(
        f.pot.try_cancel(&f.tunde, &b.bill_id),
        Err(Ok(Error::NotRequester.into()))
    );
    f.pot.cancel(&f.dayo, &b.bill_id);
    assert_eq!(f.pot.bill(&b.bill_id).status, BillStatus::Cancelled);
    assert_eq!(
        f.pot.try_cancel(&f.dayo, &b.bill_id),
        Err(Ok(Error::BillNotHeld.into()))
    );
    assert_eq!(f.token.balance(&f.pharmacy), 0);
}

#[test]
fn bad_payments_are_refused() {
    let f = funded();
    let stranger = Address::generate(&f.env);
    let med = symbol_short!("medicine");
    let note = s(&f.env, "");
    assert_eq!(
        f.pot
            .try_pay(&stranger, &f.pharmacy, &10, &med, &note, &None),
        Err(Ok(Error::NotMember.into()))
    );
    assert_eq!(
        f.pot.try_pay(&f.mama, &f.pharmacy, &0, &med, &note, &None),
        Err(Ok(Error::BadAmount.into()))
    );
    assert_eq!(
        f.pot.try_pay(&f.mama, &f.pharmacy, &-5, &med, &note, &None),
        Err(Ok(Error::BadAmount.into()))
    );
    assert_eq!(
        f.pot.try_pay(
            &f.mama,
            &f.pharmacy,
            &10,
            &symbol_short!("casino"),
            &note,
            &None
        ),
        Err(Ok(Error::BadCategory.into()))
    );
    assert_eq!(
        f.pot
            .try_pay(&f.mama, &f.pot.address, &10, &med, &note, &None),
        Err(Ok(Error::PayToPot.into()))
    );
    assert_eq!(
        f.pot
            .try_pay(&f.mama, &f.pharmacy, &5_000, &med, &note, &None),
        Err(Ok(Error::InsufficientFunds.into()))
    );
    let long = s(&f.env, &"x".repeat(141));
    assert_eq!(
        f.pot.try_pay(&f.mama, &f.pharmacy, &10, &med, &long, &None),
        Err(Ok(Error::TextTooLong.into()))
    );
}

#[test]
fn approval_fails_if_the_pot_ran_dry() {
    let f = funded();
    let held = pay(&f, &f.dayo, &f.pharmacy, 1_900);
    // Meanwhile another approved bill empties the pot.
    let other = pay(&f, &f.dayo, &f.pharmacy, 1_950);
    f.pot.approve(&f.tunde, &other.bill_id);
    assert_eq!(
        f.pot.try_approve(&f.kemi, &held.bill_id),
        Err(Ok(Error::InsufficientFunds.into()))
    );
    assert_eq!(f.pot.bill(&held.bill_id).status, BillStatus::Held);
}

#[test]
fn receipt_hash_is_kept_with_the_bill() {
    let f = funded();
    let hash = soroban_sdk::BytesN::from_array(&f.env, &[7u8; 32]);
    let out = f.pot.pay(
        &f.mama,
        &f.pharmacy,
        &12,
        &symbol_short!("medicine"),
        &s(&f.env, "Medplus"),
        &Some(hash.clone()),
    );
    assert_eq!(f.pot.bill(&out.bill_id).receipt, Some(hash));
}

#[test]
fn bills_page_in_order() {
    let f = funded();
    for i in 1..=5 {
        pay(&f, &f.mama, &f.pharmacy, i);
    }
    let page = f.pot.bills(&2, &2);
    assert_eq!(page.len(), 2);
    assert_eq!(page.get(0).unwrap().id, 2);
    assert_eq!(page.get(1).unwrap().id, 3);
    assert_eq!(f.pot.bills(&0, &500).len(), 5);
}

#[test]
fn every_change_emits_an_event() {
    use soroban_sdk::xdr::{ContractEventBody, ScSymbol, ScVal};
    let f = funded();
    let topic0 = |f: &Family| -> std::string::String {
        let all = f.env.events().all();
        let ev = all.events().last().unwrap().clone();
        let ContractEventBody::V0(v0) = ev.body;
        match &v0.topics[0] {
            ScVal::Symbol(ScSymbol(sym)) => std::string::String::from_utf8(sym.to_vec()).unwrap(),
            other => panic!("unexpected topic {other:?}"),
        }
    };
    pay(&f, &f.mama, &f.pharmacy, 10);
    assert_eq!(topic0(&f), "paid");
    let held = pay(&f, &f.dayo, &f.pharmacy, 400);
    assert_eq!(topic0(&f), "held");
    f.pot.approve(&f.kemi, &held.bill_id);
    assert_eq!(topic0(&f), "paid");
    f.pot.contribute(&f.kemi, &5);
    assert_eq!(topic0(&f), "contributed");
}

#[test]
fn rules_need_real_signatures() {
    // The same three calls fail with no signatures and succeed once signed,
    // so the signature is the only thing that changed the outcome.
    let f = funded();
    let held = pay(&f, &f.dayo, &f.pharmacy, 400);
    let env = f.env.clone();
    let med = symbol_short!("medicine");

    env.set_auths(&[]); // nobody has signed anything
    assert!(f
        .pot
        .try_pay(&f.mama, &f.pharmacy, &10, &med, &s(&env, ""), &None)
        .is_err());
    assert!(f.pot.try_approve(&f.kemi, &held.bill_id).is_err());
    assert!(f.pot.try_contribute(&f.tunde, &10).is_err());
    assert_eq!(f.token.balance(&f.pharmacy), 0);
    assert_eq!(f.pot.bill(&held.bill_id).status, BillStatus::Held);

    env.mock_all_auths();
    assert!(f
        .pot
        .try_pay(&f.mama, &f.pharmacy, &10, &med, &s(&env, ""), &None)
        .is_ok());
    assert!(f.pot.try_approve(&f.kemi, &held.bill_id).is_ok());
    assert!(f.pot.try_contribute(&f.tunde, &10).is_ok());
    assert_eq!(f.token.balance(&f.pharmacy), 410);
}

// ------------------------------------------------------------- trusted payees

#[test]
fn new_payees_always_wait_for_the_family() {
    let f = funded();
    // Small and within Mama's limits, but the clinic isn't trusted yet.
    let out = pay(&f, &f.mama, &f.clinic, 5);
    assert_eq!(out.status, BillStatus::Held);
    assert_eq!(out.reason, HoldReason::NewPayee);
    assert_eq!(f.token.balance(&f.clinic), 0);
    // The family can still approve that one bill.
    f.pot.approve(&f.tunde, &out.bill_id);
    assert_eq!(f.token.balance(&f.clinic), 5);
}

#[test]
fn trusting_a_payee_takes_a_family_majority() {
    let f = funded();
    // Four voters (three siblings and the carer): a majority is three.
    let change = Change::TrustPayee(f.clinic.clone(), s(&f.env, "Ring Road Clinic"));
    let id = f.pot.propose(&f.mama, &change);
    // Mama can ask but doesn't vote.
    assert!(f.pot.try_vote(&f.mama, &id, &true).is_err());
    assert_eq!(f.pot.vote(&f.tunde, &id, &true), ProposalStatus::Open);
    assert_eq!(f.pot.vote(&f.bisi, &id, &true), ProposalStatus::Open);
    assert!(f.pot.try_vote(&f.bisi, &id, &true).is_err());
    assert_eq!(f.pot.vote(&f.kemi, &id, &true), ProposalStatus::Passed);
    assert_eq!(f.pot.info().payees.len(), 2);
    // Now within her limits, it pays at once.
    let out = pay(&f, &f.mama, &f.clinic, 5);
    assert_eq!(out.status, BillStatus::Paid);
    // A finished vote takes no more votes.
    assert!(f.pot.try_vote(&f.dayo, &id, &true).is_err());
}

#[test]
fn a_majority_against_rejects_the_change() {
    let f = funded();
    let id = f
        .pot
        .propose(&f.dayo, &Change::SetLimits(f.dayo.clone(), 1_000, 5_000));
    assert_eq!(f.pot.proposal(&id).yes.len(), 1); // the carer's own yes
    f.pot.vote(&f.tunde, &id, &false);
    f.pot.vote(&f.bisi, &id, &false);
    assert_eq!(f.pot.vote(&f.kemi, &id, &false), ProposalStatus::Rejected);
    let dayo = f.pot.info().members.get(3).unwrap();
    assert_eq!((dayo.day_limit, dayo.period_limit), (100, 500));
}

#[test]
fn votes_close_after_a_week() {
    let f = funded();
    let id = f.pot.propose(&f.tunde, &Change::SetReserve(200));
    f.env.ledger().with_mut(|l| l.timestamp += 7 * DAY + 1);
    assert!(f.pot.try_vote(&f.bisi, &id, &true).is_err());
    assert_eq!(f.pot.info().config.reserve, 0);
}

#[test]
fn rule_changes_apply_when_passed() {
    let f = funded();
    let pass = |c: Change| {
        let id = f.pot.propose(&f.tunde, &c);
        f.pot.vote(&f.bisi, &id, &true);
        assert_eq!(f.pot.vote(&f.kemi, &id, &true), ProposalStatus::Passed);
    };
    pass(Change::SetLimits(f.mama.clone(), 80, 400));
    pass(Change::SetWeight(f.kemi.clone(), 3));
    pass(Change::SetApprovals(2));
    pass(Change::RemovePayee(f.pharmacy.clone()));
    let aunt = Address::generate(&f.env);
    pass(Change::AddMember(member(
        &f.env,
        &aunt,
        "Aunt Funmi",
        Role::Sibling,
        1,
        0,
        0,
    )));
    let info = f.pot.info();
    let mama = info.members.get(4).unwrap();
    assert_eq!((mama.day_limit, mama.period_limit), (80, 400));
    assert_eq!(info.members.get(2).unwrap().weight, 3);
    assert_eq!(info.config.approvals_needed, 2);
    assert_eq!(info.payees.len(), 0);
    // A new member gets the next deposit id; ids are never reused.
    assert_eq!(info.members.get(5).unwrap().mux_id, 6);
    pass(Change::RemoveMember(aunt.clone()));
    assert_eq!(f.pot.info().members.len(), 5);
}

#[test]
fn impossible_changes_are_refused_up_front() {
    let f = funded();
    let bad = [
        Change::SetLimits(f.mama.clone(), 500, 100),
        Change::SetLimits(f.tunde.clone(), 10, 10), // siblings don't spend
        Change::SetWeight(f.tunde.clone(), 0),
        Change::TrustPayee(f.pharmacy.clone(), s(&f.env, "again")),
        Change::TrustPayee(f.kemi.clone(), s(&f.env, "a member")),
        Change::RemovePayee(f.clinic.clone()),
        Change::SetReserve(-1),
        Change::SetApprovals(0),
        Change::SetApprovals(4), // four voters: one asks, three left
        Change::RemoveMember(f.mama.clone()),
    ];
    for c in bad.iter() {
        assert!(f.pot.try_propose(&f.tunde, c).is_err(), "{c:?}");
    }
    let stranger = Address::generate(&f.env);
    assert!(f
        .pot
        .try_propose(&stranger, &Change::SetReserve(1))
        .is_err());
}

// ---------------------------------------------------------- reserve and emergency

#[test]
fn everyday_spending_cannot_touch_the_reserve() {
    let f = funded(); // 2,000 in the pot
    let id = f.pot.propose(&f.tunde, &Change::SetReserve(1_980));
    f.pot.vote(&f.bisi, &id, &true);
    f.pot.vote(&f.kemi, &id, &true);
    assert_eq!(pay(&f, &f.mama, &f.pharmacy, 20).status, BillStatus::Paid);
    // One more would dip below the floor, so it waits for the family.
    let out = pay(&f, &f.mama, &f.pharmacy, 1);
    assert_eq!(out.reason, HoldReason::UsesReserve);
    f.pot.approve(&f.kemi, &out.bill_id);
    assert_eq!(f.pot.balance(), 1_979);
}

#[test]
fn an_emergency_pays_on_the_first_approval() {
    let f = setup_with(2); // normally two approvals
    f.pot.contribute(&f.tunde, &1_000);
    let note = s(&f.env, "Admission deposit");
    let out = f.pot.emergency(&f.mama, &f.clinic, &900, &note);
    assert_eq!(out.reason, HoldReason::Emergency);
    let bill = f.pot.bill(&out.bill_id);
    assert_eq!(bill.category, symbol_short!("hospital"));
    assert_eq!(f.pot.approve(&f.bisi, &out.bill_id), BillStatus::Paid);
    assert_eq!(f.token.balance(&f.clinic), 900);
    // Not to a family member, and not more than the pot holds.
    assert!(f.pot.try_emergency(&f.mama, &f.dayo, &10, &note).is_err());
    assert!(f
        .pot
        .try_emergency(&f.mama, &f.clinic, &5_000, &note)
        .is_err());
}

// --------------------------------------------------------------------- care

#[test]
fn care_is_logged_by_the_person_who_gave_it() {
    let f = setup();
    let note = s(&f.env, "Took Mama to the clinic");
    f.pot.log_care(&f.dayo, &symbol_short!("trip"), &180, &note);
    f.pot
        .log_care(&f.dayo, &symbol_short!("night"), &600, &s(&f.env, ""));
    assert_eq!(f.pot.care(&f.dayo, &0), 780);
    f.env.ledger().with_mut(|l| l.timestamp += MONTH);
    f.pot
        .log_care(&f.dayo, &symbol_short!("visit"), &60, &s(&f.env, ""));
    assert_eq!(f.pot.care(&f.dayo, &1), 60);
    assert_eq!(f.pot.care_total(&f.dayo), 840);
    // The parent receives care; she doesn't log it. Nonsense entries are refused.
    assert!(f
        .pot
        .try_log_care(&f.mama, &symbol_short!("visit"), &60, &note)
        .is_err());
    assert!(f
        .pot
        .try_log_care(&f.dayo, &symbol_short!("party"), &60, &note)
        .is_err());
    assert!(f
        .pot
        .try_log_care(&f.dayo, &symbol_short!("visit"), &0, &note)
        .is_err());
    assert!(f
        .pot
        .try_log_care(&f.dayo, &symbol_short!("visit"), &1_441, &note)
        .is_err());
}

#[test]
fn votes_and_care_need_real_signatures() {
    let f = funded();
    let id = f.pot.propose(&f.tunde, &Change::SetReserve(100));
    f.env.set_auths(&[]);
    assert!(f.pot.try_vote(&f.bisi, &id, &true).is_err());
    assert!(f.pot.try_propose(&f.bisi, &Change::SetReserve(5)).is_err());
    assert!(f
        .pot
        .try_log_care(&f.dayo, &symbol_short!("visit"), &30, &s(&f.env, ""))
        .is_err());
    assert!(f
        .pot
        .try_emergency(&f.mama, &f.clinic, &10, &s(&f.env, ""))
        .is_err());
}

#[test]
fn siblings_name_their_recovery_helper_keys() {
    let f = setup();
    let tk = Address::generate(&f.env);
    let bk = Address::generate(&f.env);
    f.pot.set_helper_key(&f.tunde, &Some(tk.clone()));
    f.pot.set_helper_key(&f.bisi, &Some(bk.clone()));
    let hs = f.pot.helpers();
    assert_eq!(hs.len(), 2);
    assert_eq!(
        hs.get(0).unwrap(),
        Helper {
            member: f.tunde.clone(),
            key: tk.clone()
        }
    );
    assert_eq!(hs.get(1).unwrap().key, bk);
    // A new phone replaces the key; None clears it.
    let tk2 = Address::generate(&f.env);
    f.pot.set_helper_key(&f.tunde, &Some(tk2.clone()));
    assert_eq!(f.pot.helpers().get(0).unwrap().key, tk2);
    f.pot.set_helper_key(&f.bisi, &None);
    assert_eq!(f.pot.helpers().len(), 1);
    // Only siblings help; a key can't be a member, the pot, or another sibling's key.
    let other = Address::generate(&f.env);
    assert!(f
        .pot
        .try_set_helper_key(&f.mama, &Some(other.clone()))
        .is_err());
    assert!(f
        .pot
        .try_set_helper_key(&f.dayo, &Some(other.clone()))
        .is_err());
    assert!(f
        .pot
        .try_set_helper_key(&f.kemi, &Some(f.mama.clone()))
        .is_err());
    assert!(f
        .pot
        .try_set_helper_key(&f.kemi, &Some(f.kemi.clone()))
        .is_err());
    assert!(f
        .pot
        .try_set_helper_key(&f.kemi, &Some(f.pot.address.clone()))
        .is_err());
    assert!(f
        .pot
        .try_set_helper_key(&f.kemi, &Some(tk2.clone()))
        .is_err());
    // And it needs the sibling's own signature.
    f.env.set_auths(&[]);
    assert!(f.pot.try_set_helper_key(&f.kemi, &Some(other)).is_err());
}
