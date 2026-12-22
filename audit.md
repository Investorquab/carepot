# Carepot internal audit

An internal, attacker-minded audit of Carepot's code: the Soroban pot contract, the API server (fee forwarder, family setup, recovery, receipts, demo, mock anchor) and the web app. Each attack was written down first, run as a test or a script, and recorded whether it worked or not. Findings were fixed with a regression test that reproduces the attack, then attacked again. This is not a third-party audit.

|                       |                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------ |
| Date                  | 22 December 2026                                                                     |
| Commit audited        | `57b5a9c` (fixes in the commits listed below)                                        |
| Contract              | v0.2.0, wasm sha256 `0bad37db…862f`, demo pot `CAX44PAQ…UCHHBG` (testnet)            |
| Tested against        | the code, local runs of the API, and Stellar testnet                                 |
| Not attacked          | the live API server and the live web app (see [Not tested](#not-tested-and-trusted)) |
| Tests after the audit | 36 contract, 98 API (4 new security tests), 12 core, 9 web                           |

## Summary

| Area                | What was tried                                                                                                                                            | Result                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Leaks               | Secret scan of the tree, all git history and the built web bundle; source maps; screenshots                                                               | Nothing found                          |
| Pot contract        | Unsigned calls, admin paths, limits, held bills, approvals, votes, the reserve, emergencies, the release after a wait                                     | 2 findings (F-1, F-2), fixed in v0.3.0 |
| Fee forwarder       | Calls to other contracts, other functions, signatures made with the sponsor's account, mismatched authorisations, spoofed IP headers, using up the budget | 1 finding (F-6), fixed                 |
| Family setup drafts | Reading without an invite, agreeing for someone else, changing rules without the organiser's key, agreeing to old rules, creating early                   | Held                                   |
| Mock naira anchor   | Pages without a token, HTML injection, bad bank details, settling twice, listing other people's cash-outs                                                 | 2 findings (F-3, F-4), fixed           |
| Lost-phone recovery | Requests for non-members, extra calls, helpers outside the rules, locking a member out                                                                    | 1 finding (F-5), fixed                 |
| Receipts and demo   | Non-JPEG uploads, size, filling storage, demo payments outside the demo payees                                                                            | Held                                   |
| Web app             | HTML injection sinks, keys in browser storage, framing                                                                                                    | 1 finding (F-7), fixed                 |

**7 findings: 1 High, 3 Medium, 3 Low. All 7 are fixed; F-1 and F-2 needed a new contract release (v0.3.0).** The worst impact, before the fix: two family members acting together could empty the pot to any address through an emergency, even when the family required more approvals than that.

## Threat model

Promises the product makes:

1. Money leaves the pot only within a spender's limits or with the approvals the family set.
2. Nobody, including the server and the organiser, can change the rules or take money without a family vote.
3. Only members can act for a pot; each member signs their own actions.
4. Only the people with the invite link can join a setup draft; only each person can agree for themselves.
5. A member who loses their phone can get their account back with two siblings' help.
6. The sponsored fee budget only pays for Carepot family actions.

Attackers assumed: an anonymous visitor, a stranger with a family's invite link, a dishonest family member (or two working together), someone with access to the API server, and a judge reading the public repository.

## Findings

| ID  | Severity | What was wrong, and the impact                                                                                                                                                                                                                                     | How it was shown                                                                                                                                            | Fix                                                                                                                                                                                                                                                                                             | Status                                                                          |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| F-1 | High     | An emergency pays on the first approval, for any amount, to any address that isn't a member. So two members acting together could send the whole pot anywhere, even when the family requires two or more approvals for a held bill. This breaks promise 1.         | Contract test: with two approvals required, one sibling raised an emergency to an unknown address for the whole pot and one other sibling's yes paid it all | One yes pays only a trusted payee, or up to what the reserve has left this month for one-yes emergencies (tracked on chain, so small ones can't add up); anything else needs the usual approvals. Commit `220d12e`, release v0.3.0, test `two_people_cannot_empty_the_pot_through_an_emergency` | Fixed                                                                           |
| F-2 | Low      | A sibling, who can't be given spending limits, could still pay a trusted payee directly, up to that payee's own monthly limit, with no approval. The money can only go to a payee the family trusts.                                                               | Contract test: a sibling paid the trusted clinic 600 at once                                                                                                | A payee's own limit applies only to parents and carers. Commit `220d12e`, release v0.3.0, test `a_payees_own_limit_is_only_for_people_who_spend`                                                                                                                                                | Fixed                                                                           |
| F-3 | Medium   | The mock anchor matched a payment to a cash-out by finding the reference anywhere in the bill's note. One payment whose note held two references completed two cash-outs. With a real anchor, that would pay out twice.                                            | `anchor.test.ts`: "lets one pot payment settle only one cash-out" (failed before the fix)                                                                   | A payment settles at most one cash-out, and the reference must match a whole word                                                                                                                                                                                                               | Fixed                                                                           |
| F-4 | Low      | `GET /sep24/transactions?account=` listed any account's cash-outs (bank, last four digits, amounts, references) without sign-in. The app never used it.                                                                                                            | `anchor.test.ts`: "doesn't list an account's cash-outs to anyone who asks" (returned 200 before the fix)                                                    | Route removed                                                                                                                                                                                                                                                                                   | Fixed                                                                           |
| F-5 | Medium   | Anyone could open three recovery requests for a member's account and so block that member's real request, and repeat this every two days. Expired requests also kept counting until someone viewed the list.                                                       | `recovery.test.ts`: "doesn't let a stranger's requests lock a member out of recovery" (429 before the fix)                                                  | Cap per sender (by hashed IP) and per account; expired requests no longer count                                                                                                                                                                                                                 | Fixed                                                                           |
| F-6 | Medium   | The rate limits had a daily cap for everyone but none per visitor. One visitor at the allowed per-minute rate could use the demo's whole day of actions in under an hour, switching the demo off for everyone, and could do the same to the day's fee sponsorship. | `forwarder.test.ts`: "keeps one client to a tenth of the day's budget" (one client got 300 before the fix)                                                  | Each client gets at most a tenth of the day's total                                                                                                                                                                                                                                             | Fixed. Many IP addresses together can still use up the cap (see residual risks) |
| F-7 | Low      | The web app could be shown inside another site's frame (clickjacking). Passkey prompts don't appear inside cross-origin frames, which limits the harm.                                                                                                             | Response headers of the built app had no framing rules                                                                                                      | `frame-ancestors 'none'`, `X-Frame-Options`, `nosniff` and a referrer policy in `apps/web/vercel.json`                                                                                                                                                                                          | Fixed in code; to check on the live site after deploy                           |

The demo family's pot (`CAX44PAQ…UCHHBG`) still runs v0.2.0 until it is created again from the v0.3.0 release; testnet's contract upload fees are too high for that at the time of writing. F-1 can't be used there: the demo's members are the server's own test keys, and the demo only pays its own payees. New family pots are created from v0.3.0 once its code is on testnet; until then the server creates them from v0.2.0.

## What held

- **Contract.**
  - Every state change starts with the caller's signature check.
  - There is no admin or upgrade function.
  - Refused as expected:
    - amounts of zero or less, and payments to the pot itself;
    - payments to a member without the family;
    - approving your own bill, approving twice, or a parent approving;
    - voting twice, after the vote closes, or as a non-voter;
    - releasing an emergency before the wait or as an outsider (error #42, then #20, on testnet), to an untrusted payee, or over the reserve.
  - Evidence: the contract tests and the `e2e:setup` run on testnet.
- **Forwarder.**
  - It sponsors only:
    - pot functions on pots this server indexes;
    - a member account managing its own signers;
    - creating a passkey wallet from the approved code.
  - It refuses authorisations made with the sponsor's own account, and any whose function doesn't match the call.
  - Client IP headers are only trusted behind the proxy, which replaces them, and the API port is bound to localhost.
- **Setup drafts.** Each step needs the right secret: the invite key to read or join, the organiser's key to change the rules or create the pot, and each member's own key to agree. An agreement counts only for the current version of the rules, and the pot can't be created until everyone has agreed to that version (`drafts.test.ts`).
- **Anchor pages.** Bank details are entered only on a page that needs the withdrawal's own token. All page output is escaped. Bank names come from a fixed list and account numbers must be exactly 10 digits.
- **Demo.** A visitor can only pay the demo payees, with capped amounts, and only make the listed rule changes (`demo.test.ts`).
- **Leaks.** No secret was found in the code, the git history or the built web app, and no source maps are shipped.

## Accepted risks

These are trade-offs of the design, written down in the [FAQ](docs/faq.md#what-are-the-trust-trade-offs):

- A majority of siblings and carers can change any rule.
- Any two siblings can restore an account. Helper keys sit in the browser's storage.
- Joining a setup draft doesn't prove that the person owns the address they give.
- Receipt photos can be read by anyone who knows the pot and the photo's hash, and the hash is on chain.
- The server creates each pot from the agreed draft. A dishonest server could create a pot with different rules; families can check the rules on the Rules page and the code through the verified-build badge.
- The demo family's keys are on the server.
- The mock anchor has no SEP-10 sign-in.
- Approvals and votes given by someone who is later removed from the family still count.

## Not tested and trusted

- The live API server and the live web app were not attacked; only the code and local runs were. F-7 still needs checking on the live site after deploy.
- No load or denial-of-service tests. Many IP addresses together can still use up a daily cap.
- Trusted, not tested: Stellar and Soroban; Circle's USDC and EURC; OpenZeppelin's smart account and WebAuthn verifier; OpenZeppelin Channels; Reflector; the Central Bank of Nigeria rate; browsers' passkey storage.

## How to re-run

```bash
pnpm check
```

```bash
pnpm --filter @carepot/api exec vitest run test/anchor.test.ts test/recovery.test.ts test/forwarder.test.ts
```

```bash
pnpm --filter @carepot/web e2e:setup
```
