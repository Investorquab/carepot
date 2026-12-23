# Carepot

**One pot for a parent's care. The children abroad fill it, the parent spends from it with a fingerprint, and a Soroban contract keeps the rules the family agreed on.**

[![CI](https://github.com/Investorquab/carepot/actions/workflows/ci.yml/badge.svg)](https://github.com/Investorquab/carepot/actions/workflows/ci.yml) [![Judge's path on testnet](https://github.com/Investorquab/carepot/actions/workflows/judge-path.yml/badge.svg)](https://github.com/Investorquab/carepot/actions/workflows/judge-path.yml)

Built for Stellar Hacks: Full Orbit, December 2026. Runs on Stellar testnet.

**[carepot.vercel.app](https://carepot.vercel.app)** · [Try the demo](https://carepot.vercel.app/demo) (no sign-in) · [Start your own pot](https://carepot.vercel.app/start) · [Questions and answers](docs/faq.md) · [Evidence](docs/evidence.md) · [Internal audit](audit.md)

![Carepot landing page](docs/screenshots/landing.png)

## How to run

You need Node 22.12 or newer and pnpm 10. No keys, no wallet, no settings.

```bash
pnpm install
```

```bash
pnpm demo
```

That opens the app from your checkout at http://localhost:5173, talking to our hosted server. To run the server on your machine as well, use `pnpm demo:local`. It makes its own testnet accounts, so the first start takes about a minute.

| Command | What it does |
| --- | --- |
| `pnpm verify` | The demo without a browser: it asks the server for a family, acts in it, and checks every result on Stellar's public RPC |
| `pnpm check` | Lint, types, 379 tests, the build and the contract. Without Rust and stellar-cli 30 it leaves the contract out, and says so |

Every setting is optional and explained in [`apps/api/.env.example`](apps/api/.env.example). To host it yourself, see [docs/deploy.md](docs/deploy.md).

## Try it in two minutes

Every visitor gets a new family pot on testnet, so this goes the same way each time. A bar at the top leads you through it.

1. Open [the demo](https://carepot.vercel.app/demo) and choose **Mama**. She sees naira.
2. Pay **Oja Pharmacy** ₦7,000 (about $5). It is inside her limits, so it is paid at once.
3. Ask for ₦35,000 for the **Estate power vendor**. She may spend $20 a day, so the pot holds the bill.
4. Switch to **Tunde**, in London, and approve it. Then, under Rules, vote yes on Mama's new daily limit. His is the third yes, and the contract changes its own rule.
5. As Mama, raise an emergency of ₦27,000 for the **Ring Road Clinic**. As **Bisi**, say yes.
6. Open the ledger and follow any "see on Stellar" link.

Rather just look? [This family](https://carepot.vercel.app/pot/CASTJ5X6O23A5MEO4MWSQR4B2N2TCYIINLD4S52KURMZYFK2BGA63M75) has done all of it, and nobody can act in it any more: only Kemi's monthly payment still goes in by itself ([its contract](https://stellar.expert/explorer/testnet/contract/CASTJ5X6O23A5MEO4MWSQR4B2N2TCYIINLD4S52KURMZYFK2BGA63M75)).

## The problem

Three children in London, Houston and Toronto pay for their mother's care in Ibadan. The money goes through one sibling's bank account. Nobody sees the whole month: who paid what, and whether the clinic was really paid. The answers live in screenshots in a WhatsApp group, and trust wears thin.

It is an ordinary story. In Nigeria [72% of health spending](https://data.worldbank.org/indicator/SH.XPD.OOPC.CH.ZS?locations=NG) is paid out of pocket, and people abroad sent [$22.8 billion home in 2025](https://data.worldbank.org/indicator/BX.TRF.PWKR.CD.DT?locations=NG). A guide for siblings who disagree about a parent's care recommends _"predefined decision-making limits"_ ([Samarth Care](https://care.samarth.community/?p=131462)). Carepot makes those limits real.

## What it does

- **One contract, an address for each sibling.** Every sibling has their own deposit address into the same pot (a W address, new in Protocol 30), so [a plain transfer](https://stellar.expert/explorer/testnet/tx/2216395f02cc8060e3b4f1363b5f2a57f8cda656688ee9670dbd0933b82be89a) counts as theirs. A meter shows what each agreed to give and what they gave.
- **A share that goes in by itself.** A sibling signs once and the pot takes their amount every month: never more, never sooner, and [without having to trust our server](docs/faq.md#can-a-sibling-give-every-month-without-remembering). They can stop it any day.
- **The parent pays bank accounts, not wallets.** The pharmacy needs no app. Its bank account gets an address of its own at the anchor (an M address), so the family can trust that one account and nobody else the anchor pays. A shop can [print it as a code](https://carepot.vercel.app/shop) for the counter; a code stuck over it can't take the money.
- **A fingerprint, not a wallet.** No seed phrase and no XLM, in English, Pidgin or Yoruba, with big text and amounts in naira.
- **Limits, and phones that ring.** Each parent and carer has a daily and a monthly limit. Over it, the bill waits, the family's phones ring, and someone else has to say yes.
- **Emergencies.** One yes is enough for what is left of the family's emergency reserve, or of the hospital's own limit. If nobody answers in the time the family chose, the money can still go out, but only from the reserve and only to a hospital they already trust.
- **Rules nobody changes alone.** Everyone agrees to them before the pot exists. After that it takes a vote, and letting more money out never takes fewer people than paying a bill does.
- **A lost phone isn't lost money.** Two siblings together can put a new phone on someone's account. The app asks the family to set this up before it happens.
- **One ledger** for deposits, bills, votes, receipts and hours of care, each person in their own currency, with a spreadsheet to download.

|  |  |  |
| --- | --- | --- |
| ![Mama's home: what she can spend today](docs/screenshots/mama-home.png) | ![A bill over her limit, sent to the family](docs/screenshots/mama-held.png) | ![Tunde sees bills waiting](docs/screenshots/sibling-bills.png) |
| Mama sees what she can spend today. | Over her limit, the bill waits. | Tunde, in pounds, says yes. |
| ![The rules everyone agrees to](docs/screenshots/setup-rules.png) | ![An emergency paid after nobody answered](docs/screenshots/emergency-released.png) | ![The ledger](docs/screenshots/ledger.png) |
| Everyone agrees to the rules first. | Nobody answered, so it was sent. | One ledger for the whole family. |

## How it works

```mermaid
sequenceDiagram
    participant M as Mama's phone
    participant S as Carepot server
    participant P as The family's pot (contract)
    participant K as Kemi's phone
    M->>S: Pay the power vendor ₦35,000, signed by her passkey
    S->>P: Passes it on and pays the network fee
    P-->>P: Over her daily limit: held
    S-->>K: Rings
    K->>S: Yes, signed by her passkey
    S->>P: Passes it on
    P->>P: Enough approvals: pays the vendor's bank account
```

**The contract holds the money.** There is one per family, with no owner, no admin key and no way to swap its code. The server passes on what the family's phones have signed, pays the fees and keeps the ledger quick to read. It holds no key that can move a family's money. [What the server can and can't do](docs/faq.md#can-families-trust-your-server).

| Stellar part | Used for |
| --- | --- |
| Soroban | The pot: limits, approvals, votes, emergencies ([source](contracts/pot/src), [v0.5.0](https://github.com/Investorquab/carepot/releases/tag/v0.5.0)) |
| W addresses (Protocol 30) | Each sibling's own deposit address into one contract |
| M addresses | Each bank account an anchor pays, as a payee of its own |
| Token allowances | A sibling's monthly payment, capped by the token itself |
| Passkey smart accounts, OpenZeppelin Channels | Signing with a fingerprint, and fees the family never sees |
| Circle USDC and EURC | The pot's money |
| Reflector | Exchange rates, refused when stale or when sources disagree |
| SEP-1, SEP-10, SEP-24, SEP-45 | Money from a bank through [Stellar's own test anchor](docs/faq.md#does-it-work-with-an-anchor-that-isnt-yours), signed in with a passkey |
| SEP-1, SEP-6, SEP-24 | Shops' bank accounts and cash out, at a test anchor of ours |

**What it costs.** Measured on testnet in December 2026, a payment by passkey costs about 0.07 XLM and a yes 0.03, under one US cent each. The server pays it. Nearly all of it is rent for keeping the bill on the ledger. On the public network we [work it out](docs/faq.md#what-does-it-cost-and-who-pays) at under two cents a payment.

## What's real and what isn't

Real, on testnet: the contract, every payment, approval and vote, passkey signatures, sponsored fees, exchange rates, and notifications. Not real, or not finished:

- **The money.** Test USDC only. We attacked it ourselves and wrote down [what we found](audit.md), but nobody outside has audited it. Don't use real money.
- **The bank.** A sibling's money can come through Stellar's own test anchor, which we have no part in. Paying shops' bank accounts and cashing out use a test anchor of ours: the USDC really moves, the naira doesn't exist. A real anchor would have to offer lasting addresses for bank accounts.
- **The demo family's keys** are on the server, so you can try it without signing in. Real pots have no keys there.
- **W addresses** can't receive classic payments, which most exchanges send. Siblings can use a bank transfer or add money in the app.
- **Not tested on real phones by strangers yet.** The passkeys in our automated runs come from Chrome's test authenticator. The Pidgin and Yoruba texts need a native speaker.
- **Not built:** deposits from other chains (CCTP).

The trade-offs we chose are in [the questions and answers](docs/faq.md#what-are-the-trust-trade-offs).

## Where things are

```
contracts/pot/        the pot contract and its tests
contracts/releases/   every released version, with its hash
packages/core/        money, currencies, fair shares, reading events
packages/pot-client/  the generated contract client
apps/api/             the server: passes on signed calls, reads the ledger, rates, demo, test bank
apps/web/             the app, and the end-to-end runs in e2e/
```

The code behind a pot is built by GitHub from a tag and attested, and the app shows a badge when a pot runs exactly that code.

## Prior work

What Carepot adds is several people filling one pot, each credited for their own part, and what happens between them: who approves, who votes, and what an emergency may do when nobody answers.

- [HatiHatid](https://github.com/jashuleyn/HatiHatid) pools siblings' money and pays it out once a month, when the target is met. In Carepot the parent spends day to day.
- [FamilyVault](https://github.com/quan2003/FamilyVault) is a family fund with 2-of-3 approvals in a contract. Its server holds the members' keys; in Carepot each phone holds its own.
- In this hackathon, [HouseRules](https://github.com/Anekenonso/HouseRules) is the closest: one payer sets a cap and a list of sellers for one spender. In Carepot several people pay in, and no single one of them sets the rules.

## Licence

[MIT](LICENSE). Built by quabnation, with OpenZeppelin's Smart Account Kit and Channels, Reflector, the Stellar SDK and soroban-sdk.
