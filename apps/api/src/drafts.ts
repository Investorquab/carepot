import { randomBytes } from "node:crypto";
import { isPayee } from "@carepot/core";
import { StrKey } from "@stellar/stellar-sdk";

/**
 * A family pot before it exists: who has joined, the rules the organiser
 * proposes, and who has agreed to them. Nothing here moves money. When every
 * member has agreed to the current rules, the server creates the pot contract
 * with exactly those members and rules; from then on only a family vote on
 * the contract changes them.
 *
 * Three secrets keep strangers out: the invite key (in the link the organiser
 * shares), the organiser's key (only on the organiser's phone, needed to edit
 * the rules) and each member's own key (only on their phone, needed to agree
 * for them). The server checks these; the rules themselves are checked again
 * by the contract when it is created.
 */

export const ROLE = { Sibling: 0, Parent: 1, Carer: 2 } as const;
/** With two people, one could change every rule alone. The contract asks for three as well. */
export const MIN_MEMBERS = 3;
export const MAX_MEMBERS = 10;
export const MAX_PAYEES = 20;
const MAX_TEXT = 140;
const MAX_NAME = 40;
/** Waits a family can choose before an unanswered emergency pays itself, in seconds. */
export const WAITS = [0, 600, 3_600, 6 * 3_600, 24 * 3_600];
const MAX_AMOUNT = 10_000_000n * 10_000_000n; // ten million, in 7-decimal units
export const NO_CAP = 170141183460469231731687303715884105727n;
export const DAY_SECS = 86_400;
export const PERIOD_SECS = 30 * 86_400;

export interface DraftMember {
  addr: string;
  name: string;
  city: string;
  role: number;
  weight: number;
  /** 7-decimal units, as strings. */
  day: string;
  period: string;
  /** The rules version this member agreed to (0: not yet). */
  agreed: number;
}

export interface DraftPayee {
  addr: string;
  name: string;
  limit: string;
}

export interface Draft {
  id: string;
  name: string;
  token: "USDC" | "EURC";
  organiser: string;
  members: DraftMember[];
  payees: DraftPayee[];
  approvals: number;
  reserve: string;
  emergencyWait: number;
  /** Goes up whenever members or rules change; everyone agrees again. */
  version: number;
  status: "open" | "creating" | "created";
  pot: string | null;
  error: string | null;
  createdAt: number;
}

interface Stored extends Draft {
  inviteKey: string;
  organiserKey: string;
  /** member address -> that member's own key */
  memberKeys: Record<string, string>;
}

type Check<T> = { ok: true; value: T } | { ok: false; error: string };
const no = <T>(error: string): Check<T> => ({ ok: false, error });
const ok = <T>(value: T): Check<T> => ({ ok: true, value });
const key = () => randomBytes(16).toString("base64url");
const isAccount = (a: unknown): a is string =>
  typeof a === "string" && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a));
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim() : "").slice(0, max + 1);

function amount(v: unknown, allowNoCap = false): bigint | null {
  if (typeof v !== "string" || !/^\d{1,40}$/.test(v)) return null;
  const n = BigInt(v);
  if (allowNoCap && n === NO_CAP) return n;
  return n <= MAX_AMOUNT ? n : null;
}

function personOf(b: Record<string, unknown>): Check<{ name: string; city: string; role: number }> {
  const name = text(b.name, MAX_NAME);
  const city = text(b.city, MAX_NAME);
  if (!name || name.length > MAX_NAME) return no("give a first name of up to 40 letters");
  if (city.length > MAX_NAME) return no("the city name is too long");
  if (b.role !== ROLE.Sibling && b.role !== ROLE.Parent && b.role !== ROLE.Carer) return no("choose a role");
  return ok({ name, city, role: b.role as number });
}

const voters = (ms: DraftMember[]) => ms.filter((m) => m.role !== ROLE.Parent).length;

/** Why the pot can't be created yet, in words; empty when it can. */
export function problems(d: Draft): string[] {
  const out: string[] = [];
  if (d.members.length < MIN_MEMBERS) out.push("At least three people need to join.");
  if (!d.members.some((m) => m.role === ROLE.Parent)) out.push("Someone needs to join as the parent.");
  if (!d.members.some((m) => m.role === ROLE.Sibling))
    out.push("At least one brother or sister needs to join.");
  if (d.approvals < 1 || d.approvals + 1 > voters(d.members))
    out.push(
      `A held bill needs ${d.approvals} approval${d.approvals === 1 ? "" : "s"} from someone other than the person asking, so at least ${d.approvals + 1} brothers, sisters or carers must join.`,
    );
  for (const m of d.members) {
    if (m.role === ROLE.Sibling && m.weight < 1) out.push(`${m.name} needs a share of at least 1.`);
    if (BigInt(m.day) > BigInt(m.period))
      out.push(`${m.name}'s monthly limit must be at least the daily limit.`);
  }
  const waiting = d.members.filter((m) => m.agreed !== d.version).map((m) => m.name);
  const names = waiting.join(", ").replace(/, ([^,]*)$/, " and $1");
  if (waiting.length) out.push(`Waiting for ${names} to agree to these rules.`);
  return out;
}

