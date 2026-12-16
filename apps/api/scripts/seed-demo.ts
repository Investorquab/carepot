// Creates the demo family on Stellar testnet: five members, five payees, one pot,
// and a first stretch of real activity (deposits through W addresses and the app,
// payments within limits, held bills that siblings approve or decline, one
// cancelled, one left waiting). All of it happens now, on testnet; nothing is
// backdated. Writes the members' and payees' testnet keys to data/demo-keys.json
// (git-ignored, mode 600) for the API's demo actions. Never prints a secret.
//
//   pnpm --filter @carepot/api seed:demo          (refuses if the file exists)
//   pnpm --filter @carepot/api seed:demo --fresh  (replaces it)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { toUnits, wAddress } from "@carepot/core";
import { Client, type MemberInput, Role } from "@carepot/pot-client";
import { contract, Keypair, nativeToScVal, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { friendbot, getUsdc, server, TESTNET, trustUsdc, USDC_SAC, waitFor } from "../src/chain.js";
import type { DemoSecrets } from "../src/demo.js";
import { KEEPER_PAYEES } from "../src/keeper.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const WASM = `${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`;
const OUT = fileURLToPath(new URL("../data/demo-keys.json", import.meta.url));
const EVIDENCE = `${root}private/evidence/demo-seed.json`;
const log = (...a: unknown[]) => console.log("[seed]", ...a);

if (existsSync(OUT) && !process.argv.includes("--fresh")) {
  log(`${OUT} exists; pass --fresh to make a new demo family`);
  process.exit(1);
}

const people = {
  tunde: Keypair.random(),
  bisi: Keypair.random(),
  kemi: Keypair.random(),
  dayo: Keypair.random(),
  mama: Keypair.random(),
};
const payees = {
  pharmacy: { name: "Oja Pharmacy", kp: Keypair.random() },
  clinic: { name: KEEPER_PAYEES.clinic, kp: Keypair.random() },
  market: { name: KEEPER_PAYEES.market, kp: Keypair.random() },
  power: { name: "Estate power vendor", kp: Keypair.random() },
  taxi: { name: "Ade's taxi", kp: Keypair.random() },
};
const deployer = Keypair.random();
const txs: { what: string; hash: string }[] = [];

const all = [deployer, ...Object.values(people), ...Object.values(payees).map((p) => p.kp)];
for (const k of all) await friendbot(k.publicKey());
log(`funded ${all.length} testnet accounts`);
await Promise.all([
  getUsdc(people.tunde, "150"),
  getUsdc(people.bisi, "130"),
  getUsdc(people.kemi, "100"),
  trustUsdc(people.dayo),
  trustUsdc(people.mama),
  ...Object.values(payees).map((p) => trustUsdc(p.kp)),
]);
log("siblings bought test USDC on the testnet DEX; payees trust USDC");

// --- The pot ---------------------------------------------------------------------
const wasm = readFileSync(WASM);
const wasmHash = createHash("sha256").update(wasm).digest("hex");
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
const member = (
  kp: Keypair,
  name: string,
  city: string,
  role: Role,
  weight: number,
  day: string,
  period: string,
): MemberInput => ({
  addr: kp.publicKey(),
  name,
  city,
  role,
  weight,
  day_limit: U(day),
  period_limit: U(period),
});
const members = [
  member(people.tunde, "Tunde", "London", Role.Sibling, 3, "0", "0"),
  member(people.bisi, "Bisi", "Houston", Role.Sibling, 3, "0", "0"),
  member(people.kemi, "Kemi", "Toronto", Role.Sibling, 2, "0", "0"),
  member(people.dayo, "Dayo", "Ibadan", Role.Carer, 1, "20", "150"),
  member(people.mama, "Mama", "Ibadan", Role.Parent, 0, "40", "250"),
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
      config: { name: "Adeyemi family", day_secs: 86_400n, period_secs: 2_592_000n, approvals_needed: 1 },
      members,
    },
    { ...opts(deployer), wasmHash },
  )
).signAndSend();
const pot = deployed.result.options.contractId;
const deployHash = deployed.sendTransactionResponse?.hash ?? "";
const fromLedger = (await waitFor(deployHash)).ledger;
txs.push({ what: "deploy pot", hash: deployHash });
log("pot", pot, "at ledger", fromLedger);

