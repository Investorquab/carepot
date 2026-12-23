import type { Currency } from "@carepot/core";
import { config } from "./config";

export const ROLE = { Sibling: 0, Parent: 1, Carer: 2 } as const;
export const BILL = { Held: 0, Paid: 1, Declined: 2, Cancelled: 3 } as const;
export const HOLD = {
  None: 0,
  OverDayLimit: 1,
  OverPeriodLimit: 2,
  ToMember: 3,
  NewPayee: 4,
  UsesReserve: 5,
  Emergency: 6,
} as const;
export const VOTE = { Open: 0, Passed: 1, Rejected: 2 } as const;

export interface MemberView {
  addr: string;
  name: string;
  city: string;
  role: number;
  weight: number;
  muxId: number;
  dayLimit: string;
  periodLimit: string;
  wAddress: string;
  given: string;
  /** Minutes of care this person logged, all time. */
  care: string;
}

export interface ShareView {
  addr: string;
  weight: number;
  given: string;
  fair: string;
  diff: string;
  givenBps: number;
  agreedBps: number;
}

export interface MonthlyView {
  by: string;
  amount: string;
  left: number;
  next: number;
}

export interface PotView {
  id: string;
  token: string;
  name: string;
  members: MemberView[];
  /** reserve is missing on pots made before reserves existed. */
  config: {
    daySecs: number;
    periodSecs: number;
    approvalsNeeded: number;
    reserve?: string;
    /** Seconds before an unanswered emergency to a trusted payee pays itself (0 or missing: never). */
    emergencyWait?: number;
  };
  /**
   * Payees the family trusts; missing on pots made before trusted payees.
   * `limit`: what the pot pays them a month beyond anyone's own limits ("0": none).
   */
  payees?: { addr: string; name: string; limit?: string }[];
  /**
   * Payments that come in by themselves; missing on pots that can't have them.
   * `left`: months still to go (0: ended). `next`: when the next is due, in seconds.
   */
  monthly?: MonthlyView[];
  /** Which of the addresses this pot pays are bank accounts at the test bank, as "GTBank ••4821". */
  banks?: Record<string, string>;
  /** Who has a phone that rings when the family needs them (see ring.ts). */
  rings?: string[];
  startedAt: number;
  totals: {
    in: string;
    out: string;
    balance: string;
    fromOutside: string;
    byCategory: Record<string, string>;
  };
  shares: ShareView[];
  period: {
    index: number;
    start: number;
    end: number;
    given: Record<string, string>;
    care: Record<string, string>;
    out: string;
  };
}

export interface LedgerRow {
  eventId: string;
  ledger: number;
  at: string;
  tx: string;
  kind:
    | "deposit"
    | "monthly"
    | "paid"
    | "held"
    | "approved"
    | "declined"
    | "cancelled"
    | "care"
    | "proposed"
    | "voted"
    | "decided"
    | "helper";
  actor: string;
  member: string | null;
  via: "w" | "app" | "monthly" | "direct" | null;
  to: string | null;
  amount: string | null;
  billId: number | null;
  category: string | null;
  detail: number | boolean | null;
  /** An emergency that nobody answered in time, so the pot paid it from the reserve. */
  unanswered?: boolean;
  note?: string | null;
}

export type ChangeView =
  | { kind: "limits"; member: string; day: string; period: string }
  | { kind: "weight"; member: string; weight: number }
  | { kind: "trust"; payee: string; name: string; limit?: string }
  | { kind: "payeelim"; payee: string; limit: string }
  | { kind: "emwait"; secs: number }
  | { kind: "untrust"; payee: string }
  | { kind: "reserve"; amount: string }
  | { kind: "approvals"; n: number }
  | { kind: "add"; member: string; name: string; role: number }
  | { kind: "remove"; member: string };

export interface ProposalView {
  id: string;
  by: string;
  change: ChangeView;
  yes: string[];
  no: string[];
  /** While the vote is open: how many yes votes it takes, by the pot's own count. */
  needs: number | null;
  status: number;
  createdAt: number;
  closesAt: number;
  settledAt: number;
}

