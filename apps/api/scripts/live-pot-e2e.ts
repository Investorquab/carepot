// Live end-to-end test on Stellar testnet, through the real API server.
// Siblings are throwaway G keys; Mama is a passkey smart account in Chromium
// (CDP virtual authenticator). Her wallet is created and her payments are sent
// through the API's checked forwarder to OZ Channels, which pays the fees.
// The API indexes the pot, and the test checks its ledger, totals and shares.
// Writes evidence to private/evidence/live-pot-e2e.json and the relay requests
// the browser sent to test/fixtures/relay-requests.json. Keys stay in memory.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { fromUnits, toUnits, wAddress } from "@carepot/core";
import { BillStatus, Client, HoldReason, type MemberInput, Role } from "@carepot/pot-client";
import { Asset, contract, Keypair, nativeToScVal, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { build } from "esbuild";
import { friendbot, getUsdc, server, TESTNET, trustUsdc, USDC_SAC, waitFor } from "../src/chain.js";
import { readConfig, start } from "../src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const WASM = `${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`;
const OUT = `${root}private/evidence/live-pot-e2e.json`;
const RELAY_FIXTURE = fileURLToPath(new URL("../test/fixtures/relay-requests.json", import.meta.url));
const PAGE_PORT = 5181;
const API_PORT = 5182;
const API = `http://localhost:${API_PORT}`;
const log = (...a: unknown[]) => console.log("[live]", ...a);
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), txs: {} };
const txs = evidence.txs as Record<string, string>;
const failures: string[] = [];
const expect = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  log(
    `${ok ? "ok  " : "FAIL"} ${what}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`,
  );
  if (!ok) failures.push(what);
};
const getJson = async (path: string) =>
  (await fetch(`${API}${path}`)).json() as Promise<Record<string, unknown>>;

// --- The API, in-process ------------------------------------------------------
const gen = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
  string,
  string
>;
const channelsKey = gen.apiKey ?? gen.api_key ?? gen.key ?? gen.token;
if (!channelsKey) throw new Error("no Channels key");
const wasm = readFileSync(WASM);
const wasmHash = createHash("sha256").update(wasm).digest("hex");
const api = await start({
  ...readConfig({}),
  port: API_PORT,
  dbPath: ":memory:",
  channelsKey,
  potWasmHashes: [wasmHash],
  allowedOrigins: [`http://localhost:${PAGE_PORT}`],
  pollMs: 2000,
});

// --- The page Mama uses ---------------------------------------------------------
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./live-page.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  define: { global: "globalThis" },
  logLevel: "error",
});
const html = `<!doctype html><meta charset="utf-8"><script type="module" src="/b.js"></script>`;
const pageServer = http.createServer((req, res) => {
  if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(html);
  if (req.url === "/b.js")
    return res.writeHead(200, { "content-type": "text/javascript" }).end(bundle.outputFiles[0]?.text);
  res.writeHead(404).end();
});
await new Promise<void>((r) => pageServer.listen(PAGE_PORT, r));

// --- People ----------------------------------------------------------------------
const funder = Keypair.random();
const [tunde, bisi, kemi, dayo, pharmacy] = Array.from({ length: 5 }, () => Keypair.random()) as [
  Keypair,
  Keypair,
  Keypair,
  Keypair,
  Keypair,
];
await Promise.all([funder, tunde, bisi, kemi, dayo, pharmacy].map((k) => friendbot(k.publicKey())));
log("funded 6 throwaway accounts");
await Promise.all([
  getUsdc(tunde, "60"),
  getUsdc(bisi, "60"),
  getUsdc(kemi, "60"),
  trustUsdc(dayo),
  trustUsdc(pharmacy),
]);
log("siblings bought test USDC on the testnet DEX; payees trust USDC");

