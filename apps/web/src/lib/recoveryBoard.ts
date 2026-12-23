import { get } from "./api";

// What the family's page needs to know about lost phones. The work itself is in
// recovery.ts, which only the recovery page loads.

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
