# What Carepot does, and how to check it

Three ways to check, from quickest to deepest: follow one family's transactions, run the scripts that made these claims, or read the tests. Everything is on Stellar testnet.

## One family's story

A script played it once ([`example.ts`](../apps/api/scripts/example.ts)), with keys that were never written down, so nobody can act in it any more. Only Kemi's monthly payment goes on by itself. [Read it in the app](https://carepot.vercel.app/pot/CASTJ5X6O23A5MEO4MWSQR4B2N2TCYIINLD4S52KURMZYFK2BGA63M75), or on [stellar.expert](https://stellar.expert/explorer/testnet/contract/CASTJ5X6O23A5MEO4MWSQR4B2N2TCYIINLD4S52KURMZYFK2BGA63M75).

| What happened | On Stellar |
| --- | --- |
| The family makes its pot from the v0.5.0 code | [ade97667…](https://stellar.expert/explorer/testnet/tx/ade97667b4435d2de4c7ef1e9a0d0a7e2979f4802295046d77ce73df47c8f821) |
| Tunde sends 40 USDC to his own W address, and the pot counts it as his | [2216395f…](https://stellar.expert/explorer/testnet/tx/2216395f02cc8060e3b4f1363b5f2a57f8cda656688ee9670dbd0933b82be89a) |
| Kemi adds 20 in the app | [4a667fb1…](https://stellar.expert/explorer/testnet/tx/4a667fb1a9b8586628b4747f94fca658b143f6747e171929155dee96a834f337) |
| Mama pays the market 6 for food, within her limits, with a receipt | [c9444204…](https://stellar.expert/explorer/testnet/tx/c94442043137fef8af29e116764e9bc79b273380f76609154f28df5a7aa5faa3) |
| Dayo asks for 15 for the generator, over his 10 a day: it waits | [4ae9a29b…](https://stellar.expert/explorer/testnet/tx/4ae9a29bb8ff0ab59e48d2834ba610b939743c1cf306ed111acc90cc5c4399e2) |
| Kemi gives the third yes, and the family trusts Ade's taxi | [302328a8…](https://stellar.expert/explorer/testnet/tx/302328a88aa5bd79c33149f124ab091d27ffec736afb25145191dd6ebfa1339f) |
| Mama raises an emergency of 8 at the clinic, and nobody answers | [3bae7e1c…](https://stellar.expert/explorer/testnet/tx/3bae7e1c9874ea209d7a61447582557849243d010d676cb26507141a2403a586) |
| Mama asks for 25 for the power vendor, over her 20 a day: it waits | [c69b5c9a…](https://stellar.expert/explorer/testnet/tx/c69b5c9ab061f6eaecfdf31ae8f8a48560adb003c3d577906d7dc680070acf29) |
| Tunde says yes, and the vendor is paid in the same transaction | [464b9b00…](https://stellar.expert/explorer/testnet/tx/464b9b001ef68db479e06413a3295514244c6f58b083025aa6903375389fe2d2) |
| Tunde gives the third yes, and Mama's daily limit goes from 20 to 30 | [8fa09d3c…](https://stellar.expert/explorer/testnet/tx/8fa09d3ca5778ab4a6e33ce2ebc6a9869551c4e80947ec666fe05e19889322c4) |
| Mama scans a code with the pharmacy's name and somebody else's account: it waits | [2f4a2218…](https://stellar.expert/explorer/testnet/tx/2f4a22188952e5afe08cd3cc14c8eef3b3485f4d59439fa999eb98dc424d5f1f) |
| Tunde says no to it | [bffcb096…](https://stellar.expert/explorer/testnet/tx/bffcb0968473c0702f32c176c60ea233edd6ff87816887ca01ebd0a530ebe6c9) |
| Mama raises an emergency of 20 at the clinic | [d40c625a…](https://stellar.expert/explorer/testnet/tx/d40c625af4b730dad739ed7a17dfbed4ea9e2ea63ed9ba393bdf0e649f39a6e5) |
| Bisi says yes, and the clinic is paid | [16b0b8e9…](https://stellar.expert/explorer/testnet/tx/16b0b8e987feafedb1f461e2a6c39e45281e48ce11b642bf7800d18e07a4d9c4) |
| Dayo logs a night at the clinic with Mama | [ae88d52c…](https://stellar.expert/explorer/testnet/tx/ae88d52c4f76ae7621f36a27479cf7707cee40ffb45007bab4f551f2f2a4454f) |
| Kemi signs once to give 25 every month, and the first goes in. The next is due on 22 January 2027 | [68d378a3…](https://stellar.expert/explorer/testnet/tx/68d378a37236a0c9256d1b25b33737272fab4fc8b3b600e839443722cc65bbb5) |
| Ten minutes have passed: Kemi's phone sends the unanswered emergency from the reserve | [8c0552c0…](https://stellar.expert/explorer/testnet/tx/8c0552c08fd118a09702caef88114f01e67eb5763280979d3d78d94aa53e8602) |

Testnet keeps this pot until about 20 June 2027 unless it is reset before.

## Every feature

| Feature | Check it with |
| --- | --- |
| Each sibling has their own deposit address into the pot (a W address, Protocol 30) | [transaction](https://stellar.expert/explorer/testnet/tx/2216395f02cc8060e3b4f1363b5f2a57f8cda656688ee9670dbd0933b82be89a), `e2e:family` |
| "Add money" in the app, credited to the sibling on chain | [transaction](https://stellar.expert/explorer/testnet/tx/4a667fb1a9b8586628b4747f94fca658b143f6747e171929155dee96a834f337), `e2e:family` |
| A sibling signs once and their share goes in every month, never more and never sooner | [the signature](https://stellar.expert/explorer/testnet/tx/68d378a37236a0c9256d1b25b33737272fab4fc8b3b600e839443722cc65bbb5), `e2e:monthly`, `pnpm verify`, contract tests |
| Mama pays with a passkey. Her account holds no XLM and somebody else pays its fees | `e2e:family` |
| Daily and monthly limits for each person | [paid within them](https://stellar.expert/explorer/testnet/tx/c94442043137fef8af29e116764e9bc79b273380f76609154f28df5a7aa5faa3), contract tests |
| Over a limit the bill waits, until enough people approve or one declines | [approved](https://stellar.expert/explorer/testnet/tx/464b9b001ef68db479e06413a3295514244c6f58b083025aa6903375389fe2d2), [declined](https://stellar.expert/explorer/testnet/tx/bffcb0968473c0702f32c176c60ea233edd6ff87816887ca01ebd0a530ebe6c9), `e2e:judge` |
| Trusted payees, voted in. Anyone else waits | [the vote](https://stellar.expert/explorer/testnet/tx/302328a88aa5bd79c33149f124ab091d27ffec736afb25145191dd6ebfa1339f), contract tests |
| A payee's own limit, so the clinic can be paid beyond Mama's | `e2e:setup`, contract tests |
| Rules change only by vote. Letting more money out takes at least as many people as a bill does | [the vote](https://stellar.expert/explorer/testnet/tx/8fa09d3ca5778ab4a6e33ce2ebc6a9869551c4e80947ec666fe05e19889322c4), contract tests, [audit](../audit.md) F-8 |
| An emergency reserve that everyday bills can't touch | contract tests |
| An emergency nobody answers is paid from the reserve after the family's wait | [transaction](https://stellar.expert/explorer/testnet/tx/8c0552c08fd118a09702caef88114f01e67eb5763280979d3d78d94aa53e8602), `e2e:setup` |
| Paying a shop's bank account, each account told apart on chain by its M address | [transaction](https://stellar.expert/explorer/testnet/tx/c94442043137fef8af29e116764e9bc79b273380f76609154f28df5a7aa5faa3), `e2e:judge` |
| A warning when a payee copies a trusted name | `e2e:judge`, `e2e:shop` |
| A code for a shop's counter that opens the family's pot, ready to pay | `e2e:shop` |
| Phones ring when somebody needs a yes, in the parent's language | `e2e:rings`, server tests |
| Hours of care on the same ledger as the money | [transaction](https://stellar.expert/explorer/testnet/tx/ae88d52c4f76ae7621f36a27479cf7707cee40ffb45007bab4f551f2f2a4454f) |
| Receipt photo, its hash stored with the payment | [transaction](https://stellar.expert/explorer/testnet/tx/c94442043137fef8af29e116764e9bc79b273380f76609154f28df5a7aa5faa3), `e2e:demo` |
| Setting up a pot: invite, everyone agrees to the same rules, then it is made | `e2e:setup` |
| Signing in on another phone that has the passkey | `e2e:family`, `e2e:recovery` |
| A lost phone: two siblings put a new one on the account, and the app asks the family to set that up in time | `e2e:recovery`, `e2e:recovery-rules` |
| Money from a bank through an anchor that isn't ours, Stellar's public test anchor, signed in with a passkey (SEP-1, 10, 24 and 45) | [its payment](https://stellar.expert/explorer/testnet/tx/672fa6296844c6e36fa693e2f5329c0e10f263df01d8c460f41c43ff08296334), [into the pot](https://stellar.expert/explorer/testnet/tx/4f10da74832346f88aa47bbcad3d75c534558633eb279f9acaee5a06f6b2d9d5), `e2e:anchor` |
| Money in by bank transfer (SEP-6 style) and cash-out (SEP-24), at our own test bank | `e2e:judge`, `e2e:cashout` |
| The ledger, everyone in their own currency, and as a spreadsheet | `e2e:demo`, web tests |
| Fair shares, year in review, WhatsApp summaries | core and web tests, `e2e:demo` |
| Mama's pages in English, Pidgin and Yoruba, with bigger text | `e2e:demo`, `e2e:access`. No native speaker has reviewed the translations yet |
| Rates refused when they are old or the sources disagree | server tests |
| Pots in euros (EURC) as well as dollars | [money in](https://stellar.expert/explorer/testnet/tx/f0b2c2caf79e0ec61bb906e4fe59f714d32959c2a5303e175b78572b1afae503), [a payment](https://stellar.expert/explorer/testnet/tx/a0c28895657432a9169877a91b7edc93dccdbbc343d03462605d26728f45f277), `e2e:eurc` |
| A badge when a pot runs code that GitHub built and attested | [releases](https://github.com/Investorquab/carepot/releases), server tests |
| Deposits from other chains (CCTP) | **Not built** |

## The live runs

Each starts the app and a server of its own, drives real browsers, and makes real transactions on testnet. The family, anchor, setup, recovery and access runs sign with Chrome's test authenticator, which makes true passkey signatures without a finger. No phone has been used for these.

Run one with `pnpm --filter @carepot/web e2e:judge`, or another name from this table.

| Run | What it goes through |
| --- | --- |
| `e2e:judge` | The README's two minutes, amount by amount, after another visitor has spent their Mama's day; the guided path; a second phone; money in by bank transfer; a payee with a borrowed name; the server going down |
| `e2e:live` | The same path on [the live site](https://carepot.vercel.app), as any visitor would find it. The phones may talk to that address and Stellar's own RPC, and to nothing else |
| `e2e:family` | Three people make passkeys. Money arrives at a W address and from the app. Mama pays, then asks for more, and Kemi approves. Mama signs in on another phone. A stranger can't make a phone ring in Kemi's name |
| `e2e:monthly` | Kemi signs once with a passkey. A month (100 seconds here) later the next payment goes in with nobody pressing anything, and her phone says so. Nobody can take one early. Her account runs short, her phone tells her, and she stops it |
| `e2e:setup` | Invite, join, rules, agree, create. The clinic is paid past Mama's own limit. An emergency nobody answers goes out after ten minutes, and not before |
| `e2e:demo` | Every role, three languages, a receipt photo checked against its hash on chain, care, WhatsApp, the year |
| `e2e:rings` | Phones ring with the app closed, one tap opens the bill, the answer rings back, and an emergency called off goes quiet |
| `e2e:shop` | A shop's code, paid at the counter. The same name on another account: held and turned down, never offered again, and a warning on the vote to trust it. One bill sent as a link |
| `e2e:anchor` | Tunde signs in at Stellar's own test anchor with his passkey, fills in its page, gets its USDC and puts it in the pot. A visitor does the same in the demo. It needs that anchor to be up |
| `e2e:cashout` | SEP-24: our own anchor's page, a yes from the family, the USDC sent, the (pretend) naira paid out |
| `e2e:recovery` | The home pages ask the family to get ready, Mama loses her phone, two siblings put her new one on her account, and the old passkey stops working |
| `e2e:recovery-rules` | The account itself refuses one helper alone |
| `e2e:access` | Every page against axe's rules, at three widths, and the first page without JavaScript |
| `e2e:eurc` | A pot that holds euros: Tunde gives pounds, Bisi sends euros to her own address, Mama pays in naira, and the pharmacy gets EURC. It needs a few EURC from [Circle's faucet](https://faucet.circle.com), because testnet has nowhere to buy them |

`pnpm verify` needs no browser: it asks the hosted server for a family, acts in it, and checks each result on Stellar's own RPC.

## Measured

| What | Result |
| --- | --- |
| Tests in `pnpm check` | 379: 78 for the contract, 216 for the server, 64 for the app, 21 for what they share |
| Small changes made to the contract to see if the tests notice | 489, of which 44 didn't compile, 441 were noticed and 4 weren't. Those four can't change an answer |
| Random attack games by a group too small to approve a bill | 6,000, never more than the reserve in a month |
| Accessibility: 43 screens on a phone and a laptop, checked by axe against WCAG 2.2 A and AA | Nothing found. Axe sees only part of what can be wrong, and nobody with a screen reader has tried it |
| Script the first page needs | 97 kB compressed (345 kB before it was split) |
| First text on a slow phone (1.6 Mbit/s, processor 4 times slower) | 0.6 s on the first page, 1.0 s on the demo |
| Network fee of a payment with a passkey | About 0.07 XLM, nearly all of it rent for keeping the bill on the ledger. [More on cost](faq.md#what-does-it-cost) |
| Reading the shop's code from distorted pictures | 24 of 24 for the counter code, 23 of 24 for the printed poster, 12 of 24 for the longer code of a single bill |

The live counts on the first page come from `/api/proof`. They count what families do in their own pots and what visitors do in their demo family. The steps our server takes to set a demo family up are left out. Our own runs on the live site are in there too.

## Numbers from elsewhere

Read from the World Bank's data service on 23 December 2026.

| Number in the README | The World Bank's name for it |
| --- | --- |
| 72% of health spending in Nigeria is paid out of pocket | [Out-of-pocket expenditure, share of current health expenditure](https://api.worldbank.org/v2/country/NGA/indicator/SH.XPD.OOPC.CH.ZS?format=json&date=2023): 71.9% in 2023, the latest year there |
| People abroad sent $22.8 billion home in 2025 | [Personal remittances, received](https://api.worldbank.org/v2/country/NGA/indicator/BX.TRF.PWKR.CD.DT?format=json&date=2025): $22.79 billion in 2025 |
