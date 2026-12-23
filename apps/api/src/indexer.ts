import type { RawEvent } from "@carepot/core";
import { Client } from "@carepot/pot-client";
import { Address, nativeToScVal, type rpc } from "@stellar/stellar-sdk";
import { POT_TOKENS, whyOf } from "./chain.js";
import type { PotRecord, Store } from "./db.js";
import { type Activity, activityFromEvent } from "./decode.js";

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

/**
 * A pot's monthly payments. Pots made before v0.5.0 have no such function, which the
 * network says in its own way; any other trouble is passed on.
 */
export async function readMonthly(pot: Pick<Client, "monthly">): Promise<PotRecord["monthly"]> {
  try {
    const { result } = await pot.monthly();
    return result.map((m) => ({
      by: m.by,
      amount: m.amount.toString(),
      left: m.left,
      next: Number(m.next),
    }));
  } catch (e) {
    if (/WasmVm, MissingValue/.test(whyOf(e))) return undefined;
    throw e;
  }
}

export function rpcChain(server: rpc.Server, rpcUrl: string, passphrase: string): ChainReader {
  return {
    async potInfo(id) {
      const client = new Client({ contractId: id, rpcUrl, networkPassphrase: passphrase });
      const [{ result: i }, monthly] = await Promise.all([client.info(), readMonthly(client)]);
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
        monthly,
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

/** With `detail` true these say that the pot's own record is out of date. */
const CHANGES = new Set<Activity["kind"]>(["decided", "contributed"]);

/**
 * Pulls a pot's new events into the store and returns them. Each pot keeps the
 * next ledger to read from; a page that comes back full is followed by the next.
 */
export async function pollPot(
  store: Store,
  chain: ChainReader,
  pot: { id: string; token: string; nextLedger: number },
  pageSize = 100,
): Promise<Activity[]> {
  const news: Activity[] = [];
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
    news.push(...store.insert(rows));
    // A passed vote changes the pot's rules (limits, payees, members), and a monthly payment
    // was set, stopped or taken: read the pot again.
    if (rows.some((r) => r.kind === "monthly" || (r.detail === true && CHANGES.has(r.kind)))) {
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
  return news;
}

/** A pot counts as watched for this long after somebody last looked at it. */
const WATCHED_MS = 5 * 60_000;
/** Pots nobody is looking at are read this often, well inside the week RPC nodes keep events. */
const IDLE_MS = 3 * 3_600_000;
/** The longest a page waits for fresh events before it gets what is stored. */
const PATIENCE_MS = 4_000;

/** Who wants to hear about new events, and which pots they can't miss (see bell.ts). */
export interface Listener {
  on(pot: string): { length: number };
  heard(pot: PotRecord, news: Activity[]): Promise<void>;
}

/**
 * Keeps pots up to date in proportion to who is looking: the pots people have
 * open, and those with a phone that rings, every few seconds; the others a few
 * times a day. A pot that has been quiet is read again before its next visitor
 * gets an answer.
 */
export class Watcher {
  private lookedAt = new Map<string, number>();
  private readAt = new Map<string, number>();
  private reading = new Map<string, Promise<number>>();

  constructor(
    private store: Store,
    private chain: ChainReader,
    private everyMs: number,
    private now: () => number = Date.now,
    private listener?: Listener,
  ) {}

  private read(pot: { id: string; token: string; nextLedger: number }): Promise<number> {
    const going = this.reading.get(pot.id);
    if (going) return going;
    const p = pollPot(this.store, this.chain, pot)
      .then((news) => {
        this.readAt.set(pot.id, this.now());
        const now = news.length ? this.store.pot(pot.id) : null;
        if (now) this.listener?.heard(now, news).catch((e) => console.error("[bell]", whyOf(e)));
        return news.length;
      })
      .finally(() => this.reading.delete(pot.id));
    this.reading.set(pot.id, p);
    return p;
  }

  /** Somebody opened this pot. Resolves once its events are recent. */
  async look(id: string): Promise<void> {
    this.lookedAt.set(id, this.now());
    if (this.now() - (this.readAt.get(id) ?? 0) <= 2 * this.everyMs) return;
    const pot = this.store.pots().find((p) => p.id === id);
    if (!pot) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.read(pot).catch((e) => console.error("[indexer]", (e as Error).message)),
      new Promise((r) => {
        timer = setTimeout(r, PATIENCE_MS);
      }),
    ]);
    clearTimeout(timer);
  }

  /** One round: reads the pots that are due, a few at a time. */
  async round(): Promise<number> {
    const t = this.now();
    const due = this.store.pots().filter((p) => {
      const watched = t - (this.lookedAt.get(p.id) ?? 0) < WATCHED_MS || !!this.listener?.on(p.id).length;
      return t - (this.readAt.get(p.id) ?? 0) >= (watched ? 0 : IDLE_MS);
    });
    let added = 0;
    for (let i = 0; i < due.length; i += 5)
      for (const r of await Promise.allSettled(due.slice(i, i + 5).map((p) => this.read(p)))) {
        if (r.status === "fulfilled") added += r.value;
        else console.error("[indexer]", (r.reason as Error).message);
      }
    return added;
  }
}

/** Adds a pot after checking it runs the Carepot pot wasm. */
export async function registerPot(
  store: Store,
  chain: ChainReader,
  id: string,
  potWasmHashes: string[],
  fromLedger?: number,
  demo = false,
): Promise<PotRecord> {
  const hash = await chain.wasmHash(id);
  if (!hash || !potWasmHashes.includes(hash)) throw new Error("not a Carepot pot");
  const info = await chain.potInfo(id);
  if (!POT_TOKENS.includes(info.token)) throw new Error("not a Carepot pot");
  store.addPot(info, fromLedger ?? (await chain.latestLedger()), demo);
  return info;
}
