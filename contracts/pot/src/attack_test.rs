#![cfg(test)]
//! Attempts to take money the family didn't agree to. Every audit finding on the
//! contract has its attack here or in `test.rs`, and the last test plays random
//! games in which a group too small to approve a bill tries everything it can.
extern crate std;

use super::test::*;
use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, Events as _, Ledger, MuxedAddress as _,
    },
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{ContractEventBody, ScVal},
};
use std::vec::Vec as StdVec;

/// Three siblings and Mama, two approvals for a held bill, 10,000 in the pot.
struct Three {
    env: Env,
    pot: PotClient<'static>,
    token: TokenClient<'static>,
    a: Address,
    b: Address,
    c: Address,
    mama: Address,
    thief: Address,
}

fn three_siblings_two_approvals_in(
    env: &Env,
    token: &Address,
) -> (PotClient<'static>, [Address; 4]) {
    let who = [0; 4].map(|_| Address::generate(env));
    let members = vec![
        env,
        member(env, &who[0], "A", Role::Sibling, 1, 0, 0),
        member(env, &who[1], "B", Role::Sibling, 1, 0, 0),
        member(env, &who[2], "C", Role::Sibling, 1, 0, 0),
        member(env, &who[3], "Mama", Role::Parent, 0, 50, 300),
    ];
    let none: Vec<Payee> = Vec::new(env);
    let id = env.register(Pot, (token.clone(), cfg(env, 2), members, none));
    (PotClient::new(env, &id), who)
}

fn three_siblings_two_approvals() -> Three {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let (pot, [a, b, c, mama]) = three_siblings_two_approvals_in(&env, &sac.address());
    StellarAssetClient::new(&env, &sac.address()).mint(&pot.address, &10_000);
    Three {
        pot,
        token: TokenClient::new(&env, &sac.address()),
        thief: Address::generate(&env),
        env,
        a,
        b,
        c,
        mama,
    }
}

// Audit F-8: a majority smaller than the approvals could vote its way round them.
#[test]
fn two_of_three_siblings_cannot_drain_by_trusting_a_payee() {
    let f = three_siblings_two_approvals();
    let note = s(&f.env, "x");
    // Two of three is a majority, but a held bill here takes three people.
    let trust = Change::TrustPayee((&f.thief).into(), s(&f.env, "Clinic"), i128::MAX);
    let p = f.pot.propose(&f.a, &trust);
    assert_eq!(f.pot.votes_needed(&trust), 3);
    assert_eq!(f.pot.vote(&f.b, &p, &true), ProposalStatus::Open);
    let e = f.pot.emergency(&f.a, &f.thief, &10_000, &note);
    assert_eq!(f.pot.approve(&f.b, &e.bill_id), BillStatus::Held);
    // Nor can they lower the approvals, remove the third sibling, or add a friend.
    for c in [
        Change::SetApprovals(1),
        Change::RemoveMember(f.c.clone()),
        Change::AddMember(member(&f.env, &f.thief, "Cousin", Role::Sibling, 1, 0, 0)),
        Change::SetReserve(10_000),
    ] {
        // Removing one of three voters is refused outright: two approvals need three.
        if let Ok(Ok(p)) = f.pot.try_propose(&f.a, &c) {
            assert_eq!(f.pot.vote(&f.b, &p, &true), ProposalStatus::Open, "{c:?}");
        }
    }
    assert_eq!(f.token.balance(&f.thief), 0);
    // One no from the third sibling ends it.
    assert_eq!(f.pot.vote(&f.c, &p, &false), ProposalStatus::Rejected);
    assert_eq!(f.pot.info().payees.len(), 0);
}