// --- Mama's passkey wallet (browser), created through the API forwarder ----------
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
const tab = await browser.newPage();
const relayed: { func: string; auth: string[] }[] = [];
tab.on("request", (r: { url(): string; method(): string; postData(): string | null }) => {
  if (r.url() === `${API}/relay` && r.method() === "POST" && r.postData())
    relayed.push(JSON.parse(r.postData() as string));
});
const cdp = await tab.context().newCDPSession(tab);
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
tab.on("pageerror", (e: Error) => log("pageerror", e.message));
await tab.goto(`http://localhost:${PAGE_PORT}/`);
await tab.waitForFunction(() => typeof window.createMama === "function");
const cfg = {
  rpcUrl: TESTNET.rpcUrl,
  passphrase: TESTNET.passphrase,
  relayerUrl: `${API}/relay`,
  simSource: funder.publicKey(),
  accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
};
const mama: string = await tab.evaluate((c: typeof cfg) => window.createMama(c), cfg);
log("Mama's passkey wallet", mama);
evidence.mamaWallet = mama;

// --- Deploy the pot and register it with the API -----------------------------------
{
  const acct = await server.getAccount(funder.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(funder);
  const s = await server.sendTransaction(tx);
  await waitFor(s.hash);
  txs.uploadWasm = s.hash;
}
evidence.wasmHash = wasmHash;

const USD = (s: string) => toUnits(s);
const m = (
  k: string,
  name: string,
  city: string,
  role: Role,
  weight: number,
  day: string,
  period: string,
): MemberInput => ({
  addr: k,
  name,
  city,
  role,
  weight,
  day_limit: USD(day),
  period_limit: USD(period),
});
const members = [
  m(tunde.publicKey(), "Tunde", "London", Role.Sibling, 3, "0", "0"),
  m(bisi.publicKey(), "Bisi", "Houston", Role.Sibling, 3, "0", "0"),
  m(kemi.publicKey(), "Kemi", "Toronto", Role.Sibling, 2, "0", "0"),
  m(dayo.publicKey(), "Dayo", "Lagos", Role.Carer, 1, "20", "100"),
  m(mama, "Mama", "Ibadan", Role.Parent, 0, "10", "60"),
];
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
        name: "Adeyemi family (live test)",
        day_secs: 86_400n,
        period_secs: 2_592_000n,
        approvals_needed: 1,
        reserve: 0n,
        emergency_wait: 0n,
      },
      members,
      payees: [{ addr: pharmacy.publicKey(), name: "Oja Pharmacy", limit: 0n }],
    },
    { ...opts(funder), wasmHash },
  )
).signAndSend();
const potId = deployed.result.options.contractId;
txs.deployPot = deployed.sendTransactionResponse?.hash ?? "";
const deployLedger = (await waitFor(txs.deployPot)).ledger;
evidence.pot = potId;
log("pot", potId, "at ledger", deployLedger);

const reg = await fetch(`${API}/pots`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: potId, fromLedger: deployLedger }),
});
expect("API registers the pot", reg.status, 201);
const notPot = await fetch(`${API}/pots`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: USDC_SAC }),
});
expect("API refuses a contract that is not a pot", notPot.status, 400);
const potAs = (kp: Keypair) => new Client({ ...opts(kp), contractId: potId });

// --- Money in ----------------------------------------------------------------------
txs.tundeContributes30 =
  (await (await potAs(tunde).contribute({ from: tunde.publicKey(), amount: USD("30") })).signAndSend())
    .sendTransactionResponse?.hash ?? "";
txs.bisiContributes20 =
  (await (await potAs(bisi).contribute({ from: bisi.publicKey(), amount: USD("20") })).signAndSend())
    .sendTransactionResponse?.hash ?? "";
const kemiW = wAddress(potId, 3);
{
  const acct = await server.getAccount(kemi.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: USDC_SAC,
        function: "transfer",
        args: [
          nativeToScVal(kemi.publicKey(), { type: "address" }),
          nativeToScVal(kemiW, { type: "address" }),
          nativeToScVal(USD("15"), { type: "i128" }),
        ],
      }),
    )
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(kemi);
  const s = await server.sendTransaction(tx);
  await waitFor(s.hash);
  txs.kemiDeposits15ToW = s.hash;
}
evidence.kemiW = kemiW;
const potRead = potAs(funder);
expect("pot balance after deposits", fromUnits((await potRead.balance()).result), "65.00");

// --- Money out: Mama, under and over her limit, through the API forwarder -------------
const payAsMama = (amount: string, note: string) =>
  tab.evaluate(
    ([p, to, a, n]: string[]) => window.payAsMama(p as string, to as string, a as string, n as string),
    [potId, pharmacy.publicKey(), USD(amount).toString(), note],
  ) as Promise<Record<string, unknown>>;
