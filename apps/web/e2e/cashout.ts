// Cashing out to naira (SEP-24, test anchor), on Stellar testnet. Mama asks to
// cash out $10: the app finds the anchor through stellar.toml, the anchor's own
// page takes her bank details, and she sends the money from the pot. The anchor
// itself isn't a trusted payee, so the payment waits for a yes; Tunde approves,
// and the anchor marks the (pretend) naira payout done.
//   pnpm --filter @carepot/web e2e:cashout
import { stage } from "./stage.js";

const s = await stage("cashout", { demo: true, demoReady: 1 });
const { app, become, check, said, shot } = s;
const page = await s.phone("Mama");
const home = await s.demoFamily(page, "Mama");

await page.goto(home);
await page.getByRole("link", { name: "Cash out to my bank (naira)" }).click();
await page.getByTestId("mock-note").waitFor();
await page.locator(".amount-input input").fill("10");

// The anchor's own page opens in a new window.
const [anchor] = await Promise.all([
  page.context().waitForEvent("page"),
  page.getByRole("button", { name: "Continue to the anchor" }).click(),
]);
await anchor.getByRole("heading", { name: "Cash out to naira" }).waitFor({ timeout: 30_000 });
check("the anchor's page is on the app's own address", anchor.url().startsWith(`${app}/api/`), anchor.url());
const quote = (await anchor.locator(".quote").textContent()) ?? "";
check("the anchor quotes naira after its fee", /Arrives: ₦[\d,]+/.test(quote), quote);
await anchor.getByLabel("Bank").selectOption("GTBank");
await anchor.getByLabel("Account number (10 digits)").fill("0123456789");
await anchor.getByLabel("Name on the account").fill("Test Account");
await shot(anchor, "cashout-anchor-page");
await anchor.getByRole("button", { name: "Continue" }).click();
await anchor.waitForEvent("close", { timeout: 10_000 }).catch(() => anchor.close());

const pay = page.getByRole("button", { name: "Send $10.00 from the pot", exact: true });
await pay.waitFor({ timeout: 30_000 });
const summary = (await page.getByTestId("cashout-status").textContent()) ?? "";
check(
  "back in Carepot, the bank account shows only its last digits",
  /GTBank ••••6789/.test(summary),
  summary,
);
await shot(page, "cashout-ready");
await pay.click();
const asked = await said(page, "Sent to the family");
check("the anchor is new to the family, so the cash-out waits for a yes", !!asked.tx, asked.tx);

await become(page, "Tunde");
await page.goto(home);
const card = page.locator(".bill.held", { hasText: "Naira cash-out" }).first();
await card.waitFor({ timeout: 60_000 });
await card.getByRole("button", { name: "Approve" }).click();
const paid = await said(page, "Approved and paid");
check("Tunde approved the cash-out", !!paid.tx, paid.tx);

// Mama sees the payout once the anchor sees the payment.
await become(page, "Mama");
await page.goto(`${home}/cashout`);
await page.getByRole("heading", { name: /paid out$/ }).waitFor({ timeout: 90_000 });
const end = (await page.getByTestId("cashout-status").textContent()) ?? "";
check(
  "the anchor marked the (pretend) payout done",
  /MOCK-[0-9A-F]{8}/.test(end) && /No real naira/.test(end),
  end,
);
await shot(page, "cashout-done");

s.save("cashout-e2e", { pot: home.split("/").pop(), txs: { asked: asked.tx, paid: paid.tx } });
await s.end();