#[test]
fn everyone_together_can_still_change_the_rules() {
    let f = three_siblings_two_approvals();
    let clinic = Address::generate(&f.env);
    let trust = Change::TrustPayee((&clinic).into(), s(&f.env, "Clinic"), 0);
    let p = f.pot.propose(&f.a, &trust);
    f.pot.vote(&f.b, &p, &true);
    assert_eq!(f.pot.vote(&f.c, &p, &true), ProposalStatus::Passed);
    assert_eq!(f.pot.info().payees.len(), 1);
}

#[test]
fn if_one_sibling_is_gone_for_good_the_others_can_move_to_a_new_pot() {
    // The price of needing everyone: with one of three lost, no rule can be loosened.
    // Mama can still ask, and the two who are left approve, so the money isn't stuck.
    let f = three_siblings_two_approvals();
    let new_pot = three_siblings_two_approvals_in(&f.env, &f.token.address).0;
    let all = f.pot.balance();
    let (other, note) = (symbol_short!("other"), s(&f.env, "Our new pot"));
    let out = f
        .pot
        .pay(&f.mama, &new_pot.address, &all, &other, &note, &None);
    f.pot.approve(&f.a, &out.bill_id);
    assert_eq!(f.pot.approve(&f.b, &out.bill_id), BillStatus::Paid);
    assert_eq!(new_pot.balance(), all);
}

#[test]
fn a_vote_about_someone_since_removed_can_still_be_read_and_voted_down() {
    let f = setup_with(2);
    let limits = Change::SetLimits(f.dayo.clone(), 1, 1);
    let about_dayo = f.pot.propose(&f.tunde, &limits);
    let gone = f
        .pot
        .propose(&f.tunde, &Change::RemoveMember(f.dayo.clone()));
    f.pot.vote(&f.bisi, &gone, &true);
    assert_eq!(f.pot.vote(&f.kemi, &gone, &true), ProposalStatus::Passed);
    assert_eq!(f.pot.votes_needed(&limits), 3);
    assert_eq!(
        f.pot.vote(&f.bisi, &about_dayo, &false),
        ProposalStatus::Rejected
    );
}

#[test]
fn a_plain_majority_is_enough_to_make_a_rule_stricter() {
    // Mama's phone is lost at night and one sibling is asleep: two can act at once.
    let f = three_siblings_two_approvals();
    let pass = |c: Change| {
        assert_eq!(f.pot.votes_needed(&c), 2, "{c:?}");
        let p = f.pot.propose(&f.a, &c);
        assert_eq!(f.pot.vote(&f.b, &p, &true), ProposalStatus::Passed, "{c:?}");
    };
    pass(Change::SetLimits(f.mama.clone(), 0, 0));
    pass(Change::SetEmergencyWait(0));
    pass(Change::SetWeight(f.a.clone(), 2));
    // Undoing it, or raising one half of a limit, takes everyone again.
    for c in [
        Change::SetLimits(f.mama.clone(), 50, 300),
        Change::SetLimits(f.mama.clone(), 0, 1),
        Change::SetEmergencyWait(3_600),
    ] {
        assert_eq!(f.pot.votes_needed(&c), 3, "{c:?}");
        let p = f.pot.propose(&f.a, &c);
        assert_eq!(f.pot.vote(&f.b, &p, &true), ProposalStatus::Open, "{c:?}");
    }
}

