import { rpc } from "@stellar/stellar-sdk";
import { get, NotFound, Offline, post, Refused } from "./api";
import { config } from "./config";

/**
 * The demo. Every visitor gets a family pot of their own on Stellar testnet,
 * whose members' keys the Carepot server holds. The app acts as the member you
 * choose, and the server signs and sends that member's action with the fee
 * paid, within the demo's caps.
 */
export interface DemoInfo {
  members: { name: string; addr: string; role: number }[];
  payees: { name: string; addr: string }[];
  /** A finished family pot to look at. Nobody can act in it. */
  example: string | null;
  /** Servers from before every visitor had a family of their own have one pot for everybody. */
  pot?: string;
}

/** One visitor's family: the pot, and the key that lets this visitor act in it. */
export interface Family {
  pot: string;
  token: string;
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
  | { kind: "trust"; payee: string; name?: string; limit?: string }
  | { kind: "untrust"; payee: string }
  | { kind: "payeelim"; payee: string; limit: string }
  | { kind: "emwait"; secs: number }
  | { kind: "limits"; member: string; day: string; period: string }
  | { kind: "reserve"; amount: string };

/** Names of payees the server knows (the demo payees), by address. */
export const payeeBook = new Map<string, string>();

/** The demo's people and payees, or null when this server runs no demo. Throws Offline when it can't be reached. */
export async function fetchDemo(): Promise<DemoInfo | null> {
  try {
    return await get<DemoInfo>("/demo");
  } catch (e) {
    if (e instanceof NotFound) return null;
    throw e;
  }
}

// ------------------------------------------------------- what this device keeps

/** The family is remembered on the device, the chosen person only in this tab, so two tabs can be two people. */
const FAMILY = "carepot.family";
const ACTING = "carepot.demo";

const read = <T>(from: Storage, key: string): Partial<T> | null => {
  try {
    return JSON.parse(from.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const familyOf = (v: Partial<Family> | null): Family | null =>
  v && typeof v.pot === "string" && typeof v.token === "string" ? { pot: v.pot, token: v.token } : null;

/** The family this tab is in, with the person chosen here, if any. */
export function savedDemo(): { family: Family | null; as: string | null } {
  const here = read<Family & { as: string }>(sessionStorage, ACTING);
  const family = familyOf(here);
  if (family) return { family, as: typeof here?.as === "string" ? here.as : null };
  return { family: familyOf(read<Family>(localStorage, FAMILY)), as: null };
}

/**
 * A ring opens the page of a demo family as the person it was for
 * (/pot/C…/bill/7?as=G…), because one browser can be several people there.
 */
export function whoWasRung(): string | null {
  const q = new URLSearchParams(location.search);
  const as = q.get("as");
  if (as === null) return null;
  q.delete("as");
  history.replaceState(null, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
  return as;
}

export function saveDemo(family: Family | null, as: string | null) {
  if (!family) {
    sessionStorage.removeItem(ACTING);
    localStorage.removeItem(FAMILY);
    return;
  }
  localStorage.setItem(FAMILY, JSON.stringify(family));
  sessionStorage.setItem(ACTING, JSON.stringify({ ...family, as }));
}

// -------------------------------------------------------- a family of your own

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The visitor's family: the one they have, or a new one. A few are kept ready;
 * when they are all taken the next is made on the spot, which takes about half
 * a minute (`onWait` says that this is happening).
 */
export async function startFamily(
  have: Family | null,
  { fresh = false, onWait = () => {} }: { fresh?: boolean; onWait?: () => void } = {},
): Promise<Family> {
  for (let i = 0; i < 60; i++) {
    const r = await post<Partial<Family> & { waiting?: boolean }>("/demo/start", { ...have, fresh });
    const family = familyOf(r);
    if (family) return family;
    onWait();
    await pause(3000);
  }
  throw new Refused("the network is slow today and your family isn't ready yet; try again in a minute", 504);
}

/** Opens the same demo family on another phone. The key rides in the #fragment, so it reaches no server log. */
export const familyLink = (f: Family) => `${location.origin}/demo#${f.pot}.${f.token}`;
export function familyFromLink(hash: string): Family | null {
  const m = /^#(C[A-Z2-7]{55})\.([\w-]{10,64})$/.exec(hash);
  return m ? { pot: m[1] as string, token: m[2] as string } : null;
}

// ------------------------------------------------------------------- actions

/** USDC units as a plain decimal string, e.g. 125000000n → "12.5". */
export function unitsToDecimal(u: bigint): string {
  const whole = u / 10_000_000n;
  const frac = (u % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** Sends a demo action and waits for the ledger; returns the hash and the call's return value. */
export async function demoAct(
  family: Family,
  as: string,
  body: DemoBody,
): Promise<{ hash: string; value: unknown }> {
  const r = await post<{ data?: { hash?: string } }>("/demo/act", { ...body, ...family, as }).catch((e) => {
    // What the network said comes back word for word (502), for plainError to translate.
    throw e instanceof Refused && e.status === 502 ? new Error(e.message) : e;
  });
  const hash = r.data?.hash;
  if (!hash) throw new Offline();
  const server = new rpc.Server(config.rpcUrl);
  for (let i = 0; i < 60; i++) {
    const t = await server.getTransaction(hash).catch(() => null);
    if (t?.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash, value: t.returnValue };
    if (t?.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error("The network refused it.");
    await pause(1000);
  }
  throw new Refused("the network is slow; check the ledger in a minute", 504);
}
