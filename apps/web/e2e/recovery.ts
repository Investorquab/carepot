// End-to-end test of lost-phone recovery on Stellar testnet, with real passkeys.
// Tunde, Kemi and Mama each make a passkey account through the app (CDP
// virtual authenticators). Tunde and Kemi become helpers; Mama lets them
// restore her account. Then Mama "loses her phone": a fresh browser with a new
// authenticator asks for help, Tunde and Kemi each check the code and sign on
// their own phones, and the new phone signs in and pays from the pot. The old
// phone's passkey no longer works. The API runs in-process.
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
const OUT = `${root}private/evidence/recovery-e2e.json`;
const API_PORT = 5196;
const WEB_PORT = 5197;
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
await build({ root: web, logLevel: "warn", build: { outDir: "dist-e2e-recovery", emptyOutDir: true } });
const site = await preview({
  root: web,
  build: { outDir: "dist-e2e-recovery" },
  preview: { port: WEB_PORT, strictPort: true },
});

// --- Three phones with passkeys ---------------------------------------------------------
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>["newPage"]>>;
async function device(name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => log(`[${name}] pageerror`, e.message));
  page.on("console", (msg: { type(): string; text(): string }) => {
    if (msg.type() === "error" || msg.type() === "warning")
      log(`[${name}] console`, msg.text().slice(0, 600));
  });
  page.on("response", async (r: { url(): string; status(): number; text(): Promise<string> }) => {
    if (r.url().includes(`:${API_PORT}/`) && r.status() >= 400)
      log(
        `[${name}] ${r.status()} ${r.url().split(`:${API_PORT}`)[1]}`,
        (await r.text().catch(() => "")).slice(0, 300),
      );
  });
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
  return page;
}
async function phone(name: string): Promise<{ page: Page; addr: string }> {
  const page = await device(name);
  await page.goto(`${APP}/me`);
  await page.getByLabel("Your first name").fill(name);
  await page.getByRole("button", { name: "Create my passkey" }).click();
  const addr = (await page.getByTestId("my-address").textContent({ timeout: 120_000 }))?.trim() ?? "";
  return { page, addr };
}
const [tunde, kemi, mama] = await Promise.all([phone("Tunde"), phone("Kemi"), phone("Mama")]);
check(
  "three passkey accounts created",
  [tunde, kemi, mama].every((p) => p.addr.startsWith("C")),
);

// --- Testnet money and the pot ----------------------------------------------------------
const funder = Keypair.random();
const pharmacy = Keypair.random();
await Promise.all([funder, pharmacy].map((k) => friendbot(k.publicKey())));
await Promise.all([getUsdc(funder, "60"), trustUsdc(pharmacy)]);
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
        m(kemi.addr, "Kemi", "Toronto", Role.Sibling, 2, "0", "0"),
        m(mama.addr, "Mama", "Ibadan", Role.Parent, 0, "10", "60"),
      ],
    },
    { ...opts(funder), wasmHash },
  )
).signAndSend();
const potId = deployed.result.options.contractId;
const fromLedger = (await waitFor(deployed.sendTransactionResponse?.hash ?? "")).ledger;
evidence.pot = potId;
evidence.mamaAccount = mama.addr;
log("pot", potId);
const reg = await fetch(`http://localhost:${API_PORT}/pots`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: potId, fromLedger }),
});
check("pot registered with the API", reg.status === 201);
await sendUsdc(funder, potId, "20");
log("the pot holds 20 test USDC");

const sheet = (p: Page) => p.getByRole("dialog");
async function done(p: Page, title: string) {
  const d = sheet(p);
  await d.getByRole("heading", { name: new RegExp(`^(${title}|Not sent)$`) }).waitFor({ timeout: 180_000 });
  const got = (await d.getByRole("heading").first().textContent())?.trim();
  if (got !== title) log("sheet:", (await d.textContent())?.slice(0, 400));
  return got === title;
}
async function close(p: Page) {
  const b = sheet(p).getByRole("button", { name: /Done|Close|OK/ });
  if (await b.count()) await b.first().click();
}

// --- Tunde and Kemi become helpers ------------------------------------------------------------
for (const [who, p] of [
  ["Tunde", tunde],
  ["Kemi", kemi],
] as const) {
  await p.page.goto(`${APP}/pot/${potId}/recovery`);
  await p.page.getByRole("button", { name: "Be a helper" }).click();
  check(`${who} became a helper with his or her passkey`, await done(p.page, "You're a helper"));
  await close(p.page);
}
await tunde.page.reload();
await tunde.page.getByTestId("helper-ready").waitFor({ timeout: 60_000 });
await tunde.page.screenshot({ path: `${SHOTS}/recovery-helper.png`, fullPage: true });