export function checkNew(b: unknown): Check<{
  by: string;
  name: string;
  token: "USDC" | "EURC";
  me: { name: string; city: string; role: number };
}> {
  if (!b || typeof b !== "object") return no("expected JSON");
  const x = b as Record<string, unknown>;
  if (!isAccount(x.by)) return no("sign in with your passkey first");
  const name = text(x.name, MAX_NAME);
  if (!name || name.length > MAX_NAME) return no("name the pot, e.g. Adeyemi family");
  if (x.token !== "USDC" && x.token !== "EURC") return no("choose US dollars (USDC) or euros (EURC)");
  const me = personOf((x.me ?? {}) as Record<string, unknown>);
  if (!me.ok) return me;
  return ok({ by: x.by, name, token: x.token, me: me.value });
}

/** The rules the organiser proposes. Checked as the contract will check them. */
export function checkRules(
  b: Record<string, unknown>,
  d: Draft,
): Check<Pick<Draft, "members" | "payees" | "approvals" | "reserve" | "emergencyWait">> {
  const approvals = b.approvals;
  if (typeof approvals !== "number" || !Number.isInteger(approvals) || approvals < 1 || approvals > 9)
    return no("approvals must be between 1 and 9");
  const reserve = amount(b.reserve);
  if (reserve === null) return no("the reserve must be an amount");
  const wait = b.emergencyWait;
  if (typeof wait !== "number" || !WAITS.includes(wait)) return no("choose when an emergency may pay itself");
  if (!Array.isArray(b.members) || b.members.length !== d.members.length)
    return no("send the rules for every member");
  const members: DraftMember[] = [];
  for (const m of d.members) {
    const r = (b.members as Record<string, unknown>[]).find((x) => x?.addr === m.addr);
    if (!r) return no(`send ${m.name}'s rules`);
    const weight = r.weight;
    if (typeof weight !== "number" || !Number.isInteger(weight) || weight < 0 || weight > 1000)
      return no(`${m.name}'s share must be a whole number up to 1000`);
    const day = amount(r.day);
    const period = amount(r.period);
    if (day === null || period === null) return no(`${m.name}'s limits must be amounts`);
    if (day > period) return no(`${m.name}'s monthly limit must be at least the daily limit`);
    const spends = m.role !== ROLE.Sibling;
    members.push({
      ...m,
      weight: m.role === ROLE.Parent ? 0 : weight,
      day: spends ? day.toString() : "0",
      period: spends ? period.toString() : "0",
    });
  }
  if (!Array.isArray(b.payees) || b.payees.length > MAX_PAYEES) return no("up to 20 trusted payees");
  const payees: DraftPayee[] = [];
  for (const p of b.payees as Record<string, unknown>[]) {
    if (!p || !isPayee(p.addr)) return no("a payee's address isn't valid");
    const name = text(p.name, MAX_NAME);
    if (!name || name.length > MAX_NAME) return no("name each payee");
    const limit = amount(p.limit, true);
    if (limit === null) return no(`${name}'s own limit must be an amount`);
    if (d.members.some((m) => m.addr === p.addr)) return no(`${name} is a family member, not a payee`);
    if (payees.some((x) => x.addr === p.addr)) return no(`${name} is listed twice`);
    payees.push({ addr: p.addr, name, limit: limit.toString() });
  }
  return ok({ members, payees, approvals, reserve: reserve.toString(), emergencyWait: wait });
}

const view = (s: Stored): Draft => {
  const { inviteKey: _i, organiserKey: _o, memberKeys: _m, ...d } = s;
  return d;
};

