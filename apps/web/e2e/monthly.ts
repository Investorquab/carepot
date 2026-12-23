// A monthly payment, on Stellar testnet. Kemi signs once, with a passkey: her
// share goes into the pot now and again every month. A month lasts 100 seconds
// here, so the run sees the next one go in with nobody pressing anything. Then her
// account is short, her phone tells her so, and she stops it.
//   pnpm --filter @carepot/web e2e:monthly
import { Address } from "@stellar/stellar-sdk";
import { ask, retry, USDC_SAC } from "../../api/src/chain.js";
import { pushServiceForPhones, WITH_NOTIFICATIONS } from "./ringing.js";
import { channelsKey, stage } from "./stage.js";
import { account, makePot, parent, sendTo, sibling } from "./testnet.js";

const MONTH = 100;
const service = await pushServiceForPhones();
const s = await stage(
  "monthly",
  { channelsKey: await channelsKey(), pushServices: [service.origin] },
  WITH_NOTIFICATIONS,
);
const { app, check, said, shot } = s;
const txs: Record<string, string> = {};

let bell: Awaited<ReturnType<typeof service.canRing>> | undefined;
const [kemi, tunde, mama, funder] = await Promise.all([
  s.signUp("Kemi", async (page) => {
    bell = await service.canRing(page, "kemi", app);
    // Chrome makes passkeys only for the tab in front.
    await page.bringToFront();
  }),
  account(),
  account(),
  account({ usdc: "70" }),
]);
if (!bell) throw new Error("no phone that rings");
const pot = await makePot({
  members: [
    sibling(tunde.publicKey(), "Tunde", "London", { share: 3 }),
    sibling(kemi.addr, "Kemi", "Toronto", { share: 2 }),
    parent(mama.publicKey(), "Mama", "Ibadan", { day: "10", month: "60" }),
  ],
  payees: [],
  month: BigInt(MONTH),
});
s.log("pot", pot.pot);
check("the pot is registered with the server", (await s.register(pot)).status === 201);
// Her share of a month is 2 parts in 5 of 60 USDC. She has enough for two of them, not for three.
await sendTo(funder, kemi.addr, "60");

const usdc = async (what: "balance" | "allowance", ...who: string[]) =>
  Number(
    (await retry(() => ask<bigint>(USDC_SAC, what, ...who.map((w) => new Address(w).toScVal())))) ?? 0n,
  ) / 1e7;
const running = async () => (await retry(() => pot.client.monthly())).result[0];
/** What the pot answers a stranger who tries to take Kemi's payment now. */
const collectNow = async () => {
  const tx = await retry(() => pot.client.collect({ from: kemi.addr }));
  const refused = (tx.simulation as { error?: string } | undefined)?.error;
  return refused ? (/Contract, #\d+/.exec(refused)?.[0] ?? refused) : "taken";
};
const until = async (what: () => Promise<boolean>, secs: number) => {
  for (const end = Date.now() + secs * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 2000)))
    if (await what()) return true;
  return what();
};

// --- She signs once
const p = kemi.page;
const home = `${app}/pot/${pot.pot}`;
await p.goto(home);
await bell.turnOn(p);
await p.getByRole("link", { name: "Add money, once or every month" }).click({ timeout: 60_000 });
await p.getByRole("button", { name: /^Your share of a month: C\$/ }).click({ timeout: 60_000 });
await p.getByRole("button", { name: "Every month", exact: true }).click();
await shot(p, "monthly-choose");
await p.getByRole("button", { name: "Give every month" }).click();
const started = await said(p, "Every month from now on");
txs.signed = started.tx;
const first = await running();
check(
  "one passkey signature: the first month is in, five more to go",
  first?.left === 5 && Math.abs((await usdc("balance", pot.pot)) - 24) < 0.02,
  started.text,
);
check(
  "the token lets this pot take those five payments and no more",
  Math.abs((await usdc("allowance", kemi.addr, pot.pot)) - 5 * 24) < 0.1,
);
check("nobody can take the next one early", (await collectNow()) === "Contract, #47", await collectNow());
await p.getByTestId("monthly").getByText("5 more to go.").waitFor({ timeout: 60_000 });
await shot(p, "monthly-running");

// --- Nobody presses anything
const second = await until(async () => (await running())?.left === 4, MONTH + 60);
check(
  "a month later the next one goes in by itself",
  second && Math.abs((await usdc("balance", pot.pot)) - 48) < 0.04,
  await usdc("balance", pot.pot),
);
const ring = await bell.rings(/went into Adeyemi family$/);
check(
  "and Kemi's phone says so, without a sound",
  ring.silent === true && ring.body.startsWith("Your monthly payment, 4 more to go."),
  ring,
);
type Row = { kind: string; via: string | null; tx: string; member: string | null };
const rows = (await s.api<Row[]>(`/pots/${pot.pot}/ledger`)).filter((r) => r.via === "monthly");
txs.byItself = rows[0]?.tx ?? "";
check("the ledger counts both as hers", rows.length === 2 && rows.every((r) => r.member === kemi.addr), rows);

// --- Her account runs short
await until(async () => Number((await running())?.next) * 1000 < Date.now(), MONTH + 60);
const short = await bell.rings(/couldn't go in$/);
check("when her account is short, her phone tells her", /holds C\$/.test(short.body), short);
await p.goto(`${home}/add`);
await p
  .getByTestId("monthly")
  .getByText(/holds less than that/)
  .waitFor({ timeout: 60_000 });
await shot(p, "monthly-short");
await p.getByRole("button", { name: "Stop it" }).click();
txs.stopped = (await said(p, "Stopped")).tx;
check(
  "she stops it, and the token's permission is gone",
  (await usdc("allowance", kemi.addr, pot.pot)) === 0,
);
check("the pot has nothing left to take", (await collectNow()) === "Contract, #46", await collectNow());
await p.goto(home);
await p.getByText("Kemi stopped the monthly payment").waitFor({ timeout: 60_000 });
await shot(p, "monthly-home");

s.save("monthly-e2e", { pot: pot.pot, monthSeconds: MONTH, txs, rows });
service.close();
await s.end();
