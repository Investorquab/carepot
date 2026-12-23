#![cfg(test)]
//! Money that comes in by itself, tried as the giver, as everybody else, and as someone
//! who wants more of it than was signed.
extern crate std;

use super::test::*;
use super::*;
use soroban_sdk::{
    testutils::{
        storage::Instance as _, Address as _, AuthorizedFunction, AuthorizedInvocation,
        Events as _, Ledger,
    },
    token::StellarAssetClient,
    vec, Event, IntoVal,
};
use std::vec::Vec as StdVec;

/// Far enough for a year of months. The token refuses more than the network allows.
const LATER: u32 = 3_000_000;

fn wait(f: &Family, secs: u64) {
    let now = f.env.ledger().timestamp();
    f.env.ledger().set_timestamp(now + secs);
}

fn of(f: &Family, who: &Address) -> Monthly {
    f.pot.monthly().iter().find(|m| &m.by == who).unwrap()
}

/// What the token still lets the pot take from `who`.
fn permission(f: &Family, who: &Address) -> i128 {
    f.token.allowance(who, &f.pot.address)
}

#[test]
fn one_signature_gives_every_month_until_it_has_run_its_months() {
    let f = setup();
    f.pot.give_monthly(&f.tunde, &100, &3, &LATER);
    // What Tunde signed: this pot, this amount, and the token's permission behind it.
    let signed = AuthorizedInvocation {
        function: AuthorizedFunction::Contract((
            f.pot.address.clone(),
            Symbol::new(&f.env, "give_monthly"),
            (&f.tunde, 100i128, 3u32, LATER).into_val(&f.env),
        )),
        sub_invocations: std::vec![AuthorizedInvocation {
            function: AuthorizedFunction::Contract((
                f.token.address.clone(),
                symbol_short!("approve"),
                (&f.tunde, &f.pot.address, 300i128, LATER).into_val(&f.env),
            )),
            sub_invocations: std::vec![],
        }],
    };
    assert_eq!(f.env.auths(), std::vec![(f.tunde.clone(), signed)]);
    assert_eq!(f.pot.balance(), 100);
    assert_eq!(permission(&f, &f.tunde), 200);

    // From here on nobody signs anything.
    f.env.set_auths(&[]);
    for (month, left) in [(1, 1), (2, 0)] {
        assert_eq!(
            f.pot.try_collect(&f.tunde),
            Err(Ok(Error::NotDue.into())),
            "month {month} too early"
        );
        wait(&f, MONTH - 1);
        assert_eq!(f.pot.try_collect(&f.tunde), Err(Ok(Error::NotDue.into())));
        wait(&f, 1);
        f.pot.collect(&f.tunde);
        assert!(f.env.auths().is_empty());
        assert_eq!(of(&f, &f.tunde).left, left);
    }
    assert_eq!(f.pot.balance(), 300);
    assert_eq!(permission(&f, &f.tunde), 0);

    wait(&f, MONTH);
    assert_eq!(
        f.pot.try_collect(&f.tunde),
        Err(Ok(Error::NoMonthly.into()))
    );
    // It counts as Tunde's own, like anything they pay in themselves.
    assert_eq!(f.pot.given_total(&f.tunde), 300);
    assert_eq!(
        [0, 1, 2, 3].map(|period| f.pot.given(&f.tunde, &period)),
        [100, 100, 100, 0]
    );
}

#[test]
fn months_nobody_collected_are_not_made_up_for() {
    let f = setup();
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    wait(&f, 3 * MONTH + 5 * DAY);
    f.pot.collect(&f.tunde);
    assert_eq!(f.pot.balance(), 200);
    assert_eq!(of(&f, &f.tunde).left, 4);
    wait(&f, MONTH - 1);
    assert_eq!(f.pot.try_collect(&f.tunde), Err(Ok(Error::NotDue.into())));
    wait(&f, 1);
    f.pot.collect(&f.tunde);
    assert_eq!(f.pot.balance(), 300);
}

#[test]
fn a_new_amount_replaces_the_old_one_and_keeps_its_day() {
    let f = setup();
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    let day = of(&f, &f.tunde).next;
    wait(&f, 10 * DAY);
    f.pot.give_monthly(&f.tunde, &250, &2, &LATER);
    assert_eq!(f.pot.balance(), 100, "nothing is taken twice in a month");
    assert_eq!(permission(&f, &f.tunde), 500);
    assert_eq!(
        f.pot.monthly(),
        vec![
            &f.env,
            Monthly {
                by: f.tunde.clone(),
                amount: 250,
                left: 2,
                next: day
            }
        ]
    );
    f.env.ledger().set_timestamp(day);
    f.pot.collect(&f.tunde);
    assert_eq!(f.pot.balance(), 350);

    // The other way round: it is due already, so setting it takes it.
    wait(&f, 2 * MONTH);
    f.pot.give_monthly(&f.tunde, &40, &2, &LATER);
    assert_eq!(f.pot.balance(), 390);
    assert_eq!(of(&f, &f.tunde).left, 1);
}

