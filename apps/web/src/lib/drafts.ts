import { get, post } from "./api";

/** A family pot being set up: who joined, the proposed rules, who agreed. Amounts in 7-decimal units. */
export interface DraftMember {
  addr: string;
  name: string;
  city: string;
  role: number;
  weight: number;
  day: string;
  period: string;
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
  version: number;
  status: "open" | "creating" | "created";
  pot: string | null;
  error: string | null;
  problems: string[];
  /** Which payees are bank accounts at the test bank, as "GTBank ••4821". */
  banks?: Record<string, string>;
}

/** What this phone keeps for a draft: the invite, and its own keys (never shared). */
export interface DraftKeys {
  invite: string;
  organiserKey?: string;
  /** member address -> that member's key on this phone */
  memberKeys?: Record<string, string>;
}

const KEY = (id: string) => `carepot:draft:${id}`;

export function draftKeys(id: string): DraftKeys | null {
  try {
    return JSON.parse(localStorage.getItem(KEY(id)) ?? "null");
  } catch {
    return null;
  }
}

export function saveDraftKeys(id: string, k: DraftKeys) {
  localStorage.setItem(KEY(id), JSON.stringify(k));
}

/** The link the organiser shares. The invite rides in the #fragment, so it never reaches a server log. */
export const inviteLink = (id: string, invite: string) => `${location.origin}/draft/${id}#${invite}`;

export const drafts = {
  start: (b: { by: string; name: string; token: string; me: { name: string; city: string; role: number } }) =>
    post<{ draft: Draft; invite: string; organiserKey: string; memberKey: string }>("/drafts", b),
  get: (id: string, invite: string) => get<Draft>(`/drafts/${id}?invite=${encodeURIComponent(invite)}`),
  join: (id: string, b: { invite: string; addr: string; name: string; city: string; role: number }) =>
    post<{ draft: Draft; memberKey: string }>(`/drafts/${id}/join`, b),
  rules: (id: string, b: Record<string, unknown>) => post<Draft>(`/drafts/${id}/rules`, b),
  agree: (id: string, b: { invite: string; addr: string; memberKey: string; version: number }) =>
    post<Draft>(`/drafts/${id}/agree`, b),
  create: (id: string, organiserKey: string) => post<Draft>(`/drafts/${id}/create`, { organiserKey }),
  testMoney: (pot: string, addr: string) =>
    post<{ hash: string; amount: string }>("/testnet/money", { pot, addr }),
};
