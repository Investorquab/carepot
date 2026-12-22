// End-to-end test of the web app on Stellar testnet, with real passkeys.
// Three browsers (Tunde in London, Kemi in Toronto, Mama in Ibadan) each make a
// passkey account through the app's own sign-up screen (CDP virtual
// authenticator). The test deploys a pot for them, then drives the app:
// Tunde adds money, Mama pays the pharmacy and asks for a bigger bill, Kemi
// approves it, and everyone sees it in the ledger. The API runs in-process.
// Screenshots go to private/evidence/screens/. Keys stay in memory.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toUnits } from "@carepot/core";
import { Client, type MemberInput, Role } from "@carepot/pot-client";
import { contract, Keypair, nativeToScVal, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { build, preview } from "vite";
import { friendbot, getUsdc, server, TESTNET, trustUsdc, USDC_SAC, waitFor } from "../../api/src/chain.js";
import { readConfig, start } from "../../api/src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = `${root}private/evidence/screens`;
const OUT = `${root}private/evidence/web-e2e.json`;
const API_PORT = 5192;
const WEB_PORT = 5193;
const APP = `http://localhost:${WEB_PORT}`;
mkdirSync(SHOTS, { recursive: true });
const log = (...a: unknown[]) => console.log("[e2e]", ...a);
const failures: string[] = [];
const check = (what: string, ok: boolean, got?: unknown) => {
  log(`${ok ? "ok  " : "FAIL"} ${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) failures.push(what);
};
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), txs: {} };

// --- API and web app ----------------------------------------------------------------
const gen = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
  string,
  string
>;
const channelsKey = gen.apiKey ?? gen.api_key ?? gen.key ?? gen.token;
if (!channelsKey) throw new Error("no Channels key");
const wasm = readFileSync(`${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`);
const wasmHash = createHash("sha256").update(wasm).digest("hex");
const api = await start({
  ...readConfig({}),
  port: API_PORT,
  dbPath: ":memory:",
  channelsKey,
  potWasmHashes: [wasmHash],
  allowedOrigins: [APP],
  pollMs: 2000,
});
process.env.VITE_API_URL = `http://localhost:${API_PORT}`;
await build({ root: web, logLevel: "warn", build: { outDir: "dist-e2e", emptyOutDir: true } });
const site = await preview({
  root: web,
  build: { outDir: "dist-e2e" },
  preview: { port: WEB_PORT, strictPort: true },
});

// --- Three phones with passkeys ---------------------------------------------------------
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>["newPage"]>>;
async function phone(name: string): Promise<{ page: Page; addr: string }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => log(`[${name}] pageerror`, e.message));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(`${APP}/me`);
  await page.getByLabel("Your first name").fill(name);
  await page.getByRole("button", { name: "Create my passkey" }).click();
  const addr = (await page.getByTestId("my-address").textContent({ timeout: 120_000 }))?.trim() ?? "";
  return { page, addr };
}
const [tunde, kemi, mama] = await Promise.all([phone("Tunde"), phone("Kemi"), phone("Mama")]);
check(
  "three passkey accounts created through the app",
  [tunde, kemi, mama].every((p) => p.addr.startsWith("C")),
);
await mama.page.screenshot({ path: `${SHOTS}/me-signed-in.png` });

// --- Testnet money and the pot ----------------------------------------------------------
const funder = Keypair.random();
const [bisi, dayo, pharmacy] = [Keypair.random(), Keypair.random(), Keypair.random()];
await Promise.all([funder, bisi, dayo, pharmacy].map((k) => friendbot(k.publicKey())));
await Promise.all([getUsdc(funder, "100"), getUsdc(bisi, "60"), trustUsdc(dayo), trustUsdc(pharmacy)]);
async function sendUsdc(from: Keypair, to: string, amount: string) {
  const acct = await server.getAccount(from.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: USDC_SAC,
        function: "transfer",
        args: [
          nativeToScVal(from.publicKey(), { type: "address" }),
          nativeToScVal(to, { type: "address" }),
          nativeToScVal(toUnits(amount), { type: "i128" }),
        ],
      }),
    )
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(from);
  const s = await server.sendTransaction(tx);
  await waitFor(s.hash);
  return s.hash;
}
await sendUsdc(funder, tunde.addr, "40");
log("Tunde's passkey account holds 40 test USDC");
{
  const acct = await server.getAccount(funder.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(funder);
  await waitFor((await server.sendTransaction(tx)).hash);
}
const U = (s: string) => toUnits(s);
const m = (
  addr: string,
  name: string,
  city: string,
  role: Role,
  weight: number,
  day: string,
  period: string,
): MemberInput => ({
  addr,
  name,
  city,
  role,
  weight,
  day_limit: U(day),
  period_limit: U(period),
});
const opts = (kp: Keypair) => ({
  rpcUrl: TESTNET.rpcUrl,
  networkPassphrase: TESTNET.passphrase,
  publicKey: kp.publicKey(),
  ...contract.basicNodeSigner(kp, TESTNET.passphrase),
});
const deployed = await (
  await Client.deploy(
    {
      token: USDC_SAC,
      config: {
        name: "Adeyemi family",
        day_secs: 86_400n,
        period_secs: 2_592_000n,
        approvals_needed: 1,
        reserve: 0n,
        emergency_wait: 0n,
      },
      payees: [{ addr: pharmacy.publicKey(), name: "Oja Pharmacy", limit: 0n }],
      members: [
        m(tunde.addr, "Tunde", "London", Role.Sibling, 3, "0", "0"),
        m(bisi.publicKey(), "Bisi", "Houston", Role.Sibling, 3, "0", "0"),
        m(kemi.addr, "Kemi", "Toronto", Role.Sibling, 2, "0", "0"),
        m(dayo.publicKey(), "Dayo", "Lagos", Role.Carer, 1, "20", "100"),
        m(mama.addr, "Mama", "Ibadan", Role.Parent, 0, "10", "60"),
      ],
    },
    { ...opts(funder), wasmHash },
  )
).signAndSend();
const potId = deployed.result.options.contractId;
const fromLedger = (await waitFor(deployed.sendTransactionResponse?.hash ?? "")).ledger;
evidence.pot = potId;
log("pot", potId);
const reg = await fetch(`http://localhost:${API_PORT}/pots`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: potId, fromLedger }),
});
check("pot registered with the API", reg.status === 201);
await (
  await new Client({ ...opts(bisi), contractId: potId }).contribute({
    from: bisi.publicKey(),
    amount: U("20"),
  })
).signAndSend();
log("Bisi added 20 USDC from Houston");

