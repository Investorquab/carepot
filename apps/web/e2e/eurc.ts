// A pot that holds euros (Circle's testnet EURC), on Stellar testnet, through
// the app. Testnet EURC has no market to buy from, so this run spends EURC that
// Circle's faucet sent to an account of ours: its secret is read from
// private/hackathon/eurc-funder.json (or the EURC_FUNDER file) and never
// printed. Tunde and Mama have passkeys; Bisi has a plain Stellar account and
// sends euros to her deposit address.
//   pnpm --filter @carepot/web e2e:eurc
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toUnits } from "@carepot/core";
import { Keypair } from "@stellar/stellar-sdk";
import { EURC, EURC_SAC, horizon, XLM_SAC } from "../../api/src/chain.js";
import { channelsKey, stage } from "./stage.js";
import { account, makePot, parent, sendTo, sibling, trusted } from "./testnet.js";

const NEEDED = 7; // EURC this run spends
const FUNDER =
  process.env.EURC_FUNDER ??
  fileURLToPath(new URL("../../../private/hackathon/eurc-funder.json", import.meta.url));
const funder = Keypair.fromSecret((JSON.parse(readFileSync(FUNDER, "utf8")) as { secret: string }).secret);
const eurcOf = async (addr: string) =>
  Number(
    (await horizon.loadAccount(addr)).balances.find(
      (b) => "asset_code" in b && b.asset_code === EURC.code && b.asset_issuer === EURC.issuer,
    )?.balance ?? 0,
  );
const funds = await eurcOf(funder.publicKey());
if (funds < NEEDED) {
  console.log(
    `[eurc] ${funder.publicKey()} holds ${funds} EURC and this run needs ${NEEDED}: ask for testnet EURC at https://faucet.circle.com, for that address on Stellar`,
  );
  process.exit(2);
}

const s = await stage("eurc", { channelsKey: await channelsKey() });
const { app, check, said, shot, signUp } = s;
const [tunde, mama, bisi, pharmacy] = await Promise.all([
  signUp("Tunde"),
  signUp("Mama"),
  account({ trust: [EURC] }),
  account({ trust: [EURC] }),
]);
const txs: Record<string, string> = {};
txs.funderToBisi = (await sendTo(funder, bisi.publicKey(), "3", EURC_SAC)).hash;
txs.funderToTunde = (await sendTo(funder, tunde.addr, "4", EURC_SAC)).hash;

const people = {
  members: [
    sibling(tunde.addr, "Tunde", "London"),
    sibling(bisi.publicKey(), "Bisi", "Paris"),
    parent(mama.addr, "Mama", "Ibadan", { day: "3", month: "20" }),
  ],
  payees: [trusted(pharmacy.publicKey(), "Oja Pharmacy")],
};
const refused = await s.register(await makePot({ ...people, token: XLM_SAC }));
check("the server refuses a pot that holds XLM", refused.status === 400, await refused.json());
const pot = await makePot({ ...people, token: EURC_SAC });
txs.pot = pot.hash;
s.log("EURC pot", pot.pot);
check("the server takes the EURC pot", (await s.register(pot)).status === 201);
type View = {
  token: string;
  totals: { balance: string };
  members: { name: string; addr: string; given: string; wAddress: string }[];
};
const view = () => s.api<View>(`/pots/${pot.pot}`);
const info = await view();
check("the pot's money is Circle's EURC", info.token === EURC_SAC, info.token);
const home = `${app}/pot/${pot.pot}`;

// --- Bisi sends euros to her deposit address, with no app
const bisiW = info.members.find((x) => x.name === "Bisi")?.wAddress ?? "";
txs.bisiToHerAddress = (await sendTo(bisi, bisiW, "3", EURC_SAC)).hash;

// --- Tunde adds money from London, in pounds
const t = tunde.page;
await t.goto(home);
const line = (
  await t
    .getByText(/in EURC/)
    .first()
    .textContent({ timeout: 60_000 })
)?.trim();
check("Tunde sees the pot in pounds, and in euros underneath", /^€[\d.,]+ in EURC$/.test(line ?? ""), line);
await shot(t, "eurc-sibling-home");
await t.getByRole("link", { name: "Add money", exact: true }).click();
await t.getByText(/Your Carepot account holds £/).waitFor({ timeout: 60_000 });
await t.locator(".amount-input input").fill("2");
const gets = (await t.getByText(/The pot gets/).textContent({ timeout: 10_000 }))?.trim();
check("adding £2 shows what the pot gets in EURC", /The pot gets €[\d.]+ EURC/.test(gets ?? ""), gets);
await shot(t, "eurc-contribute");
await t.getByRole("button", { name: "Add with my passkey" }).click();
txs.tundeAdds = (await said(t, "Added")).tx;
check("Tunde added £2 in euros with his passkey", !!txs.tundeAdds, txs.tundeAdds);

// --- Mama pays the pharmacy in naira
const m = mama.page;
await m.goto(`${home}/pay?to=${pharmacy.publicKey()}`);
await m.locator(".amount-input input").fill("1000");
const leaves = (await m.getByText(/in EURC leaves the pot/).textContent({ timeout: 10_000 }))?.trim();
check("Mama sees how many euros leave the pot", /^€[\d.]+ in EURC/.test(leaves ?? ""), leaves);
await shot(m, "eurc-parent-pay");
await m.getByRole("button", { name: "Pay ₦1,000", exact: true }).click();
txs.mamaPays = (await said(m, "Paid")).tx;
check("Mama paid ₦1,000 from the EURC pot", !!txs.mamaPays, txs.mamaPays);

// --- What the chain and the server say
const paid = await eurcOf(pharmacy.publicKey());
check("the pharmacy received EURC", paid > 0, paid);
await t.goto(`${home}/ledger`);
await t
  .locator(".feed")
  .getByText(/Mama paid Oja Pharmacy/)
  .waitFor({ timeout: 60_000 });
const after = await view();
const given = (addr: string) => BigInt(after.members.find((x) => x.addr === addr)?.given ?? "0");
check("Bisi's deposit is credited to Bisi", given(bisi.publicKey()) === toUnits("3"));
check("Tunde's deposit is credited to Tunde", given(tunde.addr) > 0n);
const onChain = String((await pot.client.balance()).result);
check("the server's balance is the pot's EURC on chain", after.totals.balance === onChain, onChain);
await shot(t, "eurc-ledger");

s.save("eurc-e2e", { pot: pot.pot, txs, totals: after.totals });
await s.end();