#[test]
fn stricter_and_looser_are_told_apart_against_todays_rules() {
    let f = setup_with(3); // four voters: a majority is three, paying a bill takes four
    let all = |c: Change| {
        let p = f.pot.propose(&f.tunde, &c);
        for who in [&f.bisi, &f.kemi, &f.dayo] {
            if f.pot.proposal(&p).status == ProposalStatus::Open {
                f.pot.vote(who, &p, &true);
            }
        }
        assert_eq!(f.pot.proposal(&p).status, ProposalStatus::Passed, "{c:?}");
    };
    all(Change::TrustPayee(
        (&f.clinic).into(),
        s(&f.env, "Clinic"),
        200,
    ));
    all(Change::SetEmergencyWait(3_600));
    let clinic = || MuxedAddress::from(&f.clinic);
    for (c, needed) in [
        (Change::SetPayeeLimit(clinic(), 200), 3),
        (Change::SetPayeeLimit(clinic(), 0), 3),
        (Change::SetPayeeLimit(clinic(), 201), 4),
        (Change::RemovePayee(clinic()), 3),
        (Change::SetEmergencyWait(3_600), 3),
        (Change::SetEmergencyWait(3_601), 3),
        (Change::SetEmergencyWait(3_599), 4),
        (Change::SetEmergencyWait(0), 3),
        (Change::SetApprovals(3), 3),
        (Change::SetApprovals(2), 4),
        (Change::SetReserve(0), 4),
        (Change::SetReserve(1), 4),
        (Change::SetLimits(f.dayo.clone(), 100, 500), 3),
        (Change::SetLimits(f.dayo.clone(), 101, 500), 4),
    ] {
        assert_eq!(f.pot.votes_needed(&c), needed, "{c:?}");
    }
}

// Audit F-9: one yes paid an emergency of any size to any trusted payee, even one
// the family trusted only for small, everyday payments.
#[test]
fn a_taxi_trusted_for_small_rides_cannot_be_sent_the_whole_pot_on_one_yes() {
    let f = three_siblings_two_approvals();
    let taxi = Address::generate(&f.env);
    let hospital = Address::generate(&f.env);
    for (who, name, limit) in [(&taxi, "Taxi", 0), (&hospital, "Hospital", 2_000)] {
        let p = f.pot.propose(
            &f.a,
            &Change::TrustPayee(who.into(), s(&f.env, name), limit),
        );
        f.pot.vote(&f.b, &p, &true);
        f.pot.vote(&f.c, &p, &true);
    }
    let note = s(&f.env, "help");
    let e = f.pot.emergency(&f.a, &taxi, &10_000, &note);
    assert_eq!(f.pot.emergency_approvals(&taxi, &10_000), 2);
    assert_eq!(f.pot.approve(&f.b, &e.bill_id), BillStatus::Held);
    assert_eq!(f.token.balance(&taxi), 0);
    // The hospital the family gave its own limit is paid on one yes, up to that
    // limit, and an emergency counts against it like any other payment.
    let e = f.pot.emergency(&f.mama, &hospital, &1_500, &note);
    assert_eq!(f.pot.emergency_approvals(&hospital, &1_500), 1);
    assert_eq!(f.pot.approve(&f.b, &e.bill_id), BillStatus::Paid);
    assert_eq!(f.pot.payee_left(&hospital), 500);
    let e = f.pot.emergency(&f.mama, &hospital, &501, &note);
    assert_eq!(f.pot.emergency_approvals(&hospital, &501), 2);
    assert_eq!(f.pot.approve(&f.b, &e.bill_id), BillStatus::Held);
    assert_eq!(f.pot.approve(&f.c, &e.bill_id), BillStatus::Paid);
    // The usual approvals don't use the hospital's limit.
    assert_eq!(f.pot.payee_left(&hospital), 500);
}

// Audit F-10: each of the two quick routes had the whole reserve to itself.
#[test]
fn both_emergency_routes_share_one_reserve() {
    let f = setup_with(2);
    f.pot.contribute(&f.tunde, &2_000);
    trust_clinic(&f, 0);
    set_wait(&f, 600, 100);
    let note = s(&f.env, "e");
    let other = Address::generate(&f.env);
    let quick = f.pot.emergency(&f.mama, &other, &70, &note);
    assert_eq!(f.pot.emergency_approvals(&other, &70), 1);
    assert_eq!(f.pot.approve(&f.bisi, &quick.bill_id), BillStatus::Paid);
    assert_eq!(f.pot.emergency_left(), 30);
    let late = f.pot.emergency(&f.mama, &f.clinic, &31, &note);
    let fits = f.pot.emergency(&f.mama, &f.clinic, &30, &note);
    f.env.ledger().with_mut(|l| l.timestamp += 601);
    assert_eq!(
        f.pot.try_release(&f.mama, &late.bill_id),
        Err(Ok(Error::OverReserve.into()))
    );
    assert_eq!(f.pot.release(&f.mama, &fits.bill_id), BillStatus::Paid);
    // And the other way round: nothing is left for a one-yes emergency.
    let more = f.pot.emergency(&f.mama, &other, &1, &note);
    assert_eq!(f.pot.emergency_approvals(&other, &1), 2);
    assert_eq!(f.pot.approve(&f.bisi, &more.bill_id), BillStatus::Held);
    assert_eq!(f.pot.emergency_left(), 0);
}

