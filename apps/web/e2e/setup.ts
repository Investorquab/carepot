// A family sets up its own pot in the app, on Stellar testnet. Tunde starts it
// and shares the invite link; Kemi and Mama join with it; Tunde sets the rules
// (Mama's limits, a trusted clinic paid at its bank with a limit of its own, a
// ten-minute emergency wait); all three agree on their own phones; Tunde makes
// the pot. The siblings get test money and fill it. Mama pays the clinic beyond
// her own daily limit, then raises an emergency nobody answers; after the wait
// Kemi sends it. This one takes over ten minutes, because that wait is real.
//   pnpm --filter @carepot/web e2e:setup
import type { Page } from "playwright-core";
import { potClient } from "../../api/src/pots.js";
import { readReleases } from "../../api/src/releases.js";
import { channelsKey, stage } from "./stage.js";

const WAIT_S = 600;
const s = await stage("setup", { channelsKey: await channelsKey() });
const { app, check, said, shot, signUp } = s;
const txs: Record<string, string> = {};

const [tunde, kemi, mama] = await Promise.all([signUp("Tunde"), signUp("Kemi"), signUp("Mama")]);
check(
  "three passkey accounts",
  [tunde, kemi, mama].every((p) => p.addr.startsWith("C")),
);

// --- Tunde starts the pot and shares the link
const t = tunde.page;
await t.goto(`${app}/start`);
await t.getByLabel("Name of the pot").fill("Okafor family");
await t.getByLabel("Your first name").fill("Tunde");
await t.getByRole("button", { name: "Start and get the invite link" }).click();
const link = (await t.getByTestId("invite-link").textContent({ timeout: 30_000 }))?.trim() ?? "";
check("Tunde got an invite link, with the invite in the #fragment", /\/draft\/[\w-]+#[\w-]+$/.test(link));
await shot(t, "setup-invite");

async function join(p: Page, name: string, role: string) {
  await p.goto(link);
  await p.getByRole("heading", { name: "Join Okafor family" }).waitFor({ timeout: 30_000 });
  await p.getByLabel("Your first name").fill(name);
  await p.getByRole("button", { name: role }).click();
  await p.getByRole("button", { name: "Join", exact: true }).click();
  await p.getByTestId("draft-members").getByText(name).waitFor({ timeout: 30_000 });
}
await join(kemi.page, "Kemi", "Brother or sister");
await join(mama.page, "Mama", "Parent");
check("Kemi and Mama joined from the link", true);

// --- Tunde sets the rules
await t.reload();
await t.getByTestId("draft-members").getByText("Mama").waitFor({ timeout: 30_000 });
const editor = t.locator("form", { has: t.getByRole("heading", { name: "Set the rules" }) });
const mamaBox = editor.locator("fieldset", { hasText: "Mama" }).first();
await mamaBox.getByLabel(/Per day/).fill("40");
await mamaBox.getByLabel(/Per month/).fill("250");
await editor.getByLabel("Emergency reserve ($)").fill("30");
await editor.getByRole("button", { name: "10 minutes (to test)" }).click();
await editor.getByRole("button", { name: "Add a trusted payee" }).click();
await editor.getByLabel("Their name").fill("Ring Road Clinic");
await editor.getByRole("combobox", { name: /^Bank/ }).selectOption("First Bank");
await editor.getByLabel("Account number").fill("0123457730");
await editor.getByText("First Bank ••7730").waitFor({ timeout: 30_000 });
await editor.getByRole("button", { name: "Add Ring Road Clinic" }).click();
await editor.getByLabel(/Their own monthly limit/).fill("150");
await shot(t, "setup-editor");
await editor.getByRole("button", { name: "Save the rules" }).click();
await editor.getByText(/^Saved\./).waitFor({ timeout: 30_000 });
const rules = (await t.getByTestId("draft-rules").textContent()) ?? "";
check(
  "the rules read in plain words",
  rules.includes("Mama can pay up to $40 a day and $250 a month") &&
    rules.includes("Ring Road Clinic (First Bank ••7730) is trusted up to $150 a month") &&
    rules.includes("within 10 minutes"),
  rules,
);
await shot(t, "setup-rules");

// --- Everyone agrees on their own phone
await Promise.all(
  [tunde, kemi, mama].map(async ({ page }, i) => {
    await page.goto(link);
    await page.reload();
    await page.getByRole("button", { name: "I agree to these rules" }).click();
    await page.getByText("You agreed.").waitFor({ timeout: 30_000 });
    check(`${["Tunde", "Kemi", "Mama"][i]} agreed on their own phone`, true);
  }),
);
await shot(mama.page, "setup-agreed");

// --- Tunde makes the pot
await t.goto(link);
await t.reload();
await t.locator("button.clay.big:enabled", { hasText: "Make our pot" }).click({ timeout: 30_000 });
const open = t.getByRole("link", { name: "Open Okafor family" });
await open.waitFor({ timeout: 180_000 });
const pot = ((await open.getAttribute("href")) ?? "").replace("/pot/", "");
const home = `${app}/pot/${pot}`;
s.log("pot", pot);
await shot(t, "setup-created");

const chain = potClient(pot);
const info = (await chain.info()).result;
const clinic = info.payees[0]?.addr ?? "";
check(
  "the pot on chain has exactly the agreed people and rules",
  info.members.map((x) => x.name).join() === "Tunde,Kemi,Mama" &&
    info.config.emergency_wait === BigInt(WAIT_S) &&
    info.config.reserve === 300_000_000n &&
    info.payees[0]?.limit === 1_500_000_000n &&
    info.members[2]?.day_limit === 400_000_000n,
);
check(
  "the clinic is paid at an address of its own, not the anchor's",
  /^M[A-Z2-7]{68}$/.test(clinic),
  clinic,
);
const newest = readReleases().pot[0]?.wasm;
const { wasmHash } = await s.api<{ wasmHash: string }>(`/pots/${pot}/code`);
check("the pot runs the newest release", wasmHash === newest, wasmHash);

// --- Test money in, then into the pot
await Promise.all(
  [tunde.page, kemi.page].map(async (p) => {
    await p.goto(link);
    await p.reload();
    await p.getByRole("button", { name: "Get test money" }).click();
    await p.getByText("$50 in test money is on your account.").waitFor({ timeout: 300_000 });
    await p.goto(`${home}/add`);
    await p.getByText(/Your Carepot account holds \$/).waitFor({ timeout: 60_000 });
    await p.locator(".amount-input input").fill("46");
    await p.getByRole("button", { name: "Add with my passkey" }).click();
    await said(p, "Added");
  }),
);
check("both siblings got test money in the app and filled the pot", true);

// --- Mama pays the clinic beyond her own $40 day limit
const m = mama.page;
await m.goto(`${home}/pay`);
await m.getByRole("button", { name: /^Ring Road Clinic/ }).click({ timeout: 60_000 });
await m.locator(".amount-input input").fill("60");
await m.getByRole("button", { name: "Hospital" }).click();
await m.getByRole("button", { name: /^Pay \$60(\.00)?$/ }).click();
txs.clinicPaid = (await said(m, "Paid")).tx;
check("Mama paid the clinic $60 at once, over her own $40 a day", !!txs.clinicPaid, txs.clinicPaid);
const left = (await chain.payee_left({ payee: clinic })).result;
check("the clinic has $90 of its own limit left this month", left === 900_000_000n, String(left));

// --- An emergency nobody answers
await m.goto(`${home}/emergency`);
await m.getByRole("button", { name: /^Ring Road Clinic/ }).click();
await m.locator(".amount-input input").fill("25");
await m.getByLabel("What happened").fill("Admission deposit");
await m
  .getByTestId("emergency-answer")
  .getByText(/within 10 minutes, anyone in the family can send it/)
  .waitFor({ timeout: 30_000 });
await m.getByRole("button", { name: /^Ask the family for \$25/ }).click();
txs.emergency = (await said(m, "It's on the family's screens")).tx;
const raisedAt = Date.now();
const k = kemi.page;
await k.goto(home);
const notice = (await k.getByTestId("self-pays").textContent({ timeout: 60_000 })) ?? "";
check("Kemi sees until when anyone can still say no", /no/i.test(notice), notice);
await shot(k, "setup-emergency-waiting");

// The contract itself refuses: a release before the wait, by a member and by an outsider.
const bills = await s.api<{ id: string }[]>(`/pots/${pot}/bills`);
const bill_id = bills.reduce((n, b) => (BigInt(b.id) > n ? BigInt(b.id) : n), 0n);
const refusal = async (by: string) => {
  const { simulation } = await chain.release({ by, bill_id });
  return simulation && "error" in simulation ? /#\d+/.exec(simulation.error)?.[0] : "allowed";
};
const outsider = s.server.keys.taxi.publicKey();
const early = [await refusal(mama.addr), await refusal(outsider)];
check(
  "nobody can send it before the wait (#42), and an outsider never can (#20)",
  early.join() === "#42,#20",
  early,
);

s.log(`waiting out the family's ${WAIT_S / 60} minutes…`);
await new Promise((r) => setTimeout(r, Math.max(0, raisedAt + (WAIT_S + 20) * 1000 - Date.now())));
await k.reload();
await k.getByRole("button", { name: "Send it now" }).click({ timeout: 60_000 });
txs.released = (await said(k, "Paid")).tx;
check("after the wait, Kemi sent the unanswered emergency from the reserve", !!txs.released, txs.released);
await shot(k, "setup-emergency-released");
const balance = (await chain.balance()).result;
check("the pot holds $7", balance === 70_000_000n, String(balance));

s.save("setup-e2e", { pot, wasmHash, txs });
await s.end();
