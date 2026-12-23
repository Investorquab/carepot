# Carepot

**A shared care pot for families split across countries: siblings abroad fill it, their parent at home spends from it with a phone passkey, and a Soroban contract enforces the limits the family agreed on.**

Built for Stellar Hacks: Full Orbit (December 2026). Runs on Stellar testnet.

**[carepot.vercel.app](https://carepot.vercel.app)** · [Try the demo family](https://carepot.vercel.app/demo) (no sign-in) · [Start your own pot](https://carepot.vercel.app/start) · [Questions and answers](docs/faq.md) · [Features and evidence](docs/evidence.md) · [Internal audit](audit.md)

![Carepot landing page](docs/screenshots/landing.png)

|                 |                                                                                                                                                                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Demo family pot | [`CAX44PAQ…UCHHBG`](https://stellar.expert/explorer/testnet/contract/CAX44PAQHAWSQY2CZKZERFJLVI6KVHJTBPTW2UG2LEHLWM6U36UCHHBG) (37 seeded testnet transactions)                                                                                                                                                        |
| Contract        | Rust, soroban-sdk 30, no admin key, no upgrade function. Releases are built reproducibly with GitHub build attestation: [v0.3.0](https://github.com/Investorquab/carepot/releases/tag/v0.3.0) is the latest (audit fixes), and the demo pot runs [v0.2.0](https://github.com/Investorquab/carepot/releases/tag/v0.2.0) |
| Tests           | 151 unit tests (`pnpm check`) and 7 end-to-end runs against testnet with real passkeys                                                                                                                                                                                                                                 |

## The problem

Three children in London, Houston and Toronto pay for their mother's care in Ibadan. The money goes through one sibling's bank account. Nobody sees the whole month: who paid what, whether the clinic bill was really paid. The answers live in screenshots in a WhatsApp group, and trust wears thin. A study of siblings who disagree about a parent's care recommends _"predefined decision-making limits"_ ([Samarth Care](https://care.samarth.community/?p=131462)).

## Try it in one minute

1. Open [the demo](https://carepot.vercel.app/demo) and choose **Mama**. Every tap is a real testnet transaction.
2. Pay **Oja Pharmacy** a small amount. It pays at once, within her daily limit.
3. Pay **Ring Road Clinic** more than she has left today. The bill is held for the family.
4. Switch to **Tunde** in the yellow banner and approve it. It pays.
5. Open **Ledger** and follow "see on Stellar" to the transaction.

## What it does

- **One pot, everyone's share counted.** Each sibling has their own deposit address into the pot (a W address, new in Protocol 30), or adds money in the app. A fair-share meter shows what each sibling agreed to give and what they have given.
- **The parent spends with a passkey.** No wallet, no seed phrase, no XLM: fees are sponsored. Amounts appear in naira, in English, Pidgin or Yoruba, with a large-text option.
- **Limits the contract enforces.** Each parent and carer has a daily and a monthly limit. Anything over the limit waits until enough siblings approve it.
- **Emergencies.** An emergency to a trusted hospital needs only one yes and may use a reserve kept for emergencies; to anyone else, one yes pays only up to that reserve. If nobody answers within the time the family chose, the emergency can still be sent, but only to a hospital the family already trusts.
- **Trusted payees.** The family can give a clinic its own monthly limit, so the parent can pay it beyond her own limit.
- **Rules nobody changes alone.** Everyone agrees to the rules before the pot is created. After that, only a majority vote of the siblings and carers can change them.
- **One ledger for everyone.** It covers deposits, payments, approvals, votes, receipt photos (each checked against its hash on chain) and care given in hours, in each person's own currency.
- **Also:** lost-phone recovery by two siblings, a WhatsApp summary, a year in review, EURC pots, an oracle price guard, a badge for verified builds, and naira cash-out through a SEP-24 anchor (the anchor is a mock).

22 of the 23 planned features are built, plus 3 more; deposits from other chains (CCTP) are not built. [Every feature with its evidence](docs/evidence.md).

|                                                                          |                                                                                     |                                                                 |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| ![Mama's home: what she can spend today](docs/screenshots/mama-home.png) | ![A bill over her limit, sent to the family](docs/screenshots/mama-held.png)        | ![Tunde sees bills waiting](docs/screenshots/sibling-bills.png) |
| Mama sees what she can spend today.                                      | Over her limit, the bill waits.                                                     | Tunde, in pounds, approves it.                                  |
| ![The rules everyone agrees to](docs/screenshots/setup-rules.png)        | ![An emergency paid after nobody answered](docs/screenshots/emergency-released.png) | ![The ledger](docs/screenshots/ledger.png)                      |
| Everyone agrees to the rules first.                                      | Nobody answered, so it was sent.                                                    | One ledger for the whole family.                                |

## How it works

```mermaid
sequenceDiagram
    participant M as Mama (passkey)
    participant S as Carepot server
    participant P as Pot contract
    participant K as Kemi (passkey)
    M->>S: Pay the clinic ₦48,000 (signed on her phone)
    S->>P: Forward; OpenZeppelin Channels pays the fee
    P-->>P: Over Mama's daily limit, so the bill is held
    K->>S: Approve (signed on her phone)
    S->>P: Forward
    P->>P: Enough approvals: pay the clinic
```

**Who holds the money:** the family's pot contract. Each person signs their own actions. The server forwards those signed requests, pays their fees and indexes the ledger. It holds no key that can move a family's money or change its rules. [What the server can and can't do](docs/faq.md#can-families-trust-your-server).

## Why Stellar

| Stellar part                                     | Used for                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| Soroban                                          | The pot contract: limits, approvals, emergencies, votes                         |
| W addresses (Protocol 30)                        | Each sibling's personal deposit address into one shared pot                     |
| Passkey smart accounts and OpenZeppelin Channels | A parent signs with a fingerprint and holds no XLM                              |
| Circle USDC and EURC                             | The pot's money                                                                 |
| Reflector oracle                                 | Pounds, euros and Canadian dollars; naira uses the Central Bank of Nigeria rate |
| SEP-1 and SEP-24                                 | Cash-out to a Nigerian bank through an anchor                                   |

Family payments are small and frequent. Low fees and fast settlement make a ₦3,000 pharmacy payment practical.

## What's real, what's mocked

Real, on testnet: the contract, payments, approvals, votes, passkeys, sponsored fees and oracle rates. Mocked or limited:

- **Test money only.** There is no third-party audit, only our own [internal audit](audit.md), whose seven findings are all fixed. Don't use it with real money.
- **The naira cash-out anchor is our own mock.** The Stellar steps are real, but no bank is paid, and it skips SEP-10 sign-in.
- **The demo family's keys are on the server,** so anyone can try the demo without signing in.
- **W addresses** can't receive classic payments, which is what most exchanges send. Siblings can add money in the app instead.
- **Trust trade-offs:** a majority of the voters can change the rules, and any two siblings can recover an account. [Details](docs/faq.md#what-are-the-trust-trade-offs).
- **Not yet reviewed:** the Pidgin and Yoruba translations need a native speaker. The live EURC test hasn't run, because the Circle faucet hasn't sent testnet EURC yet.

## Run it locally

Needs Node 22.12+, pnpm 10, Rust with `wasm32v1-none`, and stellar-cli 30.

```bash
pnpm install
```

```bash
pnpm check
```

To run against testnet: copy `apps/api/.env.example` to `apps/api/.env`, then add a free [OpenZeppelin Channels testnet key](https://channels.openzeppelin.com/testnet/gen) and the pot wasm hash. Then:

```bash
pnpm --filter @carepot/api seed:demo
```

```bash
pnpm --filter @carepot/api dev
```

```bash
pnpm --filter @carepot/web dev
```

To deploy, see [docs/deploy.md](docs/deploy.md).

```
contracts/pot/        Soroban pot contract and tests
packages/core/        money, currencies, fair share, event decoding
packages/pot-client/  generated contract bindings
apps/api/             forwarder, indexer, rates, setup drafts, recovery, anchor, demo
apps/web/             web app, and live testnet tests in e2e/
```

## Prior work

[HatiHatid](https://github.com/jashuleyn/HatiHatid) pools siblings' money and pays the parent once a monthly target is met. The parent needs Freighter. [FamilyVault](https://github.com/quan2003/FamilyVault) is a fund with one main contributor and its rules on a server. Carepot lets the parent spend day to day with a passkey, credits several contributors separately, and keeps the rules in the contract.

## Licence

[MIT](LICENSE). Built by quabnation, using OpenZeppelin's Smart Account Kit and Channels, Reflector, the Stellar SDK and soroban-sdk.
