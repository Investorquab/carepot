// Records a pot's info (members, limits) as the indexer stores it, for tests.
// Usage: tsx scripts/record-pot-info.ts <potId> <outFile>
import { writeFileSync } from "node:fs";
import { server, TESTNET } from "../src/chain.js";
import { rpcChain } from "../src/indexer.js";

const [potId, out] = process.argv.slice(2);
if (!potId || !out) throw new Error("usage: <potId> <outFile>");
const info = await rpcChain(server, TESTNET.rpcUrl, TESTNET.passphrase).potInfo(potId);
writeFileSync(out, `${JSON.stringify(info, null, 2)}\n`);
console.log(`recorded ${info.members.length} members of ${info.name}`);