const small = await payAsMama("4", "Oja Pharmacy, blood pressure drugs");
expect("Mama pays 4 USDC", small.success, true);
txs.mamaPays4 = String(small.hash ?? "");
const big = await payAsMama("25", "Clinic visit and tests");
expect("Mama's 25 USDC request is submitted", big.success, true);
txs.mamaAsks25 = String(big.hash ?? "");
const held = (await potRead.bill({ id: 2n })).result;
expect(
  "bill 2 is held over the daily limit",
  [BillStatus[held.status], HoldReason[held.reason]],
  ["Held", "OverDayLimit"],
);

txs.kemiApproves =
  (await (await potAs(kemi).approve({ approver: kemi.publicKey(), bill_id: 2n })).signAndSend())
    .sendTransactionResponse?.hash ?? "";
expect("bill 2 after Kemi approves", BillStatus[(await potRead.bill({ id: 2n })).result.status], "Paid");

// --- What the forwarder refuses ---------------------------------------------------------
const refused = await fetch(`${API}/relay`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ xdr: "AAAA" }),
});
expect("forwarder refuses a raw transaction", refused.status, 400);

// --- What the API indexed ------------------------------------------------------------------
let view: Record<string, unknown> = {};
for (let i = 0; i < 20; i++) {
  view = await getJson(`/pots/${potId}`);
  const t = view.totals as Record<string, string> | undefined;
  if (t && t.in === USD("65").toString() && t.out === USD("29").toString()) break;
  await new Promise((r) => setTimeout(r, 2000));
}
const totals = view.totals as Record<string, unknown>;
expect(
  "API totals in/out/balance",
  [totals.in, totals.out, totals.balance].map((x) => fromUnits(BigInt(String(x)))),
  ["65.00", "29.00", "36.00"],
);
const viewMembers = view.members as { name: string; given: string; wAddress: string }[];
expect(
  "API credits each sibling, Kemi through her W address",
  viewMembers.map((x) => [x.name, fromUnits(BigInt(x.given))]),
  [
    ["Tunde", "30.00"],
    ["Bisi", "20.00"],
    ["Kemi", "15.00"],
    ["Dayo", "0.00"],
    ["Mama", "0.00"],
  ],
);
expect("API shows Kemi's W address", viewMembers[2]?.wAddress, kemiW);
const ledger = (await (await fetch(`${API}/pots/${potId}/ledger`)).json()) as {
  kind: string;
  via: string | null;
}[];
expect(
  "API ledger, newest first",
  ledger.map((r) => (r.via ? `${r.kind}:${r.via}` : r.kind)),
  ["paid", "approved", "held", "paid", "deposit:w", "deposit:app", "deposit:app"],
);
const bills = (await (await fetch(`${API}/pots/${potId}/bills`)).json()) as {
  note: string;
  status: number;
}[];
expect(
  "API bills read from the pot",
  bills.map((b) => [b.note, BillStatus[b.status]]),
  [
    ["Oja Pharmacy, blood pressure drugs", "Paid"],
    ["Clinic visit and tests", "Paid"],
  ],
);
const proof = await getJson("/proof");
expect("API counted sponsored submissions", proof.sponsored, 3);
const fx = await getJson("/fx");
log("fx", JSON.stringify(fx));

const mamaXlm = await server.getSACBalance(mama, Asset.native(), TESTNET.passphrase);
expect("Mama holds no XLM", mamaXlm.balanceEntry?.amount ?? "0", "0");

evidence.api = { totals, members: viewMembers, ledger, shares: view.shares, proof, fx };
evidence.failures = failures;
evidence.finishedAt = new Date().toISOString();
writeFileSync(OUT, `${JSON.stringify(evidence, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
writeFileSync(
  RELAY_FIXTURE,
  `${JSON.stringify({ pot: potId, accountWasmHash: cfg.accountWasmHash, relayed }, null, 2)}\n`,
);
log(`evidence written; ${relayed.length} relay requests recorded`);
await browser.close();
pageServer.close();
api.stop();
if (failures.length) {
  log(`${failures.length} check(s) failed`);
  process.exit(1);
}
log("all checks passed");
process.exit(0);
