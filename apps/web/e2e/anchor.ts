// Money from a bank through Stellar's own test anchor (testanchor.stellar.org),
// which the Stellar Development Foundation runs and Carepot has no part in.
// Tunde signs in there with his passkey (SEP-45), fills in the anchor's own page
// (SEP-24), gets its USDC and puts it in the pot. Then a visitor does the same
// as Tunde in the demo, where the server signs for him (SEP-10).
//   pnpm --filter @carepot/web e2e:anchor

import { toUnits } from "@carepot/core";
import { Keypair } from "@stellar/stellar-sdk";
import type { Page } from "playwright-core";
import { stage } from "./stage.js";
import { makePot, parent, sibling } from "./testnet.js";

const s = await stage("anchor", { demo: true, demoReady: 1, demoPerDay: 1 });
const { app, check, said, shot } = s;
const txs: Record<string, string> = {};

/** Everything a sibling does there, from the pot's "Add money" page. Returns what arrived. */
async function throughTheAnchor(page: Page, who: string, signIn: string) {
  page.on("response", async (r) => {
    if (r.url().includes("testanchor.stellar.org") && r.status() >= 400)
      s.log(`(${who}) the anchor: ${r.status()} ${r.url()}`, (await r.text().catch(() => "")).slice(0, 600));
  });
  await page.getByRole("button", { name: "Stellar's test anchor" }).click();
  await page.getByRole("button", { name: signIn, exact: true }).click();
  const open = page.getByRole("link", { name: "Open the anchor's page" });
  await open.waitFor({ timeout: 60_000 });
  check(`${who} is signed in at Stellar's test anchor`, true);
  await shot(page, `anchor-${who}-signed-in`);
  const [form] = await Promise.all([page.context().waitForEvent("page"), open.click()]);
  // Its page empties the form once its own session has loaded.
  await form.waitForLoadState("networkidle");
  check(`${who} is on the anchor's own page`, new URL(form.url()).host.endsWith("testanchor.stellar.org"), {
    host: new URL(form.url()).host,
  });
  const fields = form.locator("input");
  await fields.first().waitFor({ timeout: 60_000 });
  for (const field of await fields.all()) {
    const name = ((await field.getAttribute("name")) ?? "").toLowerCase();
    await field.fill(name === "amount" ? "5" : name === "email" ? "tunde@example.com" : "Tunde");
  }
  await shot(form, `anchor-${who}-form`);
  await form.getByRole("button", { name: /submit/i }).click();
  await form.waitForTimeout(3000);
  await shot(form, `anchor-${who}-after`);
  await form.close();
  await page.bringToFront();
  const arrived = page.getByText(/USDC reached your Carepot account/);
  await arrived.waitFor({ timeout: 90_000 });
  const amount = /^([\d.]+) USDC/.exec((await arrived.textContent())?.trim() ?? "")?.[1] ?? "";
  const link = (await arrived.getByRole("link").getAttribute("href")) ?? "";
  txs[`${who}: the anchor pays`] = link.split("/").pop() ?? "";
  check(`the anchor's USDC reached ${who}'s account`, Number(amount) > 0, amount);
  await shot(page, `anchor-${who}-arrived`);
  await page.getByRole("button", { name: `Put ${amount} USDC in the pot` }).click();
  txs[`${who}: into the pot`] = (await said(page, "Added")).tx;
  await page.getByRole("button", { name: "Stellar's test anchor" }).waitFor();
  check(`${who}'s next transfer starts afresh`, await page.getByRole("button", { name: signIn }).isVisible());
  return amount;
}
type View = { totals: { balance: string }; members: { name: string; given: string }[] };
/** The server reads the ledger every two seconds, so what just happened shows a moment later. */
async function seen(id: string, there: (v: View) => boolean) {
  for (let i = 0; i < 20; i++) {
    if (there(await s.api<View>(`/pots/${id}`))) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

// --- Tunde, with a passkey, in a pot of his family's own
const tunde = await s.signUp("Tunde");
const others = [Keypair.random(), Keypair.random(), Keypair.random()].map((k) => k.publicKey());
const pot = await makePot({
  members: [
    sibling(tunde.addr, "Tunde", "London"),
    sibling(others[0] as string, "Bisi", "Houston"),
    sibling(others[1] as string, "Kemi", "Toronto"),
    parent(others[2] as string, "Mama", "Ibadan", { day: "20", month: "150" }),
  ],
  payees: [],
});
check("the server takes the pot", (await s.register(pot)).status === 201);
await tunde.page.goto(`${app}/pot/${pot.pot}/add`);
const amount = await throughTheAnchor(tunde.page, "Tunde", "Sign in there with my passkey");
const onChain = String((await pot.client.balance()).result);
check("all of it is in the pot", onChain === String(toUnits(amount)), onChain);
const counted = await seen(pot.pot, (v) => v.members.some((m) => m.name === "Tunde" && m.given === onChain));
check("the pot counts it as from Tunde", counted);

// --- A visitor in the demo, as Tunde
const visitor = await s.phone("visitor");
const home = await s.demoFamily(visitor, "Tunde");
const demoPot = home.split("/").pop() ?? "";
const before = await s.api<View>(`/pots/${demoPot}`);
await visitor.goto(`${home}/add`);
const demoAmount = await throughTheAnchor(visitor, "visitor", "Sign in there");
const grown = String(BigInt(before.totals.balance) + toUnits(demoAmount));
check("the demo family's pot grew by it", await seen(demoPot, (v) => v.totals.balance === grown), grown);

s.save("anchor-e2e", { pot: pot.pot, demoPot, amount, demoAmount, txs });
await s.end();
