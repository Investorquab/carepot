// End-to-end test of demo mode on Stellar testnet: no wallet, no passkey. A
// visitor picks Mama from the demo family, pays the pharmacy within her limit,
// asks for a bigger bill, switches to Tunde with the demo banner and approves
// it. The server signs as the chosen member and Channels pays the fees.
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
  potWasmHashes: [wasmHash],
  allowedOrigins: [APP],
  demoFile: `${root}apps/api/data/demo-keys.json`,
  keeperMs: 0,
  pollMs: 2000,
});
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
const done = (title: string) =>
  page.getByRole("dialog").getByRole("heading", { name: title, exact: true }).waitFor({ timeout: 180_000 });
const close = () =>
  page
    .getByRole("dialog")
    .getByRole("button", { name: /Done|Close|OK/ })
    .first()
    .click();

await page.goto(`${APP}/demo`);
await page.getByRole("heading", { name: "Be one of the Adeyemis" }).waitFor({ timeout: 60_000 });
await page.screenshot({ path: `${SHOTS}/demo-picker.png`, fullPage: true });
await page.getByRole("button", { name: /^Mama/ }).click();
await page.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await page.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
check("demo banner shows", await page.getByText("Not real money.").isVisible());
const avail = (await page.getByTestId("available").textContent()) ?? "";
check("Mama sees what she can spend today", /^₦[\d,]+$/.test(avail), avail);
await page.screenshot({ path: `${SHOTS}/demo-mama-home.png`, fullPage: true });

const left = Number(avail.replace(/[₦,]/g, ""));
await page.getByRole("link", { name: "Pay someone" }).click();
await page.getByRole("button", { name: /Oja Pharmacy/ }).click();
check("no new-payee form in the demo", (await page.getByLabel("Their Stellar address").count()) === 0);
if (left >= 1500) {
  await page.locator(".amount-input input").fill("1500");
  await page.getByRole("button", { name: "Medicine" }).click();
  await page.getByLabel("Note (optional)").fill("Paracetamol");
  await page.getByRole("button", { name: /^Pay ₦1,500$/ }).click();
  await done("Paid");
  check("Mama paid ₦1,500 in the demo", true);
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
await page.getByRole("button", { name: "Approve" }).first().click();
await done("Approved and paid");
check("Tunde approved a held bill in the demo", true);
await page.screenshot({ path: `${SHOTS}/demo-tunde-approved.png` });
await close();

// Screens for the landing page: adding money and the shared ledger.
const potUrl = page.url().replace(/\/(pay|ledger|add).*$/, "");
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
