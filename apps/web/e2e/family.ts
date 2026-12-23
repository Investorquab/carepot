// A family with passkeys, on Stellar testnet. Tunde in London, Kemi in Toronto
// and Mama in Ibadan each make an account in the app, on phones of their own.
// Tunde adds money, someone without the app sends to Kemi's deposit address,
// Mama pays the pharmacy and asks for a bigger bill, Kemi approves it, and
// everyone sees the same ledger. Network fees go through OpenZeppelin Channels.
//   pnpm --filter @carepot/web e2e:family
import { wAddress } from "@carepot/core";
import { server, USDC_SAC } from "../../api/src/chain.js";
import { channelsKey, stage } from "./stage.js";
import { account, call, carer, makePot, parent, sendTo, sibling, trusted } from "./testnet.js";

const s = await stage("family", { channelsKey: await channelsKey() });
const { app, check, said, shot, signUp } = s;

const [tunde, kemi, mama, bisi, exchange, dayo, pharmacy] = await Promise.all([
  signUp("Tunde"),
  signUp("Kemi"),
  signUp("Mama"),
  account({ usdc: "100" }), // Bisi has a plain Stellar wallet
  account({ usdc: "20" }), // any wallet or exchange, not a member of the family
  account(),
  account(),
]);
check(
  "three passkey accounts created through the app",
  [tunde, kemi, mama].every((p) => p.addr.startsWith("C")),
);
await shot(mama.page, "me-signed-in", false);

const [pot] = await Promise.all([
  makePot({
    members: [
      sibling(tunde.addr, "Tunde", "London", { share: 3 }),
      sibling(bisi.publicKey(), "Bisi", "Houston", { share: 3 }),
      sibling(kemi.addr, "Kemi", "Toronto", { share: 2 }),
      carer(dayo.publicKey(), "Dayo", "Lagos", { share: 1, day: "20", month: "100" }),
      parent(mama.addr, "Mama", "Ibadan", { day: "10", month: "60" }),
    ],
    payees: [trusted(pharmacy.publicKey(), "Oja Pharmacy")],
  }),
  sendTo(bisi, tunde.addr, "40"),
]);
s.log("pot", pot.pot);
check("the pot is registered with the server", (await s.register(pot)).status === 201);
const notAPot = await s.register({ pot: USDC_SAC, fromLedger: pot.fromLedger });
check("the server refuses a contract that isn't a pot", notAPot.status === 400, notAPot.status);
await call(pot.pot, bisi, "contribute", { from: bisi.publicKey(), amount: 200_000_000n });
const home = `${app}/pot/${pot.pot}`;
const txs: Record<string, string> = { pot: pot.hash };

// --- A plain transfer to Kemi's deposit address, from an account the family doesn't know
const kemiW = wAddress(pot.pot, 3);
txs.toKemiW = (await sendTo(exchange, kemiW, "15")).hash;
type View = { members: { name: string; given: string; wAddress: string }[] };
let view = await s.api<View>(`/pots/${pot.pot}`);
for (let i = 0; i < 30 && view.members[2]?.given === "0"; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  view = await s.api<View>(`/pots/${pot.pot}`);
}
check(
  "15 USDC sent to Kemi's W address counts as Kemi's, whoever sent it",
  view.members[2]?.given === "150000000" && view.members[2].wAddress === kemiW,
  { given: view.members[2]?.given, address: kemiW, tx: txs.toKemiW },
);

// --- Tunde adds money in pounds
const t = tunde.page;
await t.goto(home);
await t.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
await shot(t, "sibling-home-before");
await t.getByRole("link", { name: "Add money", exact: true }).click();
await t.getByText(/Your Carepot account holds £/).waitFor({ timeout: 60_000 });
await t.locator(".amount-input input").fill("10");
await t.getByText(/The pot gets \$/).waitFor();
await shot(t, "contribute");
await t.getByRole("button", { name: "Add with my passkey" }).click();
txs.tundeAdds = (await said(t, "Added")).tx;
check("Tunde added £10 with his passkey", !!txs.tundeAdds, txs.tundeAdds);

// --- Mama pays the pharmacy, then asks for more than her limit
const m = mama.page;
await m.goto(home);
await m.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await m.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
const avail = await m.getByTestId("available").textContent();
check("Mama sees what she can spend today in naira", /^₦[\d,]+$/.test(avail ?? ""), avail);
await shot(m, "parent-home");
await m.getByRole("link", { name: "Pay someone" }).click();
await m.getByRole("button", { name: /^Oja Pharmacy/ }).click();
await m.locator(".amount-input input").fill("5000");
await m.getByLabel("Note (optional)").fill("blood pressure drugs");
await m.getByTestId("preview").getByText("This goes through at once.").waitFor({ timeout: 30_000 });
await shot(m, "parent-pay");
await m.getByRole("button", { name: "Pay ₦5,000", exact: true }).click();
txs.mamaPays = (await said(m, "Paid")).tx;
check("Mama paid ₦5,000 within her limit", !!txs.mamaPays, txs.mamaPays);

await m.goto(`${home}/pay?to=${pharmacy.publicKey()}`);
await m.locator(".amount-input input").fill("30000");
await m.getByRole("button", { name: "Hospital" }).click();
await m.getByLabel("Note (optional)").fill("clinic visit and tests");
await m.getByRole("button", { name: "Ask the family for ₦30,000", exact: true }).click();
txs.mamaAsks = (await said(m, "Sent to the family")).tx;
check("Mama's ₦30,000 bill was held for the family", !!txs.mamaAsks, txs.mamaAsks);

// --- Kemi approves from Toronto
const k = kemi.page;
await k.goto(home);
await k.getByText("A bill is waiting for the family").waitFor({ timeout: 60_000 });
await shot(k, "sibling-held-bill");
await k.getByRole("button", { name: "Approve" }).click();
txs.kemiApproves = (await said(k, "Approved and paid")).tx;
check("Kemi approved and the bill paid", !!txs.kemiApproves, txs.kemiApproves);

// --- Everyone sees the same ledger
await t.goto(`${home}/ledger`);
await t.locator(".ledger-list .feed").getByText("Kemi approved").waitFor({ timeout: 60_000 });
const rows = await t.locator(".ledger-list .feed li").count();
check("the ledger shows 3 deposits, 2 payments, the hold and the approval", rows === 7, rows);
await shot(t, "ledger");
await t.goto(home);
await t.getByText("What happened").waitFor();
await shot(t, "sibling-home-after");

const mamaAccount = await server.getAccount(mama.addr).then(
  () => "has a classic account",
  () => "no classic account",
);
check("Mama's account is a contract: she has no classic account and holds no XLM", /^no/.test(mamaAccount));
const raw = await fetch(`${app}/api/relay`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ xdr: "AAAA" }),
});
check("the forwarder refuses to pay for a ready-made transaction", raw.status === 400, raw.status);
const proof = await s.api<{ sponsored: number }>("/proof");
check("the server paid the fees of every passkey call", proof.sponsored >= 7, proof);
s.save("family-e2e", { pot: pot.pot, txs, mamaAccount, api: await s.api(`/pots/${pot.pot}`), proof });
await s.end();
