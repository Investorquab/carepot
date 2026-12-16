import { readFileSync } from "node:fs";
import type { RawEvent } from "@carepot/core";
import type { PotRecord } from "../src/db.js";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

/** Real testnet events of the M1 live pot: 3 deposits (one to a W address), 2 bills, 1 approval. */
export const potEvents: RawEvent[] = fixture("live-pot-events.json");
export const potInfo: PotRecord = fixture("live-pot-info.json");
/** Real requests Mama's browser sent to /relay: create her wallet, then two pot.pay calls. */
export const relay: { pot: string; accountWasmHash: string; relayed: { func: string; auth: string[] }[] } =
  fixture("relay-requests.json");

export const U = 10_000_000n;
export const member = (name: string) => {
  const m = potInfo.members.find((x) => x.name === name);
  if (!m) throw new Error(name);
  return m.addr;
};
