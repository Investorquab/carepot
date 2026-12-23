/**
 * The door to stellar.ts. The Stellar SDK and the passkey kit are most of this
 * app's size, so pages show without them, and they load in the background.
 */
type Stellar = typeof import("./stellar");
export const loadStellar = (): Promise<Stellar> => import("./stellar");

/** The same function, once it is here. All of them are asynchronous anyway. */
const later = <K extends keyof Stellar>(name: K) =>
  ((...args: never[]) =>
    loadStellar().then((s) => (s[name] as (...a: never[]) => unknown)(...args))) as Stellar[K];

export const createAccount = later("createAccount");
export const signIn = later("signIn");
export const signOut = later("signOut");
export const signMessage = later("signMessage");
export const signSignIn = later("signSignIn");
export const send = later("send");
export const allowance = later("allowance");
export const emergencyLeft = later("emergencyLeft");
export const emergencyNeeds = later("emergencyNeeds");
export const votesNeeded = later("votesNeeded");
export const previewPayment = later("previewPayment");
export const tokenBalance = later("tokenBalance");
export const latestLedger = later("latestLedger");

/** Has this browser ever kept a passkey account? (The kit's database is made with the first one.) */
const usedBefore = async () =>
  !indexedDB.databases || (await indexedDB.databases()).some((d) => d.name === "smart-account-kit");

/** The wallet address of whoever is signed in on this device, or null. */
export async function restore(): Promise<string | null> {
  try {
    return (await usedBefore()) ? await (await loadStellar()).restore() : null;
  } catch {
    return null;
  }
}
