# Carepot

**One shared care pot per family: brothers and sisters abroad fill it, a parent at home spends from it with a phone passkey, and the rules (limits, approvals, emergencies, votes) are enforced by a Soroban contract that nobody, including us, can override.**

Carepot is built for families like the many Nigerian families whose children live in London, Houston and Toronto and send money home for a parent's medicine, food and hospital bills. Today that money moves through one sibling's bank account, a WhatsApp group and screenshots. Carepot gives the family one pot on Stellar, one ledger everyone sees, and rules the family agreed to together.

Built for **Stellar Hacks: Full Orbit** (SDF, DoraHacks, December 2026). Runs on **Stellar testnet**.

**Live app: [carepot.vercel.app](https://carepot.vercel.app)** · [Open the demo family](https://carepot.vercel.app/demo) (no sign-in) · [Start your own family pot](https://carepot.vercel.app/start) (testnet, test money) · [Release v0.2.0](https://github.com/Investorquab/carepot/releases/tag/v0.2.0)

![Carepot landing page: "One pot for Mama. Her children abroad fill it." with the pot illustration, a paid bill card, and live counts from Stellar testnet](docs/screenshots/landing.png)

| Fact               | Value                                                                                                                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network            | Stellar testnet (Protocol 30)                                                                                                                                                                                                           |
| Demo family pot    | [`CAX44PAQHAWSQY2CZKZERFJLVI6KVHJTBPTW2UG2LEHLWM6U36UCHHBG`](https://stellar.expert/explorer/testnet/contract/CAX44PAQHAWSQY2CZKZERFJLVI6KVHJTBPTW2UG2LEHLWM6U36UCHHBG), seeded with 37 real testnet transactions                       |
| Pot contract code  | wasm sha256 `0bad37db7cd79bc701712b73872b56dbb42a07b9bf7ace468f7c49129519862f`, built by [our release workflow](.github/workflows/release.yml), with GitHub build attestation; a local rebuild of the tagged commit gives the same hash |
| Contract           | Rust, soroban-sdk 30, no admin, no upgrade function                                                                                                                                                                                     |
| Parent's wallet    | passkey smart account (OpenZeppelin Smart Account Kit), holds no XLM, fees sponsored through OpenZeppelin Channels                                                                                                                      |
| Unit tests         | 151 passing: 36 contract, 94 API, 12 core, 9 web (`pnpm check`)                                                                                                                                                                         |
| Live testnet tests | 7 browser and script runs against testnet with real passkeys or the demo family ([list](#evidence))                                                                                                                                     |
| Money              | USDC or EURC (Circle, testnet). Each person sees amounts in their own currency: naira at the Central Bank of Nigeria rate, pounds, euros and Canadian dollars from the Reflector oracle                                                 |

## Contents

- [Try it in one minute](#try-it-in-one-minute)
- [Why this exists](#why-this-exists)
- [What it does](#what-it-does) (every feature, its status and its evidence)
- [How it works](#how-it-works)
- [Questions judges ask](#questions-judges-ask)
- [Screens](#screens)
- [Stellar parts we use, and why Stellar](#stellar-parts-we-use-and-why-stellar)
- [Architecture](#architecture)
- [Security and trust](#security-and-trust)
- [What is mocked](#what-is-mocked)
- [Evidence](#evidence)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Extend it](#extend-it)
- [Repository layout](#repository-layout)
- [Limitations](#limitations)
- [Prior work](#prior-work)
- [Credits and licence](#credits-and-licence)

## Try it in one minute

1. Open [the demo](https://carepot.vercel.app/demo) and choose **Mama**. No wallet, no sign-up: the server signs for the demo family, and every tap is a real testnet transaction.
2. Pay **Oja Pharmacy** a small amount. It pays at once, within Mama's daily limit.
3. Pay **Ring Road Clinic** more than she has left today. It is held, because it is over her limit, and the family is asked.
4. In the yellow banner, switch to **Tunde** and press **Approve**. The bill pays.
5. Open **Ledger** and follow any "see on Stellar" link to the transaction on Stellar Expert.

More to try in the demo: **Emergency** (one yes pays a hospital at once), **Rules** (vote on a change), **Log care** (as Dayo, the carer), **Cash out to my bank (naira)** (as Mama), Mama's screen in **Pidgin or Yoruba with bigger text**, and the **2026 year in review**.

To set up a pot of your own, open [Start a family pot](https://carepot.vercel.app/start) on two phones or browsers. It runs on testnet with test money, and "Get test money" fills a sibling's account.

## Why this exists

When children leave home, care for the parents they left behind turns into money sent from several countries at once. Nobody sees the whole picture: who gave what this month, where it went, whether the clinic bill was really paid. Families cope with one trusted sibling's bank account, a WhatsApp group and screenshots, and that wears thin.

- A study of siblings disagreeing about parent care quotes one: _"The one in the US said they were contributing financially, and that should count"_, and recommends _"predefined decision-making limits"_ ([Samarth Care, "When Siblings Disagree About Parent Care"](https://care.samarth.community/?p=131462)).
- On money sent home to a relative: _"The bottom line was that the money was gone, and there was nothing she could do about it"_ ([Daily Trust, "Cash cows"](https://dailytrust.com/cash-cows), 2023).

Carepot answers both: everyone's contribution is counted on the same ledger (care given in kind counts too), and the limits are decided in advance and enforced by code, not by trust in one person.

## What it does

23 features were planned in three tiers (Core, Packed, Stretch). 22 are built; one Stretch feature (CCTP deposits) is not. Three features were added after a review of how real families would use it (setup in the app, a trusted payee's own limit, and emergencies that pay themselves).

| #   | Feature                                                                                                         | Tier    | Status                                                    | Evidence                                                                                                                                                                                                                                              |
| --- | --------------------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Each sibling has their own deposit address (a W address on the pot)                                             | Core    | Built                                                     | [W deposit tx](https://stellar.expert/explorer/testnet/tx/3ba7e8f575ed4cf20c0dea609e57023436997d1e1fc886dd3c39578a9461b4f7); indexer tests                                                                                                            |
| 1b  | "Add money" in the app, credited to the sibling on chain                                                        | Core    | Built                                                     | [tx](https://stellar.expert/explorer/testnet/tx/db0c8aa3470a897de4aa0be5fcd855696bfc3f10cc751f48f45117f1be0bdffe); `e2e`                                                                                                                              |
| 2   | One family ledger, everyone in their own currency                                                               | Core    | Built                                                     | `e2e`, `e2e:demo`                                                                                                                                                                                                                                     |
| 3   | Mama pays with a phone passkey; her account holds no XLM; fees are sponsored                                    | Core    | Built                                                     | `e2e` (Mama's account has no classic account and no XLM)                                                                                                                                                                                              |
| 4   | Daily and monthly limits per person, enforced by the contract                                                   | Core    | Built                                                     | contract tests; [paid within limit](https://stellar.expert/explorer/testnet/tx/4bee76e638654c925479754dde957e7dccdedfd8aa3038619c0112c2870ee2d3)                                                                                                      |
| 5   | Over the limit, the bill waits; it pays when enough siblings approve, or is declined                            | Core    | Built                                                     | [approved](https://stellar.expert/explorer/testnet/tx/925ae26dabb855fc6d5424fef87f0ad66bbc7193fd599190840b22698413c12e), [declined](https://stellar.expert/explorer/testnet/tx/6c7266de89ce6950ba0ca1be9f3d725f60beb67eacbfadea54e7272faf674e9f)      |
| 6   | Every payment has a category                                                                                    | Core    | Built                                                     | contract tests                                                                                                                                                                                                                                        |
| 7   | Agreed shares and the fair-share meter (the kolo)                                                               | Core    | Built                                                     | core tests                                                                                                                                                                                                                                            |
| 8   | The Adeyemi demo family, no sign-in, role switcher                                                              | Core    | Built                                                     | `e2e:demo`                                                                                                                                                                                                                                            |
| 9   | Trusted payees, approved once by family vote; anyone new waits for the family                                   | Packed  | Built                                                     | [vote](https://stellar.expert/explorer/testnet/tx/fcab7bba40452d847a6a044961f4efe0805c6f0d887919d2bee1ed39fbb2570b); contract tests                                                                                                                   |
| 10  | Care credits: the carer logs visits and nights on the same ledger                                               | Packed  | Built                                                     | [tx](https://stellar.expert/explorer/testnet/tx/37d8e0ded34c43948d7e96ecb3cbd38e48f680f7be418daa94d7b0dcae6e36d3)                                                                                                                                     |
| 11  | Emergency: the first yes from anyone else pays the hospital                                                     | Packed  | Built                                                     | [raised](https://stellar.expert/explorer/testnet/tx/0c6e0bf597ad6c876673640b78cfad8703bcbc9b3f7a12444b700af812efb899), [paid on one yes](https://stellar.expert/explorer/testnet/tx/592ac05ef972f2216f8ea56a93ad8433eb2a78224a2daa0004b83f06533e1bd4) |
| 12  | Emergency reserve everyday spending can't touch                                                                 | Packed  | Built                                                     | contract tests                                                                                                                                                                                                                                        |
| 13  | Receipt photo per payment, its hash stored with the payment                                                     | Packed  | Built                                                     | `e2e:demo` checks the photo against the hash on chain                                                                                                                                                                                                 |
| 14  | Rules change only by a family majority vote                                                                     | Packed  | Built                                                     | [proposal](https://stellar.expert/explorer/testnet/tx/d1ced4d435a89182eaf120a87f013fa6d3038f179e065703cf8ae2798cab44d4); contract tests                                                                                                               |
| 15  | Lost phone recovery: two siblings put a new phone on someone's account                                          | Packed  | Built                                                     | `e2e:recovery` (real passkeys), `recovery:proof`                                                                                                                                                                                                      |
| 16  | Share to WhatsApp: monthly summary and share reminders                                                          | Packed  | Built                                                     | `e2e:demo`                                                                                                                                                                                                                                            |
| 17  | Family year in review                                                                                           | Packed  | Built                                                     | `e2e:demo`                                                                                                                                                                                                                                            |
| 18  | Big-text parent screen in English, Nigerian Pidgin and Yoruba                                                   | Packed  | Built (translations not yet reviewed by a native speaker) | `e2e:demo`                                                                                                                                                                                                                                            |
| 19  | Price guard: oracle rates are refused when stale or when sources disagree                                       | Stretch | Built                                                     | `fx` tests (10)                                                                                                                                                                                                                                       |
| 20  | Deposit USDC from another chain (CCTP)                                                                          | Stretch | **Not built**                                             |                                                                                                                                                                                                                                                       |
| 21  | EURC pots as well as USDC                                                                                       | Stretch | Built                                                     | API and web tests; the live EURC browser test (`e2e:eurc`) is written but not yet run, see [Limitations](#limitations)                                                                                                                                |
| 22  | Verified build badge: the app shows when a pot runs code built and attested by our release workflow             | Stretch | Built                                                     | [v0.2.0 release](https://github.com/Investorquab/carepot/releases/tag/v0.2.0)                                                                                                                                                                         |
| 23  | Cash out to naira through a SEP-24 anchor (test mock)                                                           | Stretch | Built (the bank is mocked)                                | `e2e:cashout`; anchor tests (7)                                                                                                                                                                                                                       |
| A   | **Start a family pot in the app**: invite, everyone agrees to the rules, the pot is created                     | Added   | Built (testnet)                                           | `e2e:setup` (real passkeys); draft tests (5)                                                                                                                                                                                                          |
| B   | **A trusted payee's own limit** (a hospital can be paid beyond Mama's own limits, up to its cap or with no cap) | Added   | Built                                                     | contract tests; [clinic paid over Mama's limit](https://stellar.expert/explorer/testnet/tx/77bce9c1e8171d86d250c2deade07bfc95e205bf2ff21e8c4eedefe388bffa99)                                                                                          |
| C   | **When nobody answers**: an emergency to a trusted payee can be sent after a wait the family chose              | Added   | Built                                                     | contract tests; `e2e:setup` (10-minute wait)                                                                                                                                                                                                          |

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant T as Tunde (London)
    participant P as Pot contract
    participant M as Mama's phone (passkey)
    participant S as Carepot server
    participant K as Kemi (Toronto)
    T->>P: Add money (his own passkey, or a wallet sending to his W address)
    M->>S: Pay ₦48,000 to the clinic (signed on her phone)
    S->>P: Forward it; OpenZeppelin Channels pays the fee
    P-->>P: Over Mama's daily limit: hold the bill
    P-->>K: Bill held (event, shown in the app)
    K->>S: Approve (signed with Kemi's passkey)
    S->>P: Forward it
    P->>P: Enough approvals: pay the clinic from the pot
```

The pot contract holds the money and checks every rule. Each person signs their own actions with their own passkey or wallet, and the contract checks that signature (`require_auth`). The server only forwards signed requests and pays their fees: it holds no key that can move a family's money, and the contract has no admin or upgrade function for anyone to use. [Security and trust](#security-and-trust) lists exactly what the server can and cannot do.

## Questions judges ask

### Do families have to deploy a contract? How does a family set up a pot?

No. In the app, one person (usually a sibling abroad) taps [Start a family pot](https://carepot.vercel.app/start):

1. They name the pot, choose US dollars (USDC) or euros (EURC), and get an invite link.
2. Each person opens the link on their own phone, makes a passkey (fingerprint, face or PIN) and joins as a brother or sister, a parent, or a carer.
3. The organiser proposes the rules: each parent's and carer's daily and monthly limits, each sibling's share of the monthly cost, how many approvals a held bill needs, the emergency reserve, trusted payees (with their own limit or no cap), and how long the family waits before an unanswered emergency may be sent.
4. Everyone reads the rules in plain words and taps **I agree** on their own phone. If anyone joins or the organiser changes anything, everyone agrees again.
5. When everyone has agreed, the organiser taps **Make our pot**. The server creates the pot contract on Stellar with exactly those members and rules and starts indexing it.

On testnet, siblings can tap **Get test money** for 50 test USDC, then add it to the pot. This whole flow ran on testnet with three real passkeys in `e2e:setup`.

![Setting up: the invite link](docs/screenshots/setup-invite.png)

### Who sets the limits, and who can change them?

The family sets them together before the pot exists, as above: the organiser proposes, and the pot is only made when **every member has agreed** to the exact rules.

After that, the rules live in the contract, and **only a family vote changes them**: limits, shares, the reserve, trusted payees and their limits, the number of approvals, the emergency wait, and adding or removing people. Anyone in the family can propose a change; the brothers, sisters and carers vote, and it passes when a majority of them say yes (votes stay open for seven days). The organiser has no extra power once the pot exists, and neither do we.

![A rule change being voted on](docs/screenshots/rules-vote.png)

### What if Mama needs money for an emergency and nobody is around to approve?

Three layers, all in the contract:

1. **Emergency request.** Mama taps **Emergency: hospital now**. It needs only one yes from anyone else in the family, not the usual number of approvals, and it may use the emergency reserve.
2. **When nobody answers.** The family can choose a wait (10 minutes for testing, 1 hour, 6 hours, 1 day, up to a week). If an emergency to a **trusted payee** (the family's hospital or clinic) gets no yes and no no within that time, **anyone in the family**, Mama included, can press **Send it now**, and it is paid from the reserve. Until then any sibling can still decline it.
3. **Guard rails.** This only works for payees the family already trusts, so the money goes to the hospital, never to a new account. Emergencies that pay themselves can't use more than the reserve in a month.

![An emergency waiting, with the time it may be sent](docs/screenshots/emergency-waiting.png)

### How do we let Mama pay a trusted hospital beyond her own limit, or with no limit?

By family vote (or in the setup rules), a trusted payee can get **its own monthly limit**, or **no cap**. Payments to it, up to that amount, are paid at once even if they are over Mama's own daily and monthly limits. Past it, her own limits apply again. A payee's limit is shared by everyone who pays it, so two parents can't each spend the full amount. Even with no cap, a payment can never dip into the emergency reserve.

In the demo, Ring Road Clinic has its own limit, which is why Mama's [$45 check-up](https://stellar.expert/explorer/testnet/tx/77bce9c1e8171d86d250c2deade07bfc95e205bf2ff21e8c4eedefe388bffa99) was paid at once though it was over her daily limit.

![Trusted payees with the clinic's own limit, and the emergency wait](docs/screenshots/rules-kept.png)

### Why only Mama? Can Papa have access too, from his own phone?

Yes. A pot can have **more than one parent**. Each parent has their own passkey on their own phone and their own daily and monthly limits, and spends independently. A carer (a relative or helper at home) can also spend within their own limits and log care. Parents spend but don't approve bills or vote on rules; brothers, sisters and carers do. The contract test `papa_has_his_own_phone_and_his_own_limits` covers two parents.

### How safe is it? Who holds the money?

**The pot contract holds the money.** It is one contract per family, and:

- It has **no admin and no upgrade function**. Nobody, not the organiser, not us, can take money out or change the rules outside a family vote.
- Every action is signed by the person taking it (`require_auth`). Money leaves the pot only as a payment within the payer's limits, a payment the family approved, an emergency with one yes, or an unanswered emergency to a trusted payee after the family's wait.
- Every deposit, payment, hold, approval, vote and care entry is an event on Stellar, so the ledger can be rebuilt by anyone from chain data.
- The code is open, built reproducibly by a GitHub workflow with build attestation, and the app shows a badge when a pot runs that exact code.

It is **testnet only** and has **not been audited by a third party**. Don't use it with real money.

### Can families trust your server?

They don't have to trust it with their money. What the server **can** do:

- Forward signed requests and pay their network fees (through OpenZeppelin Channels). It only pays for three things: creating a passkey account from the approved account code, family actions on pots it indexes, and a member's account managing its own signers for recovery.
- Index events into a database so the app loads fast, and store display data and receipt photos.
- Create a family's pot from the setup draft everyone agreed to.
- Run the demo family, for which it holds the demo members' testnet keys.
- Refuse to forward requests, or go offline.

What it **cannot** do:

- Move money out of a pot, change a pot's rules, or sign for any real member. It has no key that the contract accepts for any of these.
- Fake a signature: the contract checks each member's passkey or wallet signature itself.

Honest caveats: because the server creates the pot from the setup draft, a dishonest server could create a pot with different rules than the family agreed. The Rules page reads the rules straight from the contract, and the verified-build badge shows the code, so the family can check before adding money. If the server disappears, the money stays in the contract, under the same rules; anyone can still submit a member's signed call to Stellar and pay its fee.

### What are the trust trade-offs?

- **A majority of the voters can change the rules.** That is the design: no single sibling decides alone. But if most siblings and carers collude, they can vote in a payee and raise a spender's limits.
- **Lost-phone recovery trusts any two siblings.** Each sibling keeps a helper key on their phone (in the browser's storage, not in secure hardware). Any two helpers together can put a new passkey on a member's account, which is how Mama gets her account back on a new phone. Two siblings acting together could also take over her account, though they would still be bound by her limits.
- **The demo family's keys are on the server**, so anyone can try the demo. Only the demo pot works that way.
- **Joining a setup draft doesn't prove** that the joiner owns the passkey address they give. Only people with the invite link can join, the organiser can remove anyone, and every payment still needs that account's own passkey.
- **Receipt photos are readable by anyone who knows the pot and the photo's hash** (the hash is on chain). They are stored to prove a bill, not kept secret. Don't upload real medical documents on testnet.

### Which parts of Stellar does it use, and why Stellar?

See [Stellar parts we use](#stellar-parts-we-use-and-why-stellar). In short: Soroban for the rules, W (muxed contract) addresses so each sibling has a personal deposit address into one pot, passkey smart accounts and sponsored fees so a parent needs no wallet, seed phrase or XLM, Circle's USDC and EURC as the money, the Reflector oracle for exchange rates, SEP-1 and SEP-24 for cash-out, and Stellar's fees and speed, which make small family payments practical.

### What makes Carepot different?

- **Many senders, one pot, everyone's share counted.** Each sibling's contribution is credited to them, on chain for in-app deposits and by their own W address for wallet transfers, and the fair-share meter shows given against agreed, with care given in kind next to the money.
- **The parent spends day to day, not once.** Limits per person, per day and per month, held bills, emergencies, a reserve, trusted payees with their own limit: the shape of real household care, enforced by the contract.
- **No wallet for Mama.** A phone passkey, no seed phrase, no XLM, screens in English, Pidgin or Yoruba with bigger text.
- **Rules nobody can change alone**, agreed by everyone before the pot exists, and changed only by vote afterwards.
- **Works when people don't answer**, with emergencies that pay a trusted hospital after the family's wait.

Others have built family money pools on Stellar; [Prior work](#prior-work) names them and what we do differently.

### What is mocked?

See [What is mocked](#what-is-mocked). The short answer: it's testnet money, the naira bank payout of the cash-out anchor is pretend, and the demo family is a seeded family whose keys the server holds.

### Is this real money?

No. Everything runs on Stellar testnet. USDC and EURC here are Circle's testnet tokens with no value.

### Can siblings send from an exchange?

W addresses are new in Protocol 30, and only a Soroban token transfer can reach one; a classic payment, which most exchanges send, can't (tested in spike 1b). Siblings whose wallet or exchange can't send to a W address add money in the app instead, which works for everyone.

### Has it been audited?

Not by a third party. We tested it ourselves (151 unit tests, 7 live testnet runs). Don't use it with real money.

## Screens

|                                                                                     |                                                                                     |                                                                                    |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ![Mama's home in naira: what she can spend today](docs/screenshots/mama-home.png)   | ![A bill over Mama's limit, sent to the family](docs/screenshots/mama-held.png)     | ![Mama's screen in Yoruba with bigger text](docs/screenshots/mama-yoruba.png)      |
| Mama sees one number: what she can spend today, in naira.                           | Over her limit, the bill waits for the family.                                      | Her screens in Yoruba or Pidgin, with bigger text.                                 |
| ![Tunde's home with bills waiting for approval](docs/screenshots/sibling-bills.png) | ![Approved and paid](docs/screenshots/sibling-approved.png)                         | ![Receipt photo checked against the hash on Stellar](docs/screenshots/receipt.png) |
| Tunde, in pounds, sees what's waiting.                                              | One tap approves and pays.                                                          | A receipt checked against its hash on Stellar.                                     |
| ![The ledger: where the money went](docs/screenshots/ledger.png)                    | ![Logging care given](docs/screenshots/care.png)                                    | ![The family's year in review](docs/screenshots/year.png)                          |
| One ledger, filtered by person and kind.                                            | Care given counts next to money.                                                    | The family's 2026.                                                                 |
| ![Setup rules everyone agrees to](docs/screenshots/setup-rules.png)                 | ![The pot is made](docs/screenshots/setup-created.png)                              | ![The clinic paid beyond Mama's limit](docs/screenshots/setup-clinic-paid.png)     |
| The rules, in plain words, before anyone agrees.                                    | Everyone agreed: the pot is on Stellar.                                             | The clinic's own limit lets Mama pay it at once.                                   |
| ![The anchor's own page for bank details](docs/screenshots/cashout-anchor.png)      | ![Ready to send from the pot](docs/screenshots/cashout-ready.png)                   | ![The naira payout done (mocked)](docs/screenshots/cashout-done.png)               |
| The anchor's page takes bank details (SEP-24).                                      | Mama sends from the pot with her passkey.                                           | The (pretend) naira payout is done.                                                |
| ![The demo: be one of the Adeyemis](docs/screenshots/demo-picker.png)               | ![An emergency paid after nobody answered](docs/screenshots/emergency-released.png) | ![Recovering an account on a new phone](docs/screenshots/recovery-new-phone.png)   |
| Pick a family member: no sign-in.                                                   | Nobody answered in time, so Kemi sent it.                                           | A new phone waits for two helpers.                                                 |

## Stellar parts we use, and why Stellar

| Stellar part                                                                   | What Carepot does with it                                                                                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Soroban smart contract**                                                     | One pot contract per family holds the money and enforces limits, approvals, emergencies, the reserve, trusted payees, votes and care credits. No admin, no upgrade. |
| **W addresses** (muxed contract addresses, Protocol 30)                        | Each sibling gets their own deposit address into the same pot. Our indexer reads the sibling's id from the token transfer event and credits the right person.       |
| **Passkey smart accounts** (OpenZeppelin Smart Account Kit, WebAuthn verifier) | Every member signs with their phone's fingerprint, face or PIN. No seed phrase.                                                                                     |
| **Sponsored fees** (OpenZeppelin Channels)                                     | Members' accounts hold no XLM. Our forwarder checks each request and Channels pays the fee.                                                                         |
| **Circle USDC and EURC** (Stellar Asset Contracts)                             | The pot's money. A family chooses dollars or euros.                                                                                                                 |
| **Reflector oracle**                                                           | Pounds, euros and Canadian dollars for each sibling's view, through a price guard (median of recent prices, refused when stale or when sources disagree).           |
| **SEP-1 and SEP-24**                                                           | Cash-out: the app finds the anchor through its `stellar.toml` and runs an interactive withdrawal.                                                                   |
| **Contract events and RPC**                                                    | Every action is an event; the indexer rebuilds the ledger from them.                                                                                                |
| **Reproducible builds and attestation**                                        | Release wasm built by a pinned workflow with GitHub build attestation, reported to Stellar Expert; the app shows a verified badge.                                  |

**Why Stellar:** family payments are small and frequent, and Stellar's fees (fractions of a cent) and five-second finality make a ₦3,000 pharmacy payment practical. Stellar has dollar and euro stablecoins issued by Circle, anchors that connect to local banks through standard protocols (SEP-24), passkey smart accounts and fee sponsorship that let a parent use it without a wallet, and W addresses that give each sibling a personal deposit address into one shared contract.

## Architecture

```mermaid
flowchart LR
    subgraph Phones
      W[Web app<br/>React, passkeys]
    end
    subgraph Server["Carepot API (Hono, Node)"]
      F[Forwarder<br/>checks and relays]
      I[Indexer<br/>events to SQLite]
      D[Setup drafts]
      A[Mock naira anchor<br/>SEP-1, SEP-24]
      X[Rates and price guard]
    end
    subgraph Stellar testnet
      P[Pot contract<br/>one per family]
      SA[Passkey smart accounts]
      T[USDC / EURC]
      R[Reflector oracle]
    end
    CH[OpenZeppelin Channels]
    CBN[Central Bank of Nigeria rate]
    W -- signed requests --> F --> CH --> P
    W -- reads --> I
    I -- events --> P
    W --> D -- creates --> P
    W --> A
    A -- watches bills --> I
    X --> R
    X --> CBN
    SA -. signs for .-> P
    P -- holds --> T
```

- `contracts/pot`: the Soroban pot contract (Rust) and its 36 tests.
- `packages/core`: money units, currencies, the fair-share maths, event decoding (12 tests).
- `packages/pot-client`: TypeScript bindings generated from the contract.
- `apps/api`: the server: forwarder, indexer, rates and price guard, setup drafts, recovery requests, receipts, the demo family and its keeper, the mock anchor (94 tests). Scripts: `seed-demo`, `live-pot-e2e`.
- `apps/web`: the web app (React, Vite), passkey wallet, every screen, and the end-to-end tests in `apps/web/e2e`.
- `deploy/`: Docker Compose and Caddy for the API. The web app deploys on Vercel.

A server is needed for four things the chain can't do alone: paying fees for members who hold no XLM, crediting W-address deposits (the pot isn't called on such transfers, so only the event says who sent them), serving the ledger quickly, and hosting the setup drafts and the mock anchor.

## Security and trust

- **No key that moves money.** The contract has no admin. Each member's signature is checked by the contract.
- **Forwarder rules.** Only three kinds of request are sponsored (see above), with at most 4 signed authorisations and a 16 KB call; everything else is refused, so the fee budget can't be spent on other contracts. Requests are rate-limited per IP address.
- **Setup drafts.** Three secrets keep strangers out: the invite key (carried in the link's `#fragment`, so it never reaches a server log), the organiser's key and each member's own key, all kept on their phones. The contract checks the rules again when it is created.
- **Prices.** Oracle rates older than 15 minutes, or whose sources differ by more than 2%, are refused; the app then says it is using a display rate. The CBN naira rate falls back the same way if it is more than 10 days old.
- **What is stored.** Display names, cities and roles, indexed events, receipt photos, setup drafts, cash-out requests (bank details are masked whenever shown). No passwords, no seed phrases.
- **What is never stored.** Members' passkeys (they stay in each phone's secure storage) and any key of a real member.
- **Secrets.** The Channels API key and the demo and anchor keys live only on the server, in files that git ignores.

## What is mocked

| Part                                                                          | Real or mocked                                                                                                                                                                                |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pot contract, payments, approvals, votes, emergencies, care, receipts' hashes | Real, on Stellar testnet                                                                                                                                                                      |
| Passkeys and passkey accounts                                                 | Real WebAuthn passkeys and OpenZeppelin smart accounts on testnet                                                                                                                             |
| Money                                                                         | Circle's testnet USDC and EURC, no value                                                                                                                                                      |
| Fees                                                                          | Really sponsored through OpenZeppelin Channels (testnet)                                                                                                                                      |
| Exchange rates                                                                | Real: Reflector on testnet, and the CBN's published naira rate                                                                                                                                |
| Naira cash-out                                                                | **The anchor is a mock we run.** The Stellar side (SEP-1, SEP-24, the payment from the pot) is real; the bank payout is pretend, with a made-up reference, and it skips SEP-10/SEP-45 sign-in |
| The Adeyemi family                                                            | A seeded demo family; the server holds its testnet keys and signs for whoever you choose                                                                                                      |
| Receipts in the demo                                                          | Made-up receipt images, marked "demo receipt, made up"                                                                                                                                        |
| Test money in setup                                                           | Bought with Friendbot XLM on the testnet exchange                                                                                                                                             |

## Evidence

**Demo family seed** (`pnpm --filter @carepot/api seed:demo --wasm <release wasm>`), 37 transactions on pot `CAX44PAQ…UCHHBG`, from the v0.2.0 release wasm. A selection:

| What happened                                                  | Transaction                                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Deploy the pot                                                 | [7491cbe0…](https://stellar.expert/explorer/testnet/tx/7491cbe0b540f3969fe808686dc1cdf7bd226111b36dbce7dfcfbb8a9aa5a473) |
| Tunde sends 60 USDC to his W address                           | [3ba7e8f5…](https://stellar.expert/explorer/testnet/tx/3ba7e8f575ed4cf20c0dea609e57023436997d1e1fc886dd3c39578a9461b4f7) |
| Kemi adds 30 in the app                                        | [db0c8aa3…](https://stellar.expert/explorer/testnet/tx/db0c8aa3470a897de4aa0be5fcd855696bfc3f10cc751f48f45117f1be0bdffe) |
| Mama pays the pharmacy within her limit                        | [4bee76e6…](https://stellar.expert/explorer/testnet/tx/4bee76e638654c925479754dde957e7dccdedfd8aa3038619c0112c2870ee2d3) |
| Tunde approves a held bill                                     | [925ae26d…](https://stellar.expert/explorer/testnet/tx/925ae26dabb855fc6d5424fef87f0ad66bbc7193fd599190840b22698413c12e) |
| The family votes to trust a payee (third yes)                  | [fcab7bba…](https://stellar.expert/explorer/testnet/tx/fcab7bba40452d847a6a044961f4efe0805c6f0d887919d2bee1ed39fbb2570b) |
| Dayo logs 3 hours of care                                      | [37d8e0de…](https://stellar.expert/explorer/testnet/tx/37d8e0ded34c43948d7e96ecb3cbd38e48f680f7be418daa94d7b0dcae6e36d3) |
| Mama pays the clinic beyond her own limit (clinic's own limit) | [77bce9c1…](https://stellar.expert/explorer/testnet/tx/77bce9c1e8171d86d250c2deade07bfc95e205bf2ff21e8c4eedefe388bffa99) |
| Kemi declines a bill                                           | [6c7266de…](https://stellar.expert/explorer/testnet/tx/6c7266de89ce6950ba0ca1be9f3d725f60beb67eacbfadea54e7272faf674e9f) |
| Mama raises an emergency                                       | [0c6e0bf5…](https://stellar.expert/explorer/testnet/tx/0c6e0bf597ad6c876673640b78cfad8703bcbc9b3f7a12444b700af812efb899) |
| One yes pays the emergency                                     | [592ac05e…](https://stellar.expert/explorer/testnet/tx/592ac05ef972f2216f8ea56a93ad8433eb2a78224a2daa0004b83f06533e1bd4) |

**Live testnet runs.** Each is a script in this repository; run it yourself with the command shown.

| Run                 | Command                                                       | What it proves                                                                                                                                           |
| ------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passkey family      | `pnpm --filter @carepot/web e2e`                              | Three browsers make passkeys through the app; Tunde adds money in pounds, Mama pays in naira and asks for more, Kemi approves; Mama's account has no XLM |
| Demo family         | `pnpm --filter @carepot/web e2e:demo`                         | Every role in the demo family: pay, hold, approve, vote, propose, care, emergency, receipts, Yoruba, WhatsApp, year in review                            |
| Family setup        | `pnpm --filter @carepot/web e2e:setup`                        | Start, invite, join, rules, agree, create; test money; clinic paid beyond Mama's limit; unanswered emergency sent after the wait                         |
| Cash-out            | `pnpm --filter @carepot/web e2e:cashout`                      | SEP-24 cash-out held for a new payee, approved, completed by the anchor                                                                                  |
| Lost phone          | `pnpm --filter @carepot/web e2e:recovery`                     | A new phone's passkey is put on Mama's account by two siblings' helper keys                                                                              |
| Recovery rules      | `pnpm --filter @carepot/web recovery:proof`                   | The account's own rules: one helper can't, two can                                                                                                       |
| Contract and server | `pnpm --filter @carepot/api exec tsx scripts/live-pot-e2e.ts` | Deploy, W-address deposit, pay, hold, approve, through the forwarder and Channels                                                                        |

## Run it locally

Requirements: Node 22.12 or newer, pnpm 10, Rust with the `wasm32v1-none` target, and stellar-cli 30.

```bash
git clone https://github.com/Investorquab/carepot && cd carepot
```

```bash
pnpm install
```

```bash
pnpm check
```

`pnpm check` runs lint, types, every test, the production build, and the contract's format, clippy, tests and build.

To run the app against testnet, get a free testnet key for OpenZeppelin Channels at `https://channels.openzeppelin.com/testnet/gen`, copy `apps/api/.env.example` to `apps/api/.env`, fill in `CHANNELS_API_KEY` and `POT_WASM_HASHES`, then:

```bash
pnpm --filter @carepot/api seed:demo
```

```bash
pnpm --filter @carepot/api dev
```

```bash
pnpm --filter @carepot/web dev
```

Open `http://localhost:5173`.

## Deploy

The web app deploys on Vercel from `apps/web`. The API runs with Docker Compose and Caddy: see [docs/deploy.md](docs/deploy.md) for every setting, the first deploy, updates and backups.

## Extend it

- **A new rule** (for example, a category limit): add a `Change` variant in `contracts/pot/src/types.rs`, check and apply it in `lib.rs`, add tests, run `pnpm bindings`, then show it in `apps/web/src/pages/Rules.tsx` and add it to the demo checks in `apps/api/src/demo.ts`.
- **A real anchor**: replace the mock in `apps/api/src/anchor.ts` with a SEP-10 or SEP-45 sign-in and the anchor's own `stellar.toml`; the app's cash-out page already follows SEP-24.
- **Another currency for a sibling**: add the city and currency in `apps/web/src/lib/money.ts` and the oracle symbol in `apps/api/src/fx.ts`.

## Repository layout

```
contracts/pot/        Soroban pot contract and tests
packages/core/        money, currencies, fair share, event decoding
packages/pot-client/  generated contract bindings
apps/api/             server: forwarder, indexer, rates, drafts, recovery, anchor, demo
apps/api/scripts/     seed-demo, live-pot-e2e
apps/web/             web app
apps/web/e2e/         live testnet end-to-end tests
deploy/               Docker Compose and Caddy for the API
docs/                 deploy guide and screenshots
.github/workflows/    reproducible release build with attestation
```

## Limitations

- **Testnet only, no third-party audit.** Don't use it with real money.
- **Deposits from other chains (CCTP) were not built.**
- **The live EURC test hasn't run.** EURC pots are covered by unit tests and the setup flow offers them, but `e2e:eurc` needs testnet EURC from Circle's faucet, which hadn't arrived when we ran out of time.
- **The naira cash-out is a mock anchor**, without SEP-10/SEP-45 sign-in, and no bank is paid.
- **W-address deposits** need a wallet that can send a Soroban token transfer to a W address; most exchanges can't yet. They are credited by our indexer from the transfer event, not by the contract itself.
- **Pot creation goes through our server** (see [Can families trust your server?](#can-families-trust-your-server)). A version for real money should let the organiser's own account deploy the pot.
- **The trust trade-offs** listed [above](#what-are-the-trust-trade-offs): majority votes, two-sibling recovery, helper keys in browser storage, readable receipt photos, unverified addresses in setup drafts.
- **The Pidgin and Yoruba translations** were written without a native speaker and still need one to review them.

## Prior work

Others have built family money pools on Stellar. We checked before building and kept to what is different:

- [HatiHatid](https://github.com/jashuleyn/HatiHatid) (May 2026, not this event, deployed on mainnet) pools siblings' money for one household and pays the parent once a monthly target is met; the parent uses Freighter. Carepot lets the parent spend day to day within limits, with a passkey and no XLM, and credits each sibling through their own deposit address.
- [FamilyVault](https://github.com/quan2003/FamilyVault) (a university project from 8 December 2026, before this event) is a family fund with one main contributor, 2-of-3 approvals and a server backend. Carepot has several contributors with their own addresses, a parent passkey with no fees, and keeps the rules in the contract.
- SupportPay (a US product) tracks which sibling paid which parent-care expense. Carepot moves the money across borders and enforces the rules.

## Credits and licence

- OpenZeppelin's Smart Account Kit (`smart-account-kit` 0.11.1) and [OpenZeppelin Channels](https://channels.openzeppelin.com) for passkey accounts and fee sponsorship.
- [Reflector](https://reflector.network) oracle for exchange rates; the Central Bank of Nigeria for the naira rate.
- [Stellar SDK](https://github.com/stellar/js-stellar-sdk) and [soroban-sdk](https://github.com/stellar/rs-soroban-sdk) (Apache 2.0), [Hono](https://hono.dev), [React](https://react.dev), [Vite](https://vite.dev), [Biome](https://biomejs.dev).
- Built by quabnation.
- Licence: [MIT](LICENSE).
