# Carepot internal audit

We attacked our own code: the pot contract, the server and the web app. Each attack was written down first, run as a test or a script, and recorded whether it worked or not. What worked was fixed, got a test that repeats the attack, and was attacked again. **This is not a third-party audit.**

|  | First round | Second round |
| --- | --- | --- |
| Date | 22 December 2026 | 23 December 2026 |
| Code | commit `57b5a9c`, contract v0.2.0 | commit `a39521d`, contract v0.3.0, and everything built since |
| Why | before the first release families could use | another review found a way round a fix from round one, so the contract was read again from the start |
| Found | F-1 to F-7 | F-8 to F-16 |
| Result | fixed, F-1 and F-2 in v0.3.0 | fixed, F-8 to F-12 in v0.4.0 (`5039a884…3fd8`) |

**16 findings: 2 High, 8 Medium, 6 Low. All 16 are fixed.** The worst: a smaller group than the family had agreed on could empty the pot (F-1, and F-8 after F-1 was fixed). Pots made before v0.4.0 keep the code they were made with, because nobody can change a pot's code. No pot has ever held real money.

Every new pot runs [v0.5.0](https://github.com/Investorquab/carepot/releases/tag/v0.5.0) (`d82e52e4…ef6a`): v0.4.0 and monthly payments. Those were attacked the same way before the release, and [nothing got through](#what-we-tried-that-didnt-work).

## What the product promises

1. Money leaves the pot only within a spender's limits, or when as many people agree as the family decided.
2. Nobody can change the rules or take money without the family's vote. That includes the server and the organiser.
3. Only members act for a pot, and each signs for themselves. A monthly payment takes what its giver signed for, never more and never sooner.
4. Only people with the invite link can join a setup, and only each person can agree for themselves.
5. Someone who loses their phone can get their account back with two siblings' help.
6. The server's fee budget pays for Carepot family actions and nothing else.

Attackers we assumed: a stranger, a stranger with an invite link, one dishonest member or several working together, someone who controls the server, and a reader of this repository.

## Findings

### The contract

| ID | Severity | What was wrong | Fix and the test that repeats the attack |
| --- | --- | --- | --- |
| F-1 | High | One yes paid an emergency of any size to any address, so two members could send the whole pot anywhere, even when the family required two approvals. | An emergency to someone the family doesn't trust pays at most what is left of the reserve on one yes. `220d12e`, `two_people_cannot_empty_the_pot_through_an_emergency` |
| F-2 | Low | A sibling could pay a trusted payee alone, up to that payee's own limit. | A payee's limit is for parents and carers. `220d12e`, `a_payees_own_limit_is_only_for_people_who_spend` |
| F-8 | High | Two of three siblings could still empty a pot that needs two approvals: vote to trust an account of their own, then call an emergency there and approve it. Voting the approvals down to one worked too. | A change that could let more money out needs as many people as a waiting bill does, not a plain majority. `5e1448e`, `two_of_three_siblings_cannot_drain_by_trusting_a_payee` |
| F-9 | Medium | One yes paid an emergency of any size to any trusted payee, also to a taxi trusted for small rides. | One yes pays at most the payee's own limit or what is left of the reserve. `5e1448e`, `a_taxi_trusted_for_small_rides_cannot_be_sent_the_whole_pot_on_one_yes` |
| F-10 | Medium | Emergencies on one yes and emergencies nobody answered each had the whole reserve, so a month could cost it twice. | They share one. `5e1448e`, `both_emergency_routes_share_one_reserve` |
| F-11 | Low | A sibling could be given spending limits when the pot was made, or when they were added later, though siblings never spend alone. | Refused in both places. `5e1448e`, `a_sibling_cannot_be_given_spending_limits_at_creation_or_later` |
| F-12 | Medium | New bills were kept on the ledger for 7 days instead of 30, because the renewal rule sat below the network's own minimum. A forgotten bill would have had to be restored for a fee. | Everything written lasts 30 days from its last use. `5e1448e`, `everything_written_lasts_thirty_days` |

### The server and the app

| ID | Severity | What was wrong | Fix and the test that repeats the attack |
| --- | --- | --- | --- |
| F-3 | Medium | One payment whose note held two references completed two cash-outs at the test bank. | One payment settles one cash-out. `4ec440d`, "lets one pot payment settle only one cash-out" |
| F-4 | Low | Anyone could list any account's cash-outs. | The route is gone. `4ec440d`, "doesn't list an account's cash-outs to anyone who asks" |
| F-5 | Medium | Three made-up recovery requests blocked a member's real one. | Counted per sender as well, and old ones expire. `e4f2ba8`, "doesn't let a stranger's requests lock a member out of recovery" |
| F-6 | Medium | One visitor could use up everybody's daily budget. | Everyone gets a share of it. `6aa9e85`, "keeps one client to a tenth of the day's budget" |
| F-7 | Low | Another site could show the app inside a frame. | Refused by header. `0c7bbf4`, checked on the live site |
| F-13 | Medium | Setting up recovery needs to know where an account was made. Anyone could send five made-up records about a member, which used up all five places and kept that member from setting recovery up. | The server takes only a transaction's hash and reads the rest from Stellar. `a44b573`, "reads where a member's account was made from Stellar, whatever a request claims" |
| F-14 | Low | Naming a member was enough to register a phone for them, so a stranger's phones could push theirs off the list while the family read "Ringing now: Tunde". Found before release. | The member's passkey signs which phone rings for whom. `bd9e8b5`, "rings only a phone that the member's own passkey signed for" |
| F-15 | Low | The cash-out page kept whole account numbers and names, and only ever showed the last four digits. | It keeps the four digits. Older rows are cut down at the next start. `a538b2e`, "cuts the whole account numbers an older version kept down to four digits" |
| F-16 | Medium | A vote to trust a payee showed the name and not the bank account behind it. With the pharmacy's name on an account of their own, one member could have talked the others into voting for it. Such an account also stayed in the parent's list of shops after the family had turned it down. | The vote says which account it is, and which one the family knows by that name. An account under a borrowed name is never offered, and typing one in gives the warning. `c41861a`, `e2e:shop` and "leaves out an account under a trusted payee's name, so it can't be picked by mistake" |

## What we tried that didn't work

**The contract.** Paying nothing or less, or the pot itself. Paying a member without the others. Approving your own bill, a bill that pays you, twice, or as a parent. Voting twice, late, or as a parent. Counting the yes of someone since removed. Sending an unanswered emergency early, as an outsider, to someone untrusted, or beyond the reserve. Disguising the pot or a member behind an address with an id in it. Trusting one bank account and paying another at the same anchor. Swapping the code: the call that does it isn't in the wasm, which `pnpm verify` checks on the network's own copy.

**Monthly payments.** Taking one early, twice in a month, after the last one, after it was stopped, or from someone who has left. Catching up on months nobody collected. Changing the amount to be charged for the same month again. Setting, changing or stopping somebody else's. More than was signed for, which the token refuses as well. A thousand random moves by the whole family at once never took a month twice, or more than anybody signed for (`whatever_happens_nobody_pays_twice_in_a_month`).

**A group too small to approve a bill.** Random families, each with a gang one person too small, play forty moves with nobody stopping them: pay, call emergencies, approve, vote, wait for next month. In 6,000 games they never got more than the reserve in any month. Against v0.3.0, the same games took more than the reserve in 14 of 200. With one more person in the gang the same moves do empty the pot, as they should: that many can approve a bill. 200 games run with every `pnpm check`.

**The tests themselves.** We changed the contract in 441 small ways and ran the tests against each. 38 didn't compile, 399 were caught, and 4 weren't; those four are in the functions that read lists page by page, and none could change an answer. The parts that v0.5.0 added got 48 more: 6 didn't compile and 42 were caught.

**The server.** Calls to other contracts or functions, permissions signed with the sponsor's account, permissions that don't match the call, more than 4 of them, and a visitor address made up in a header: a direct call gets no new allowance that way, because only a request with the site's signed token may name its visitor. Setup steps without the right key, agreeing to old rules, creating a pot before everyone agreed. Phone addresses that aren't at a browser's own push service. Pointing somebody else's passkey at your account. HTML in bank pages. Receipts that aren't JPEGs, and too many of them.

**The demo.** A visitor can act only in their own family, pay only its payees and the test bank, and only small amounts. No family's pot can be reached with another's token.

**Signing in at somebody else's anchor.** An anchor chooses what the passkey is asked to sign, so the app reads it first. It refuses a payment, a payment tucked inside the sign-in, another account, another site, halves of two sign-ins, and a sign-in the anchor hasn't signed itself. The server does the same before it signs for the demo's people. All demo families have the same people behind them, so each family is a customer of its own at the anchor, and one visitor can't see another's transfers.

**A swapped shop code.** A code with the pharmacy's name and another account waits for the family, and the person paying and everyone who could approve it see a warning. Afterwards the other account can't be picked from a list, and typing it in by hand gives the same warning (`e2e:shop`).

**Leaks.** No secret in the code, the git history or the built app, and no source maps.

## Risks we accept

Written out in the [questions and answers](docs/faq.md#what-are-the-trust-trade-offs):

- Enough members to approve a bill can always agree to move the money.
- Any two siblings can put a new phone on someone's account. Their helper keys sit in browser storage.
- Joining a setup doesn't prove who somebody is.
- The server makes the pot from the agreed draft. If it cheated, the Rules page would show it, because that page reads the contract.
- Pots are public: amounts, notes, hours of care, and who has a ringing phone. A receipt photo opens for anyone who knows its hash, which is on chain.
- The demo family's keys are on the server.
- Our own test bank has no sign-in (SEP-10).

## Not tested

- No load tests. Many addresses together can use up a daily budget.
- The live server was not attacked, only the same code on our machines and on testnet.
- We trust, and did not test: Stellar and Soroban, Circle's tokens, OpenZeppelin's account and passkey contracts and Channels, Reflector, the Central Bank of Nigeria's rate, and the phones' own passkey storage.

## Run it again

```bash
pnpm check
```

```bash
cd contracts && CAREPOT_GAMES=6000 cargo test --release a_group_too_small
```

```bash
pnpm verify
```
