// Makes the example family: one finished pot that the landing page and the README
// point to, so anybody can read a whole story without acting in it. It is made
// from the newest release and kept for as long as the network allows, about 180
// days. contracts/releases/index.json gets its address.
//
// Its members' keys are made here and never written down, so once this ends
// nobody can act in it, us included. It takes about twelve minutes: one of its
// emergencies has to go unanswered.
//   pnpm --filter @carepot/api example
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { MONTHS, permissionUntil, toUnits } from "@carepot/core";
import { once, open, ownKeys } from "../src/accounts.js";
import { BankDesk } from "../src/bank.js";
import { buyUsdcFor, server, USDC, USDC_SAC } from "../src/chain.js";
import { CAST, type Cast, GIFTS, makeFamily, shopsAt, WHO, type Who } from "../src/families.js";
import { Payers } from "../src/payers.js";
import { callPot, keepPot, potClient, putCode } from "../src/pots.js";
import { readReleases, wasmPath } from "../src/releases.js";

const releases = readReleases();
const release = releases.pot[0];
const file = release && wasmPath(release);
if (!release || !file) throw new Error("contracts/releases has no pot code");

const keys = ownKeys(null);
const payers = new Payers(
  keys.payers,
  once(async () => {
    await Promise.all(keys.payers.map((k) => open(k)));
  }),
);
const desk = new BankDesk(
  new DatabaseSync(":memory:"),
  keys.anchor.publicKey(),
  Buffer.from(keys.anchor.rawSecretKey()),
);
const cast: Cast = {
  people: keys.people,
  shops: shopsAt((bank, number) => desk.addressFor(bank, number)),
  taxi: keys.taxi.publicKey(),
};
console.log("accounts and test money…");
await Promise.all([keys.anchor, keys.taxi, ...Object.values(keys.people)].map((k) => open(k, [USDC])));
// Enough for all six of Kemi's months: they go on by themselves, with nobody left to sign.
await Promise.all(
  (Object.keys(GIFTS) as (keyof typeof GIFTS)[]).map((w) => buyUsdcFor(keys.people[w].publicKey(), "200")),
);
await putCode(payers, release.wasm, () => readFileSync(file));

const photo = readFileSync(new URL("../demo-receipts/market.jpg", import.meta.url));
const { pot, fromLedger, steps } = await makeFamily({
  payers,
  cast,
  wasmHash: release.wasm,
  receiptFor: () => createHash("sha256").update(photo).digest("hex"),
});
console.log(`pot ${pot}, from ledger ${fromLedger}`);

const client = potClient(pot);
const addr = Object.fromEntries(WHO.map((w) => [w, keys.people[w].publicKey()])) as Record<Who, string>;
const act = async (what: string, who: Who, fn: string, args: Record<string, unknown>) => {
  const { hash } = await callPot(payers, pot, keys.people[who], fn, args);
  steps.push({ what, hash });
  console.log(`${hash}  ${what}`);
};
const pay = (what: string, to: string, usdc: string, category: string, note: string) =>
  act(what, "mama", "pay", {
    spender: addr.mama,
    to,
    amount: toUnits(usdc),
    category,
    note,
    receipt: undefined,
  });
const emergency = (what: string, usdc: string, note: string) =>
  act(what, "mama", "emergency", {
    requester: addr.mama,
    to: cast.shops.clinic,
    amount: toUnits(usdc),
    note,
  });
const answer = (what: string, who: Who, fn: "approve" | "decline", id: bigint) =>
  act(what, who, fn, { [fn === "approve" ? "approver" : "by"]: addr[who], bill_id: id });

