# What Carepot does, and how to check it

Three ways to check, from quickest to deepest: follow one family's transactions, run the scripts that made these claims, or read the tests. Everything is on Stellar testnet.

## One family's story

A script played it once ([`example.ts`](../apps/api/scripts/example.ts)), with keys that were never written down, so nobody can add to it. [Read it in the app](https://carepot.vercel.app/pot/CAC4HMF5EXMN3QM5P5ZOLFWER2Q6NKNSN35IQHHIEHAGY6N4UWIUKYCW), or on [stellar.expert](https://stellar.expert/explorer/testnet/contract/CAC4HMF5EXMN3QM5P5ZOLFWER2Q6NKNSN35IQHHIEHAGY6N4UWIUKYCW).

| What happened | On Stellar |
| --- | --- |
| The family makes its pot from the v0.4.0 code | [dee0666c…](https://stellar.expert/explorer/testnet/tx/dee0666cdab3083d202fe3107392cbb9b6d0b0780d10ebf7016c978cfc3339b5) |
| Tunde sends 40 USDC to his own W address, and the pot counts it as his | [bcb29714…](https://stellar.expert/explorer/testnet/tx/bcb297146ac22ad3b5db734ab2b589578111e0f2f2f4961d95efd19836046bcf) |
| Kemi adds 20 in the app | [f50d8dd8…](https://stellar.expert/explorer/testnet/tx/f50d8dd8df7c84009a79f1e6bee09e69deba7045937f4d183ee4ee7176af667f) |
| Mama pays the market 6 for food, within her limits, with a receipt | [463eabac…](https://stellar.expert/explorer/testnet/tx/463eabaca493719d545fae91f504d29a8e8cc6c10f340ed47493ed69aafc6814) |
| Dayo asks for 15 for the generator, over his 10 a day: it waits | [0fbd5f9f…](https://stellar.expert/explorer/testnet/tx/0fbd5f9f7f7afac759a8a3aabc2f04045fa359a6e850b769d663f9be0c17df3c) |
| Kemi gives the third yes, and the family trusts Ade's taxi | [2d8c9a32…](https://stellar.expert/explorer/testnet/tx/2d8c9a32e5dfef6c0f61e6d71920c4b93b3085165f255477e0f4d0f5a0c7c4bb) |
| Mama raises an emergency of 8 at the clinic, and nobody answers | [a3b9b020…](https://stellar.expert/explorer/testnet/tx/a3b9b020c11a5af7de56cf5d53d0019781fb597efe40916c4547d623ad7a122b) |
| Mama asks for 25 for the power vendor, over her 20 a day: it waits | [beb87865…](https://stellar.expert/explorer/testnet/tx/beb87865cb841f29ed3e6a6ea83aea3303d5ff3f95d6b294c842d318635ae3ca) |
| Tunde says yes, and the vendor is paid in the same transaction | [7335c33b…](https://stellar.expert/explorer/testnet/tx/7335c33b4d10c60c9faa4dcc15a30473b6c1ce4de970d192481a19441c28e142) |
| Tunde gives the third yes, and Mama's daily limit goes from 20 to 30 | [166e9a9b…](https://stellar.expert/explorer/testnet/tx/166e9a9bbfae4c70d8f9102f44b4ce16ff61da1c07a404746cea8da549c8d9c2) |
| Mama scans a code with the pharmacy's name and somebody else's account: it waits | [18efcff0…](https://stellar.expert/explorer/testnet/tx/18efcff022c729736a4629d37dbb1dca1a56f22b4ceecd4969a0e1b34cb9cb5b) |
| Tunde says no to it | [073a3c44…](https://stellar.expert/explorer/testnet/tx/073a3c44530012766add2639d85ed1ad718f566ca0cba9526e2174a1ddfe8a43) |
| Mama raises an emergency of 20 at the clinic | [95c42c34…](https://stellar.expert/explorer/testnet/tx/95c42c34026799708b6d49fd31943d32ce28798bea2e2f37601cfd3e9aafebb0) |
| Bisi says yes, and the clinic is paid | [2e573f3c…](https://stellar.expert/explorer/testnet/tx/2e573f3c58b46b612ec39f8b15580fd56599d4f72c3bcec18be7517b100b2b17) |
| Dayo logs a night at the clinic with Mama | [8d87f107…](https://stellar.expert/explorer/testnet/tx/8d87f107369914cf864e14e74b852592be1b8dbe91c835d42b3fb2a5368b36b4) |
| Ten minutes have passed: Kemi's phone sends the unanswered emergency from the reserve | [bb20fa8d…](https://stellar.expert/explorer/testnet/tx/bb20fa8d55fc20e2f66be5ec5f6f08df9aec941bfd5b9e05252a37cc62031310) |

Testnet keeps this pot until about 20 June 2027 unless it is reset before.

## Every feature

| Feature | Check it with |
| --- | --- |
| Each sibling has their own deposit address into the pot (a W address, Protocol 30) | [transaction](https://stellar.expert/explorer/testnet/tx/bcb297146ac22ad3b5db734ab2b589578111e0f2f2f4961d95efd19836046bcf), `e2e:family` |
| "Add money" in the app, credited to the sibling on chain | [transaction](https://stellar.expert/explorer/testnet/tx/f50d8dd8df7c84009a79f1e6bee09e69deba7045937f4d183ee4ee7176af667f), `e2e:family` |
| Mama pays with a passkey. Her account holds no XLM and somebody else pays its fees | `e2e:family` |
| Daily and monthly limits for each person | [paid within them](https://stellar.expert/explorer/testnet/tx/463eabaca493719d545fae91f504d29a8e8cc6c10f340ed47493ed69aafc6814), contract tests |
| Over a limit the bill waits, until enough people approve or one declines | [approved](https://stellar.expert/explorer/testnet/tx/7335c33b4d10c60c9faa4dcc15a30473b6c1ce4de970d192481a19441c28e142), [declined](https://stellar.expert/explorer/testnet/tx/073a3c44530012766add2639d85ed1ad718f566ca0cba9526e2174a1ddfe8a43), `e2e:judge` |
| Trusted payees, voted in. Anyone else waits | [the vote](https://stellar.expert/explorer/testnet/tx/2d8c9a32e5dfef6c0f61e6d71920c4b93b3085165f255477e0f4d0f5a0c7c4bb), contract tests |
| A payee's own limit, so the clinic can be paid beyond Mama's | `e2e:setup`, contract tests |
| Rules change only by vote. Letting more money out takes at least as many people as a bill does | [the vote](https://stellar.expert/explorer/testnet/tx/166e9a9bbfae4c70d8f9102f44b4ce16ff61da1c07a404746cea8da549c8d9c2), contract tests, [audit](../audit.md) F-8 |
| An emergency reserve that everyday bills can't touch | contract tests |
| An emergency nobody answers is paid from the reserve after the family's wait | [transaction](https://stellar.expert/explorer/testnet/tx/bb20fa8d55fc20e2f66be5ec5f6f08df9aec941bfd5b9e05252a37cc62031310), `e2e:setup` |
| Paying a shop's bank account, each account told apart on chain by its M address | [transaction](https://stellar.expert/explorer/testnet/tx/463eabaca493719d545fae91f504d29a8e8cc6c10f340ed47493ed69aafc6814), `e2e:judge` |
| A warning when a payee copies a trusted name | `e2e:judge`, `e2e:shop` |
| A code for a shop's counter that opens the family's pot, ready to pay | `e2e:shop` |
| Phones ring when somebody needs a yes, in the parent's language | `e2e:rings`, server tests |
| Hours of care on the same ledger as the money | [transaction](https://stellar.expert/explorer/testnet/tx/8d87f107369914cf864e14e74b852592be1b8dbe91c835d42b3fb2a5368b36b4) |
| Receipt photo, its hash stored with the payment | [transaction](https://stellar.expert/explorer/testnet/tx/463eabaca493719d545fae91f504d29a8e8cc6c10f340ed47493ed69aafc6814), `e2e:demo` |
| Setting up a pot: invite, everyone agrees to the same rules, then it is made | `e2e:setup` |
| Signing in on another phone that has the passkey | `e2e:family`, `e2e:recovery` |
| A lost phone: two siblings put a new one on the account, and the app asks the family to set that up in time | `e2e:recovery`, `e2e:recovery-rules` |
| Money in by bank transfer (SEP-6 style) and cash-out (SEP-24), at a test bank | `e2e:judge`, `e2e:cashout` |
| The ledger, everyone in their own currency, and as a spreadsheet | `e2e:demo`, web tests |
| Fair shares, year in review, WhatsApp summaries | core and web tests, `e2e:demo` |
| Mama's pages in English, Pidgin and Yoruba, with bigger text | `e2e:demo`, `e2e:access`. No native speaker has reviewed the translations yet |
| Rates refused when they are old or the sources disagree | server tests |
| Pots in EURC as well as USDC | server and web tests. `e2e:eurc` is written but **has never been run**: testnet has no way to get EURC without a faucet |
| A badge when a pot runs code that GitHub built and attested | [releases](https://github.com/Investorquab/carepot/releases), server tests |
| Deposits from other chains (CCTP) | **Not built** |

## The live runs

Each starts the app and a server of its own, drives real browsers, and makes real transactions on testnet. The family, setup, recovery and access runs sign with Chrome's test authenticator, which makes true passkey signatures without a finger. No phone has been used for these.

Run one with `pnpm --filter @carepot/web e2e:judge`, or another name from this table.

| Run | What it goes through |
| --- | --- |
| `e2e:judge` | The README's two minutes, amount by amount, after another visitor has spent their Mama's day; the guided path; a second phone; money in by bank transfer; a payee with a borrowed name; the server going down |
| `e2e:family` | Three people make passkeys. Money arrives at a W address and from the app. Mama pays, then asks for more, and Kemi approves. Mama signs in on another phone. A stranger can't make a phone ring in Kemi's name |
| `e2e:setup` | Invite, join, rules, agree, create. The clinic is paid past Mama's own limit. An emergency nobody answers goes out after ten minutes, and not before |
| `e2e:demo` | Every role, three languages, a receipt photo checked against its hash on chain, care, WhatsApp, the year |
| `e2e:rings` | Phones ring with the app closed, one tap opens the bill, the answer rings back, and an emergency called off goes quiet |
| `e2e:shop` | A shop's code, paid at the counter. The same name on another account, held and turned down. One bill sent as a link |
| `e2e:cashout` | SEP-24: the anchor's own page, a yes from the family, the USDC sent, the (pretend) naira paid out |
| `e2e:recovery` | The home pages ask the family to get ready, Mama loses her phone, two siblings put her new one on her account, and the old passkey stops working |
| `e2e:recovery-rules` | The account itself refuses one helper alone |
| `e2e:access` | Every page against axe's rules, at three widths, and the first page without JavaScript |
| `e2e:eurc` | A family pot in euros. **Never run**, see above |

`pnpm verify` needs no browser: it asks the hosted server for a family, acts in it, and checks each result on Stellar's own RPC.

## Measured

| What | Result |
| --- | --- |
| Tests in `pnpm check` | 338: 68 for the contract, 200 for the server, 51 for the app, 19 for what they share |
| Small changes made to the contract to see if the tests notice | 441, of which 38 didn't compile, 399 were noticed and 4 weren't. Those four can't change an answer |
| Random attack games by a group too small to approve a bill | 6,000, never more than the reserve in a month |
| Accessibility: 41 screens on a phone and a laptop, checked by axe against WCAG 2.2 A and AA | Nothing found. Axe sees only part of what can be wrong, and nobody with a screen reader has tried it |
| Script the first page needs | 97 kB compressed (345 kB before it was split) |
| First text on a slow phone (1.6 Mbit/s, processor 4 times slower) | 0.6 s on the first page, 1.0 s on the demo |
| Network fee of a payment with a passkey | About 0.07 XLM, nearly all of it rent for keeping the bill on the ledger. [More on cost](faq.md#what-does-it-cost) |
| Reading the shop's code from distorted pictures | 24 of 24 for the counter code, 23 of 24 for the printed poster, 12 of 24 for the longer code of a single bill |

The live counts on the first page come from `/api/proof`. They count what families do in their own pots and what visitors do in their demo family. The steps our server takes to set a demo family up are left out.