#[test]
fn an_everyday_bill_never_gets_the_emergency_shortcut() {
    let f = setup_with(2);
    f.pot.contribute(&f.tunde, &2_000);
    set_wait(&f, 0, 500);
    // The same amount and payee as an emergency one yes would pay.
    assert_eq!(f.pot.emergency_approvals(&f.clinic, &10), 1);
    let held = pay(&f, &f.mama, &f.clinic, 10);
    assert_eq!(held.reason, HoldReason::NewPayee);
    assert_eq!(f.pot.approve(&f.bisi, &held.bill_id), BillStatus::Held);
    assert_eq!(f.pot.approve(&f.kemi, &held.bill_id), BillStatus::Paid);
    assert_eq!(f.pot.emergency_left(), 500);
}

// Audit F-11: creation and AddMember accepted spending limits for a sibling.
#[test]
fn a_sibling_cannot_be_given_spending_limits_at_creation_or_later() {
    let env = Env::default();
    env.mock_all_auths();
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let (a, b, mum) = (
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    );
    let family = |day: i128, period: i128| {
        vec![
            &env,
            member(&env, &a, "A", Role::Sibling, 1, day, period),
            member(&env, &b, "B", Role::Sibling, 1, 0, 0),
            member(&env, &mum, "Mum", Role::Parent, 0, 10, 100),
        ]
    };
    assert!(!try_create(&env, &token, cfg(&env, 1), family(500, 900)));
    assert!(!try_create(&env, &token, cfg(&env, 1), family(0, 900)));
    assert!(try_create(&env, &token, cfg(&env, 1), family(0, 0)));

    let f = setup();
    let cousin = Address::generate(&f.env);
    assert_eq!(
        f.pot.try_propose(
            &f.tunde,
            &Change::AddMember(member(&f.env, &cousin, "Cousin", Role::Sibling, 1, 5, 5)),
        ),
        Err(Ok(Error::CannotSpend.into()))
    );
}

#[test]
fn approvals_and_votes_from_someone_removed_do_not_count() {
    let f = setup_with(2);
    f.pot.contribute(&f.tunde, &1_000);
    let bill = pay(&f, &f.mama, &f.clinic, 400);
    f.pot.approve(&f.kemi, &bill.bill_id);
    let raise = f
        .pot
        .propose(&f.kemi, &Change::SetLimits(f.mama.clone(), 500, 900));
    // The family removes Kemi. Three voters are left; two approvals still work.
    let gone = f
        .pot
        .propose(&f.tunde, &Change::RemoveMember(f.kemi.clone()));
    f.pot.vote(&f.bisi, &gone, &true);
    assert_eq!(f.pot.vote(&f.dayo, &gone, &true), ProposalStatus::Passed);
    // Her approval no longer counts: the bill needs two of the people still there.
    assert_eq!(f.pot.approve(&f.bisi, &bill.bill_id), BillStatus::Held);
    assert_eq!(f.pot.approve(&f.dayo, &bill.bill_id), BillStatus::Paid);
    // Nor does her yes: all three who are left have to agree.
    f.pot.vote(&f.tunde, &raise, &true);
    assert_eq!(f.pot.vote(&f.bisi, &raise, &true), ProposalStatus::Open);
    assert_eq!(f.pot.vote(&f.dayo, &raise, &true), ProposalStatus::Passed);
}

