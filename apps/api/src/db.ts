import { DatabaseSync } from "node:sqlite";
import type { Activity } from "./decode.js";

/** The parts of a pot's on-chain info the API needs, stored as JSON. */
export interface PotRecord {
  id: string;
  token: string;
  name: string;
  members: {
    addr: string;
    name: string;
    city: string;
    role: number;
    weight: number;
    muxId: number;
    /** Token units as strings; 0 means "always asks the family". */
    dayLimit: string;
    periodLimit: string;
  }[];
  config: {
    daySecs: number;
    periodSecs: number;
    approvalsNeeded: number;
    reserve?: string;
    /** Seconds before an unanswered emergency to a trusted payee pays itself (0: never). */
    emergencyWait?: number;
  };
  /**
   * Payees the family trusts (pots made before trusted payees have none).
   * `limit`: what the pot pays them per period beyond the spender's own limits
   * ("0": none; pots made before payee limits leave it out).
   */
  payees?: { addr: string; name: string; limit?: string }[];
  /**
   * Payments that come in by themselves; missing on pots made before v0.5.0, which can't
   * have them. `left`: months still to go, 0 once it has ended. `next`: when the next is due.
   */
  monthly?: { by: string; amount: string; left: number; next: number }[];
  startedAt: number;
}

export interface LedgerRow {
  eventId: string;
  ledger: number;
  at: string;
  tx: string;
  kind: Activity["kind"];
  actor: string;
  /** For deposits: the member credited (by W id, or the sender if a member), else null. */
  member: string | null;
  /** For deposits: how the money came in. */
  via: "w" | "app" | "monthly" | "direct" | null;
  to: string | null;
  amount: string | null;
  billId: number | null;
  category: string | null;
  detail: number | boolean | null;
  note: string | null;
  /** An emergency that nobody answered in time, so the pot paid it from the reserve. */
  unanswered: boolean;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pots (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  info TEXT NOT NULL,
  next_ledger INTEGER NOT NULL,
  added_at TEXT NOT NULL,
  demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS demo_pots (
  pot TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  made_at INTEGER NOT NULL,
  taken_at INTEGER
);
CREATE TABLE IF NOT EXISTS activity (
  event_id TEXT PRIMARY KEY,
  pot TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  at TEXT NOT NULL,
  tx TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  mux_id INTEGER,
  to_addr TEXT,
  amount TEXT,
  bill_id INTEGER,
  category TEXT,
  detail TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS activity_pot ON activity (pot, ledger, event_id);
CREATE INDEX IF NOT EXISTS activity_tx ON activity (tx);
CREATE TABLE IF NOT EXISTS relayed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT,
  fn TEXT,
  hash TEXT,
  ok INTEGER NOT NULL
);
`;

/**
 * Who a deposit counts for: the member whose W id it was sent to, otherwise
 * the sender if they are a member. Money from outsiders to the plain pot
 * address counts for nobody (shown as "from outside the family").
 */
export function creditedMember(pot: PotRecord, from: string, muxId: number | null): string | null {
  if (muxId !== null) return pot.members.find((m) => m.muxId === Number(muxId))?.addr ?? null;
  return pot.members.some((m) => m.addr === from) ? from : null;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
    // Databases made before care notes existed.
    const cols = this.db.prepare("PRAGMA table_info(activity)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "note")) this.db.exec("ALTER TABLE activity ADD COLUMN note TEXT");
    // Databases made before every visitor had a demo family of their own.
    const potCols = this.db.prepare("PRAGMA table_info(pots)").all() as { name: string }[];
    if (!potCols.some((c) => c.name === "demo"))
      this.db.exec("ALTER TABLE pots ADD COLUMN demo INTEGER NOT NULL DEFAULT 0");
  }

  /** `demo`: a family this server made. Only what a visitor does in it counts on the landing page. */
  addPot(p: PotRecord, fromLedger: number, demo = false): void {
    this.db
      .prepare(
        "INSERT INTO pots (id, token, info, next_ledger, added_at, demo) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET info = excluded.info",
      )
      .run(p.id, p.token, JSON.stringify(p), fromLedger, new Date().toISOString(), demo ? 1 : 0);
  }

  /** Whether this server has seen anything happen in a pot. */
  hasSeen(pot: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM activity WHERE pot = ? LIMIT 1").get(pot);
  }

  /** How many family pots this server follows, demo families left out. */
  familyCount(): number {
    return Number(
      (this.db.prepare("SELECT COUNT(*) AS n FROM pots WHERE demo = 0").get() as { n: number }).n,
    );
  }

  pots(): (PotRecord & { nextLedger: number })[] {
    const rows = this.db.prepare("SELECT info, next_ledger FROM pots ORDER BY added_at").all() as {
      info: string;
      next_ledger: number;
    }[];
    return rows.map((r) => ({ ...(JSON.parse(r.info) as PotRecord), nextLedger: r.next_ledger }));
  }

  pot(id: string): PotRecord | null {
    const r = this.db.prepare("SELECT info FROM pots WHERE id = ?").get(id) as { info: string } | undefined;
    return r ? (JSON.parse(r.info) as PotRecord) : null;
  }

  /** A visitor's demo family? */
  isDemo(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM pots WHERE id = ? AND demo = 1").get(id);
  }

  /** Is `addr` a member of any pot this server indexes? */
  isMemberAnywhere(addr: string): boolean {
    return this.pots().some((p) => p.members.some((m) => m.addr === addr));
  }

  /** The family pots `addr` is a member of, newest first. Demo families are left out. */
  potsOf(addr: string): { id: string; name: string }[] {
    const rows = this.db
      .prepare(
        `SELECT id, json_extract(info, '$.name') AS name FROM pots
         WHERE demo = 0 AND EXISTS (
           SELECT 1 FROM json_each(info, '$.members') WHERE json_extract(value, '$.addr') = ?)
         ORDER BY added_at DESC LIMIT 20`,
      )
      .all(addr) as { id: string; name: string }[];
    return rows.map((r) => ({ id: r.id, name: r.name }));
  }

  /** Each sibling's current recovery helper key, from the pot's helper events. */
  helpers(potId: string): { member: string; key: string }[] {
    const rows = this.db
      .prepare(
        "SELECT actor, to_addr FROM activity WHERE pot = ? AND kind = 'helper' ORDER BY ledger, event_id",
      )
      .all(potId) as { actor: string; to_addr: string | null }[];
    const latest = new Map<string, string | null>();
    for (const r of rows) latest.set(r.actor, r.to_addr);
    const order = this.pot(potId)?.members.map((m) => m.addr) ?? [];
    return order.flatMap((m) => {
      const key = latest.get(m);
      return key ? [{ member: m, key }] : [];
    });
  }

  /** Everyone this pot has paid or been asked to pay. */
  paidTo(id: string): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT to_addr FROM activity WHERE pot = ? AND kind IN ('paid', 'held')")
      .all(id) as { to_addr: string | null }[];
    return rows.flatMap((r) => (r.to_addr ? [r.to_addr] : []));
  }

  setNextLedger(id: string, ledger: number): void {
    this.db.prepare("UPDATE pots SET next_ledger = ? WHERE id = ?").run(ledger, id);
  }

  /** Stores decoded events; repeats (same event id) are ignored. Returns the ones that were new. */
  insert(rows: Activity[]): Activity[] {
    const st = this.db.prepare(
      `INSERT OR IGNORE INTO activity
       (event_id, pot, ledger, at, tx, kind, actor, mux_id, to_addr, amount, bill_id, category, detail, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const added: Activity[] = [];
    this.db.exec("BEGIN");
    try {
      for (const a of rows) {
        const r = st.run(
          a.eventId,
          a.pot,
          a.ledger,
          a.at,
          a.tx,
          a.kind,
          a.actor,
          a.muxId === null ? null : Number(a.muxId),
          a.to,
          a.amount === null ? null : a.amount.toString(),
          a.billId === null ? null : Number(a.billId),
          a.category,
          a.detail === null ? null : JSON.stringify(a.detail),
          a.note ?? null,
        );
        if (r.changes) added.push(a);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    return added;
  }

  /**
   * The family ledger, newest first: deposits (with the member credited) and
   * bills paid or held, approved, declined, cancelled. In-app contributions
   * appear once, as the deposit they caused.
   */
  ledger(potId: string, limit = 50, before?: string): LedgerRow[] {
    const pot = this.pot(potId);
    if (!pot) return [];
    const rows = this.db
      .prepare(
        `SELECT a.*,
           (SELECT COALESCE(c.detail, 'false') FROM activity c
             WHERE c.tx = a.tx AND c.pot = a.pot AND c.kind = 'contributed') AS app,
           a.kind = 'paid' AND a.detail = 'false' AND EXISTS (
             SELECT 1 FROM activity h WHERE h.pot = a.pot AND h.kind = 'held' AND h.bill_id = a.bill_id
           ) AS unanswered
         FROM activity a
         WHERE a.pot = ? AND a.kind != 'contributed' AND (? IS NULL OR a.event_id < ?)
         ORDER BY a.event_id DESC LIMIT ?`,
      )
      .all(potId, before ?? null, before ?? null, Math.min(Math.max(limit, 1), 200)) as Record<
      string,
      unknown
    >[];
    return rows.map((r) => {
      const deposit = r.kind === "deposit";
      const mux = r.mux_id === null ? null : Number(r.mux_id);
      let member: string | null = null;
      let via: LedgerRow["via"] = null;
      if (deposit) {
        member = creditedMember(pot, String(r.actor), mux);
        via = mux !== null ? "w" : r.app === null ? "direct" : r.app === "true" ? "monthly" : "app";
      }
      return {
        eventId: String(r.event_id),
        ledger: Number(r.ledger),
        at: String(r.at),
        tx: String(r.tx),
        kind: r.kind as Activity["kind"],
        actor: String(r.actor),
        member,
        via,
        to: (r.to_addr as string | null) ?? null,
        amount: (r.amount as string | null) ?? null,
        billId: r.bill_id === null ? null : Number(r.bill_id),
        category: (r.category as string | null) ?? null,
        detail: r.detail === null ? null : (JSON.parse(String(r.detail)) as number | boolean),
        note: (r.note as string | null) ?? null,
        unanswered: !!r.unanswered,
      };
    });
  }

  /**
   * Totals for the home screen: money in per member (all time and since
   * `periodStartMs`, the start of the pot's current month), money out per category.
   */
  /**
   * A family's year: who gave what, where it went, care given, and how the
   * family decided, between startMs and endMs (UTC).
   */
  year(
    potId: string,
    startMs: number,
    endMs: number,
  ): {
    given: Map<string, bigint>;
    fromOutside: bigint;
    inTotal: bigint;
    outTotal: bigint;
    byCategory: Map<string, bigint>;
    byMonth: { in: bigint; out: bigint }[];
    care: Map<string, bigint>;
    careByKind: Map<string, bigint>;
    counts: Record<
      "payments" | "held" | "approvals" | "declined" | "emergencies" | "rulesChanged" | "votes",
      number
    >;
    first: string | null;
  } {
    const inside = (at: string) => {
      const t = Date.parse(at);
      return t >= startMs && t < endMs;
    };
    const month = (at: string) => new Date(at).getUTCMonth();
    const byMonth = Array.from({ length: 12 }, () => ({ in: 0n, out: 0n }));
    const given = new Map<string, bigint>();
    let fromOutside = 0n;
    let inTotal = 0n;
    for (const r of this.deposits(potId)) {
      if (!inside(r.at)) continue;
      inTotal += r.amount;
      (byMonth[month(r.at)] as { in: bigint }).in += r.amount;
      if (r.member) given.set(r.member, (given.get(r.member) ?? 0n) + r.amount);
      else fromOutside += r.amount;
    }
    const rows = (
      this.db
        .prepare(
          "SELECT kind, actor, amount, category, detail, at FROM activity WHERE pot = ? AND kind != 'deposit'",
        )
        .all(potId) as {
        kind: string;
        actor: string;
        amount: string | null;
        category: string | null;
        detail: string | null;
        at: string;
      }[]
    ).filter((r) => inside(r.at));
    const byCategory = new Map<string, bigint>();
    const care = new Map<string, bigint>();
    const careByKind = new Map<string, bigint>();
    const counts = {
      payments: 0,
      held: 0,
      approvals: 0,
      declined: 0,
      emergencies: 0,
      rulesChanged: 0,
      votes: 0,
    };
    let outTotal = 0n;
    for (const r of rows) {
      const a = BigInt(r.amount ?? 0);
      if (r.kind === "paid") {
        outTotal += a;
        counts.payments++;
        (byMonth[month(r.at)] as { out: bigint }).out += a;
        const c = r.category ?? "other";
        byCategory.set(c, (byCategory.get(c) ?? 0n) + a);
      } else if (r.kind === "care") {
        care.set(r.actor, (care.get(r.actor) ?? 0n) + a);
        const k = r.category ?? "other";
        careByKind.set(k, (careByKind.get(k) ?? 0n) + a);
      } else if (r.kind === "held") {
        counts.held++;
        if (r.detail === "6") counts.emergencies++;
      } else if (r.kind === "approved") counts.approvals++;
      else if (r.kind === "declined") counts.declined++;
      else if (r.kind === "voted") counts.votes++;
      else if (r.kind === "decided" && r.detail === "true") counts.rulesChanged++;
    }
    const first = (
      this.db.prepare("SELECT MIN(at) AS at FROM activity WHERE pot = ?").get(potId) as { at: string | null }
    ).at;
    return { given, fromOutside, inTotal, outTotal, byCategory, byMonth, care, careByKind, counts, first };
  }

  totals(
    potId: string,
    periodStartMs = Number.POSITIVE_INFINITY,
  ): {
    given: Map<string, bigint>;
    givenThisPeriod: Map<string, bigint>;
    outThisPeriod: bigint;
    unattributed: bigint;
    inTotal: bigint;
    outTotal: bigint;
    byCategory: Map<string, bigint>;
    /** Minutes of care logged, per member, all time and this month. */
    care: Map<string, bigint>;
    careThisPeriod: Map<string, bigint>;
  } {
    const given = new Map<string, bigint>();
    const givenThisPeriod = new Map<string, bigint>();
    let unattributed = 0n;
    let inTotal = 0n;
    for (const r of this.deposits(potId)) {
      inTotal += r.amount;
      if (r.member) {
        given.set(r.member, (given.get(r.member) ?? 0n) + r.amount);
        if (Date.parse(r.at) >= periodStartMs)
          givenThisPeriod.set(r.member, (givenThisPeriod.get(r.member) ?? 0n) + r.amount);
      } else unattributed += r.amount;
    }
    const byCategory = new Map<string, bigint>();
    let outTotal = 0n;
    let outThisPeriod = 0n;
    const out = this.db
      .prepare("SELECT category, amount, at FROM activity WHERE pot = ? AND kind = 'paid'")
      .all(potId) as { category: string; amount: string; at: string }[];
    for (const r of out) {
      const a = BigInt(r.amount);
      outTotal += a;
      if (Date.parse(r.at) >= periodStartMs) outThisPeriod += a;
      byCategory.set(r.category, (byCategory.get(r.category) ?? 0n) + a);
    }
    const care = new Map<string, bigint>();
    const careThisPeriod = new Map<string, bigint>();
    const logged = this.db
      .prepare("SELECT actor, amount, at FROM activity WHERE pot = ? AND kind = 'care'")
      .all(potId) as { actor: string; amount: string; at: string }[];
    for (const r of logged) {
      const m = BigInt(r.amount);
      care.set(r.actor, (care.get(r.actor) ?? 0n) + m);
      if (Date.parse(r.at) >= periodStartMs)
        careThisPeriod.set(r.actor, (careThisPeriod.get(r.actor) ?? 0n) + m);
    }
    return {
      given,
      givenThisPeriod,
      outThisPeriod,
      unattributed,
      inTotal,
      outTotal,
      byCategory,
      care,
      careThisPeriod,
    };
  }

  private deposits(potId: string): { member: string | null; amount: bigint; at: string }[] {
    const pot = this.pot(potId);
    if (!pot) return [];
    const rows = this.db
      .prepare("SELECT actor, mux_id, amount, at FROM activity WHERE pot = ? AND kind = 'deposit'")
      .all(potId) as { actor: string; mux_id: number | null; amount: string; at: string }[];
    return rows.map((r) => ({
      member: creditedMember(pot, r.actor, r.mux_id),
      amount: BigInt(r.amount),
      at: r.at,
    }));
  }

  logRelay(kind: string, target: string | null, fn: string | null, hash: string | null, ok: boolean): void {
    this.db
      .prepare("INSERT INTO relayed (at, kind, target, fn, hash, ok) VALUES (?, ?, ?, ?, ?, ?)")
      .run(new Date().toISOString(), kind, target, fn, hash, ok ? 1 : 0);
  }

  /**
   * Live counts for the landing page: what families did in their own pots and what
   * visitors did in their demo family. The steps this server takes to set a demo
   * family up are left out, because they prove nothing.
   */
  proof(): Record<string, number> {
    const one = (sql: string) => Number((this.db.prepare(sql).get() as { n: number }).n);
    const rows = (where: string) =>
      one(`SELECT COUNT(*) AS n FROM activity a JOIN pots p ON p.id = a.pot LEFT JOIN demo_pots d ON d.pot = p.id
        WHERE (p.demo = 0 OR unixepoch(a.at) * 1000 >= d.taken_at) AND a.${where}`);
    return {
      pots: this.familyCount(),
      demoFamilies: one("SELECT COUNT(*) AS n FROM demo_pots WHERE taken_at IS NOT NULL"),
      deposits: rows("kind = 'deposit'"),
      wDeposits: rows("kind = 'deposit' AND a.mux_id IS NOT NULL"),
      payments: rows("kind = 'paid'"),
      held: rows("kind = 'held'"),
      approvals: rows("kind = 'approved'"),
      emergencies: rows("kind = 'held' AND a.detail = '6'"),
      careEntries: rows("kind = 'care'"),
      rulesChanged: rows("kind = 'decided' AND a.detail = 'true'"),
      sponsored: one("SELECT COUNT(*) AS n FROM relayed WHERE ok = 1 AND kind NOT LIKE 'demo-%'"),
    };
  }
}
