// End-to-end test of a pot that holds euros (Circle's testnet EURC), on Stellar
// testnet, through the app. Testnet EURC has no market to buy from, so the
// test spends EURC already sent to a funder account from Circle's faucet; that
// account's secret is read from private/hackathon/eurc-funder.json (or the
// EURC_FUNDER file) and never printed. Tunde and Mama make passkey accounts
// in the app; Bisi is a plain Stellar account that sends euros to her deposit
// address. The API runs in-process and refuses a pot that holds anything but
// USDC or EURC. Screenshots go to private/evidence/screens/. Keys stay in memory.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toUnits } from "@carepot/core";
import { Client, type MemberInput, Role } from "@carepot/pot-client";
import { contract, Keypair, nativeToScVal, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { build, preview } from "vite";
import {
  classic,
  EURC,
  EURC_SAC,
  friendbot,
  horizon,
  server,
  TESTNET,
  waitFor,
  XLM_SAC,
} from "../../api/src/chain.js";
import { readConfig, start } from "../../api/src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = `${root}private/evidence/screens`;
const OUT = `${root}private/evidence/eurc-e2e.json`;
const FUNDER = process.env.EURC_FUNDER ?? `${root}private/hackathon/eurc-funder.json`;
const NEEDED = 7; // EURC this run spends
const API_PORT = 5198;
const WEB_PORT = 5199;
const APP = `http://localhost:${WEB_PORT}`;
const API = `http://localhost:${API_PORT}`;
mkdirSync(SHOTS, { recursive: true });
const log = (...a: unknown[]) => console.log("[eurc]", ...a);
const failures: string[] = [];
const check = (what: string, ok: boolean, got?: unknown) => {
  log(`${ok ? "ok  " : "FAIL"} ${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) failures.push(what);
};
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), txs: {} };
const txs = evidence.txs as Record<string, string>;

// --- The funder's faucet EURC -------------------------------------------------------------
const funder = Keypair.fromSecret((JSON.parse(readFileSync(FUNDER, "utf8")) as { secret: string }).secret);
const eurcOf = async (addr: string) =>
  Number(
    (await horizon.loadAccount(addr)).balances.find(
      (b) => "asset_code" in b && b.asset_code === EURC.code && b.asset_issuer === EURC.issuer,
    )?.balance ?? 0,
  );
const funds = await eurcOf(funder.publicKey());
log(`funder ${funder.publicKey()} holds ${funds} EURC`);
if (funds < NEEDED) {
  log(`needs at least ${NEEDED} EURC: request testnet EURC from https://faucet.circle.com to that address`);
  process.exit(2);
}

// --- API and web app ----------------------------------------------------------------------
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
process.env.VITE_API_URL = API;
await build({ root: web, logLevel: "warn", build: { outDir: "dist-e2e-eurc", emptyOutDir: true } });
const site = await preview({
  root: web,
  build: { outDir: "dist-e2e-eurc" },
  preview: { port: WEB_PORT, strictPort: true },
});

// --- Two phones with passkeys ---------------------------------------------------------------
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>["newPage"]>>;
async function phone(name: string): Promise<{ page: Page; addr: string }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => log(`[${name}] pageerror`, e.message));
  page.on("response", async (r: { url(): string; status(): number; text(): Promise<string> }) => {
    if (r.url().includes(`:${API_PORT}/`) && r.status() >= 400)
      log(`[${name}] ${r.status()} ${r.url().split(`:${API_PORT}`)[1]}`, (await r.text()).slice(0, 300));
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
  await page.goto(`${APP}/me`);
  await page.getByLabel("Your first name").fill(name);
  await page.getByRole("button", { name: "Create my passkey" }).click();
  const addr = (await page.getByTestId("my-address").textContent({ timeout: 120_000 }))?.trim() ?? "";
  return { page, addr };
}
const [tunde, mama] = await Promise.all([phone("Tunde"), phone("Mama")]);
check(
  "two passkey accounts created",
  [tunde, mama].every((p) => p.addr.startsWith("C")),
);

// --- Accounts, EURC and the pots ------------------------------------------------------------------
const deployer = Keypair.random();
const bisi = Keypair.random();
const pharmacy = Keypair.random();
await Promise.all([deployer, bisi, pharmacy].map((k) => friendbot(k.publicKey())));
await Promise.all([
  classic(bisi, [Operation.changeTrust({ asset: EURC })]),
  classic(pharmacy, [Operation.changeTrust({ asset: EURC })]),
]);
async function transfer(token: string, from: Keypair, to: string, amount: string) {
  const acct = await server.getAccount(from.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: token,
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
txs.funderToBisi = await transfer(EURC_SAC, funder, bisi.publicKey(), "3");
txs.funderToTunde = await transfer(EURC_SAC, funder, tunde.addr, "4");
log("Bisi holds 3 EURC and Tunde's passkey account 4 EURC, from the faucet");

{
  const acct = await server.getAccount(deployer.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(deployer);
  await waitFor((await server.sendTransaction(tx)).hash);
}
const U = (s: string) => toUnits(s);
const m = (addr: string, name: string, city: string, role: Role, w: number, d: string, p: string) =>
  ({ addr, name, city, role, weight: w, day_limit: U(d), period_limit: U(p) }) as MemberInput;
const opts = (kp: Keypair) => ({
  rpcUrl: TESTNET.rpcUrl,
  networkPassphrase: TESTNET.passphrase,
  publicKey: kp.publicKey(),
  ...contract.basicNodeSigner(kp, TESTNET.passphrase),
});
async function deploy(token: string) {
  const d = await (
    await Client.deploy(
      {
        token,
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
          m(tunde.addr, "Tunde", "London", Role.Sibling, 1, "0", "0"),
          m(bisi.publicKey(), "Bisi", "Paris", Role.Sibling, 1, "0", "0"),
          m(mama.addr, "Mama", "Ibadan", Role.Parent, 0, "3", "20"),
        ],
      },
      { ...opts(deployer), wasmHash },
    )
  ).signAndSend();
  const hash = d.sendTransactionResponse?.hash ?? "";
  return { id: d.result.options.contractId, hash, ledger: (await waitFor(hash)).ledger };
}
const register = (id: string, fromLedger: number) =>
  fetch(`${API}/pots`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, fromLedger }),
  });

const xlmPot = await deploy(XLM_SAC);
const refused = await register(xlmPot.id, xlmPot.ledger);
check("the API refuses a pot that holds XLM", refused.status === 400, await refused.json());

const pot = await deploy(EURC_SAC);
txs.deployEurcPot = pot.hash;
evidence.pot = pot.id;
log("EURC pot", pot.id);
check("the API registers the EURC pot", (await register(pot.id, pot.ledger)).status === 201);
const info = (await (await fetch(`${API}/pots/${pot.id}`)).json()) as {
  token: string;
  members: { name: string; wAddress: string }[];
};
check("the pot's token is Circle's EURC", info.token === EURC_SAC, info.token);

// --- Bisi sends euros to her deposit address, with no app ------------------------------------
const bisiW = info.members.find((x) => x.name === "Bisi")?.wAddress ?? "";
txs.bisiToHerDepositAddress = await transfer(EURC_SAC, bisi, bisiW, "3");
log("Bisi sent 3 EURC to", bisiW);

const sheet = (p: Page) => p.getByRole("dialog");
async function done(p: Page, title: string) {
  const d = sheet(p);
  await d.getByRole("heading", { name: new RegExp(`^(${title}|Not sent)$`) }).waitFor({ timeout: 180_000 });
  const got = (await d.getByRole("heading").first().textContent())?.trim();
  if (got !== title) log("sheet:", (await d.textContent())?.slice(0, 400));
  return got === title;
}

// --- Tunde adds money from London, in pounds -------------------------------------------------
const t = tunde.page;
await t.goto(`${APP}/pot/${pot.id}`);
await t.getByText("Hello Tunde").waitFor({ timeout: 60_000 });
await t.getByText(/in EURC/).waitFor({ timeout: 60_000 });
const homeLine = (
  await t
    .getByText(/in EURC/)
    .first()
    .textContent()
)?.trim();
check(
  "Tunde sees the pot in pounds, and in euros underneath",
  /^€[\d.,]+ in EURC$/.test(homeLine ?? ""),
  homeLine,
);
await t.screenshot({ path: `${SHOTS}/eurc-sibling-home.png`, fullPage: true });
await t.getByRole("link", { name: "Add money", exact: true }).click();
await t.getByText(/Your Carepot account holds £/).waitFor({ timeout: 60_000 });
await t.locator(".amount-input input").fill("2");
const gets = (await t.getByText(/The pot gets/).textContent({ timeout: 10_000 }))?.trim();
check("adding £2 shows what the pot gets in EURC", /The pot gets €[\d.]+ EURC/.test(gets ?? ""), gets);
await t.screenshot({ path: `${SHOTS}/eurc-contribute.png`, fullPage: true });
await t.getByRole("button", { name: "Add with my passkey" }).click();
check("Tunde added £2 in euros with his passkey", await done(t, "Added"));

// --- Mama pays the pharmacy in naira --------------------------------------------------------
const p = mama.page;
await p.goto(`${APP}/pot/${pot.id}`);
await p.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
await p.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
const avail = await p.getByTestId("available").textContent();
check("Mama sees what she can spend today in naira", /^₦[\d,]+$/.test(avail ?? ""), avail);
await p.screenshot({ path: `${SHOTS}/eurc-parent-home.png`, fullPage: true });
await p.goto(`${APP}/pot/${pot.id}/pay?to=${pharmacy.publicKey()}`);
await p.getByRole("button", { name: /Oja Pharmacy/ }).waitFor({ timeout: 60_000 });
await p.locator(".amount-input input").fill("1000");
const leaves = (await p.getByText(/in EURC leaves the pot/).textContent({ timeout: 10_000 }))?.trim();
check(
  "Mama sees how many euros leave the pot",
  /^€[\d.]+ in EURC leaves the pot$/.test(leaves ?? ""),
  leaves,
);
await p.screenshot({ path: `${SHOTS}/eurc-parent-pay.png`, fullPage: true });
await p.getByRole("button", { name: /^Pay ₦1,000$/ }).click();
check("Mama paid ₦1,000 from the EURC pot", await done(p, "Paid"));

// --- What the chain and the API say ---------------------------------------------------------
const paid = await eurcOf(pharmacy.publicKey());
check("the pharmacy received EURC", paid > 0, paid);
type View = { totals: { balance: string }; members: { addr: string; given: string }[] };
let view: View | undefined;
const given = (addr: string) => BigInt(view?.members.find((x) => x.addr === addr)?.given ?? "0");
for (let i = 0; i < 30; i++) {
  view = (await (await fetch(`${API}/pots/${pot.id}`)).json()) as View;
  if (given(tunde.addr) > 0n && given(bisi.publicKey()) > 0n && BigInt(view.totals.balance) < U("5")) break;
  await new Promise((r) => setTimeout(r, 2000));
}
evidence.totals = view?.totals;
check(
  "Bisi's deposit is credited to Bisi",
  given(bisi.publicKey()) === U("3"),
  String(given(bisi.publicKey())),
);
check("Tunde's deposit is credited to Tunde", given(tunde.addr) > 0n, String(given(tunde.addr)));
const onChain = await new Client({ ...opts(deployer), contractId: pot.id }).balance();
check("the API's balance matches the pot's EURC on chain", view?.totals.balance === String(onChain.result), {
  api: view?.totals.balance,
  chain: String(onChain.result),
});
await t.goto(`${APP}/pot/${pot.id}/ledger`);
await t.getByText(/Bisi/).first().waitFor({ timeout: 30_000 });
await t.screenshot({ path: `${SHOTS}/eurc-ledger.png`, fullPage: true });

evidence.finishedAt = new Date().toISOString();
evidence.failures = failures;
writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`);
log(`evidence in ${OUT}`);
await browser.close();
await site.close();
api.stop();
if (failures.length) {
  log(`${failures.length} check(s) failed: ${failures.join("; ")}`);
  process.exit(1);
}
log("all checks passed");
process.exit(0);