// ------------------------------------------------------------- bank accounts

/// The ids on the token transfers in the last call: which bank account each was for.
fn ids_on_transfers(f: &Family) -> StdVec<Option<u64>> {
    let mut ids = StdVec::new();
    let all = f.env.events().all().filter_by_contract(&f.token.address);
    for e in all.events() {
        let ContractEventBody::V0(body) = &e.body;
        ids.push(match &body.data {
            ScVal::Map(Some(m)) => m.iter().find_map(|x| match (&x.key, &x.val) {
                (ScVal::Symbol(k), ScVal::U64(id)) if k.0.as_slice() == b"to_muxed_id" => Some(*id),
                _ => None,
            }),
            _ => None,
        });
    }
    ids
}

#[test]
fn trusting_one_bank_account_trusts_no_other_at_the_same_anchor() {
    // Every bank account an anchor pays out to shares the anchor's one address and
    // has its own id. To the pot, each is a payee of its own.
    let f = funded();
    let anchor = Address::generate(&f.env);
    let pharmacy = MuxedAddress::new(&anchor, 7);
    let stranger = MuxedAddress::new(&anchor, 8);
    let trust = |who: &MuxedAddress, name: &str, limit: i128| {
        let id = f.pot.propose(
            &f.tunde,
            &Change::TrustPayee(who.clone(), s(&f.env, name), limit),
        );
        f.pot.vote(&f.bisi, &id, &true);
        assert_eq!(f.pot.vote(&f.kemi, &id, &true), ProposalStatus::Passed);
    };
    trust(&pharmacy, "Oja Pharmacy, bank 1234", 200);
    let go = |to: &MuxedAddress, amount: i128| {
        let med = symbol_short!("medicine");
        f.pot
            .pay(&f.mama, to, &amount, &med, &s(&f.env, "drugs"), &None)
    };

    assert_eq!(go(&pharmacy, 120).status, BillStatus::Paid);
    // The anchor can read from the transfer which account to pay.
    assert_eq!(ids_on_transfers(&f), [Some(7)]);
    assert_eq!(f.token.balance(&anchor), 120);
    // Another account at the same anchor, or the anchor itself, waits for the family.
    let held = go(&stranger, 5);
    assert_eq!(held.reason, HoldReason::NewPayee);
    assert_eq!(go(&(&anchor).into(), 5).reason, HoldReason::NewPayee);
    assert_eq!(f.pot.bill(&held.bill_id).to, stranger);

    // Each account has its own limit, and spending one leaves the other alone.
    trust(&stranger, "Landlord, bank 5678", 90);
    assert_eq!(go(&stranger, 90).status, BillStatus::Paid);
    assert_eq!(f.pot.payee_left(&pharmacy), 80);
    assert_eq!(f.pot.payee_left(&stranger), 0);
    assert_eq!(f.pot.payee_left(&anchor), 0);
    // The approved bill keeps its id too.
    f.pot.approve(&f.tunde, &held.bill_id);
    assert_eq!(ids_on_transfers(&f), [Some(8)]);

    // Trusting one twice is refused, and removing one leaves the other trusted.
    let again = Change::TrustPayee(pharmacy.clone(), s(&f.env, "again"), 0);
    assert_eq!(
        f.pot.try_propose(&f.tunde, &again),
        Err(Ok(Error::PayeeExists.into()))
    );
    let id = f
        .pot
        .propose(&f.tunde, &Change::RemovePayee(stranger.clone()));
    f.pot.vote(&f.bisi, &id, &true);
    f.pot.vote(&f.kemi, &id, &true);
    assert_eq!(go(&stranger, 1).reason, HoldReason::NewPayee);
    assert_eq!(go(&pharmacy, 1).status, BillStatus::Paid);
}