export interface YearView {
  year: number;
  pot: { id: string; name: string };
  members: {
    addr: string;
    name: string;
    role: number;
    city: string;
    weight: number;
    given: string;
    care: string;
  }[];
  in: string;
  out: string;
  fromOutside: string;
  byCategory: Record<string, string>;
  byMonth: { in: string; out: string }[];
  careByKind: Record<string, string>;
  counts: Record<
    "payments" | "held" | "approvals" | "declined" | "emergencies" | "rulesChanged" | "votes",
    number
  >;
  firstActivity: string | null;
}

export interface BillView {
  id: string;
  requester: string;
  to: string;
  amount: string;
  category: string;
  note: string;
  receipt: string | null;
  status: number;
  reason: number;
  approvals: string[];
  /** While the bill waits: how many people have to say yes, by the pot's own count. */
  needs: number | null;
  createdAt: number;
  settledAt: number;
}

/** What the test bank sent on, in pretend naira, after the pot paid a bank account. */
export interface Payout {
  billId: string | null;
  tx: string;
  to: string;
  /** "GTBank ••4821" */
  label: string;
  /** Whole naira. */
  ngn: number;
  feePercent: number;
  ref: string;
  at: string;
}

export interface Rate {
  perUsd: number;
  source: "base" | "reflector" | "cbn" | "display rate";
  at: number;
  asOf?: string;
  /** For oracle rates: the checks that agreed (the API's price guard). */
  checks?: string[];
}
export type Rates = Partial<Record<Currency, Rate>>;

/** The server couldn't be reached at all. Different from "there is no such pot". */
export class Offline extends Error {
  constructor() {
    super("Can't reach the Carepot server. Check your connection and try again.");
  }
}
/** "no such transfer" becomes "No such transfer." */
const sentence = (s: string) => {
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.?!]$/.test(t) ? t : `${t}.`;
};
/** Something the server said no to, in its own words. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(sentence(message));
  }
}
export class NotFound extends Refused {}

/** `path` is on the Carepot server, or a full address (an anchor's own server). */
async function call(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path.startsWith("http") ? path : `${config.apiUrl}${path}`, init).catch(() => {
    throw new Offline();
  });
}

/**
 * The server's answer. Whatever stands in front of the server when it is down
 * says so (`offline`, from the site's /api) or answers with something that isn't
 * JSON. A refusal is thrown with the server's own reason.
 */
async function answer<T>(r: Response): Promise<T> {
  const j = (await r.json().catch(() => null)) as (T & { error?: string; offline?: true }) | null;
  if (j === null || j.offline) throw new Offline();
  if (r.ok) return j;
  const why = j.error ?? `the Carepot server answered ${r.status}`;
  throw r.status === 404 ? new NotFound(why, 404) : new Refused(why, r.status);
}

/** Reads JSON from the server. */
export const get = async <T>(path: string): Promise<T> => answer<T>(await call(path));

/** Sends JSON to the server. */
export const post = async <T>(path: string, body: unknown): Promise<T> =>
  answer<T>(
    await call(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

export const api = {
  pot: (id: string) => get<PotView>(`/pots/${id}`),
  ledger: (id: string, limit = 100) => get<LedgerRow[]>(`/pots/${id}/ledger?limit=${limit}`),
  bills: (id: string) => get<BillView[]>(`/pots/${id}/bills`),
  proposals: (id: string) => get<ProposalView[]>(`/pots/${id}/proposals`),
  year: (id: string, y: number) => get<YearView>(`/pots/${id}/year/${y}`),
  payouts: (id: string) => get<Payout[]>(`/pots/${id}/payouts`),
  code: (id: string) => get<{ wasmHash: string | null; release: string | null }>(`/pots/${id}/code`),
  /** The family pots an account is a member of. */
  potsOf: (addr: string) => get<{ id: string; name: string }[]>(`/accounts/${addr}/pots`),
  rates: () => get<Rates>("/fx"),
  proof: () => get<Record<string, number>>("/proof"),
};
