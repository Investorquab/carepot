// Records a pot's real testnet events (its own events and USDC transfers in and
// out of it) into test/fixtures, so the indexer is tested against what the
// chain emits. Usage: pnpm record:pot <potId> <startLedger> <outFile>
import { writeFileSync } from "node:fs";
import { Address, nativeToScVal, type rpc } from "@stellar/stellar-sdk";
import { server, USDC_SAC } from "../src/chain.js";

const [potId, startLedger, out] = process.argv.slice(2);
if (!potId || !startLedger || !out) throw new Error("usage: <potId> <startLedger> <outFile>");
const transfer = nativeToScVal("transfer", { type: "symbol" }).toXDR("base64");
const pot = new Address(potId).toScVal().toXDR("base64");
const res = await server._getEvents({
  startLedger: Number(startLedger),
  filters: [
    { type: "contract", contractIds: [potId] },
    { type: "contract", contractIds: [USDC_SAC], topics: [[transfer, "*", pot, "**"]] },
    { type: "contract", contractIds: [USDC_SAC], topics: [[transfer, pot, "**"]] },
  ],
  limit: 200,
});
const events = res.events.map((e: rpc.Api.RawEventResponse) => ({
  type: e.type,
  ledger: e.ledger,
  ledgerClosedAt: e.ledgerClosedAt,
  contractId: e.contractId,
  id: e.id,
  txHash: e.txHash,
  topic: e.topic,
  value: e.value,
}));
writeFileSync(out, `${JSON.stringify(events, null, 2)}\n`);
console.log(`recorded ${events.length} events, latest ledger ${res.latestLedger}`);