export class DraftBoard {
  constructor(
    private db: import("node:sqlite").DatabaseSync,
    private now: () => number = Date.now,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      body TEXT NOT NULL
    );`);
  }

  private load(id: string): Stored | null {
    const r = this.db.prepare("SELECT body FROM drafts WHERE id = ?").get(id) as { body: string } | undefined;
    return r ? (JSON.parse(r.body) as Stored) : null;
  }

  private save(s: Stored) {
    this.db
      .prepare(
        "INSERT INTO drafts (id, created_at, body) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body",
      )
      .run(s.id, s.createdAt, JSON.stringify(s));
  }

  inviteOf(id: string): string | null {
    return this.load(id)?.inviteKey ?? null;
  }

  /** The draft, if `invite` is its invite key. */
  get(id: string, invite: unknown): Draft | null {
    const s = this.load(id);
    return s && invite === s.inviteKey ? view(s) : null;
  }

  create(b: ReturnType<typeof checkNew> & { ok: true }): {
    draft: Draft;
    invite: string;
    organiserKey: string;
    memberKey: string;
  } {
    const { by, name, token, me } = b.value;
    const s: Stored = {
      id: key().slice(0, 12),
      name,
      token,
      organiser: by,
      members: [
        { addr: by, ...me, weight: me.role === ROLE.Sibling ? 1 : 0, day: "0", period: "0", agreed: 0 },
      ],
      payees: [],
      approvals: 1,
      reserve: "0",
      emergencyWait: 0,
      version: 1,
      status: "open",
      pot: null,
      error: null,
      createdAt: this.now(),
      inviteKey: key(),
      organiserKey: key(),
      memberKeys: {},
    };
    const memberKey = key();
    s.memberKeys[by] = memberKey;
    this.save(s);
    return { draft: view(s), invite: s.inviteKey, organiserKey: s.organiserKey, memberKey };
  }

  join(id: string, b: unknown): Check<{ draft: Draft; memberKey: string }> {
    if (!b || typeof b !== "object") return no("expected JSON");
    const x = b as Record<string, unknown>;
    const s = this.load(id);
    if (!s || x.invite !== s.inviteKey) return no("this invite link isn't valid");
    if (s.status !== "open") return no("this pot has already been created");
    if (!isAccount(x.addr)) return no("sign in with your passkey first");
    if (s.members.some((m) => m.addr === x.addr)) return no("you have already joined");
    if (s.members.length >= MAX_MEMBERS) return no("a pot has at most 10 people");
    const p = personOf(x);
    if (!p.ok) return p;
    s.members.push({
      addr: x.addr,
      ...p.value,
      weight: p.value.role === ROLE.Sibling ? 1 : 0,
      day: "0",
      period: "0",
      agreed: 0,
    });
    const memberKey = key();
    s.memberKeys[x.addr] = memberKey;
    s.version++;
    this.save(s);
    return ok({ draft: view(s), memberKey });
  }

  /** The organiser sets the rules or removes someone who joined; everyone agrees again. */
  setRules(id: string, b: unknown): Check<Draft> {
    if (!b || typeof b !== "object") return no("expected JSON");
    const x = b as Record<string, unknown>;
    const s = this.load(id);
    if (!s || x.organiserKey !== s.organiserKey)
      return no("only the person who started the pot can change the draft");
    if (s.status !== "open") return no("this pot has already been created");
    if (typeof x.remove === "string") {
      if (x.remove === s.organiser) return no("the person who started the pot stays in it");
      if (!s.members.some((m) => m.addr === x.remove)) return no("not in this draft");
      s.members = s.members.filter((m) => m.addr !== x.remove);
      delete s.memberKeys[x.remove];
    } else {
      const r = checkRules(x, s);
      if (!r.ok) return r;
      Object.assign(s, r.value);
    }
    s.version++;
    this.save(s);
    return ok(view(s));
  }

  agree(id: string, b: unknown): Check<Draft> {
    if (!b || typeof b !== "object") return no("expected JSON");
    const x = b as Record<string, unknown>;
    const s = this.load(id);
    if (!s || x.invite !== s.inviteKey) return no("this invite link isn't valid");
    if (s.status !== "open") return no("this pot has already been created");
    const m = s.members.find((y) => y.addr === x.addr);
    if (!m || x.memberKey !== s.memberKeys[m.addr])
      return no("only that person can agree, from their own phone");
    if (x.version !== s.version) return no("the rules changed; read them again");
    m.agreed = s.version;
    this.save(s);
    return ok(view(s));
  }

  /** Marks the draft as being created; null if it can't be (someone hasn't agreed, or wrong key). */
  startCreate(id: string, organiserKey: unknown): Check<Draft> {
    const s = this.load(id);
    if (!s || organiserKey !== s.organiserKey) return no("only the person who started the pot can create it");
    if (s.status === "created") return no("this pot has already been created");
    if (s.status === "creating") return no("the pot is being created");
    const p = problems(s);
    if (p.length) return no(p.join(" "));
    s.status = "creating";
    s.error = null;
    this.save(s);
    return ok(view(s));
  }

  finishCreate(id: string, result: { pot: string } | { error: string }) {
    const s = this.load(id);
    if (!s) return;
    if ("pot" in result) {
      s.status = "created";
      s.pot = result.pot;
    } else {
      s.status = "open";
      s.error = result.error;
    }
    this.save(s);
  }

  /** Drafts still being created when the server stopped go back to open. */
  recover() {
    const rows = this.db.prepare("SELECT body FROM drafts").all() as { body: string }[];
    for (const r of rows) {
      const s = JSON.parse(r.body) as Stored;
      if (s.status === "creating") {
        s.status = "open";
        s.error = "The server restarted while creating the pot. Try again.";
        this.save(s);
      }
    }
  }
}

/** The contract's constructor arguments for a draft everyone agreed to. */
export function constructorArgs(d: Draft, token: string) {
  return {
    token,
    config: {
      name: d.name,
      day_secs: BigInt(DAY_SECS),
      period_secs: BigInt(PERIOD_SECS),
      approvals_needed: d.approvals,
      reserve: BigInt(d.reserve),
      emergency_wait: BigInt(d.emergencyWait),
    },
    members: d.members.map((m) => ({
      addr: m.addr,
      name: m.name,
      city: m.city,
      role: m.role,
      weight: m.weight,
      day_limit: BigInt(m.day),
      period_limit: BigInt(m.period),
    })),
    payees: d.payees.map((p) => ({ addr: p.addr, name: p.name, limit: BigInt(p.limit) })),
  };
}

export const MAX_DRAFT_TEXT = MAX_TEXT;
