// Live end-to-end test of the pot on Stellar testnet (milestone M1).
// Siblings are throwaway G keys; Mama is a passkey smart account in Chromium
// (CDP virtual authenticator) whose fees are sponsored through OZ Channels.
// Writes evidence to private/evidence/live-pot-e2e.json. Keys stay in memory.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { fromUnits, toUnits, wAddress } from "@carepot/core";
import { BillStatus, Client, HoldReason, type MemberInput, Role } from "@carepot/pot-client";
import { ChannelsClient } from "@openzeppelin/relayer-plugin-channels";
import { contract, Keypair, nativeToScVal, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { build } from "esbuild";
import { friendbot, getUsdc, server, TESTNET, trustUsdc, USDC_SAC, waitFor, XLM_SAC } from "../src/chain.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const WASM = `${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`;
const OUT = `${root}private/evidence/live-pot-e2e.json`;
const PORT = 5181;
const log = (...a: unknown[]) => console.log("[live]", ...a);
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), txs: {} };
const txs = evidence.txs as Record<string, string>;

// --- OZ Channels forwarder (fee sponsoring), local -------------------------
const gen = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
  string,
  string
>;
const apiKey = gen.apiKey ?? gen.api_key ?? gen.key ?? gen.token;
if (!apiKey) throw new Error("no Channels key");
const channels = new ChannelsClient({ baseUrl: "https://channels.openzeppelin.com/testnet", apiKey });
let sponsored = 0;

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./live-page.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  define: { global: "globalThis" },
  logLevel: "error",
});
const page = `<!doctype html><meta charset="utf-8"><script type="module" src="/b.js"></script>`;
const srv = http.createServer(async (req, res) => {
  if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page);
  if (req.url === "/b.js")
    return res.writeHead(200, { "content-type": "text/javascript" }).end(bundle.outputFiles[0]?.text);
  if (req.url === "/relay" && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    const b = JSON.parse(body);
    try {
      sponsored++;
      const r = b.xdr
        ? await channels.submitTransaction({ xdr: b.xdr })
        : await channels.submitSorobanTransaction({ func: b.func, auth: b.auth });
      return res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          success: true,
          data: { transactionId: r.transactionId, hash: r.hash, status: r.status },
        }),
      );
    } catch (e) {
      return res
        .writeHead(400, { "content-type": "application/json" })
        .end(JSON.stringify({ success: false, error: String((e as Error).message).slice(0, 400) }));
    }
  }
  res.writeHead(404).end();
});
await new Promise<void>((r) => srv.listen(PORT, r));

// --- People ----------------------------------------------------------------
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

// --- Mama's passkey wallet (browser) ----------------------------------------
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
const tab = await browser.newPage();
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
await tab.goto(`http://localhost:${PORT}/`);
await tab.waitForFunction(() => typeof window.createMama === "function");
const cfg = {
  rpcUrl: TESTNET.rpcUrl,
  passphrase: TESTNET.passphrase,
  relayerUrl: `http://localhost:${PORT}/relay`,
  simSource: funder.publicKey(),
  accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
};
const mama: string = await tab.evaluate((c: typeof cfg) => window.createMama(c), cfg);
log("Mama's passkey wallet", mama);
evidence.mamaWallet = mama;

