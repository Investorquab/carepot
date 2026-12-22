// End-to-end test of demo mode on Stellar testnet: no wallet, no passkey. A
// visitor picks Mama from the demo family, pays the pharmacy within her limit,
// asks for a bigger bill, switches to Tunde with the demo banner and approves
// it. Kemi's vote passes a rule change and she proposes another; Dayo logs
// care and raises an emergency that Tunde's one yes pays. The server signs as
// the chosen member and Channels pays the fees.
// Needs apps/api/data/demo-keys.json (pnpm --filter @carepot/api seed:demo).
// Screenshots go to private/evidence/screens/demo-*.png.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { readConfig, start } from "../../api/src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = `${root}private/evidence/screens`;
const API_PORT = 5195;
const WEB_PORT = 5196;
const APP = `http://localhost:${WEB_PORT}`;
mkdirSync(SHOTS, { recursive: true });
const log = (...a: unknown[]) => console.log("[demo-e2e]", ...a);
const failures: string[] = [];
const check = (what: string, ok: boolean, got?: unknown) => {
  log(`${ok ? "ok  " : "FAIL"} ${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) failures.push(what);
};

const gen = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
  string,
  string
>;
const channelsKey = gen.apiKey ?? gen.api_key ?? gen.key ?? gen.token;
if (!channelsKey) throw new Error("no Channels key");
const wasmHash = createHash("sha256")
  .update(readFileSync(`${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`))
  .digest("hex");
const api = await start({
  ...readConfig({}),
  port: API_PORT,
  dbPath: ":memory:",
  channelsKey,
  // The local build, and the release the demo pot may have been seeded from (POT_WASM_HASHES).
  potWasmHashes: [wasmHash, ...readConfig().potWasmHashes],
  allowedOrigins: [APP],
  demoFile: `${root}apps/api/data/demo-keys.json`,
  keeperMs: 0,
  pollMs: 2000,
});
// One keeper round, as the server runs every ten minutes: refills the demo
// siblings' test USDC and tops the pot up, so repeated runs have money to move.
await api.keeper();
process.env.VITE_API_URL = `http://localhost:${API_PORT}`;
await build({ root: web, logLevel: "warn", build: { outDir: "dist-e2e", emptyOutDir: true } });
const site = await preview({
  root: web,
  build: { outDir: "dist-e2e" },
  preview: { port: WEB_PORT, strictPort: true },
});

const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on("pageerror", (e: Error) => log("pageerror", e.message));
page.on("response", async (r: { url(): string; status(): number; text(): Promise<string> }) => {
  if (r.url().includes("/demo/act") && r.status() >= 400) log("demo/act", r.status(), await r.text());
});
const done = async (title: string) => {
  try {
    await page
      .getByRole("dialog")
      .getByRole("heading", { name: title, exact: true })
      .waitFor({ timeout: 180_000 });
  } catch (e) {
    log(
      "dialog said:",
      await page
        .getByRole("dialog")
        .textContent()
        .catch(() => "(no dialog)"),
    );
    throw e;
  }
};
const close = () =>
  page
    .getByRole("dialog")
    .getByRole("button", { name: /Done|Close|OK/ })
    .first()
    .click();

await page.goto(`${APP}/demo`);
await page.getByRole("heading", { name: "Be one of the Adeyemis" }).waitFor({ timeout: 60_000 });
await page.screenshot({ path: `${SHOTS}/demo-picker.png`, fullPage: true });
const demoPot = (await (await fetch(`http://localhost:${API_PORT}/demo`)).json()).pot as string;

// Tunde and Bisi top the pot up first, so the run below has room above the reserve.
await page.getByRole("button", { name: /^Tunde/ }).click();
await page.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
for (const who of ["Tunde (sibling)", "Bisi (sibling)"]) {
  await page.getByLabel("You are").selectOption({ label: who });
  await page.goto(`${APP}/pot/${demoPot}/add`);
  await page.locator(".amount-input input").fill("15");
  await page.getByRole("button", { name: "Add to the pot" }).click();
  await done("Added");
  check(`${who} added money in the demo`, true);
  await close();
}
await page.getByLabel("You are").selectOption({ label: "Mama (parent)" });
await page.goto(`${APP}/pot/${demoPot}`);
await page.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await page.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
check("demo banner shows", await page.getByText("Not real money.").isVisible());
const avail = (await page.getByTestId("available").textContent()) ?? "";
check("Mama sees what she can spend today", /^₦[\d,]+$/.test(avail), avail);
await page.screenshot({ path: `${SHOTS}/demo-mama-home.png`, fullPage: true });

// Mama's screen in Yoruba and with bigger text, then back to English.
await page.getByLabel("Language").selectOption({ label: "Yorùbá" });
await page.getByText("Iye tí ẹ lè ná lónìí").waitFor();
await page.getByRole("button", { name: "Ọ̀rọ̀ ńlá" }).click();
check(
  "Mama's screen switches to Yoruba with bigger text",
  (await page.locator("html.big-text").count()) === 1,
);
await page.screenshot({ path: `${SHOTS}/demo-mama-yoruba-big.png`, fullPage: true });
await page.getByLabel("Èdè").selectOption({ label: "Pidgin" });
await page.getByText("Wetin you fit spend today").waitFor();
await page.screenshot({ path: `${SHOTS}/demo-mama-pidgin.png` });
await page.getByRole("button", { name: "Make writing big" }).click();
await page.getByLabel("Language").selectOption({ label: "English" });
await page.getByText("Hello Mama. You can spend today:").waitFor();

const left = Number(avail.replace(/[₦,]/g, ""));
await page.getByRole("link", { name: "Pay someone" }).click();
await page.getByRole("button", { name: /Oja Pharmacy/ }).click();
check("no new-payee form in the demo", (await page.getByLabel("Their Stellar address").count()) === 0);
if (left >= 1500) {
  await page.locator(".amount-input input").fill("1500");
  await page.getByRole("button", { name: "Medicine" }).click();
  await page.getByLabel("Note (optional)").fill("Paracetamol");
  await page.getByRole("button", { name: /^Pay ₦1,500$/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: /^(Paid|Sent to the family)$/ })
    .waitFor({ timeout: 180_000 });
  check("Mama's ₦1,500 payment went through the contract", true);
  await page.screenshot({ path: `${SHOTS}/demo-mama-paid.png` });
  await close();
  await page.goto(`${APP}/pot/${(await (await fetch(`http://localhost:${API_PORT}/demo`)).json()).pot}/pay`);
  await page.getByRole("button", { name: /Oja Pharmacy/ }).click();
} else {
  log(`Mama has only ₦${left} left today; skipping the small payment`);
}
await page.locator(".amount-input input").fill("30000");
await page.getByRole("button", { name: "Hospital" }).click();
await page.getByLabel("Note (optional)").fill("Blood test at the lab");
// A made-up lab invoice as the receipt photo.
const shot = await ctx.newPage();
await shot.setViewportSize({ width: 420, height: 300 });
await shot.setContent(
  `<body style="margin:0;font:16px monospace;padding:24px;background:#fffdf7">RING ROAD LAB<br>Full blood count<br>TOTAL N30,000<br><br><b style="color:#a33">DEMO RECEIPT, MADE UP</b></body>`,
);
const invoice = await shot.screenshot({ type: "jpeg", quality: 80 });
await shot.close();
await page
  .locator('input[type="file"]')
  .setInputFiles({ name: "lab.jpg", mimeType: "image/jpeg", buffer: invoice });
await page.locator(".receipt-preview img").waitFor();
await page.getByRole("button", { name: /^Pay ₦30,000$/ }).click();
await done("Sent to the family");
check("Mama's ₦30,000 bill was held for the family", true);
await page.screenshot({ path: `${SHOTS}/demo-mama-held.png` });
await close();

// Switch to Tunde with the banner.
await page.getByLabel("You are").selectOption({ label: "Tunde (sibling)" });
await page.goto(page.url().replace(/\/pay.*$/, ""));
await page.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
await page
  .getByText(/A bill is waiting for the family|bills are waiting/)
  .first()
  .waitFor({ timeout: 60_000 });
await page.screenshot({ path: `${SHOTS}/demo-tunde-home.png`, fullPage: true });
const labBill = page.locator("article.bill").filter({ hasText: "Blood test at the lab" }).last();
await labBill.getByRole("button", { name: "See the receipt" }).click();
await labBill.getByText("Checked: this photo matches").waitFor({ timeout: 30_000 });
await page.waitForFunction(
  () =>
    [...document.querySelectorAll<HTMLImageElement>(".receipt img")].some(
      (i) => i.complete && i.naturalWidth > 0,
    ),
  undefined,
  { timeout: 30_000 },
);
check("the receipt photo matches the hash recorded on Stellar", true);
await labBill.screenshot({ path: `${SHOTS}/demo-receipt.png` });
await labBill.getByRole("button", { name: "Approve" }).click();
await done("Approved and paid");
check("Tunde approved a held bill in the demo", true);
await page.screenshot({ path: `${SHOTS}/demo-tunde-approved.png` });
await close();

const potUrl = page.url().replace(/\/(pay|ledger|add).*$/, "");

// Family votes: Tunde's proposal to change Mama's limits is open with two yes votes.
// Kemi's yes makes three of four, and the pot changes the rule itself.
await page.getByLabel("You are").selectOption({ label: "Kemi (sibling)" });
await page.goto(`${potUrl}/rules`);
await page.getByRole("heading", { name: "Family rules" }).waitFor({ timeout: 60_000 });
await page
  .getByText(/Set Mama's limits/)
  .first()
  .waitFor({ timeout: 60_000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${SHOTS}/demo-rules-vote.png`, fullPage: true });
if (await page.getByRole("button", { name: "Vote yes" }).count()) {
  await page.getByRole("button", { name: "Vote yes" }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: /Agreed. The rule has changed.|Vote counted/ })
    .waitFor({ timeout: 180_000 });
  check("Kemi's vote was counted on chain", true);
  await close();
} else {
  log("Kemi has no open vote left (an earlier run already voted)");
}

// Kemi asks the family to raise the reserve, unless that vote is already open.
const reserveOpen = await page
  .locator(".vote.held")
  .getByText(/in the pot for emergencies/)
  .count();
if (reserveOpen) log("a reserve vote is already open; not opening another");
else {
  await page.getByRole("button", { name: "Change the reserve" }).click();
  await page.getByLabel(/Keep this much for emergencies/).fill("40");
  await page.getByRole("button", { name: "Ask the family", exact: true }).click();
  await done("The family has been asked");
  check("Kemi proposed a new reserve", true);
  await close();
}
await page.screenshot({ path: `${SHOTS}/demo-rules.png`, fullPage: true });

// Dayo, the carer, logs care and raises an emergency. The demo allows six
// actions a minute from one visitor, so wait for the window to reset.
await page.waitForTimeout(61_000);
await page.getByLabel("You are").selectOption({ label: "Dayo (carer)" });
await page.goto(`${potUrl}/care`);
await page.getByRole("heading", { name: "Log what you did" }).waitFor({ timeout: 60_000 });
await page.getByRole("button", { name: "Errand" }).click();
await page.getByLabel("Note (optional)").fill("Bought her pills and topped up the meter");
await page.getByRole("button", { name: /^Log 1 h$/ }).click();
await done("Logged");
check("Dayo logged an errand", true);
await close();
await page.screenshot({ path: `${SHOTS}/demo-care.png`, fullPage: true });

await page.goto(`${potUrl}/emergency`);
await page.getByRole("heading", { name: "Emergency" }).waitFor({ timeout: 60_000 });
await page.getByRole("button", { name: /Ring Road Clinic/ }).click();
await page.locator(".amount-input input").fill("8000");
await page.getByLabel("What happened").fill("Fell at home, X-ray and dressing");
await page.getByRole("button", { name: /^Ask the family for/ }).click();
await done("Everyone has been told");
check("Dayo raised an emergency", true);
await close();

// One yes from Tunde pays it.
await page.getByLabel("You are").selectOption({ label: "Tunde (sibling)" });
await page.goto(potUrl);
await page.locator(".bill.urgent").first().waitFor({ timeout: 60_000 });
await page.screenshot({ path: `${SHOTS}/demo-emergency.png`, fullPage: true });
await page.locator(".bill.urgent").first().getByRole("button", { name: "Approve" }).click();
await done("Approved and paid");
check("one approval paid the emergency", true);
await close();

// The family's year, and the WhatsApp share links.
await page.goto(potUrl);
const wa = await page.getByRole("link", { name: "Share this month" }).getAttribute("href");
check(
  "this month's summary opens WhatsApp with the text filled in",
  !!wa?.startsWith("https://wa.me/?text="),
  wa?.slice(0, 60),
);
await page.goto(`${potUrl}/year/2026`);
await page.getByRole("heading", { name: "Mama's 2026" }).waitFor({ timeout: 60_000 });
await page.waitForTimeout(1000);
check(
  "the year in review shows what was sent home",
  /\d/.test((await page.locator(".stat b").first().textContent()) ?? ""),
);
await page.screenshot({ path: `${SHOTS}/demo-year.png`, fullPage: true });

// Screens for the landing page: adding money and the shared ledger.
await page.goto(`${potUrl}/add`);
await page.locator(".amount-input input").fill("20");
await page.getByText(/The pot gets \$/).waitFor({ timeout: 60_000 });
await page.screenshot({ path: `${SHOTS}/demo-tunde-add.png`, fullPage: true });
await page.goto(`${potUrl}/ledger`);
await page.locator(".ledger-list .feed li").first().waitFor({ timeout: 60_000 });
await page.waitForTimeout(1500);
const unnamed = await page
  .locator(".ledger-list .feed")
  .getByText(/G[A-Z2-7]{3}…/)
  .count();
check("the ledger names every demo payee", unnamed === 0, unnamed);
await page.screenshot({ path: `${SHOTS}/demo-ledger.png`, fullPage: true });

// The landing page, on a phone and on a laptop.
await page.goto(`${APP}/`);
await page.getByRole("heading", { name: /One pot for Mama/ }).waitFor();
await page.locator(".proof-items b").first().filter({ hasText: /\d/ }).waitFor({ timeout: 30_000 });
await page.screenshot({ path: `${SHOTS}/landing-phone.png`, fullPage: true });
const wide = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const desk = await wide.newPage();
await desk.goto(`${APP}/`);
await desk.locator(".proof-items b").first().filter({ hasText: /\d/ }).waitFor({ timeout: 30_000 });
await desk.waitForTimeout(9000);
await desk.screenshot({ path: `${SHOTS}/landing-desktop.png`, fullPage: true });
check("landing shows live proof counts", true);

const proof = await (await fetch(`http://localhost:${API_PORT}/proof`)).json();
writeFileSync(
  `${root}private/evidence/web-demo-e2e.json`,
  `${JSON.stringify({ at: new Date().toISOString(), proof, failures }, null, 2)}\n`,
);
log("proof", JSON.stringify(proof));
await browser.close();
await new Promise<void>((r) => site.httpServer.close(() => r()));
api.stop();
log(failures.length ? `${failures.length} check(s) failed` : "all checks passed");
process.exit(failures.length ? 1 : 0);