#[test]
fn stopping_ends_the_permission_too_and_starting_again_waits_for_the_day() {
    let f = setup();
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    f.pot.stop_monthly(&f.tunde);
    assert_eq!(permission(&f, &f.tunde), 0);
    assert_eq!(of(&f, &f.tunde).left, 0);
    assert_eq!(
        f.pot.try_stop_monthly(&f.tunde),
        Err(Ok(Error::NoMonthly.into()))
    );
    wait(&f, 20 * DAY);
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    assert_eq!(f.pot.balance(), 100);
    f.pot.stop_monthly(&f.tunde);
    wait(&f, 10 * DAY);
    assert_eq!(
        f.pot.try_collect(&f.tunde),
        Err(Ok(Error::NoMonthly.into()))
    );
    f.pot.give_monthly(&f.tunde, &100, &1, &LATER);
    assert_eq!(f.pot.balance(), 200);
    assert_eq!(f.pot.monthly().len(), 1, "one entry for each person");
}

#[test]
fn an_account_without_enough_money_keeps_its_month_for_later() {
    let f = setup();
    f.pot.give_monthly(&f.tunde, &6_000, &2, &LATER);
    f.token.transfer(&f.tunde, &f.clinic, &4_000);
    wait(&f, MONTH);
    let before = f.pot.monthly();
    assert!(f.pot.try_collect(&f.tunde).is_err());
    assert_eq!(f.pot.monthly(), before);
    assert_eq!(f.pot.balance(), 6_000);

    StellarAssetClient::new(&f.env, &f.token.address).mint(&f.tunde, &6_000);
    wait(&f, 3 * DAY);
    f.pot.collect(&f.tunde);
    assert_eq!(f.pot.balance(), 12_000);

    // The first month is no different: without the money there is no monthly payment.
    assert!(f
        .pot
        .try_give_monthly(&f.bisi, &10_001, &2, &LATER)
        .is_err());
    assert_eq!(f.pot.monthly().len(), 1);
    assert_eq!(permission(&f, &f.bisi), 0);
}

#[test]
fn each_member_has_their_own_and_someone_removed_gives_nothing_more() {
    let f = setup();
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    f.pot.give_monthly(&f.kemi, &70, &6, &LATER);
    let id = f
        .pot
        .propose(&f.tunde, &Change::RemoveMember(f.kemi.clone()));
    f.pot.vote(&f.bisi, &id, &true);
    f.pot.vote(&f.dayo, &id, &true);
    assert_eq!(f.pot.info().members.len(), 4);
    let left = f.pot.monthly();
    assert_eq!((left.len(), left.first().unwrap().by), (1, f.tunde.clone()));
    wait(&f, MONTH);
    assert_eq!(f.pot.try_collect(&f.kemi), Err(Ok(Error::NoMonthly.into())));
    assert_eq!(f.token.balance(&f.kemi), 10_000 - 70);
    f.pot.collect(&f.tunde);

    // Removing someone who never set one changes nobody's.
    let id = f
        .pot
        .propose(&f.tunde, &Change::RemoveMember(f.dayo.clone()));
    f.pot.vote(&f.bisi, &id, &true);
    assert_eq!(f.pot.info().members.len(), 3);
    assert_eq!(f.pot.monthly().len(), 1);
}

#[test]
fn only_a_member_can_set_one_and_only_for_themselves() {
    let f = setup();
    let stranger = Address::generate(&f.env);
    let give = |who: &Address, amount: i128, months: u32| {
        f.pot
            .try_give_monthly(who, &amount, &months, &LATER)
            .map(|_| ())
            .map_err(|e| e.unwrap())
    };
    assert_eq!(give(&stranger, 100, 6), Err(Error::NotMember.into()));
    assert_eq!(give(&f.tunde, 0, 6), Err(Error::BadAmount.into()));
    assert_eq!(give(&f.tunde, -1, 6), Err(Error::BadAmount.into()));
    assert_eq!(give(&f.tunde, 100, 0), Err(Error::BadMonths.into()));
    assert_eq!(give(&f.tunde, 100, 13), Err(Error::BadMonths.into()));
    assert_eq!(give(&f.tunde, 1, 12), Ok(()));
    assert_eq!(give(&f.bisi, 1, 1), Ok(()));
    assert_eq!(of(&f, &f.bisi).left, 0);
    for who in [&stranger, &f.kemi] {
        assert_eq!(f.pot.try_collect(who), Err(Ok(Error::NoMonthly.into())));
        assert_eq!(
            f.pot.try_stop_monthly(who),
            Err(Ok(Error::NoMonthly.into()))
        );
    }

    // Without Tunde's signature nobody starts, changes or stops anything of theirs.
    f.env.set_auths(&[]);
    assert!(f.pot.try_give_monthly(&f.tunde, &1, &1, &LATER).is_err());
    assert!(f.pot.try_stop_monthly(&f.tunde).is_err());
    assert_eq!(of(&f, &f.tunde).left, 11);
}

