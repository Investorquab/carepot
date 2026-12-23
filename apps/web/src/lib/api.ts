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
  via: "w" | "app" | "direct" | null;
  to: string | null;
  amount: string | null;
  billId: number | null;
  category: string | null;
  detail: number | boolean | null;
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
  createdAt: number;
  settledAt: number;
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
export class NotFound extends Error {}

/** Reads JSON from the server. */
export async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${config.apiUrl}${path}`).catch(() => {
    throw new Offline();
  });
  if (r.status === 404) throw new NotFound("not found");
  // 502 to 504 come from whatever stands in front of the server when it is down.
  if (r.status >= 502 && r.status <= 504) throw new Offline();
  if (!r.ok) throw new Error(`The Carepot server answered ${r.status}`);
  return r.json().catch(() => {
    throw new Offline();
  }) as Promise<T>;
}

export const api = {
  pot: (id: string) => get<PotView>(`/pots/${id}`),
  ledger: (id: string, limit = 100) => get<LedgerRow[]>(`/pots/${id}/ledger?limit=${limit}`),
  bills: (id: string) => get<BillView[]>(`/pots/${id}/bills`),
  proposals: (id: string) => get<ProposalView[]>(`/pots/${id}/proposals`),
  year: (id: string, y: number) => get<YearView>(`/pots/${id}/year/${y}`),
  code: (id: string) => get<{ wasmHash: string | null; release: string | null }>(`/pots/${id}/code`),
  rates: () => get<Rates>("/fx"),
  proof: () => get<Record<string, number>>("/proof"),
};