// Write the keys now, so a failure later still leaves a usable demo.
const secrets: DemoSecrets = {
  pot,
  fromLedger,
  members: [
    { name: "Tunde", secret: people.tunde.secret() },
    { name: "Bisi", secret: people.bisi.secret() },
    { name: "Kemi", secret: people.kemi.secret() },
    { name: "Dayo", secret: people.dayo.secret() },
    { name: "Mama", secret: people.mama.secret() },
  ],
  payees: Object.values(payees).map((p) => ({ name: p.name, secret: p.kp.secret() })),
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
log(`keys written to ${OUT}`);

// --- Activity ------------------------------------------------------------------------
const as = (kp: Keypair) => new Client({ ...opts(kp), contractId: pot });
const sent = async (
  what: string,
  p: Promise<{ signAndSend(): Promise<{ sendTransactionResponse?: { hash: string } }> }>,
) => {
  const r = await (await p).signAndSend();
  const hash = r.sendTransactionResponse?.hash ?? "";
  txs.push({ what, hash });
  log(what);
  return r as { sendTransactionResponse?: { hash: string }; result?: unknown };
};
const give = (kp: Keypair, name: string, amount: string) =>
  sent(`${name} adds ${amount} in the app`, as(kp).contribute({ from: kp.publicKey(), amount: U(amount) }));
const toW = async (kp: Keypair, name: string, muxId: number, amount: string) => {
  const acct = await server.getAccount(kp.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: USDC_SAC,
        function: "transfer",
        args: [
          nativeToScVal(kp.publicKey(), { type: "address" }),
          nativeToScVal(wAddress(pot, muxId), { type: "address" }),
          nativeToScVal(U(amount), { type: "i128" }),
        ],
      }),
    )
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(kp);
  const s = await server.sendTransaction(tx);
  await waitFor(s.hash);
  txs.push({ what: `${name} sends ${amount} to their W address`, hash: s.hash });
  log(`${name} sends ${amount} to their W address`);
};
type Payee = keyof typeof payees;
const pay = async (kp: Keypair, who: string, to: Payee, amount: string, category: string, note: string) => {
  const r = await sent(
    `${who} pays ${amount} to ${payees[to].name} (${note})`,
    as(kp).pay({
      spender: kp.publicKey(),
      to: payees[to].kp.publicKey(),
      amount: U(amount),
      category,
      note,
      receipt: undefined,
    }),
  );
  return BigInt((r.result as { bill_id: bigint }).bill_id);
};
const approve = (kp: Keypair, name: string, id: bigint) =>
  sent(`${name} approves bill ${id}`, as(kp).approve({ approver: kp.publicKey(), bill_id: id }));
const { tunde, bisi, kemi, dayo, mama } = people;

await toW(tunde, "Tunde", 1, "60");
await toW(bisi, "Bisi", 2, "50");
await give(kemi, "Kemi", "30");
await pay(mama, "Mama", "pharmacy", "9", "medicine", "Blood pressure tablets, one month");
await pay(mama, "Mama", "market", "12", "food", "Foodstuff for the week");
await pay(dayo, "Dayo", "taxi", "4", "transport", "Taxi to the clinic with Mama");
await give(tunde, "Tunde", "40");
const checkUp = await pay(mama, "Mama", "clinic", "45", "hospital", "Check-up and blood tests");
await approve(tunde, "Tunde", checkUp);
await pay(mama, "Mama", "taxi", "3", "transport", "Taxi to church and back");
await toW(kemi, "Kemi", 3, "40");
await pay(dayo, "Dayo", "pharmacy", "7", "medicine", "Glucose test strips");
await pay(mama, "Mama", "power", "8", "bills", "Prepaid power token");
const generator = await pay(mama, "Mama", "power", "30", "bills", "Generator repair");
await approve(bisi, "Bisi", generator);
await give(bisi, "Bisi", "40");
const tank = await pay(dayo, "Dayo", "power", "25", "bills", "Water tank cleaning");
await approve(tunde, "Tunde", tank);
const phone = await pay(dayo, "Dayo", "market", "50", "other", "New phone");
await sent(`Kemi declines bill ${phone}`, as(kemi).decline({ by: kemi.publicKey(), bill_id: phone }));
const physio = await pay(mama, "Mama", "clinic", "48", "hospital", "Physiotherapy, four sessions");
await approve(kemi, "Kemi", physio);
await pay(dayo, "Dayo", "market", "3", "food", "Fruit and water");
const fees = await pay(mama, "Mama", "market", "20", "school", "School books for Tolu");
await sent(`Mama cancels bill ${fees}`, as(mama).cancel({ by: mama.publicKey(), bill_id: fees }));
await pay(mama, "Mama", "pharmacy", "4", "medicine", "Eye drops");
await pay(mama, "Mama", "clinic", "35", "hospital", "Dental check-up");

const balance = (await as(tunde).balance()).result;
log(`done: ${txs.length} transactions; pot balance ${Number(balance) / 1e7} USDC; one bill left waiting`);
mkdirSync(dirname(EVIDENCE), { recursive: true });
writeFileSync(
  EVIDENCE,
  `${JSON.stringify({ at: new Date().toISOString(), pot, fromLedger, wasmHash, txs }, null, 2)}\n`,
);
log(`evidence in ${EVIDENCE}`);
