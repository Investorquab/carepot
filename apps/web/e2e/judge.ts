// The path in the README, walked in a browser on Stellar testnet with no key of
// any kind. One visitor does it by hand, as it is written. At the same time
// somebody else uses up Mama's limit for the day in a family of their own, and
// straight after them a third visitor walks the same path with the guide's own
// buttons. Then a second phone joins that family, a bank transfer reaches the
// pot, a stranger's account under a trusted name is caught, and the server goes away.
//   pnpm --filter @carepot/web e2e:judge
// The same on the site anyone can open, which can't be told to go away:
//   pnpm --filter @carepot/web e2e:live
import type { Page } from "playwright-core";
import { stage } from "./stage.js";

const s = await stage("judge", { demo: true, demoReady: 3 });
const { become, check, demoFamily, said, shot } = s;
const txs: Record<string, string> = {};

const ready = (page: Page) =>
  page.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
/** Types an amount in naira, which is what Mama's phone shows. */
const type = (page: Page, naira: number) => page.locator(".amount-input input").fill(String(naira));

// ------------------------------------------------- the first visitor, by hand
async function byHand(): Promise<string> {
  const one = await s.phone("Ada");
  await one.goto(`${s.app}/demo`);
  await one.getByRole("heading", { name: "Be one of the Adeyemis" }).waitFor({ timeout: 60_000 });
  await shot(one, "judge-demo");
  const pot1 = await demoFamily(one, "Mama");
  await ready(one);
  await one.getByTestId("guide").waitFor();
  await shot(one, "judge-mama");

  await one.getByRole("link", { name: "Pay someone" }).click();
  await one.getByRole("button", { name: /^Oja Pharmacy/ }).click();
  await type(one, 7000);
  await one.getByRole("button", { name: "Medicine" }).click();
  await one.getByTestId("preview").getByText("This goes through at once.").waitFor({ timeout: 30_000 });
  check("before she pays, the pot says the ₦7,000 goes through at once", true);
  await shot(one, "judge-pay-small");
  await one.getByRole("button", { name: /^Pay ₦/ }).click();
  txs.pharmacy = (await said(one, "Paid")).tx;
  check("Mama pays Oja Pharmacy ₦7,000 and it is paid at once", !!txs.pharmacy, txs.pharmacy);

  await one.goto(`${pot1}/pay`);
  await one.getByRole("button", { name: /^Estate power vendor/ }).click();
  await type(one, 35_000);
  await one.getByRole("button", { name: "Light and water" }).click();
  await one
    .getByTestId("preview")
    .getByText(/This will wait for the family/)
    .waitFor({ timeout: 30_000 });
  await shot(one, "judge-pay-big");
  await one.getByRole("button", { name: /^Ask the family for ₦/ }).click();
  const held = await said(one, "Sent to the family", { keep: true });
  await shot(one, "judge-held", false);
  await one.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  txs.vendorHeld = held.tx;
  check(
    "₦35,000 for the power vendor is over her limit and waits",
    /Tunde, Bisi, Kemi or Dayo/.test(held.text),
  );

  await become(one, "Tunde");
  await one.goto(pot1);
  await one.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
  const vendor = one
    .locator("article.bill")
    .filter({ hasText: "Estate power vendor" })
    .filter({ hasText: "Mama" });
  await vendor.waitFor({ timeout: 60_000 });
  await shot(one, "judge-tunde");
  await vendor.getByRole("button", { name: "Approve" }).click();
  txs.vendorPaid = (await said(one, "Approved and paid")).tx;
  check("Tunde approves it and it is paid", !!txs.vendorPaid, txs.vendorPaid);

  await one.goto(`${pot1}/rules`);
  const vote = one.locator("article.vote").filter({ hasText: "Mama" }).first();
  await vote.getByRole("button", { name: "Vote yes" }).waitFor({ timeout: 60_000 });
  await shot(one, "judge-rules");
  await vote.getByRole("button", { name: "Vote yes" }).click();
  txs.vote = (await said(one, "Agreed. The rule has changed.")).tx;
  check("his vote is the third yes, and the rule changes", !!txs.vote, txs.vote);

  await become(one, "Mama");
  await one.goto(`${pot1}/emergency`);
  await one.getByRole("button", { name: /^Ring Road Clinic/ }).click();
  await type(one, 27_000);
  await one.getByLabel("What happened").fill("Admission deposit");
  await one
    .getByTestId("emergency-answer")
    .getByText(/One yes from/)
    .waitFor({ timeout: 30_000 });
  await shot(one, "judge-emergency");
  await one.getByRole("button", { name: /^Ask the family for ₦/ }).click();
  txs.emergency = (await said(one, "It's on the family's screens")).tx;
  check("Mama raises an emergency of ₦27,000 for the clinic", !!txs.emergency, txs.emergency);

  await become(one, "Bisi");
  await one.goto(pot1);
  const urgent = one.locator("article.bill.urgent");
  await urgent.waitFor({ timeout: 60_000 });
  await shot(one, "judge-bisi");
  await urgent.getByRole("button", { name: "Approve" }).click();
  txs.emergencyPaid = (await said(one, "Approved and paid")).tx;
  check("one yes from Bisi pays it", !!txs.emergencyPaid, txs.emergencyPaid);

  await one.goto(`${pot1}/ledger`);
  for (const line of [
    /Mama paid Oja Pharmacy/,
    /Mama paid Estate power vendor/,
    /The family voted yes/,
    /Mama paid Ring Road Clinic/,
  ])
    await one.locator(".feed").getByText(line).first().waitFor({ timeout: 60_000 });
  const links = await one.locator('.feed a[href*="stellar.expert/explorer/testnet/tx/"]').count();
  check("the ledger has every step, each with its transaction", links >= 6, links);
  await one.getByTestId("guide").getByText("That's the whole of it.").waitFor({ timeout: 60_000 });
  check("the guided path has ticked all six steps", true);
  await shot(one, "judge-ledger");

  // The bank side of the clinic's payment, which is pretend and says so.
  const clinicBill = await one
    .evaluate(async () => {
      const id = location.pathname.split("/")[2];
      const bills = await (await fetch(`/api/pots/${id}/bills`)).json();
      return bills.findLast((b: { reason: number }) => b.reason === 6)?.id as string;
    })
    .then((id) => `${pot1}/bill/${id}`);
  await one.goto(clinicBill);
  const payout = one.getByTestId("payout");
  await payout.waitFor({ timeout: 60_000 });
  const said1 = (await payout.textContent()) ?? "";
  check(
    "the test bank shows the naira it would send on",
    /₦[\d,]+ sent on to First Bank ••7730.*no real naira/.test(said1),
    said1,
  );
  await shot(one, "judge-payout");
  return pot1;
}