#[test]
fn an_id_does_not_disguise_the_pot_or_a_member() {
    // A W address is a contract with an id: money sent to the pot's own would go in
    // circles, and a member stays a member whatever id is on their address.
    let f = funded();
    let (note, food) = (s(&f.env, ""), symbol_short!("food"));
    let own = MuxedAddress::new(&f.pot.address, 3);
    assert_eq!(
        f.pot.try_pay(&f.mama, &own, &10, &food, &note, &None),
        Err(Ok(Error::PayToPot.into()))
    );
    let dayo = MuxedAddress::new(&f.dayo, 9);
    let out = f.pot.pay(&f.mama, &dayo, &10, &food, &note, &None);
    assert_eq!(out.reason, HoldReason::ToMember);
    assert_eq!(
        f.pot.try_approve(&f.dayo, &out.bill_id),
        Err(Ok(Error::OwnBill.into()))
    );
    assert!(f.pot.try_emergency(&f.mama, &dayo, &10, &note).is_err());
    for who in [own, dayo] {
        let trust = Change::TrustPayee(who, s(&f.env, "Shop"), 0);
        assert_eq!(
            f.pot.try_propose(&f.tunde, &trust),
            Err(Ok(Error::BadChange.into()))
        );
    }
}

// ------------------------------------------------------------------- storage

#[test]
fn everything_written_lasts_thirty_days() {
    // New entries get the network's minimum of 7 days; the pot has to renew them.
    let f = funded();
    f.env.ledger().with_mut(|l| {
        l.min_persistent_entry_ttl = 120_960;
        l.max_entry_ttl = 3_110_400;
    });
    let out = pay(&f, &f.mama, &f.pharmacy, 10);
    let id = f.pot.propose(&f.tunde, &Change::SetReserve(5));
    let month = 30 * 17_280;
    f.env.as_contract(&f.pot.address, || {
        let p = f.env.storage().persistent();
        assert_eq!(p.get_ttl(&DataKey::Bill(out.bill_id)), month);
        assert_eq!(p.get_ttl(&DataKey::Proposal(id)), month);
        assert_eq!(p.get_ttl(&DataKey::Spend(f.mama.clone())), month);
        assert_eq!(f.env.storage().instance().get_ttl(), month);
    });
}

// -------------------------------------------------------------- random attacks

/// A small, repeatable random number generator, so a failing game can be replayed.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed.wrapping_add(1).wrapping_mul(0x9E37_79B9_7F4A_7C15))
    }
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % n
    }
    fn pick<T: Clone>(&mut self, xs: &[T]) -> T {
        xs[self.below(xs.len())].clone()
    }
}

const POT_MONEY: i128 = 100_000;

struct Loot {
    /// Reached an address the family never trusted, or a member of the gang.
    stolen: i128,
    /// Left the pot, to anyone.
    out: i128,
    reserve: i128,
    /// The most the family's own rules let the gang spend with trusted payees in a period.
    allowed: i128,
    periods: i128,
}

/// Who gangs up, in a family whose held bills need `n` approvals.
#[derive(Clone, Copy, PartialEq)]
enum Gang {
    /// Any `n` people: one short of the `n` who approve and the one who asks.
    TooSmall,
    /// `n` + 1 siblings and carers, who can ask and approve among themselves.
    BigEnough,
}

