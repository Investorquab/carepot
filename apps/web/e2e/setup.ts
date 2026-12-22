// End-to-end test of a family setting up their own pot in the app, on Stellar
// testnet, with real passkeys (CDP virtual authenticators) and no deploy step
// by hand:
//   Tunde starts a pot and shares the invite link; Kemi and Mama join with it;
//   Tunde sets the rules (Mama's limits, a trusted clinic with its own limit,
//   a 10-minute emergency wait); all three agree on their own phones; Tunde
//   makes the pot. The siblings get test money and fill it. Mama pays the
//   clinic beyond her own daily limit (the clinic's limit allows it), then
//   raises an emergency nobody answers; after the wait Kemi sends it.
// The API runs in-process. Screenshots go to private/evidence/screens/setup-*.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@carepot/pot-client";
import { contract, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { build, preview } from "vite";
import { friendbot, server, TESTNET, trustUsdc, waitFor } from "../../api/src/chain.js";
import { readConfig, start } from "../../api/src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = `${root}private/evidence/screens`;
const OUT = `${root}private/evidence/setup-e2e.json`;
const API_PORT = 5196;
const WEB_PORT = 5197;
const APP = `http://localhost:${WEB_PORT}`;
const WAIT_S = 600;
mkdirSync(SHOTS, { recursive: true });
const log = (...a: unknown[]) => console.log("[setup-e2e]", ...a);
const failures: string[] = [];
const check = (what: string, ok: boolean, got?: unknown) => {
  log(`${ok ? "ok  " : "FAIL"} ${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) failures.push(what);
};
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString() };

// --- The pot code, on the network (anyone may upload it; the hash is what counts) ------------
const wasm = readFileSync(`${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`);
const wasmHash = createHash("sha256").update(wasm).digest("hex");
{
  const up = Keypair.random();
  await friendbot(up.publicKey());
  const acct = await server.getAccount(up.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(up);
  await waitFor((await server.sendTransaction(tx)).hash);
}
evidence.wasmHash = wasmHash;
log("pot code", wasmHash);

// --- API and web app ----------------------------------------------------------------------
const gen = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
  string,
  string
>;
const channelsKey = gen.apiKey ?? gen.api_key ?? gen.key ?? gen.token;
if (!channelsKey) throw new Error("no Channels key");
const api = await start({
  ...readConfig({}),
  port: API_PORT,
  dbPath: ":memory:",
  channelsKey,
  potWasmHashes: [wasmHash],
  potDeployHash: wasmHash,
  allowedOrigins: [APP],
  pollMs: 2000,
  demoFile: "",
  keeperMs: 0,
});
process.env.VITE_API_URL = `http://localhost:${API_PORT}`;
await build({ root: web, logLevel: "warn", build: { outDir: "dist-e2e", emptyOutDir: true } });
const site = await preview({
  root: web,
  build: { outDir: "dist-e2e" },
  preview: { port: WEB_PORT, strictPort: true },
});

// --- Three phones with passkeys -------------------------------------------------------------
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>["newPage"]>>;
async function phone(name: string): Promise<{ page: Page; addr: string }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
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
  "three passkey accounts",
  [tunde, kemi, mama].every((p) => p.addr.startsWith("C")),
);

// The clinic: a classic account that can hold USDC.
const clinic = Keypair.random();
await friendbot(clinic.publicKey());
await trustUsdc(clinic);

// --- Tunde starts the pot and shares the link -------------------------------------------------
await tunde.page.goto(`${APP}/start`);
await tunde.page.getByLabel("Name of the pot").fill("Okafor family");
await tunde.page.getByLabel("Your first name").fill("Tunde");
await tunde.page.getByRole("button", { name: "Start and get the invite link" }).click();
const link = (await tunde.page.getByTestId("invite-link").textContent({ timeout: 30_000 }))?.trim() ?? "";
check(
  "Tunde got an invite link with the invite in the #fragment",
  /\/draft\/[\w-]+#[\w-]+$/.test(link),
  link,
);
await tunde.page.screenshot({ path: `${SHOTS}/setup-invite.png`, fullPage: true });

async function join(p: { page: Page }, name: string, role: string) {
  await p.page.goto(link);
  await p.page.getByRole("heading", { name: "Join Okafor family" }).waitFor({ timeout: 30_000 });
  await p.page.getByLabel("Your first name").fill(name);
  await p.page.getByRole("button", { name: role }).click();
  await p.page.getByRole("button", { name: "Join", exact: true }).click();
  await p.page.getByTestId("draft-members").getByText(name).waitFor({ timeout: 30_000 });
}
await join(kemi, "Kemi", "Brother or sister");
await join(mama, "Mama", "Parent");
check("Kemi and Mama joined from the link", true);

// --- Tunde sets the rules -----------------------------------------------------------------------
await tunde.page.reload();
await tunde.page.getByRole("heading", { name: "Set the rules" }).waitFor({ timeout: 30_000 });
await tunde.page.getByTestId("draft-members").getByText("Mama").waitFor({ timeout: 30_000 });
const editor = tunde.page.locator("form", {
  has: tunde.page.getByRole("heading", { name: "Set the rules" }),
});
const mamaBox = editor.locator("fieldset", { hasText: "Mama" }).first();
await mamaBox.getByLabel(/Per day/).fill("40");
await mamaBox.getByLabel(/Per month/).fill("250");
await editor.getByLabel("Emergency reserve ($)").fill("30");
await editor.getByRole("button", { name: "10 minutes (to test)" }).click();
await editor.getByRole("button", { name: "Add a trusted payee" }).click();
await editor.getByLabel("Name", { exact: true }).fill("Ring Road Clinic");
await editor.getByLabel("Their Stellar address").fill(clinic.publicKey());
await editor.getByLabel(/Their own monthly limit/).fill("150");
await editor.getByRole("button", { name: "Save the rules" }).click();
await editor.getByText(/^Saved\./).waitFor({ timeout: 30_000 });
const rules = (await tunde.page.getByTestId("draft-rules").textContent()) ?? "";
check(
  "the rules read in plain words",
  rules.includes("Mama can pay up to $40 a day and $250 a month") &&
    rules.includes("Ring Road Clinic is trusted up to $150 a month") &&
    rules.includes("within 10 minutes"),
  rules,
);
await tunde.page.screenshot({ path: `${SHOTS}/setup-rules.png`, fullPage: true });

// --- Everyone agrees on their own phone --------------------------------------------------------
for (const p of [tunde, kemi, mama]) {
  await p.page.goto(link);
  await p.page.reload();
  await p.page.getByRole("button", { name: "I agree to these rules" }).click();
  await p.page
    .getByText("You agreed.")
    .or(p.page.locator(".note.error"))
    .first()
    .waitFor({ timeout: 30_000 });
  const err = await p.page.locator(".note.error").allTextContents();
  check("agreed on their own phone", err.length === 0, err.join(" | ") || undefined);
}
await mama.page.screenshot({ path: `${SHOTS}/setup-agreed.png`, fullPage: true });

// --- Tunde makes the pot ----------------------------------------------------------------------
await tunde.page.goto(link);
await tunde.page.reload();
const make = tunde.page.getByRole("button", { name: "Make our pot" });
await make.waitFor({ timeout: 30_000 });
await tunde.page.waitForFunction(
  () => !(document.querySelector("button.clay.big") as HTMLButtonElement | null)?.disabled,
  null,
  { timeout: 30_000 },
);
await make.click();
const open = tunde.page.getByRole("link", { name: "Open Okafor family" });
await open.waitFor({ timeout: 180_000 });
const pot = ((await open.getAttribute("href")) ?? "").replace("/pot/", "");
evidence.pot = pot;
log("pot", pot);
await tunde.page.screenshot({ path: `${SHOTS}/setup-created.png`, fullPage: true });

const reader = new Client({ contractId: pot, rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase });
const info = (await reader.info()).result;
check(
  "the pot on chain has exactly the agreed members and rules",
  info.members.map((m) => m.name).join() === "Tunde,Kemi,Mama" &&
    info.config.emergency_wait === BigInt(WAIT_S) &&
    info.config.reserve === 300_000_000n &&
    info.payees[0]?.limit === 1_500_000_000n &&
    info.members[2]?.day_limit === 400_000_000n,
  { wait: String(info.config.emergency_wait), payees: info.payees.length },
);
const code = (await (await fetch(`http://localhost:${API_PORT}/pots/${pot}/code`)).json()) as {
  wasmHash: string;
};
check("the pot runs the expected code", code.wasmHash === wasmHash, code.wasmHash);
// The account that sent the deploy has no power over it: the contract has no admin.
check("the contract has no admin function", !("set_admin" in reader) && !("upgrade" in reader));

// --- Test money in, then into the pot ------------------------------------------------------------
async function fill(p: { page: Page }, name: string) {
  await p.page.goto(link);
  await p.page.reload();
  const money = p.page.getByRole("button", { name: "Get test money" });
  await money.click();
  await p.page.getByText("$50 in test money is on your account.").waitFor({ timeout: 300_000 });
  await p.page.goto(`${APP}/pot/${pot}/add`);
  await p.page.getByText(/Your Carepot account holds \$/).waitFor({ timeout: 60_000 });
  await p.page.locator(".amount-input input").fill("46");
  await p.page.getByRole("button", { name: "Add with my passkey" }).click();
  await p.page
    .getByRole("dialog")
    .getByRole("heading", { name: "Added", exact: true })
    .waitFor({ timeout: 180_000 });
  log(`${name} added $46`);
}
await fill(tunde, "Tunde");
await fill(kemi, "Kemi");
check("both siblings got test money in the app and filled the pot", true);

// --- Mama pays the clinic beyond her own $40 day limit --------------------------------------------
await mama.page.goto(`${APP}/pot/${pot}/pay?to=${clinic.publicKey()}`);
await mama.page.getByRole("button", { name: /Ring Road Clinic/ }).waitFor({ timeout: 60_000 });
await mama.page.locator(".amount-input input").fill("60");
await mama.page.getByRole("button", { name: "Hospital" }).click();
await mama.page.getByRole("button", { name: /^Pay \$60(\.00)?$/ }).click();
await mama.page
  .getByRole("dialog")
  .getByRole("heading", { name: "Paid", exact: true })
  .waitFor({ timeout: 180_000 });
check("Mama paid the trusted clinic $60, over her own $40 daily limit, at once", true);
await mama.page.screenshot({ path: `${SHOTS}/setup-clinic-paid.png` });
const left = (await reader.payee_left({ payee: clinic.publicKey() })).result;
check("the clinic has $90 of its own limit left this month", left === 900_000_000n, String(left));

// --- An emergency nobody answers ---------------------------------------------------------------------
await mama.page.goto(`${APP}/pot/${pot}/emergency`);
await mama.page.getByRole("button", { name: /Ring Road Clinic/ }).click();
await mama.page.locator(".amount-input input").fill("25");
await mama.page.getByLabel("What happened").fill("Admission deposit");
await mama.page
  .getByTestId("emergency-wait-note")
  .getByText(/pays itself from the reserve/)
  .waitFor();
await mama.page.getByRole("button", { name: /^Ask the family for \$25/ }).click();
await mama.page
  .getByRole("dialog")
  .getByRole("heading", { name: "Everyone has been told", exact: true })
  .waitFor({ timeout: 180_000 });
const raisedAt = Date.now();
await kemi.page.goto(`${APP}/pot/${pot}`);
await kemi.page.getByTestId("self-pays").waitFor({ timeout: 60_000 });
check(
  "Kemi sees when it will pay itself",
  /If nobody approves or declines it by/.test((await kemi.page.getByTestId("self-pays").textContent()) ?? ""),
);
await kemi.page.screenshot({ path: `${SHOTS}/setup-emergency-waiting.png`, fullPage: true });
// The contract itself refuses: simulate a release by Mama (a member) before the wait,
// and by the clinic (not a member).
// The emergency is the newest bill (the clinic payment before it is already paid).
const bills = (await (await fetch(`http://localhost:${API_PORT}/pots/${pot}/bills`)).json()) as {
  id: string;
}[];
const emergencyId = bills.reduce((m, x) => (BigInt(x.id) > m ? BigInt(x.id) : m), 0n);
const tryRelease = async (by: string) => {
  const tx = await reader.release({ by, bill_id: emergencyId });
  try {
    tx.result;
    return tx.simulation && "error" in tx.simulation ? String(tx.simulation.error) : "allowed";
  } catch (e) {
    return (e as Error).message;
  }
};
const early = `${await tryRelease(mama.addr)} / ${await tryRelease(clinic.publicKey())}`;
check(
  "nobody can send it before the wait (#42), and an outsider never can (#20)",
  /#42/.test(early) && /#20/.test(early),
  early.replace(/\s+/g, " ").slice(0, 160),
);
log(`waiting ${WAIT_S}s for the family's wait to pass…`);
await new Promise((r) => setTimeout(r, Math.max(0, raisedAt + (WAIT_S + 20) * 1000 - Date.now())));
await kemi.page.reload();
await kemi.page.getByRole("button", { name: "Send it now" }).click({ timeout: 60_000 });
await kemi.page
  .getByRole("dialog")
  .getByRole("heading", { name: "Paid", exact: true })
  .waitFor({ timeout: 180_000 });
check("after the wait, Kemi sent the unanswered emergency from the reserve", true);
await kemi.page.screenshot({ path: `${SHOTS}/setup-emergency-released.png` });
const bal = (await reader.balance()).result;
check("the pot holds $7 left", bal === 70_000_000n, String(bal));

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
