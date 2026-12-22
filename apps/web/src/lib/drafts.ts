import { config } from "./config";
import { plainError } from "./errors";

/** The setup server's own answers are already written for people; show them as they are. */
class DraftError extends Error {}
export const draftError = (e: unknown) => (e instanceof DraftError ? e.message : plainError(e));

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

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${config.apiUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) {
    if (!j.error) throw new Error(`The Carepot server answered ${r.status}`);
    const m = j.error.charAt(0).toUpperCase() + j.error.slice(1);
    throw new DraftError(/[.?!]$/.test(m) ? m : `${m}.`);
  }
  return j as T;
}

export const drafts = {
  start: (b: { by: string; name: string; token: string; me: { name: string; city: string; role: number } }) =>
    call<{ draft: Draft; invite: string; organiserKey: string; memberKey: string }>("/drafts", b),
  get: (id: string, invite: string) => call<Draft>(`/drafts/${id}?invite=${encodeURIComponent(invite)}`),
  join: (id: string, b: { invite: string; addr: string; name: string; city: string; role: number }) =>
    call<{ draft: Draft; memberKey: string }>(`/drafts/${id}/join`, b),
  rules: (id: string, b: Record<string, unknown>) => call<Draft>(`/drafts/${id}/rules`, b),
  agree: (id: string, b: { invite: string; addr: string; memberKey: string; version: number }) =>
    call<Draft>(`/drafts/${id}/agree`, b),
  create: (id: string, organiserKey: string) => call<Draft>(`/drafts/${id}/create`, { organiserKey }),
  testMoney: (pot: string, addr: string) =>
    call<{ hash: string; amount: string }>("/testnet/money", { pot, addr }),
};
