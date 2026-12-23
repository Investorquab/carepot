import { rpc } from "@stellar/stellar-sdk";
import { get, NotFound } from "./api";
import { config } from "./config";

/**
 * The demo family: one testnet pot whose members' keys the Carepot server
 * holds. In demo mode the app acts as the member you choose, and the server
 * signs and sends that member's action (fees sponsored), with demo caps.
 */
export interface DemoInfo {
  pot: string;
  members: { name: string; addr: string; role: number }[];
  payees: { name: string; addr: string }[];
}

export type DemoBody =
  | { method: "contribute"; amount: string }
  | { method: "pay"; to: string; amount: string; category: string; note: string; receipt?: string }
  | { method: "approve" | "decline" | "cancel"; billId: string }
  | { method: "emergency"; to: string; amount: string; note: string }
  | { method: "release"; billId: string }
  | { method: "log_care"; kind: string; minutes: number; note: string }
  | { method: "propose"; change: DemoChange }
  | { method: "vote"; id: string; yes: boolean };

/** The rule changes the demo family can vote on. */
export type DemoChange =
  | { kind: "trust"; payee: string; limit?: string }
  | { kind: "untrust"; payee: string }
  | { kind: "payeelim"; payee: string; limit: string }
  | { kind: "emwait"; secs: number }
  | { kind: "limits"; member: string; day: string; period: string }
  | { kind: "reserve"; amount: string };

const KEY = "carepot.demo";

/** Names of payees the server knows (the demo payees), by address. */
export const payeeBook = new Map<string, string>();

/** The demo family, or null when this server has none. Throws Offline when it can't be reached. */
export async function fetchDemo(): Promise<DemoInfo | null> {
  try {
    return await get<DemoInfo>("/demo");
  } catch (e) {
    if (e instanceof NotFound) return null;
    throw e;
  }
}

/** The demo member chosen in this tab, if any (kept per tab, not across the device). */
export function savedDemo(): { pot: string; as: string } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    return v && typeof v.pot === "string" && typeof v.as === "string" ? v : null;
  } catch {
    return null;
  }
}
export function saveDemo(v: { pot: string; as: string } | null) {
  if (v) sessionStorage.setItem(KEY, JSON.stringify(v));
  else sessionStorage.removeItem(KEY);
}

/** USDC units as a plain decimal string, e.g. 125000000n → "12.5". */
export function unitsToDecimal(u: bigint): string {
  const whole = u / 10_000_000n;
  const frac = (u % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** Sends a demo action and waits for the ledger; returns the hash and the call's return value. */
export async function demoAct(as: string, body: DemoBody): Promise<{ hash: string; value: unknown }> {
  const r = await fetch(`${config.apiUrl}/demo/act`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, as }),
  });
  const j = (await r.json().catch(() => ({}))) as {
    success?: boolean;
    data?: { hash?: string };
    error?: string;
  };
  if (!j.success || !j.data?.hash) throw new Error(j.error ?? `The Carepot server answered ${r.status}`);
  const hash = j.data.hash;
  const server = new rpc.Server(config.rpcUrl);
  for (let i = 0; i < 40; i++) {
    const t = await server.getTransaction(hash);
    if (t.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash, value: t.returnValue };
    if (t.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error("The network refused it.");
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error("The network is slow; check the ledger in a minute.");
}