async function byGuide(): Promise<string[]> {
  // ------------------------------- somebody else spends Mama's day in their family
  const other = await s.phone("Somebody else");
  const pot2 = await demoFamily(other, "Mama");
  await ready(other);
  await other.goto(`${pot2}/pay`);
  await other.getByRole("button", { name: /^Bodija market stall/ }).click();
  const fx = (await (await fetch(`${s.app}/api/fx`)).json()) as { NGN: { perUsd: number } };
  await type(other, Math.round(13.9 * fx.NGN.perUsd));
  await other.getByRole("button", { name: "Food" }).click();
  await other.getByRole("button", { name: /^Pay ₦/ }).click();
  await said(other, "Paid");
  await other.goto(pot2);
  await other
    .getByTestId("available")
    .filter({ hasText: /₦\d{1,3}$/ })
    .waitFor({ timeout: 60_000 });
  check("another visitor has used up Mama's day", true, await other.getByTestId("available").textContent());

  // ------------------------------- the second visitor, with the guide's own buttons
  const two = await s.phone("Chidi");
  const pot3 = await demoFamily(two, "Tunde");
  check("the visitor straight after them has a family of their own", pot3 !== pot2);
  const guide = two.getByTestId("guide");
  const press = [
    /^Pay ₦/,
    /^Ask the family for ₦/,
    "Approve",
    "Vote yes",
    /^Ask the family for ₦/,
    "Approve",
  ];
  const titles = [
    "Paid",
    "Sent to the family",
    "Approved and paid",
    "Agreed. The rule has changed.",
    "It's on the family's screens",
    "Approved and paid",
  ];
  for (const [i, title] of titles.entries()) {
    await guide.getByText(`Step ${i + 1} of 6.`).waitFor({ timeout: 60_000 });
    await guide.getByRole("button", { name: /^Do it as / }).click();
    if (i === 1) await shot(two, "judge-guide");
    await two.getByRole("main").getByRole("button", { name: press[i] }).first().click();
    await said(two, title);
    check(`the guide's step ${i + 1} works with one more press`, true);
  }
  await guide.getByText("That's the whole of it.").waitFor({ timeout: 60_000 });
  check("a second visitor finished the same path straight after", true);

  // ------------------------------------------------- a second phone, same family
  await guide.getByRole("button", { name: "Second phone" }).click();
  const link = (await two.getByTestId("link").textContent())?.trim() ?? "";
  await shot(two, "judge-second-phone", false);
  await two.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  const phone2 = await s.phone("the second phone");
  await phone2.goto(link);
  await phone2
    .getByRole("heading", { name: "You've joined the family. Who are you?" })
    .waitFor({ timeout: 60_000 });
  await phone2.getByRole("button", { name: /^Kemi/ }).click();
  await phone2.waitForURL(/\/pot\/C[A-Z2-7]{55}$/);
  check("the code opens the same family on a second phone", phone2.url() === pot3);

  // ------------------------------------------------- money in from a (test) bank
  await phone2.goto(`${pot3}/add`);
  await phone2.locator(".amount-input input").fill("10");
  await phone2.getByRole("button", { name: /^Get the bank details for / }).click();
  await phone2.getByTestId("bank-details").waitFor({ timeout: 30_000 });
  await shot(phone2, "judge-bank-details");
  await phone2.getByRole("button", { name: "Pretend my transfer has arrived" }).click();
  await phone2.getByTestId("bank-arrived").waitFor({ timeout: 180_000 });
  txs.bankPayIn =
    (await phone2.getByTestId("bank-arrived").getByRole("link").getAttribute("href"))?.split("/").pop() ?? "";
  await phone2.goto(`${pot3}/ledger`);
  await phone2
    .locator(".feed")
    .getByText("Kemi added money to their deposit address")
    .waitFor({ timeout: 60_000 });
  check("a bank transfer reached the pot as Kemi's own deposit", true, txs.bankPayIn);

  // ------------------------------------------------- a new payee, by bank account
  await become(phone2, "Mama");
  await phone2.goto(`${pot3}/pay`);
  await phone2.getByRole("button", { name: "Pay someone else" }).click();
  await phone2.getByLabel("Their name").fill("Ring Road Clinic");
  await phone2.getByLabel("Bank").selectOption("Opay");
  await phone2.getByLabel("Account number").fill("0123456789");
  await phone2.getByText(/Opay ••6789/).waitFor({ timeout: 30_000 });
  await type(phone2, 3000);
  await phone2
    .getByTestId("preview")
    .getByText(/hasn't trusted|new payee|New payee/)
    .waitFor({ timeout: 30_000 });
  await shot(phone2, "judge-new-payee");
  await phone2.getByRole("button", { name: /^Ask the family for ₦/ }).click();
  await said(phone2, "Sent to the family");
  await become(phone2, "Kemi");
  await phone2.goto(pot3);
  await phone2.getByTestId("lookalike").waitFor({ timeout: 60_000 });
  check(
    "a stranger's account under a trusted name is flagged to whoever approves",
    true,
    await phone2.getByTestId("lookalike").textContent(),
  );
  await shot(phone2, "judge-lookalike");
  return [pot2, pot3];
}

const [first, rest] = await Promise.all([byHand(), byGuide()]);
const pots = [first, ...rest].map((u) => u.split("/").pop());
check("three visitors, three families", new Set(pots).size === 3, pots);

// A network that blocks names it doesn't know must not stop anyone.
const known = [new URL(s.app).host, "soroban-testnet.stellar.org"];
check(
  "no phone needed any other address than the site's and Stellar's own RPC",
  [...s.talkedTo].every((h) => known.includes(h)),
  [...s.talkedTo],
);

// ------------------------------------------------- the server goes away
if (!s.hosted) {
  s.stopServer();
  const late = await s.phone("a visitor while the server is down");
  await late.goto(`${s.app}/demo`);
  await late.getByText("Can't reach the Carepot server").waitFor({ timeout: 60_000 });
  check(
    "with the server stopped, the demo says it can't be reached and offers to try again",
    await late.getByRole("button", { name: "Try again" }).isVisible(),
  );
  await shot(late, "judge-offline");
}

s.save("judge-e2e", { pots, txs });
await s.end();