const sheet = (p: Page) => p.getByRole("dialog");
async function done(p: Page, title: string) {
  const d = sheet(p);
  await d.getByRole("heading", { name: title, exact: true }).waitFor({ timeout: 180_000 });
}

// --- Tunde adds money in pounds ---------------------------------------------------------------
await tunde.page.goto(`${APP}/pot/${potId}`);
await tunde.page.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
await tunde.page.screenshot({ path: `${SHOTS}/sibling-home-before.png`, fullPage: true });
await tunde.page.getByRole("link", { name: "Add money", exact: true }).click();
await tunde.page.getByText(/Your Carepot account holds £/).waitFor({ timeout: 60_000 });
await tunde.page.locator(".amount-input input").fill("10");
await tunde.page.getByText(/The pot gets \$/).waitFor();
await tunde.page.screenshot({ path: `${SHOTS}/contribute.png`, fullPage: true });
await tunde.page.getByRole("button", { name: "Add with my passkey" }).click();
await done(tunde.page, "Added");
check("Tunde added £10 with his passkey", true);
await tunde.page.screenshot({ path: `${SHOTS}/contribute-done.png` });

// --- Mama pays the pharmacy, then asks for more than her limit --------------------------------
await mama.page.goto(`${APP}/pot/${potId}`);
await mama.page.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await mama.page.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
const avail = await mama.page.getByTestId("available").textContent();
check("Mama sees what she can spend today in naira", /^₦[\d,]+$/.test(avail ?? ""), avail);
await mama.page.screenshot({ path: `${SHOTS}/parent-home.png`, fullPage: true });
await mama.page.getByRole("link", { name: "Pay someone" }).click();
await mama.page.getByLabel("Name").fill("Oja Pharmacy");
await mama.page.getByLabel("Their Stellar address").fill(pharmacy.publicKey());
await mama.page.locator(".amount-input input").fill("5000");
await mama.page.getByLabel("Note (optional)").fill("blood pressure drugs");
await mama.page.screenshot({ path: `${SHOTS}/parent-pay.png`, fullPage: true });
await mama.page.getByRole("button", { name: /^Pay ₦5,000$/ }).click();
await done(mama.page, "Paid");
check("Mama paid ₦5,000 within her limit", true);
await mama.page.screenshot({ path: `${SHOTS}/parent-paid.png` });

