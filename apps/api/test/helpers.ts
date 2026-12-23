import { readFileSync } from "node:fs";
import type { RawEvent } from "@carepot/core";
import { xdr } from "@stellar/stellar-sdk";
import type { Network } from "../src/births.js";
import type { PotRecord } from "../src/db.js";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

/** Real testnet events of the M1 live pot: 3 deposits (one to a W address), 2 bills, 1 approval. */
export const potEvents: RawEvent[] = fixture("live-pot-events.json");
export const potInfo: PotRecord = fixture("live-pot-info.json");
/** Real requests Mama's browser sent to /relay: create her wallet, then two pot.pay calls. */
export const relay: { pot: string; accountWasmHash: string; relayed: { func: string; auth: string[] }[] } =
  fixture("relay-requests.json");

/** The account that first request made, and where. */
export const born = {
  account: "CBBISN36F7TTBDRTULA4D7AUUKEL3ZCNSY7QBENEV26W4HIVHSAJ4VCO",
  tx: "ab".repeat(32),
  ledger: 6_000_000,
};
/** A Stellar on which that is all that happened. */
export const net = (over: Partial<Network> = {}): Network => ({
  hostCall: async (tx) =>
    tx === born.tx
      ? { ledger: born.ledger, func: xdr.HostFunction.fromXDR(relay.relayed[0]?.func ?? "", "base64") }
      : null,
  exists: async (address) => address === born.account,
  ...over,
});

export const U = 10_000_000n;
export const member = (name: string) => {
  const m = potInfo.members.find((x) => x.name === name);
  if (!m) throw new Error(name);
  return m.addr;
};
