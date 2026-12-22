// End-to-end test of the naira cash-out (SEP-24, mock anchor) in demo mode, on
// Stellar testnet. Mama asks to cash out $10: the app finds the anchor through
// stellar.toml, the anchor's own page takes her bank details, and she sends the
// money from the pot. The anchor is new to the family, so the payment waits for
// a yes; Tunde approves, and the anchor marks the (pretend) naira payout done.
// Needs apps/api/data/demo-keys.json. Screenshots: private/evidence/screens/cashout-*.png.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { readConfig, start } from "../../api/src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = `${root}private/evidence/screens`;
const API_PORT = 5198;
const WEB_PORT = 5199;
const APP = `http://localhost:${WEB_PORT}`;
mkdirSync(SHOTS, { recursive: true });
const log = (...a: unknown[]) => console.log("[cashout-e2e]", ...a);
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
  dbPath: `${root}private/tmp-cashout/carepot.sqlite`,
  channelsKey,
  // The local build, and release v0.2.0, which the demo pot was seeded from.
  potWasmHashes: [
    wasmHash,
    "0bad37db7cd79bc701712b73872b56dbb42a07b9bf7ace468f7c49129519862f",
    ...readConfig().potWasmHashes,
  ],
  allowedOrigins: [APP],
  demoFile: `${root}apps/api/data/demo-keys.json`,
  keeperMs: 0,
  pollMs: 2000,
});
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
const demoPot = (await (await fetch(`http://localhost:${API_PORT}/demo`)).json()).pot as string;

await page.goto(`${APP}/demo`);
await page.getByRole("button", { name: /^Tunde/ }).click();
await page.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
await page.getByLabel("You are").selectOption({ label: "Mama (parent)" });
await page.goto(`${APP}/pot/${demoPot}`);
await page.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await page.getByRole("link", { name: "Cash out to my bank (naira)" }).click();
await page.getByTestId("mock-note").waitFor();
await page.locator(".amount-input input").fill("10");

// The anchor's own page opens in a new window.
const [anchor] = await Promise.all([
  ctx.waitForEvent("page"),
  page.getByRole("button", { name: "Continue to the anchor" }).click(),
]);
await anchor.getByRole("heading", { name: "Cash out to naira" }).waitFor({ timeout: 30_000 });
const quoteText = (await anchor.locator(".quote").textContent()) ?? "";
check("the anchor quotes naira after its fee", /Arrives: ₦[\d,]+/.test(quoteText), quoteText);
await anchor.getByLabel("Bank").selectOption("GTBank");
await anchor.getByLabel("Account number (10 digits)").fill("0123456789");
await anchor.getByLabel("Name on the account").fill("Test Account");
await anchor.screenshot({ path: `${SHOTS}/cashout-anchor-page.png`, fullPage: true });
await anchor.getByRole("button", { name: "Continue" }).click();
await anchor.waitForEvent("close", { timeout: 10_000 }).catch(() => anchor.close());

await page.getByRole("button", { name: /^Send \$10\.00 from the pot$/ }).waitFor({ timeout: 30_000 });
const summary = (await page.getByTestId("cashout-status").textContent()) ?? "";
check(
  "back in Carepot, the cash-out shows the bank (masked) and the reference",
  /GTBank ••••6789/.test(summary),
  summary,
);
await page.screenshot({ path: `${SHOTS}/cashout-ready.png`, fullPage: true });
await page.getByRole("button", { name: /^Send \$10\.00 from the pot$/ }).click();
await page
  .getByRole("dialog")
  .getByRole("heading", { name: "Sent to the family", exact: true })
  .waitFor({ timeout: 180_000 });
check("the anchor is new to the family, so the cash-out waits for a yes", true);
await page.screenshot({ path: `${SHOTS}/cashout-held.png` });

// Tunde approves it.
await page.goto(`${APP}/pot/${demoPot}`);
await page.getByLabel("You are").selectOption({ label: "Tunde (sibling)" });
const card = page.locator(".bill.held", { hasText: "Naira cash-out" }).first();
await card.waitFor({ timeout: 60_000 });
await card.getByRole("button", { name: "Approve" }).click();
await page
  .getByRole("dialog")
  .getByRole("heading", { name: "Approved and paid", exact: true })
  .waitFor({ timeout: 180_000 });
check("Tunde approved the cash-out", true);

// Mama sees the payout once the anchor sees the payment.
await page.getByLabel("You are").selectOption({ label: "Mama (parent)" });
await page.goto(`${APP}/pot/${demoPot}/cashout`);
await page.getByRole("heading", { name: /paid out$/ }).waitFor({ timeout: 90_000 });
const end = (await page.getByTestId("cashout-status").textContent()) ?? "";
check(
  "the anchor marked the (pretend) naira payout done",
  /MOCK-[0-9A-F]{8}/.test(end) && /No real naira/.test(end),
  end,
);
await page.screenshot({ path: `${SHOTS}/cashout-done.png`, fullPage: true });

await browser.close();
await new Promise<void>((r) => site.httpServer.close(() => r()));
api.stop();
if (failures.length) {
  log(`${failures.length} check(s) failed`);
  process.exit(1);
}
log("all checks passed");
process.exit(0);
