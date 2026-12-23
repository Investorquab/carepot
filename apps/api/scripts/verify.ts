// Checks Carepot without a key, an account or a server of your own:
//   pnpm verify                          against https://carepot.vercel.app
//   CAREPOT_API=http://… pnpm verify     against another server
//
// It asks the site for a demo family, like a visitor does, then reads everything
// it says "ok" about from Stellar's public testnet RPC, not from Carepot's server.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { wAddress } from "@carepot/core";
import { Errors, HoldReason, Role } from "@carepot/pot-client";
import { Address, Keypair } from "@stellar/stellar-sdk";
import { ask as askContract, retry, server, USDC_SAC } from "../src/chain.js";
import { potClient } from "../src/pots.js";
import { readReleases, wasmPath } from "../src/releases.js";

const API = (process.env.CAREPOT_API ?? "https://carepot.vercel.app/api").replace(/\/+$/, "");
const failures: string[] = [];
/** What was done, and the network fee it cost, in XLM. */
const steps: { what: string; hash: string; fee?: number }[] = [];
const say = (s = "") => console.log(s);
const check = (what: string, ok: boolean, detail = "") => {
  say(`  ${ok ? "ok  " : "FAIL"}  ${what}${detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures.push(what);
};
const link = (hash: string) => {
  const fee = steps.find((s) => s.hash === hash)?.fee;
  return `https://stellar.expert/explorer/testnet/tx/${hash}${fee ? `\n        fee ${fee.toFixed(4)} XLM` : ""}`;
};
const U = (n: number) => BigInt(n) * 10_000_000n;

async function ask<T>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const r = await fetch(`${API}${path}`, {
    ...(body === undefined
      ? {}
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(90_000),
  });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as T };
}

// ---------------------------------------------------------------- a family
say(`Carepot, checked from the outside. Server: ${API}\n`);
say("A family of our own");
type Demo = { members: { name: string; addr: string }[]; payees: { name: string; addr: string }[] };
const demo = (await ask<Demo>("/demo")).body;
if (!demo.members) throw new Error(`the demo isn't available at ${API}`);
let family: { pot?: string; token?: string; error?: string } = {};
for (let i = 0; i < 60 && !family.pot; i++) {
  if (i) await new Promise((r) => setTimeout(r, 2000));
  family = (await ask<typeof family>("/demo/start", {})).body;
  if (family.error) throw new Error(family.error);
}
if (!family.pot) throw new Error("no family was ready after two minutes");
const pot = family.pot;
const who = (name: string) => demo.members.find((m) => m.name === name)?.addr as string;
const shop = (name: string) => demo.payees.find((p) => p.name === name)?.addr as string;
const [mama, tunde, bisi, kemi] = ["Mama", "Tunde", "Bisi", "Kemi"].map(who) as [
  string,
  string,
  string,
  string,
];
const client = potClient(pot);
const info = (await retry(() => client.info())).result;
check(
  "the site gave this visitor a pot nobody else is using",
  info.members.length === 5 && info.members.every((m) => demo.members.some((d) => d.addr === m.addr)),
  `https://stellar.expert/explorer/testnet/contract/${pot}`,
);

// ---------------------------------------------------------------- the code
say("\nThe contract it runs, as the network has it");
const release = readReleases().pot[0];
if (!release) throw new Error("no release listed in contracts/releases/index.json");
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const wasm = await retry(() => server.getContractWasmByContractId(pot));
check(
  `it is the code listed as ${release.version} in contracts/releases`,
  sha256(wasm) === release.wasm,
  sha256(wasm),
);
const file = wasmPath(release);
if (file)
  check(`contracts/releases/${release.file} is the same code`, sha256(readFileSync(file)) === release.wasm);
const code = new WebAssembly.Module(new Uint8Array(wasm));
// The network functions the code can call. "l.6" and "l.j" are the two that replace a contract's own code.
const uses = WebAssembly.Module.imports(code).map((i) => `${i.module}.${i.name}`);
check(
  "nobody can swap it for other code: it doesn't contain the call that does that",
  uses.length > 0 && !uses.includes("l.6") && !uses.includes("l.j"),
);
const fns = WebAssembly.Module.exports(code)
  .filter((e) => e.kind === "function" && !e.name.startsWith("_"))
  .map((e) => e.name);
check(
  "it has no owner, admin, pause or withdraw function",
  fns.length > 0 && !fns.some((f) => /admin|owner|upgrade|pause|withdraw|mint|migrate/i.test(f)),
  fns.join(", "),
);

