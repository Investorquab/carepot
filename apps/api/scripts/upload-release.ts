// Puts the newest pot release (contracts/releases) on testnet, if it isn't there
// yet, and keeps it there for as long as the network allows. New family pots are
// made from this code by its hash.
//   pnpm --filter @carepot/api release:upload
import { readFileSync } from "node:fs";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { open } from "../src/accounts.js";
import { server } from "../src/chain.js";
import { Payers } from "../src/payers.js";
import { putCode } from "../src/pots.js";
import { readReleases, wasmPath } from "../src/releases.js";

const release = readReleases().pot[0];
if (!release) throw new Error("no release listed");
const payer = Keypair.random();
await open(payer);
const file = wasmPath(release);
const uploaded = await putCode(new Payers([payer]), release.wasm, () => (file ? readFileSync(file) : null));
const key = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.from(release.wasm, "hex") }),
);
const { entries, latestLedger } = await server.getLedgerEntries(key);
const days = (((entries[0]?.liveUntilLedgerSeq ?? latestLedger) - latestLedger) * 5) / 86_400;
console.log(
  `${release.version} (${release.wasm}) ${uploaded ? "uploaded" : "was already there"}; kept for about ${Math.floor(days)} days`,
);