#[test]
fn the_ledger_can_tell_what_came_in_by_itself() {
    let f = setup();
    let told = || {
        f.env
            .events()
            .all()
            .filter_by_contract(&f.pot.address)
            .events()
            .to_vec()
    };
    let gave = |monthly: bool, period: u64| events::Contributed {
        from: f.tunde.clone(),
        amount: 100,
        period,
        monthly,
    };
    let set = |months: u32| events::MonthlySet {
        by: f.tunde.clone(),
        amount: 100,
        months,
    };
    let xdr = |e: &dyn Fn(&Env) -> soroban_sdk::xdr::ContractEvent| e(&f.env);

    f.pot.contribute(&f.tunde, &100);
    assert_eq!(
        told(),
        [xdr(&|env| gave(false, 0).to_xdr(env, &f.pot.address))]
    );
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    assert_eq!(
        told(),
        [
            xdr(&|env| set(6).to_xdr(env, &f.pot.address)),
            xdr(&|env| gave(true, 0).to_xdr(env, &f.pot.address)),
        ]
    );
    wait(&f, MONTH);
    f.pot.collect(&f.tunde);
    assert_eq!(
        told(),
        [xdr(&|env| gave(true, 1).to_xdr(env, &f.pot.address))]
    );
    f.pot.stop_monthly(&f.tunde);
    assert_eq!(told(), [xdr(&|env| set(0).to_xdr(env, &f.pot.address))]);
}

#[test]
fn every_move_keeps_the_pot_alive_for_thirty_days() {
    let f = setup();
    let month = 30 * 17_280;
    let left = || {
        f.env
            .as_contract(&f.pot.address, || f.env.storage().instance().get_ttl())
    };
    let age = |ledgers: u32| {
        let now = f.env.ledger().sequence();
        f.env.ledger().set_sequence_number(now + ledgers);
    };
    age(20_000);
    f.pot.give_monthly(&f.tunde, &100, &6, &LATER);
    assert_eq!(left(), month);
    age(20_000);
    wait(&f, MONTH);
    f.pot.collect(&f.tunde);
    assert_eq!(left(), month);
    age(20_000);
    f.pot.stop_monthly(&f.tunde);
    assert_eq!(left(), month);
}

/// A thousand random moves by everyone at once: whatever the order, no month is taken
/// twice from anybody, and nobody gives more than they signed for.
#[test]
fn whatever_happens_nobody_pays_twice_in_a_month() {
    let f = setup();
    let mut seed = 7u64;
    let mut pick = move |n: u64| {
        // xorshift: the same game on every run
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    let people = [&f.tunde, &f.bisi, &f.kemi];
    let mut taken: [StdVec<u64>; 3] = Default::default();
    let mut signed = [0i128; 3];
    for _ in 0..1_000 {
        let i = pick(3) as usize;
        let who = people[i];
        let had = f.token.balance(who);
        let was = permission(&f, who);
        let amount = 1 + pick(9) as i128;
        match pick(5) {
            0 => {
                let months = 1 + pick(12) as u32;
                if f.pot
                    .try_give_monthly(who, &amount, &months, &LATER)
                    .is_ok()
                {
                    signed[i] = amount * months as i128;
                }
            }
            1 if f.pot.try_stop_monthly(who).is_ok() => signed[i] = 0,
            _ => {
                let _ = f.pot.try_collect(who);
                assert!(was >= had - f.token.balance(who));
            }
        }
        let gave = had - f.token.balance(who);
        assert!(gave >= 0);
        if gave > 0 {
            taken[i].push(f.env.ledger().timestamp());
            signed[i] -= gave;
        }
        assert!(signed[i] >= 0);
        assert_eq!(permission(&f, who), signed[i]);
        wait(&f, pick(9) * DAY);
    }
    let given: i128 = people.iter().map(|w| 10_000 - f.token.balance(w)).sum();
    assert_eq!(f.pot.balance(), given);
    for times in taken {
        assert!(
            times.len() > 40,
            "the game took money {} times",
            times.len()
        );
        assert!(times.windows(2).all(|t| t[1] - t[0] >= MONTH));
    }
}