// Bills 1 and 2 come with the family: Mama's food shopping, and Dayo's generator service, which waits.
await emergency(
  "Mama raises an emergency of 8 USDC at the clinic, and nobody answers",
  "8",
  "Fell on the stairs, needs an X-ray",
);
await pay(
  "Mama pays the pharmacy 5 USDC, within her limits",
  cast.shops.pharmacy,
  "5",
  "medicine",
  "Oja Pharmacy, Blood pressure tablets",
);
await pay(
  "Mama asks for 25 USDC for the power vendor, over her 20 a day",
  cast.shops.power,
  "25",
  "bills",
  "Estate power vendor, Prepaid meter",
);
await answer("Tunde says yes, and the power vendor is paid", "tunde", "approve", 5n);
await act("Tunde gives the third yes, and Mama's daily limit becomes 30 USDC", "tunde", "vote", {
  by: addr.tunde,
  id: 2n,
  yes: true,
});
await pay(
  "Mama scans a code with the pharmacy's name and somebody else's account, and the payment waits",
  desk.addressFor("Opay", "0000009999"),
  "6",
  "medicine",
  "Oja Pharmacy, Cough syrup",
);
await answer("Tunde says no to it", "tunde", "decline", 6n);
await answer("Bisi says yes to Dayo's generator service", "bisi", "approve", 2n);
await emergency("Mama raises an emergency of 20 USDC at the clinic", "20", "Admission deposit");
await answer("Bisi says yes, and the clinic is paid", "bisi", "approve", 7n);
await act("Dayo logs a night at the clinic with Mama", "dayo", "log_care", {
  by: addr.dayo,
  kind: "night",
  minutes: 540,
  note: "Stayed with Mama at the clinic",
});
await act("Kemi signs once to give 25 USDC every month, and the first goes in", "kemi", "give_monthly", {
  by: addr.kemi,
  amount: toUnits("25"),
  months: MONTHS,
  until_ledger: permissionUntil((await server.getLatestLedger()).sequence),
});

console.log("waiting until the first emergency has gone unanswered for ten minutes…");
for (let tries = 1; ; tries++) {
  try {
    await act(
      "Nobody answered for ten minutes, so Kemi's phone sends it from the reserve",
      "kemi",
      "release",
      {
        by: addr.kemi,
        bill_id: 3n,
      },
    );
    break;
  } catch (e) {
    if (!/Contract, #42\)/.test((e as Error).message) || tries > 90) throw e;
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

// ---------------------------------------------------------------- is it the story we meant?
const PAID = 1;
const DECLINED = 2;
const [bills, proposals, balance] = await Promise.all([
  client.bills({ from_id: 1n, limit: 20 }).then((r) => r.result),
  client.proposals({ from_id: 1n, limit: 20 }).then((r) => r.result),
  client.balance().then((r) => r.result),
]);
const ends = bills.map((b) => b.status).join();
const wanted = [PAID, PAID, PAID, PAID, PAID, DECLINED, PAID].join();
if (ends !== wanted || proposals.some((p) => p.status !== PAID) || balance !== toUnits("36"))
  throw new Error(`not the story it should be: bills ${ends}, balance ${balance}`);
if (bills[2]?.approvals.length !== 0) throw new Error("the unanswered emergency has an approval");

const until = await keepPot(
  payers,
  pot,
  USDC_SAC,
  steps.map((s) => s.hash),
);
const days = Math.floor(((until - (await server.getLatestLedger()).sequence) * 5) / 86_400);
console.log(`${steps.length} transactions; the network keeps all of it for about ${days} days`);

const index = new URL("../../../contracts/releases/index.json", import.meta.url);
writeFileSync(index, `${JSON.stringify({ ...releases, example: { pot, fromLedger } }, null, 2)}\n`);
const evidence = fileURLToPath(new URL("../../../private/evidence/", import.meta.url));
if (existsSync(evidence))
  writeFileSync(
    `${evidence}example.json`,
    `${JSON.stringify({ at: new Date().toISOString(), release: release.version, wasm: release.wasm, pot, fromLedger, members: Object.fromEntries(WHO.map((w) => [CAST[w].name, addr[w]])), keptForDays: days, steps }, null, 2)}\n`,
  );
