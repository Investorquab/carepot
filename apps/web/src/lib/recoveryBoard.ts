import type { ContextRule } from "smart-account-kit";
import { get } from "./api";

// What the family's page needs to know about lost phones. The work itself is in
// recovery.ts, which only loads when somebody needs it.

export interface Helper {
  member: string;
  key: string;
}

export interface RecoveryRequestView {
  id: string;
  account: string;
  code: string;
  funcs: string[];
  entries: string[];
  expiration: number;
  rules: { id: number; keys: string[] }[];
  helped: string[];
  done: number;
  hashes: string[];
  status: "open" | "recovered" | "expired";
  error: string | null;
  createdAt: number;
}

export const recoveryApi = {
  board: (pot: string) =>
    get<{ helpers: Helper[]; requests: RecoveryRequestView[] }>(`/pots/${pot}/recovery`),
};

/** Where this phone keeps its helper key for `member` in `pot`. */
export const helperSlot = (pot: string, member: string) => `carepot.helper.${pot}.${member}`;
/** Can this phone help someone in this pot back in? */
export const isHelperPhone = (pot: string, member: string) =>
  localStorage.getItem(helperSlot(pot, member)) !== null;

export const pairKey = (keys: string[]) => [...keys].sort().join("+");

/** Rules that let exactly two helper keys act for the account itself. */
export function pairRules(account: string, rules: ContextRule[]): { id: number; keys: string[] }[] {
  return rules.flatMap((r) => {
    const t = r.context_type as { tag: string; values?: unknown[] };
    const selfOnly = t.tag === "CallContract" && String(t.values?.[0]) === account;
    const keys = r.signers.flatMap((s) =>
      s.tag === "Delegated" && String(s.values[0]).startsWith("G") ? [String(s.values[0])] : [],
    );
    return selfOnly && r.policies.length === 0 && r.signers.length === 2 && keys.length === 2
      ? [{ id: r.id, keys }]
      : [];
  });
}

/** Which pairs of the family's helpers (other than you) can restore your account. */
export function pairsFor(me: string, helpers: Helper[]): Helper[][] {
  const others = helpers.filter((h) => h.member !== me);
  const out: Helper[][] = [];
  for (let i = 0; i < others.length; i++)
    for (let j = i + 1; j < others.length; j++) out.push([others[i] as Helper, others[j] as Helper]);
  return out;
}

/** Can every pair of today's helpers restore this account, and nobody who has stopped being one? */
export function isProtected(account: string, helpers: Helper[], rules: ContextRule[]): boolean {
  const have = pairRules(account, rules).map((r) => pairKey(r.keys));
  const want = pairsFor(account, helpers).map((pair) => pairKey(pair.map((h) => h.key)));
  return want.length > 0 && want.every((k) => have.includes(k)) && have.every((k) => want.includes(k));
}