// ---------------------------------------------------------------- the rules
say("\nWhat the contract answers (asked, not sent)");
const errorName = (e: unknown) => {
  const n = /Error\(Contract, #(\d+)\)/.exec(String((e as Error)?.message ?? e))?.[1];
  return n ? ((Errors as Record<number, { message: string }>)[Number(n)]?.message ?? `error ${n}`) : "";
};
/** What the pot would do, or the name of the error it would give. */
async function would(call: () => Promise<{ result: unknown; simulation?: unknown }>): Promise<unknown> {
  const tx = await retry(call);
  const refused = (tx.simulation as { error?: string } | undefined)?.error;
  if (refused) return errorName(refused) || refused;
  try {
    const r = tx.result as { unwrap?: () => unknown };
    return typeof r?.unwrap === "function" ? r.unwrap() : r;
  } catch (e) {
    return errorName(e) || (e as Error).message;
  }
}
const pay = (spender: string, to: string, usdc: number) =>
  would(() => client.pay({ spender, to, amount: U(usdc), category: "bills", note: "", receipt: undefined }));
const waits = (r: unknown, why: HoldReason) =>
  (r as { status: number; reason: number }).status === 0 && (r as { reason: number }).reason === why;
const stranger = Keypair.random().publicKey();
const [fits, tooMuch, newPayee, sibling, outsider, broke, self] = await Promise.all([
  pay(mama, shop("Oja Pharmacy"), 5),
  pay(mama, shop("Estate power vendor"), 25),
  pay(mama, stranger, 5),
  pay(tunde, shop("Oja Pharmacy"), 5),
  pay(stranger, shop("Oja Pharmacy"), 5),
  pay(mama, shop("Oja Pharmacy"), 5000),
  pay(mama, pot, 5),
]);
check("Mama pays the pharmacy 5 USDC: goes through at once", (fits as { status: number }).status === 1);
check(
  "Mama pays the power vendor 25: waits, because her limit is 20 a day",
  waits(tooMuch, HoldReason.OverDayLimit),
);
check(
  "Mama pays someone new 5: waits, because the family doesn't know them",
  waits(newPayee, HoldReason.NewPayee),
);
check(
  "Tunde asks the pot to pay 5: waits, because no sibling can spend alone",
  waits(sibling, HoldReason.OverDayLimit),
);
check("a stranger tries to spend from the pot: refused", outsider === "NotMember", String(outsider));
check("Mama tries to pay more than there is: refused", broke === "InsufficientFunds", String(broke));
check("Mama tries to pay the pot itself: refused", self === "PayToPot", String(self));

// ---------------------------------------------------------------- for real
say("\nThe same for real (every line is a testnet transaction)");
async function act(what: string, body: Record<string, unknown>, then: () => Promise<boolean>) {
  const r = await ask<{ success?: boolean; data?: { hash?: string }; error?: string }>("/demo/act", {
    pot,
    token: family.token,
    ...body,
  });
  const hash = r.body.data?.hash;
  if (!r.body.success || !hash) return check(what, false, r.body.error ?? `HTTP ${r.status}`);
  steps.push({ what, hash });
  await settled(hash);
  check(what, await then(), link(hash));
}
async function settled(hash: string) {
  for (let i = 0; i < 30; i++) {
    const t = await retry(() => server.getTransaction(hash));
    if (t.status === "SUCCESS") {
      const step = steps.find((s) => s.hash === hash);
      if (step) step.fee = Number(t.resultXdr.feeCharged) / 1e7;
      return;
    }
    if (t.status === "FAILED") throw new Error(`the network undid ${hash}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const lastBill = async () => {
  const next = (await retry(() => client.info())).result.next_bill_id;
  return (await retry(() => client.bill({ id: next - 1n }))).result;
};
const bill = async (id: bigint) => (await retry(() => client.bill({ id }))).result;
const balance = async () => (await retry(() => client.balance())).result;

await act(
  "Mama pays the pharmacy 5 USDC, and it is paid",
  {
    as: mama,
    method: "pay",
    to: shop("Oja Pharmacy"),
    amount: "5",
    category: "medicine",
    note: "Blood pressure tablets",
  },
  async () => {
    const b = await lastBill();
    return b.status === 1 && b.to === shop("Oja Pharmacy") && b.amount === U(5);
  },
);
let held = 0n;
await act(
  "Mama pays the power vendor 25, and it waits for the family",
  {
    as: mama,
    method: "pay",
    to: shop("Estate power vendor"),
    amount: "25",
    category: "bills",
    note: "Prepaid meter",
  },
  async () => {
    const b = await lastBill();
    held = b.id;
    return b.status === 0 && b.reason === HoldReason.OverDayLimit;
  },
);
const own = await would(() => client.approve({ approver: mama, bill_id: held }));
check("Mama can't approve it herself", typeof own === "string" && own !== "", String(own));
await act(
  "Tunde approves, and it is paid",
  { as: tunde, method: "approve", billId: held.toString() },
  async () => (await bill(held)).status === 1,
);
await act(
  "Tunde gives the third yes to raise Mama's limit, and the rule changes",
  { as: tunde, method: "vote", id: "2", yes: true },
  async () => {
    const m = (await retry(() => client.info())).result.members.find((x) => x.role === Role.Parent);
    return m?.day_limit === U(30);
  },
);
let sos = 0n;
await act(
  "Mama asks for 20 for the clinic as an emergency",
  {
    as: mama,
    method: "emergency",
    to: shop("Ring Road Clinic"),
    amount: "20",
    note: "Chest pain, going now",
  },
  async () => {
    const b = await lastBill();
    sos = b.id;
    return b.status === 0 && b.reason === HoldReason.Emergency;
  },
);
await act(
  "Bisi says yes, and the clinic is paid",
  { as: bisi, method: "approve", billId: sos.toString() },
  async () => (await bill(sos)).status === 1,
);

// ---------------------------------------------------------------- every month
say("\nMoney that goes in by itself");
const beforeKemi = await balance();
/** How much the token lets this pot take from Kemi's account. */
const allowed = () =>
  retry(() =>
    askContract<bigint>(USDC_SAC, "allowance", new Address(kemi).toScVal(), new Address(pot).toScVal()),
  );
await act(
  "Kemi signs once to give 10 USDC every month, and the first goes in",
  { as: kemi, method: "give_monthly", amount: "10" },
  async () => {
    const m = (await retry(() => client.monthly())).result.find((x) => x.by === kemi);
    return m?.left === 5 && (await balance()) === beforeKemi + U(10);
  },
);
check(
  "the token lets this pot take the five that are left, 50 USDC, and no more",
  (await allowed()) === U(50),
);
const early = await would(() => client.collect({ from: kemi }));
check("somebody tries to take the next one today: refused", early === "NotDue", String(early));
await act(
  "Kemi stops it, and the token's permission is gone",
  { as: kemi, method: "stop_monthly" },
  async () => (await allowed()) === 0n,
);

// ---------------------------------------------------------------- the bank
say("\nThe bank side (the bank is pretend, the USDC is real testnet USDC)");
const before = await balance();
const kemisAddress = wAddress(pot, info.members.find((m) => m.addr === kemi)?.mux_id ?? 0);
const start = await ask<{ id: string; how: string; error?: string }>("/sep6/deposit", {
  asset_code: "USDC",
  account: kemisAddress,
  amount: "10",
  currency: "CAD",
});
const paid = await ask<{ stellar_transaction_id?: string; error?: string }>("/sep6/mock/arrived", {
  id: start.body.id,
});
const inHash = paid.body.stellar_transaction_id;
if (inHash) {
  steps.push({ what: "Kemi's bank transfer arrives at Kemi's own deposit address", hash: inHash });
  await settled(inHash);
}
check(
  "Kemi's bank transfer adds 10 USDC through Kemi's own deposit address",
  !!inHash && (await balance()) === before + U(10),
  inHash ? link(inHash) : (paid.body.error ?? start.body.error),
);
type Payout = { to: string; label: string; ngn: number; tx: string };
let payouts: Payout[] = [];
for (let i = 0; i < 15; i++) {
  payouts = (await ask<Payout[]>(`/pots/${pot}/payouts`)).body;
  if (Array.isArray(payouts) && steps.filter((s) => payouts.some((p) => p.tx === s.hash)).length >= 3) break;
  await new Promise((r) => setTimeout(r, 2000));
}
for (const name of ["Oja Pharmacy", "Estate power vendor", "Ring Road Clinic"]) {
  const p = payouts.find((x) => x.to === shop(name) && steps.some((s) => s.hash === x.tx));
  check(
    `the bank sent naira on to ${name}, read from the id in the payment`,
    !!p,
    p ? `₦${p.ngn.toLocaleString("en")} to ${p.label} (no real naira)` : "no payout found",
  );
}

const fees = steps.reduce((sum, s) => sum + (s.fee ?? 0), 0);
say(
  failures.length
    ? `\nFAILED: ${failures.join("; ")}`
    : `\nAll good. ${steps.length} transactions, all on testnet for anyone to check. Their network fees came to ${fees.toFixed(4)} XLM.`,
);
const evidence = fileURLToPath(new URL("../../../private/evidence/", import.meta.url));
if (existsSync(evidence))
  writeFileSync(
    `${evidence}verify.json`,
    `${JSON.stringify({ at: new Date().toISOString(), api: API, pot, code: sha256(wasm), steps, failures }, null, 2)}\n`,
  );
process.exit(failures.length ? 1 : 0);
