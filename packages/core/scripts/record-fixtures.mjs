// Records real testnet SAC transfer events into test/fixtures so decoding is tested against reality.
// Usage: NODE_USE_ENV_PROXY=1 node scripts/record-fixtures.mjs <startLedger> <sacId> <potId> <outFile>
// Keeps every transfer to <potId> and three unrelated transfers as negative cases.

import { writeFileSync } from "node:fs";
import { Address, nativeToScVal, rpc } from "@stellar/stellar-sdk";

const [startLedger, sacId, potId, out] = process.argv.slice(2);
const server = new rpc.Server(process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org");
const transfer = nativeToScVal("transfer", { type: "symbol" }).toXDR("base64");
const toPot = new Address(potId).toScVal().toXDR("base64");

const shape = (e) => ({
  type: e.type,
  ledger: e.ledger,
  ledgerClosedAt: e.ledgerClosedAt,
  contractId: e.contractId,
  id: e.id,
  txHash: e.txHash,
  topic: e.topic,
  value: e.value,
});
const mine = await server._getEvents({
  startLedger: Number(startLedger),
  filters: [{ type: "contract", contractIds: [sacId], topics: [[transfer, "*", toPot, "**"]] }],
  limit: 100,
});
const other = await server._getEvents({
  startLedger: Number(startLedger),
  filters: [{ type: "contract", contractIds: [sacId], topics: [[transfer, "**"]] }],
  limit: 20,
});
const unrelated = other.events.filter((e) => !mine.events.some((m) => m.id === e.id)).slice(0, 3);
const keep = [...mine.events, ...unrelated].map(shape);
writeFileSync(out, `${JSON.stringify(keep, null, 2)}\n`);
console.log(`recorded ${mine.events.length} pot transfers + ${unrelated.length} unrelated to ${out}`);