await mama.page.goto(`${APP}/pot/${potId}/pay?to=${pharmacy.publicKey()}`);
await mama.page.getByRole("button", { name: /Oja Pharmacy/ }).waitFor({ timeout: 60_000 });
await mama.page.locator(".amount-input input").fill("30000");
await mama.page.getByRole("button", { name: "Hospital" }).click();
await mama.page.getByLabel("Note (optional)").fill("clinic visit and tests");
await mama.page.getByRole("button", { name: /^Pay ₦30,000$/ }).click();
await done(mama.page, "Sent to the family");
check("Mama's ₦30,000 bill was held for the family", true);
await mama.page.screenshot({ path: `${SHOTS}/parent-held.png` });

// --- Kemi approves from Toronto --------------------------------------------------------------
await kemi.page.goto(`${APP}/pot/${potId}`);
await kemi.page.getByText("A bill is waiting for the family").waitFor({ timeout: 60_000 });
await kemi.page.screenshot({ path: `${SHOTS}/sibling-held-bill.png`, fullPage: true });
await kemi.page.getByRole("button", { name: "Approve" }).click();
await done(kemi.page, "Approved and paid");
check("Kemi approved and the bill paid", true);
await kemi.page.screenshot({ path: `${SHOTS}/sibling-approved.png` });

// --- Everyone sees the same ledger ------------------------------------------------------------
await tunde.page.goto(`${APP}/pot/${potId}/ledger`);
let rows = 0;
for (let i = 0; i < 20 && rows < 6; i++) {
  await tunde.page.waitForTimeout(2000);
  await tunde.page.reload();
  await tunde.page.locator(".ledger-list .feed li").first().waitFor({ timeout: 30_000 });
  rows = await tunde.page.locator(".ledger-list .feed li").count();
}
check("ledger shows 2 deposits, 2 payments, the hold and the approval", rows === 6, rows);
await tunde.page.screenshot({ path: `${SHOTS}/ledger.png`, fullPage: true });
await tunde.page.goto(`${APP}/pot/${potId}`);
await tunde.page.getByText("What happened").waitFor();
await tunde.page.waitForTimeout(1500);
await tunde.page.screenshot({ path: `${SHOTS}/sibling-home-after.png`, fullPage: true });

const view = (await (await fetch(`http://localhost:${API_PORT}/pots/${potId}`)).json()) as Record<
  string,
  unknown
>;
const mamaXlm = await server.getAccount(mama.addr).then(
  () => "has a classic account",
  () => "no classic account",
);
evidence.api = view;
evidence.mamaAccount = mamaXlm;
evidence.proof = await (await fetch(`http://localhost:${API_PORT}/proof`)).json();
evidence.failures = failures;
evidence.finishedAt = new Date().toISOString();
writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`);
log("proof", JSON.stringify(evidence.proof));
await browser.close();
await new Promise<void>((r) => site.httpServer.close(() => r()));
api.stop();
if (failures.length) {
  log(`${failures.length} check(s) failed`);
  process.exit(1);
}
log("all checks passed");
process.exit(0);