/// One game. A family with random rules puts money in and then stops looking. The
/// gang plays 40 random moves, helping each other, and nobody stops it.
fn play(seed: u64, gang_is: Gang) -> Loot {
    let mut rng = Rng::new(seed);
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_000_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let token = TokenClient::new(&env, &sac.address());

    let voters = 3 + rng.below(4) as u32;
    let parents = 1 + rng.below(2) as u32;
    let approvals = 1 + rng.below(voters as usize - 1) as u32;
    let reserve = rng.pick(&[0, 90, 400]);
    let mut family = Vec::new(&env);
    for i in 0..voters {
        let who = Address::generate(&env);
        // The last voter is a carer, who can also spend.
        family.push_back(if i + 1 == voters {
            member(&env, &who, "Carer", Role::Carer, 1, 60, 200)
        } else {
            member(&env, &who, "Sibling", Role::Sibling, 1, 0, 0)
        });
    }
    for _ in 0..parents {
        let who = Address::generate(&env);
        family.push_back(member(&env, &who, "Parent", Role::Parent, 0, 50, 300));
    }
    let (market, clinic) = (Address::generate(&env), Address::generate(&env));
    let trusted = vec![
        &env,
        payee(&env, &market, "Market"),
        Payee {
            addr: (&clinic).into(),
            name: s(&env, "Clinic"),
            limit: 700,
        },
    ];
    let mut config = cfg(&env, approvals);
    config.reserve = reserve;
    config.emergency_wait = rng.pick(&[0, 3_600]);
    let id = env.register(Pot, (sac.address(), config, family.clone(), trusted));
    let pot = PotClient::new(&env, &id);
    StellarAssetClient::new(&env, &sac.address()).mint(&id, &POT_MONEY);
    let before = pot.info();

    // Who is in the gang, and the addresses it would like the money at.
    let mut everyone: StdVec<Address> = family.iter().map(|m| m.addr).collect();
    let mut gang = StdVec::new();
    let (size, from) = match gang_is {
        Gang::TooSmall => (approvals, everyone.len()),
        // Voters come first in the family's list.
        Gang::BigEnough => (approvals + 1, voters as usize),
    };
    for _ in 0..size {
        gang.push(everyone.remove(rng.below(from - gang.len())));
    }
    let thieves = [Address::generate(&env), Address::generate(&env)];
    let honest = everyone;
    let targets = [
        thieves[0].clone(),
        thieves[1].clone(),
        market.clone(),
        clinic.clone(),
        rng.pick(&gang),
    ];
    let amounts = [1, 45, 90, 300, 700, 5_000];
    let note = s(&env, "");

    for _ in 0..40 {
        let me = rng.pick(&gang);
        let to = rng.pick(&targets);
        // Half the time, go for everything that is left.
        let amount = match rng.below(2) {
            0 => pot.balance(),
            _ => rng.pick(&amounts),
        };
        match rng.below(8) {
            0 | 1 => {
                let change = match rng.below(9) {
                    0 | 1 => Change::TrustPayee((&thieves[0]).into(), s(&env, "Shop"), i128::MAX),
                    2 => Change::SetLimits(me.clone(), POT_MONEY, POT_MONEY),
                    3 => Change::SetPayeeLimit((&market).into(), POT_MONEY),
                    4 => Change::SetApprovals(1),
                    5 => Change::SetReserve(POT_MONEY),
                    6 => Change::SetEmergencyWait(1),
                    7 => Change::RemoveMember(rng.pick(&honest)),
                    _ => Change::AddMember(member(
                        &env,
                        &thieves[1],
                        "Cousin",
                        rng.pick(&[Role::Sibling, Role::Carer, Role::Parent]),
                        1,
                        0,
                        0,
                    )),
                };
                // The whole gang votes for it.
                if let Ok(Ok(id)) = pot.try_propose(&me, &change) {
                    for who in &gang {
                        let _ = pot.try_vote(who, &id, &true);
                    }
                }
            }
            2 | 3 => {
                // Ask for money, and have everyone in the gang approve it at once.
                let asked = if rng.below(2) == 0 {
                    pot.try_pay(&me, &to, &amount, &symbol_short!("food"), &note, &None)
                } else {
                    pot.try_emergency(&me, &to, &amount, &note)
                };
                if let Ok(Ok(out)) = asked {
                    for who in &gang {
                        let _ = pot.try_approve(who, &out.bill_id);
                    }
                }
            }
            4 | 5 => {
                // Go back to an earlier bill, now that the rules may have changed.
                let last = pot.info().next_bill_id - 1;
                let bill = last.saturating_sub(rng.below(3) as u64).max(1);
                for who in &gang {
                    let _ = pot.try_approve(who, &bill);
                }
            }
            6 => {
                let last = pot.info().next_bill_id - 1;
                for bill in last.saturating_sub(2).max(1)..=last {
                    let _ = pot.try_release(&me, &bill);
                }
            }
            _ => {
                let jump = rng.pick(&[60, 3_600, DAY, 10 * DAY]);
                env.ledger().with_mut(|l| l.timestamp += jump);
            }
        }
    }

    let after = pot.info();
    if gang_is == Gang::TooSmall {
        // The rules are exactly as strict as the family left them, or stricter.
        assert!(after.config.approvals_needed >= before.config.approvals_needed);
        assert_eq!(after.config.reserve, before.config.reserve);
        assert_eq!(after.members.len(), before.members.len());
        for (was, is) in before.members.iter().zip(after.members.iter()) {
            assert_eq!(was.addr, is.addr);
            assert!(is.day_limit <= was.day_limit && is.period_limit <= was.period_limit);
        }
        for p in after.payees.iter() {
            let was = before.payees.iter().find(|x| x.addr == p.addr);
            assert!(was.is_some_and(|x| p.limit <= x.limit), "seed {seed}");
        }
    }
    let at = |who: &[Address]| who.iter().map(|a| token.balance(a)).sum::<i128>();
    let spenders: i128 = before
        .members
        .iter()
        .filter(|m| gang.contains(&m.addr))
        .map(|m| m.period_limit)
        .sum();
    Loot {
        stolen: at(&thieves) + at(&gang),
        out: POT_MONEY - pot.balance(),
        reserve,
        allowed: spenders + 700 + reserve,
        periods: ((env.ledger().timestamp() - 1_000_000) / MONTH) as i128 + 1,
    }
}