// --- Deploy the pot ----------------------------------------------------------
const wasm = readFileSync(WASM);
const upload = await (async () => {
  const acct = await server.getAccount(funder.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(funder);
  const s = await server.sendTransaction(tx);
  await waitFor(s.hash);
  return s.hash;
})();
txs.uploadWasm = upload;
const wasmHash = createHash("sha256").update(wasm).digest("hex");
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
const signer = (kp: Keypair) => contract.basicNodeSigner(kp, TESTNET.passphrase);
const opts = (kp: Keypair) => ({
  rpcUrl: TESTNET.rpcUrl,
  networkPassphrase: TESTNET.passphrase,
  publicKey: kp.publicKey(),
  ...signer(kp),
});
const deployTx = await Client.deploy(
  {
    token: USDC_SAC,
    config: {
      name: "Adeyemi family (live test)",
      day_secs: 86_400n,
      period_secs: 2_592_000n,
      approvals_needed: 1,
    },
    members,
  },
  { ...opts(funder), wasmHash },
);
const deployed = await deployTx.signAndSend();
const potId = deployed.result.options.contractId;
txs.deployPot = deployed.sendTransactionResponse?.hash ?? "";
evidence.pot = potId;
log("pot", potId);
const potAs = (kp: Keypair) => new Client({ ...opts(kp), contractId: potId });

// --- Money in ---------------------------------------------------------------
const c1 = await (
  await potAs(tunde).contribute({ from: tunde.publicKey(), amount: USD("30") })
).signAndSend();
txs.tundeContributes30 = c1.sendTransactionResponse?.hash ?? "";
const c2 = await (await potAs(bisi).contribute({ from: bisi.publicKey(), amount: USD("20") })).signAndSend();
txs.bisiContributes20 = c2.sendTransactionResponse?.hash ?? "";
// Kemi pays to her own W address (member 3) with a plain USDC transfer.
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
const bal1 = (await potRead.balance()).result;
log("pot balance after deposits", fromUnits(bal1), "USDC (expect 65.00)");

// --- Money out: Mama, under and over her limit --------------------------------
const payAsMama = (amount: string, note: string) =>
  tab.evaluate(
    ([p, to, a, n]: string[]) => window.payAsMama(p as string, to as string, a as string, n as string),
    [potId, pharmacy.publicKey(), USD(amount).toString(), note],
  ) as Promise<Record<string, unknown>>;
const small = await payAsMama("4", "Medplus, blood pressure drugs");
log("Mama pays 4 USDC:", small.success ? "SUCCESS" : "FAILED", small.hash ?? small.error);
txs.mamaPays4 = String(small.hash ?? "");
const big = await payAsMama("25", "Clinic visit and tests");
log(
  "Mama asks for 25 USDC:",
  big.success ? "SUBMITTED" : "FAILED",
  big.hash ?? big.error,
  JSON.stringify(big.simulated),
);
txs.mamaAsks25 = String(big.hash ?? "");

const held = (await potRead.bill({ id: 2n })).result;
log("bill 2:", BillStatus[held.status], HoldReason[held.reason]);

// --- Kemi approves ------------------------------------------------------------
const ap = await (await potAs(kemi).approve({ approver: kemi.publicKey(), bill_id: 2n })).signAndSend();
txs.kemiApproves = ap.sendTransactionResponse?.hash ?? "";
const after = (await potRead.bill({ id: 2n })).result;
log("bill 2 after Kemi:", BillStatus[after.status]);

// --- Checks ---------------------------------------------------------------------
const payee = (await potRead.balance()).result; // pot
const pharmacyBal = await (async () => {
  const a = await fetch(`${TESTNET.horizonUrl}/accounts/${pharmacy.publicKey()}`).then((r) => r.json());
  const line = (a.balances as { asset_code?: string; balance: string }[]).find(
    (b) => b.asset_code === "USDC",
  );
  return line?.balance ?? "0";
})();
const mamaXlm = await server.getSACBalance(
  mama,
  (await import("@stellar/stellar-sdk")).Asset.native(),
  TESTNET.passphrase,
);
const result = {
  potBalance: fromUnits(payee),
  pharmacyUsdc: pharmacyBal,
  mamaXlm: mamaXlm.balanceEntry?.amount ?? "0 (no balance entry)",
  sponsoredSubmissions: sponsored,
  bill1: (await potRead.bill({ id: 1n })).result.status,
  bill2: after.status,
};
evidence.result = result;
evidence.xlmSac = XLM_SAC;
log("RESULT", JSON.stringify(result));
evidence.finishedAt = new Date().toISOString();
writeFileSync(OUT, `${JSON.stringify(evidence, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
log("evidence written to", OUT);
await browser.close();
srv.close();
