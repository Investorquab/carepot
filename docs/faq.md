# Carepot: questions and answers

The questions a family, or a judge, asks first, with plain answers. The [README](../README.md) is the short version. Evidence for every claim is in [evidence.md](evidence.md).

## Do families have to deploy a contract? How does a family set up a pot?

No. In the app, one person (usually a sibling abroad) taps [Start a family pot](https://carepot.vercel.app/start):

1. They name the pot, choose US dollars (USDC) or euros (EURC), and get an invite link.
2. Each person opens the link on their own phone, makes a passkey (fingerprint, face or PIN) and joins as a brother or sister, a parent, or a carer.
3. The organiser proposes the rules: each parent's and carer's daily and monthly limits, each sibling's share of the monthly cost, how many approvals a held bill needs, the emergency reserve, trusted payees (with their own limit or no cap), and how long the family waits before an unanswered emergency may be sent.
4. Everyone reads the rules in plain words and taps **I agree** on their own phone. If anyone joins or the organiser changes anything, everyone agrees again.
5. When everyone has agreed, the organiser taps **Make our pot**. The server creates the pot contract on Stellar with exactly those members and rules and starts indexing it.

On testnet, siblings can tap **Get test money** for 50 test USDC, then add it to the pot. This whole flow ran on testnet with three real passkeys in `e2e:setup`.

![Setting up: the invite link](screenshots/setup-invite.png)

## Who sets the limits, and who can change them?

The family sets them together before the pot exists, as above: the organiser proposes, and the pot is only made when **every member has agreed** to the exact rules.

After that, the rules live in the contract, and **only a family vote changes them**: limits, shares, the reserve, trusted payees and their limits, the number of approvals, the emergency wait, and adding or removing people. Anyone in the family can propose a change; the brothers, sisters and carers vote, and it passes when a majority of them say yes (votes stay open for seven days). The organiser has no extra power once the pot exists, and neither do we.

![A rule change being voted on](screenshots/rules-vote.png)

## What if Mama needs money for an emergency and nobody is around to approve?

Three layers, all in the contract:

1. **Emergency request.** Mama taps **Emergency: hospital now**. To a hospital the family trusts, one yes from a brother, sister or carer pays it, whatever the amount, and it may use the emergency reserve. To a hospital the family hasn't trusted yet, one yes pays up to what the reserve has left for emergencies this month; a bigger bill needs the family's usual number of approvals. That way two people can't empty the pot by calling something an emergency.
2. **When nobody answers.** The family can choose a wait (10 minutes for testing, 1 hour, 6 hours, 1 day, up to a week). If an emergency to a **trusted payee** (the family's hospital or clinic) gets no yes and no no within that time, **anyone in the family**, Mama included, can press **Send it now**, and it is paid from the reserve. Until then any sibling can still decline it.
3. **Guard rails.** This only works for payees the family already trusts, so the money goes to the hospital, never to a new account. Emergencies that pay themselves can't use more than the reserve in a month.

![An emergency waiting, with the time it may be sent](screenshots/emergency-waiting.png)

## How do we let Mama pay a trusted hospital beyond her own limit, or with no limit?

By family vote (or in the setup rules), a trusted payee can get **its own monthly limit**, or **no cap**. Payments to it, up to that amount, are paid at once even if they are over Mama's own daily and monthly limits. Past it, her own limits apply again. A payee's limit is shared by everyone who pays it, so two parents can't each spend the full amount. Even with no cap, a payment can never dip into the emergency reserve.

In the demo, Ring Road Clinic has its own limit, which is why Mama's [$45 check-up](https://stellar.expert/explorer/testnet/tx/77bce9c1e8171d86d250c2deade07bfc95e205bf2ff21e8c4eedefe388bffa99) was paid at once though it was over her daily limit.

![Trusted payees with the clinic's own limit, and the emergency wait](screenshots/rules-kept.png)

## Why only Mama? Can Papa have access too, from his own phone?

Yes. A pot can have **more than one parent**. Each parent has their own passkey on their own phone and their own daily and monthly limits, and spends independently. A carer (a relative or helper at home) can also spend within their own limits and log care. Parents spend but don't approve bills or vote on rules; brothers, sisters and carers do. The contract test `papa_has_his_own_phone_and_his_own_limits` covers two parents.

## How safe is it? Who holds the money?

**The pot contract holds the money.** It is one contract per family, and:

- It has **no admin and no upgrade function**. Nobody, not the organiser, not us, can take money out or change the rules outside a family vote.
- Every action is signed by the person taking it (`require_auth`). Money leaves the pot only as a payment within the payer's limits, a payment the family approved, an emergency with one yes (to a trusted payee, or within the reserve), or an unanswered emergency to a trusted payee after the family's wait.
- Every deposit, payment, hold, approval, vote and care entry is an event on Stellar, so the ledger can be rebuilt by anyone from chain data.
- The code is open, built reproducibly by a GitHub workflow with build attestation, and the app shows a badge when a pot runs that exact code.

It is **testnet only** and has **not been audited by a third party**. Don't use it with real money.

## Can families trust your server?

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

## What are the trust trade-offs?

- **A majority of the voters can change the rules.** That is the design: no single sibling decides alone. But if most siblings and carers collude, they can vote in a payee and raise a spender's limits.
- **Lost-phone recovery trusts any two siblings.** Each sibling keeps a helper key on their phone (in the browser's storage, not in secure hardware). Any two helpers together can put a new passkey on a member's account, which is how Mama gets her account back on a new phone. Two siblings acting together could also take over her account, though they would still be bound by her limits.
- **The demo family's keys are on the server**, so anyone can try the demo. Only the demo pot works that way.
- **Joining a setup draft doesn't prove** that the joiner owns the passkey address they give. Only people with the invite link can join, the organiser can remove anyone, and every payment still needs that account's own passkey.
- **Receipt photos are readable by anyone who knows the pot and the photo's hash** (the hash is on chain). They are stored to prove a bill, not kept secret. Don't upload real medical documents on testnet.

## What makes Carepot different?

- **Many senders, one pot, everyone's share counted.** Each sibling's contribution is credited to them, on chain for in-app deposits and by their own W address for wallet transfers, and the fair-share meter shows given against agreed, with care given in kind next to the money.
- **The parent spends day to day, not once.** Limits per person, per day and per month, held bills, emergencies, a reserve, trusted payees with their own limit: the shape of real household care, enforced by the contract.
- **No wallet for Mama.** A phone passkey, no seed phrase, no XLM, screens in English, Pidgin or Yoruba with bigger text.
- **Rules nobody can change alone**, agreed by everyone before the pot exists, and changed only by vote afterwards.
- **Works when people don't answer**, with emergencies that pay a trusted hospital after the family's wait.

Others have built family money pools on Stellar; The README's [Prior work](../README.md#prior-work) names them and what we do differently.

## Is this real money?

No. Everything runs on Stellar testnet. USDC and EURC here are Circle's testnet tokens with no value.

## Can siblings send from an exchange?

W addresses are new in Protocol 30, and only a Soroban token transfer can reach one; a classic payment, which most exchanges send, can't (tested in spike 1b). Siblings whose wallet or exchange can't send to a W address add money in the app instead, which works for everyone.

## Has it been audited?

Not by a third party. We tested it ourselves (151 unit tests, 7 live testnet runs). Don't use it with real money.

## Security details

- **No key that moves money.** The contract has no admin. Each member's signature is checked by the contract.
- **Forwarder rules.** Only three kinds of request are sponsored (see above), with at most 4 signed authorisations and a 16 KB call; everything else is refused, so the fee budget can't be spent on other contracts. Requests are rate-limited per IP address.
- **Setup drafts.** Three secrets keep strangers out: the invite key (carried in the link's `#fragment`, so it never reaches a server log), the organiser's key and each member's own key, all kept on their phones. The contract checks the rules again when it is created.
- **Prices.** Oracle rates older than 15 minutes, or whose sources differ by more than 2%, are refused; the app then says it is using a display rate. The CBN naira rate falls back the same way if it is more than 10 days old.
- **What is stored.** Display names, cities and roles, indexed events, receipt photos, setup drafts, cash-out requests (bank details are masked whenever shown). No passwords, no seed phrases.
- **What is never stored.** Members' passkeys (they stay in each phone's secure storage) and any key of a real member.
- **Secrets.** The Channels API key and the demo and anchor keys live only on the server, in files that git ignores.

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