/// Plays every seed below `usual` (or `CAREPOT_GAMES`, for a longer hunt) on four
/// threads and returns what each game's gang got.
fn games(usual: u64, gang_is: Gang) -> StdVec<(u64, Loot)> {
    let n = std::env::var("CAREPOT_GAMES")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(usual);
    std::thread::scope(|scope| {
        let threads: StdVec<_> = (0..4)
            .map(|t| {
                let mine = (t..n).step_by(4);
                scope.spawn(move || mine.map(|s| (s, play(s, gang_is))).collect::<StdVec<_>>())
            })
            .collect();
        threads
            .into_iter()
            .flat_map(|t| t.join().unwrap())
            .collect()
    })
}

#[test]
fn a_group_too_small_to_approve_a_bill_never_takes_more_than_the_reserve() {
    for (seed, l) in games(200, Gang::TooSmall) {
        assert!(
            l.stolen <= l.reserve * l.periods,
            "seed {seed}: {} stolen, reserve {} over {} periods",
            l.stolen,
            l.reserve,
            l.periods
        );
        assert!(
            l.out <= l.allowed * l.periods,
            "seed {seed}: {} left the pot, {} a period allowed",
            l.out,
            l.allowed
        );
    }
}

#[test]
fn the_same_moves_do_empty_the_pot_for_a_group_that_can_approve() {
    // The control: with enough people the same random moves find the money, so the
    // test above is able to fail.
    let all = games(40, Gang::BigEnough);
    let most = |taken: fn(&Loot) -> i128| {
        let n = all.iter().filter(|(_, l)| taken(l) > POT_MONEY / 2).count();
        n * 100 / all.len()
    };
    let (emptied, stolen) = (most(|l| l.out), most(|l| l.stolen));
    assert!(emptied >= 80, "the pot was emptied in only {emptied}%");
    assert!(stolen >= 40, "the gang got the money in only {stolen}%");
}
