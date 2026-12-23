import { ringRequest } from "@carepot/core";
import { get, post, Refused } from "./api";
import { fromBase64url } from "./bytes";
import { savedDemo } from "./demo";
import type { Lang } from "./i18n";
import { signMessage } from "./wallet";

/**
 * Makes this phone ring for one member of one pot, with the app closed (Web
 * Push). The browser asks its owner, and hands out an address only the Carepot
 * server can use; public/sw.js shows what arrives.
 */
export type Ringing =
  | "on"
  | "off"
  /** The owner said no to notifications; only the browser's own settings undo that. */
  | "blocked"
  /** An iPhone: notifications come only to apps on the Home Screen. */
  | "home-screen"
  /** This browser can't, or the server doesn't. */
  | "never";

/** The members this phone rings for, as "pot member", so that signing in as someone else doesn't keep it on. */
const KEY = "carepot.rings";
const kept = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
};
const keep = (pot: string, addr: string, on: boolean) => {
  const others = kept().filter((k) => k !== `${pot} ${addr}`);
  localStorage.setItem(KEY, JSON.stringify(on ? [...others, `${pot} ${addr}`].slice(-50) : others));
};

const able = () =>
  typeof navigator !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;
const iphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const subscription = async () =>
  (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription() ?? null;

export async function ringing(pot: string, addr: string): Promise<Ringing> {
  if (!able()) return iphone() ? "home-screen" : "never";
  if (Notification.permission === "denied") return "blocked";
  return kept().includes(`${pot} ${addr}`) && (await subscription()) ? "on" : "off";
}

/** The visitor's key, when this is their demo family. */
const demoToken = (pot: string) => {
  const { family } = savedDemo();
  return family?.pot === pot ? family.token : undefined;
};
const tell = (pot: string, addr: string, body: Record<string, unknown>) =>
  post(`/pots/${pot}/phones`, { ...body, member: addr, token: demoToken(pot) });

/**
 * Call this from a tap: browsers only ask their owner then. In a real pot the
 * member's passkey then confirms that this phone is theirs. Returns what came of it.
 */
export async function turnOn(pot: string, addr: string, lang: Lang): Promise<Ringing> {
  if ((await Notification.requestPermission()) !== "granted")
    return Notification.permission === "denied" ? "blocked" : "off";
  const key = fromBase64url((await get<{ key: string }>("/phones/key")).key);
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made for another server's key can't be used by this one.
  const old = await pushManager.getSubscription();
  const oldKey = old?.options.applicationServerKey;
  if (old && !(oldKey && new Uint8Array(oldKey).every((b, i) => b === key[i]))) await old.unsubscribe();
  const phone = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const proof = demoToken(pot) ? undefined : await signMessage(ringRequest(pot, addr, phone.endpoint));
  await tell(pot, addr, { phone, lang, proof });
  keep(pot, addr, true);
  return "on";
}

export async function turnOff(pot: string, addr: string): Promise<Ringing> {
  keep(pot, addr, false);
  const phone = await subscription();
  if (phone) await tell(pot, addr, { off: true, endpoint: phone.endpoint });
  return "off";
}

/**
 * Tells the server that this phone is still here: it stops ringing phones
 * nobody has opened the app on for months. "off" when it doesn't know this
 * phone (any more), so that the app offers it again.
 */
export async function stillHere(pot: string, addr: string, lang: Lang): Promise<Ringing> {
  const phone = await subscription();
  if (!phone) return "off";
  try {
    await tell(pot, addr, { phone, lang });
  } catch (e) {
    if (!(e instanceof Refused) || e.status !== 403) throw e;
    keep(pot, addr, false);
    return "off";
  }
  return "on";
}