// --- Mama lets them restore her account ---------------------------------------------------------
await mama.page.goto(`${APP}/pot/${potId}/recovery`);
await mama.page.getByRole("button", { name: "Let them restore my account" }).waitFor({ timeout: 90_000 });
await mama.page.screenshot({ path: `${SHOTS}/recovery-protect.png`, fullPage: true });
await mama.page.getByRole("button", { name: "Let them restore my account" }).click();
check("Mama added the Tunde+Kemi recovery rule with her passkey", await done(mama.page, "Done"));
await close(mama.page);
await mama.page.reload();
const status = await mama.page.getByTestId("protect-status").textContent({ timeout: 60_000 });
check("Mama's page says any two helpers can restore her account", /Any two of/.test(status ?? ""), status);

// --- Mama loses her phone -----------------------------------------------------------------------
const newPhone = await device("Mama's new phone");
await newPhone.goto(`${APP}/pot/${potId}/recovery`);
await newPhone.getByLabel("Who are you?").selectOption({ label: "Mama" });
await newPhone.getByRole("button", { name: "Make a passkey here and ask for help" }).click();
const code = (await newPhone.getByTestId("my-code").textContent({ timeout: 120_000 }))?.trim() ?? "";
check("the new phone shows a code to read out", /^\d{3} \d{3}$/.test(code), code);
await newPhone.screenshot({ path: `${SHOTS}/recovery-new-phone.png`, fullPage: true });

for (const [who, p, expect] of [
  ["Tunde", tunde, "Signed. Waiting for one more helper."],
  ["Kemi", kemi, "Mama's new phone is on their account."],
] as const) {
  await p.page.goto(`${APP}/pot/${potId}`);
  await p.page.getByTestId("help-note").click({ timeout: 60_000 });
  const card = p.page.getByTestId("help-request");
  const shown = (await card.getByTestId("their-code").textContent({ timeout: 30_000 }))?.trim();
  await card
    .getByTestId("their-code")
    .filter({ hasText: /\d{3} \d{3}/ })
    .waitFor();
  const theirs = (await card.getByTestId("their-code").textContent())?.trim();
  check(`${who} sees the same code as the new phone`, theirs === code, { shown, theirs, code });
  if (who === "Tunde") await p.page.screenshot({ path: `${SHOTS}/recovery-help.png`, fullPage: true });
  await card.getByRole("checkbox").check();
  await card.getByRole("button", { name: "Help Mama" }).click();
  const msg = await card.getByRole("status").textContent({ timeout: 240_000 });
  check(`${who} signed on his or her own phone`, msg?.trim() === expect, msg);
}

// --- The new phone signs in and pays; the old one can't ----------------------------------------
await newPhone.getByRole("button", { name: "Sign in on this phone" }).click({ timeout: 60_000 });
await newPhone.locator('[data-testid="recovered"], .note.error').first().waitFor({ timeout: 90_000 });
if (!(await newPhone.getByTestId("recovered").count()))
  log("new phone:", (await newPhone.getByTestId("new-phone").textContent())?.slice(0, 400));
await newPhone.getByTestId("recovered").waitFor({ timeout: 5_000 });
await newPhone.screenshot({ path: `${SHOTS}/recovery-done.png`, fullPage: true });
check("the new phone is signed in to Mama's account", true);
await newPhone.goto(`${APP}/pot/${potId}`);
await newPhone.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await newPhone.goto(`${APP}/pot/${potId}/pay?to=${pharmacy.publicKey()}`);
await newPhone.getByRole("button", { name: /Oja Pharmacy/ }).waitFor({ timeout: 60_000 });
await newPhone.locator(".amount-input input").fill("1000");
await newPhone.getByRole("button", { name: /^Pay ₦1,000$/ }).click();
check("Mama paid the pharmacy from her new phone", await done(newPhone, "Paid"));

// The lost phone (if someone found it) is signed out, and its passkey can't sign back in.
await mama.page.goto(`${APP}/me`);
await mama.page.getByRole("heading", { name: "Join your family's pot" }).waitFor({ timeout: 60_000 });
await mama.page.getByRole("button", { name: "Sign in with my passkey" }).click();
const refusal = await mama.page.locator(".note.error").textContent({ timeout: 120_000 });
check("the lost phone's passkey can no longer sign in", !!refusal, refusal);
await mama.page.screenshot({ path: `${SHOTS}/recovery-old-phone.png`, fullPage: true });

const board = (await (await fetch(`http://localhost:${API_PORT}/pots/${potId}/recovery`)).json()) as {
  requests: { status: string; hashes: string[] }[];
};
check(
  "the request is recovered, with the add and the remove on chain",
  board.requests[0]?.status === "recovered" && board.requests[0]?.hashes.length === 2,
  board.requests[0],
);
evidence.recovery = board.requests[0];
evidence.proof = await (await fetch(`http://localhost:${API_PORT}/proof`)).json();
evidence.failures = failures;
evidence.finishedAt = new Date().toISOString();
writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`);
await browser.close();
await new Promise<void>((r) => site.httpServer.close(() => r()));
api.stop();
if (failures.length) {
  log(`${failures.length} check(s) failed`);
  process.exit(1);
}
log("all checks passed");
process.exit(0);
