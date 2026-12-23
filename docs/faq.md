# Carepot: questions and answers

The questions a family, or a judge, asks first. The [README](../README.md) is the short version, and [evidence.md](evidence.md) shows where each claim can be checked.

**Setting up and rules**: [How does a family start a pot?](#how-does-a-family-start-a-pot) · [Who sets the limits, and who can change them?](#who-sets-the-limits-and-who-can-change-them) · [Can Papa have access too?](#why-only-mama-can-papa-have-access-too)
**Paying in**: [Every month, without remembering](#can-a-sibling-give-every-month-without-remembering) · [From an exchange?](#can-siblings-send-from-an-exchange)
**Paying**: [How does the pharmacy get paid?](#how-does-the-pharmacy-get-paid) · [An emergency when nobody answers?](#what-if-mama-has-an-emergency-and-nobody-answers) · [Paying a hospital beyond her limit](#how-can-mama-pay-a-hospital-beyond-her-own-limit) · [What does it cost?](#what-does-it-cost-and-who-pays)
**Trust**: [Who holds the money?](#who-holds-the-money-and-how-safe-is-it) · [Can families trust your server?](#can-families-trust-your-server) · [Trade-offs](#what-are-the-trust-trade-offs) · [A lost phone](#what-if-someone-loses-their-phone)
**For builders**: [What is different here?](#what-is-different-here) · [Security details](#security-details) · [Architecture](#architecture)

## How does a family start a pot?

In the app. Nobody deploys anything themselves.

1. One person, usually a sibling abroad, taps [Start a family pot](https://carepot.vercel.app/start), names it, chooses US dollars (USDC) or euros (EURC), and gets an invite link.
2. Each person opens the link on their own phone, makes a passkey with a fingerprint, face or PIN, and joins as a brother or sister, a parent, or a carer. A pot needs a parent and at least two people who can approve for each other.
3. The organiser proposes the rules: limits for each parent and carer, each sibling's share, how many approvals a waiting bill needs, the emergency reserve, trusted payees, and how long to wait before an unanswered emergency may go out.
4. Everyone reads the rules in plain words and taps **I agree** on their own phone. If anything changes, everyone agrees again.
5. The organiser taps **Make our pot**. The server creates the contract with exactly those people and rules.

On testnet, siblings can tap **Get test money** and add it to the pot. `e2e:setup` walks through all of this with three phones.

![Setting up: the invite link](screenshots/setup-invite.png)

## Who sets the limits, and who can change them?

The family, before the pot exists: it is only made when every member has agreed to the exact rules.

After that, only a vote changes them. Anyone can ask for a change. The brothers, sisters and carers vote, for up to seven days. The organiser has no special power, and neither do we.

- **To make a rule stricter** (a lower limit, one payee fewer), more than half of the voters must say yes.
- **To let more money out, or to change who is in the family**, it also takes at least one yes more than a waiting bill needs approvals.

The second line matters. A waiting bill takes one person to ask and others to approve. If a vote took fewer people than that, a small group could vote its way round the approvals: trust an account of their own, then pay it. The other side of it: with three voters and two approvals, loosening a rule takes all three. If one of them is gone for good, the parent can still ask for a bill and the two who are left can approve it, so the family can move its money to a new pot.

![A rule change being voted on](screenshots/rules-vote.png)

## Why only Mama? Can Papa have access too?

Yes. A pot can have several parents, each with their own phone and their own limits. A carer, someone helping at home, can also spend within limits of their own and log their hours. Parents spend but don't approve bills or vote; brothers, sisters and carers do.

## Can a sibling give every month without remembering?

Yes. On **Add money** they choose "Every month" and sign once. The first month goes in at once and five more follow, 30 days apart. The app suggests their agreed share of what the month may cost.

What they signed is an allowance on the token (USDC) itself, for this pot alone and for exactly that much. So:

- **The pot can't take more, or sooner.** Both the token and the pot count. A month that was missed isn't taken twice later, and changing the amount doesn't charge the same month again.
- **It doesn't need our server.** Anyone may send the call that takes a payment that is due, because it can do nothing else. Our server looks for them a few times a minute, and holds no key for it.
- **It stops when they say so.** Stopping ends the pot's plan and the token's permission in one transaction. Leaving the family ends it too.
- **An empty account is no drama.** Their phone says that this month's money couldn't go in. Once the account has enough, it goes in by itself.

It takes from the sibling's Carepot account, not from their bank, so they still have to keep money there. After six months they are asked again, because Stellar keeps such a permission for about 180 days at most. `e2e:monthly` goes through all of it with months of 100 seconds.

## How does the pharmacy get paid?

Into its bank account. It needs no app and no wallet.

Mama types the shop's bank and account number once. The anchor, the business that turns USDC into naira, gives that account an address of its own on Stellar (an M address: the anchor's account plus a number). To the pot, each such address is a separate payee, so trusting the pharmacy says nothing about the next shop the same anchor pays. The account number itself never goes on chain.

A shop can also [print its address as a code](https://carepot.vercel.app/shop). A customer points a phone at it and Pay opens with the shop filled in. If somebody sticks their own code over it, with the pharmacy's name on it, the pot sees an address the family never trusted: the payment waits, and everyone who could approve it is told that it isn't their pharmacy.

The anchor here is our own test one. The USDC really moves on Stellar, but no bank is paid.

## Does it work with an anchor that isn't yours?

**Money in: yes.** On *Add money*, a sibling can pick Stellar's public test anchor. The Stellar Development Foundation runs it, and we have no part in it. They sign in there with their passkey, fill in its own page, and it pays USDC into their Carepot account ([its payment](https://stellar.expert/explorer/testnet/tx/672fa6296844c6e36fa693e2f5329c0e10f263df01d8c460f41c43ff08296334)). One more tap puts the money in the pot, counted as theirs ([into the pot](https://stellar.expert/explorer/testnet/tx/4f10da74832346f88aa47bbcad3d75c534558633eb279f9acaee5a06f6b2d9d5)).

Nothing about it is special to that anchor. The app follows Stellar's published standards: SEP-1 to find it, SEP-45 to sign in with a passkey account (SEP-10 for the plain accounts in the demo) and SEP-24 for the transfer. Before the passkey signs, the app checks that it is asked for a sign-in and nothing else: for this account, at this anchor, signed by the anchor first.

**Money out: not yet.** We tried that too. A pot [paid the anchor](https://stellar.expert/explorer/testnet/tx/7a7157d88434d9518eb41cf9b481e73ca83ac43aa947404087f2c7da3850de25), and the anchor found the payment and matched it to the right cash-out. Then its sample back office stopped with an error. Its public source shows why: it reads the payment from a transaction's outermost call, and here the pot pays from inside one. So cashing out, and paying a shop's bank account, stay with our own test anchor for now.

## What if Mama has an emergency and nobody answers?

1. **One yes.** Mama taps **Emergency**. The family's phones ring, and one yes is enough, up to what is left of this month's reserve or of that hospital's own limit. A bigger bill needs the usual number of approvals, so two people can't empty the pot by calling something an emergency.
2. **No answer.** The family can choose a wait, from ten minutes to a week. When it is over and nobody has said yes or no, anyone in the family, Mama included, can send the money.
3. **The limits on that.** It only works for a payee the family already trusts, and only from what is left of the reserve. One yes and no answer share the same monthly reserve.

![An emergency waiting, with the time it may be sent](screenshots/emergency-waiting.png)

## How can Mama pay a hospital beyond her own limit?

The family can give a trusted payee a monthly limit of its own, or none at all. Payments that fit it go through at once, whatever Mama has left herself. Everyone who pays that payee shares it. Even then an everyday payment can't touch the emergency reserve.

![Trusted payees with the clinic's own limit, and the emergency wait](screenshots/rules-kept.png)

## What does it cost, and who pays?

The family pays no network fees; the server does. Measured on testnet, with the current contract:

| Step | Signed with a passkey, fee paid by OpenZeppelin Channels | Signed with a plain key (the demo) |
| --- | --- | --- |
| A payment within the limits | 0.07 XLM | 0.03 XLM |
| A bill that waits | 0.03 XLM | 0.03 XLM |
| A yes that pays it | 0.03 XLM | 0.004 XLM |
| Adding money in the app | 0.04 XLM |  |
| Starting a monthly payment, with its first month | 0.11 XLM | 0.06 XLM |
| Taking a later month, which nobody signs | 0.01 XLM | 0.01 XLM |
| A vote |  | 0.004 XLM |
| Making the family's pot |  | 0.12 XLM |

At about 11 US cents for an XLM (December 2026), each is around one US cent or less. Nearly all of a payment's fee is rent for the ledger. It covers 30 days from the last use; what is left alone longer is archived, not lost, and comes back for a fee when it is used again. `pnpm verify` prints the fee of every transaction it sends.

On the public network the rules are the same, but a new entry is paid for 120 days at once instead of 30. From what the measured transactions wrote and [that network's settings](https://developers.stellar.org/docs/networks/resource-limits-fees) of December 2026, we work out 0.14 XLM for somebody's first payment, 0.09 for the ones after it, 0.01 for a yes and 0.36 to make a pot: from a tenth of a US cent to four. Keeping the code that all families share would take about 12 XLM a month in total. That is a calculation, not a measurement, and a busy network charges more.

## Who holds the money, and how safe is it?

The family's own contract holds it.

- It has no owner, no admin key and no upgrade function. `pnpm verify` reads the code from the network and checks that the call that swaps a contract's code isn't in it.
- Money leaves only as a payment within someone's limits, a bill enough people approved, or an emergency as described above. There is no withdraw.
- Every deposit, payment, yes, vote and hour of care is an event on Stellar, so anyone can rebuild the ledger.
- The code is built by a public workflow from a tag, with an attestation. The app shows a badge when a pot runs exactly that code.

It runs on testnet, and nobody outside has audited it. We attacked it ourselves, and [the audit](../audit.md) lists what we found, including two ways round the approvals that are closed now.

## Can families trust your server?

Not with their money, because it never has it. What the server **can** do:

- Pass on requests that members signed, and pay the fees. It only pays for passkey accounts, family actions on pots it knows, and accounts managing their own keys.
- Read events into a database, ring phones, and keep names, receipt photos and setup drafts.
- Create a pot from the draft everyone agreed to.
- Send the call that takes a monthly payment when it is due, as anyone may.
- Refuse, or go offline.

What it **cannot** do: move money out of a pot, change a rule, or sign for a member. The contract accepts none of its keys.

Two honest limits. A dishonest server could create a pot with other rules than you agreed, so the Rules page reads the rules back from the contract; look at them before adding money. And if the server disappears, the money stays where it is under the same rules, and any member's signed call can be sent to Stellar without us.

The demo is the exception: the server holds the keys of the demo family's members, so visitors can act without signing in.

## What are the trust trade-offs?

- **Enough of the family can always agree to move the money.** That is what approving means. What the contract prevents is a smaller group doing it: whoever is too few to approve a bill is also too few to change the rules in their favour, and can take at most what the family set aside for emergencies.
- **Any two siblings can put a new phone on someone's account.** That is how a lost phone is replaced. Two dishonest siblings could take over Mama's account, and would still be held to her limits. Each sibling's helper key sits in their browser's storage.
- **Joining a setup doesn't prove who you are.** Only people with the invite link can join, the organiser can remove anyone, and every payment still needs that account's own passkey.
- **What a pot does is public.** Amounts, notes and hours of care are on a public ledger. Bank account numbers are not. Receipt photos can be opened by anyone who knows the pot and the photo's hash.
- **Who has a ringing phone is visible** to anyone who asks the server about a pot, because the family needs to know.

## What if someone loses their phone?

If their passkey is synced to the new phone by Apple or Google, they sign in and find their pot. If not, two siblings confirm on their own phones that it is really them, and the new phone's passkey takes the old one's place on the account. Same account, same pot, and the lost phone can't sign any more.

This only works if the family set it up while every phone was still there, so the home page asks until it's done. It takes two *other* siblings: a family with only two can restore the parent's phone, but not each other's. If an account is lost for good, the money isn't: as long as enough people are left to approve a bill, they can move it to a new pot the way they would pay any big bill.

## What is different here?

- **Several people fill one pot, and each is credited for their own part.** Every sibling has a deposit address of their own into one contract, and the meter shows given against agreed, with hours of care beside the money.
- **The rules are about people, not one spender.** Who asks, who may approve, how many it takes, who votes, and what an emergency may do when nobody answers.
- **The payee is a bank account.** The contract tells one shop's account from another's, though the same anchor pays both.
- **Trust belongs to the address, not the name.** A borrowed name is caught wherever it turns up: in a bill, on a phone's notification or on a shop's code.

[Prior work](../README.md#prior-work) names the projects closest to this one.

## Is this real money?

No. USDC and EURC here are Circle's testnet tokens, with no value.

## Can siblings send from an exchange?

Mostly not to a W address. Only a Soroban token transfer can reach one, and most exchanges send classic payments. They can use a bank transfer or add money in the app instead.

## Security details

- **Passing on calls.** Only the three kinds above are paid for, with at most 4 signatures and 16 KB; anything else is refused. Every visitor has a share of the day's budget, by IP address.
- **Setup drafts.** The invite key travels behind the `#` of the link, so it never reaches a server log. The organiser and each member have a key of their own on their phone.
- **Notifications.** A member's passkey signs which phone rings for them. Messages are encrypted for that phone, and only the browsers' own push services are used.
- **Rates.** An oracle rate older than 15 minutes, or two sources more than 2% apart, isn't used, and the app says so. Naira is the Central Bank of Nigeria's official rate.
- **Stored on the server:** names, cities and roles as they are on chain, events, receipt photos, drafts, the last four digits of bank accounts, the push addresses of phones that ring, and which account a passkey opens.
- **Never stored:** passkeys, full account numbers, or any key of a real member. The server's own keys (fees, the demo family, the test bank, notifications) hold no real money and stay on the server.

## Architecture

```mermaid
flowchart LR
    subgraph Phones
      W[Web app<br/>React, passkeys]
    end
    subgraph Site["carepot.vercel.app"]
      E["/api: passes calls on"]
    end
    subgraph Server["Carepot server (Hono, Node, SQLite)"]
      F[Forwarder<br/>checks, then pays the fee]
      I[Indexer<br/>events to a ledger]
      B[Bell<br/>rings phones]
      D[Setup drafts, recovery]
      A[Test anchor and its bank]
      X[Rates]
    end
    subgraph Stellar testnet
      P[Pot contract<br/>one per family]
      SA[Passkey accounts]
      T[USDC / EURC]
      R[Reflector]
    end
    CH[OpenZeppelin Channels]
    CBN[Central Bank of Nigeria]
    W --> E
    E -- signed calls --> F --> CH --> P
    E -- reads --> I
    I -- reads events --> P
    I --> B -- encrypted push --> W
    D -- creates --> P
    A -- USDC in and out --> T
    X --> R
    X --> CBN
    SA -. signs for .-> P
    P -- holds --> T
```

The chain can't do four things alone, and that is what the server is for: paying fees for people who hold no XLM, crediting deposits to W addresses (the pot isn't called on a plain transfer, so only the event says whose it was), ringing phones, and answering quickly.
