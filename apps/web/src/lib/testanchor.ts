import { stellarToml } from "./anchor";
import { post, Refused } from "./api";
import { demoActor, SHARED } from "./demo";
import { signSignIn } from "./wallet";

/**
 * Stellar's public test anchor, which the Stellar Development Foundation runs.
 * Carepot has no part in it, so it shows what our own test bank can't: that the
 * app works with an anchor that knows nothing of it. An anchor pays the account
 * that signed in, so the money comes to a sibling's Carepot account first and
 * goes into the pot from there.
 */
const HOME = "testanchor.stellar.org";
const NOT_NOW = "Stellar's test anchor didn't answer. Try again in a minute.";

/** Somebody else's server: when it is out of reach, ours isn't. */
async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init).catch(() => null);
  const said = (await r?.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r?.ok || !said) throw new Refused(said?.error ?? NOT_NOW, r?.status ?? 503);
  return said;
}

/** Shows the anchor whose account this is. Its pass lets this phone start a transfer and follow it. */
async function signInThere(account: string): Promise<string> {
  const demo = demoActor();
  // The old server's one family for everybody has no such sign-in.
  if (demo?.token === SHARED) throw new Refused("This demo can't use it yet. Carepot's test bank works", 503);
  if (demo) return (await post<{ token: string }>("/demo/anchor", demo)).token;
  const said = await stellarToml(`https://${HOME}`);
  const door = {
    home: HOME,
    url: said("WEB_AUTH_FOR_CONTRACTS_ENDPOINT"),
    contract: said("WEB_AUTH_CONTRACT_ID"),
    signer: said("SIGNING_KEY"),
  };
  const q = new URLSearchParams({ account, home_domain: HOME });
  const { authorization_entries } = await ask<{ authorization_entries: string }>(`${door.url}?${q}`);
  const signed = await signSignIn(authorization_entries, account, door);
  const pass = await ask<{ token: string }>(door.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ authorization_entries: signed }),
  });
  return pass.token;
}

/** A bank transfer that has been started there (SEP-24). */
export interface BankTransfer {
  id: string;
  /** The anchor's own page, where it asks what it needs to know. */
  url: string;
  pass: string;
}

export async function startTransfer(account: string): Promise<BankTransfer> {
  const pass = await signInThere(account);
  const { id, url } = await ask<{ id: string; url: string }>(
    `${await server()}/transactions/deposit/interactive`,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${pass}` },
      body: JSON.stringify({ asset_code: "USDC", account, lang: "en" }),
    },
  );
  return { id, url, pass };
}

export interface TransferNow {
  /** `waiting`: for the person to fill in the anchor's page. `coming`: the anchor is on it. */
  state: "waiting" | "coming" | "arrived" | "failed";
  /** What came, in USDC. */
  amount: string;
  /** The payment on Stellar. */
  hash: string;
}

const ENDED_BADLY = ["error", "expired", "refunded", "no_market", "too_small", "too_large"];

/** How far the transfer is, as the anchor tells it. */
export function transferState(status: string): TransferNow["state"] {
  if (status === "completed") return "arrived";
  if (status === "incomplete") return "waiting";
  return ENDED_BADLY.includes(status) ? "failed" : "coming";
}

export async function followTransfer(t: BankTransfer): Promise<TransferNow> {
  const { transaction: x } = await ask<{
    transaction: { status: string; amount_out?: string; stellar_transaction_id?: string };
  }>(`${await server()}/transaction?id=${encodeURIComponent(t.id)}`, {
    headers: { authorization: `Bearer ${t.pass}` },
  });
  return { state: transferState(x.status), amount: x.amount_out ?? "", hash: x.stellar_transaction_id ?? "" };
}

const server = async () => (await stellarToml(`https://${HOME}`))("TRANSFER_SERVER_SEP0024");
