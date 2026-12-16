import type { Currency } from "@carepot/core";
import { config } from "./config";

export const ROLE = { Sibling: 0, Parent: 1, Carer: 2 } as const;
export const BILL = { Held: 0, Paid: 1, Declined: 2, Cancelled: 3 } as const;
export const HOLD = { None: 0, OverDayLimit: 1, OverPeriodLimit: 2, ToMember: 3 } as const;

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
  config: { daySecs: number; periodSecs: number; approvalsNeeded: number };
  startedAt: number;
  totals: {
    in: string;
    out: string;
    balance: string;
    fromOutside: string;
    byCategory: Record<string, string>;
  };
  shares: ShareView[];
  period: { index: number; start: number; end: number; given: Record<string, string>; out: string };
}

export interface LedgerRow {
  eventId: string;
  ledger: number;
  at: string;
  tx: string;
  kind: "deposit" | "paid" | "held" | "approved" | "declined" | "cancelled";
  actor: string;
  member: string | null;
  via: "w" | "app" | "direct" | null;
  to: string | null;
  amount: string | null;
  billId: number | null;
  category: string | null;
  detail: number | boolean | null;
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
}
export type Rates = Partial<Record<Currency, Rate>>;

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${config.apiUrl}${path}`);
  if (!r.ok) throw new Error(r.status === 404 ? "not found" : `The Carepot server answered ${r.status}`);
  return r.json() as Promise<T>;
}

export const api = {
  pot: (id: string) => get<PotView>(`/pots/${id}`),
  ledger: (id: string, limit = 100) => get<LedgerRow[]>(`/pots/${id}/ledger?limit=${limit}`),
  bills: (id: string) => get<BillView[]>(`/pots/${id}/bills`),
  rates: () => get<Rates>("/fx"),
  proof: () => get<Record<string, number>>("/proof"),
};
