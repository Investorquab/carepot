import type { RawEvent } from "@carepot/core";
import { Client } from "@carepot/pot-client";
import { Address, nativeToScVal, type rpc } from "@stellar/stellar-sdk";
import { POT_TOKENS } from "./chain.js";
import type { PotRecord, Store } from "./db.js";
import { activityFromEvent } from "./decode.js";

export interface ChainReader {
  /** Reads the pot's own info (members, limits, token) through simulation. */
  potInfo(id: string): Promise<PotRecord>;
  /** sha256 (hex) of the wasm a contract runs, or null if it is not a wasm contract. */
  wasmHash(id: string): Promise<string | null>;
  latestLedger(): Promise<number>;
  events(
    req: rpc.Server.GetEventsRequest,
  ): Promise<{ events: RawEvent[]; latestLedger: number; cursor?: string }>;
}

export function rpcChain(server: rpc.Server, rpcUrl: string, passphrase: string): ChainReader {
  return {
    async potInfo(id) {
      const client = new Client({ contractId: id, rpcUrl, networkPassphrase: passphrase });
      const i = (await client.info()).result;
      return {
        id,
        token: i.token,
        name: i.config.name,
        members: i.members.map((m) => ({
          addr: m.addr,
          name: m.name,
          city: m.city,
          role: m.role,
          weight: m.weight,
          muxId: Number(m.mux_id),
          dayLimit: m.day_limit.toString(),
          periodLimit: m.period_limit.toString(),
        })),
        config: {
          daySecs: Number(i.config.day_secs),
          periodSecs: Number(i.config.period_secs),
          approvalsNeeded: i.config.approvals_needed,
          reserve: i.config.reserve.toString(),
          emergencyWait: Number(i.config.emergency_wait ?? 0),
        },
        payees: i.payees.map((p) => ({ addr: p.addr, name: p.name, limit: (p.limit ?? 0n).toString() })),
        startedAt: Number(i.started_at),
      };
    },
    async wasmHash(id) {
      try {
        const { createHash } = await import("node:crypto");
        const wasm = await server.getContractWasmByContractId(id);
        return createHash("sha256").update(wasm).digest("hex");
      } catch {
        return null;
      }
    },
    async latestLedger() {
      return (await server.getLatestLedger()).sequence;
    },
    async events(req) {
      const r = await server._getEvents(req);
      return { events: r.events as unknown as RawEvent[], latestLedger: r.latestLedger, cursor: r.cursor };
    },
  };
}

const TRANSFER = nativeToScVal("transfer", { type: "symbol" }).toXDR("base64");

/** One getEvents request covers a pot: its own events and its token's transfers into it. */
export function filtersFor(pot: { id: string; token: string }): rpc.Server.GetEventsRequest["filters"] {
  const to = new Address(pot.id).toScVal().toXDR("base64");
  return [
    { type: "contract", contractIds: [pot.id] },
    { type: "contract", contractIds: [pot.token], topics: [[TRANSFER, "*", to, "**"]] },
  ];
}

/**
 * Pulls every new event for every pot into the store. Each pot keeps the next
 * ledger to read from; a page that comes back full is followed by the next.
 * Returns the number of new rows.
 */
export async function pollOnce(store: Store, chain: ChainReader, pageSize = 100): Promise<number> {
  let added = 0;
  for (const pot of store.pots()) {
    let req: rpc.Server.GetEventsRequest = {
      startLedger: pot.nextLedger,
      filters: filtersFor(pot),
      limit: pageSize,
    };
    for (let page = 0; page < 50; page++) {
      let res: Awaited<ReturnType<ChainReader["events"]>>;
      try {
        res = await chain.events(req);
      } catch (e) {
        // RPC nodes keep about a week of events. If this pot fell behind that
        // window, skip to now and say so; the older rows already stored stay.
        if (page === 0 && /startLedger|ledger range/i.test((e as Error).message)) {
          const now = await chain.latestLedger();
          console.error(`[indexer] ${pot.id} fell behind the RPC window; skipping to ledger ${now}`);
          store.setNextLedger(pot.id, now);
          break;
        }
        throw e;
      }
      const rows = res.events.flatMap((e) => {
        const a = activityFromEvent(e, pot.id, pot.token);
        return a ? [a] : [];
      });
      added += store.insert(rows);
      // A passed vote changes the pot's rules (limits, payees, members): read them again.
      if (rows.some((r) => r.kind === "decided" && r.detail === true)) {
        store.addPot(await chain.potInfo(pot.id), pot.nextLedger);
      }
      if (res.events.length < pageSize || !res.cursor) {
        // Caught up. Next time start from the last ledger seen (repeats are ignored).
        const last = res.events.at(-1)?.ledger ?? res.latestLedger;
        store.setNextLedger(pot.id, Math.max(pot.nextLedger, Math.min(last, res.latestLedger)));
        break;
      }
      req = { filters: filtersFor(pot), cursor: res.cursor, limit: pageSize };
    }
  }
  return added;
}

/** Adds a pot after checking it runs the Carepot pot wasm. */
export async function registerPot(
  store: Store,
  chain: ChainReader,
  id: string,
  potWasmHashes: string[],
  fromLedger?: number,
): Promise<PotRecord> {
  const hash = await chain.wasmHash(id);
  if (!hash || !potWasmHashes.includes(hash)) throw new Error("not a Carepot pot");
  const info = await chain.potInfo(id);
  if (!POT_TOKENS.includes(info.token)) throw new Error("not a Carepot pot");
  store.addPot(info, fromLedger ?? (await chain.latestLedger()));
  return info;
}
