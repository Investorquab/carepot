import { createHash } from "node:crypto";
import { type Keypair, WebAuth } from "@stellar/stellar-sdk";
import { TESTNET } from "./chain.js";

/**
 * Stellar's public test anchor. The Stellar Development Foundation runs it and
 * it knows nothing of Carepot. Families sign in there with their own passkeys,
 * from the app. For someone in a demo family the server does it, because it
 * holds their key (SEP-10).
 */
const HOME = "testanchor.stellar.org";

/** The anchor didn't answer, or answered with something this server won't sign. */
export class AnchorTrouble extends Error {}

const said = (toml: string, key: string) => new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m").exec(toml)?.[1];

/**
 * Every demo family has the same people behind it, so to the anchor each family
 * is a customer of its own at the same account, told apart by this number.
 */
export const customerOf = (pot: string): string =>
  (createHash("sha256").update(pot).digest().readBigUInt64BE() >> 1n).toString();

/** Signs `who` in at the anchor as this customer. Returns the anchor's pass, which is good for a day. */
export async function signInAtTestAnchor(
  who: Keypair,
  customer: string,
  ask: typeof fetch = fetch,
): Promise<string> {
  const read = async (url: string, init: RequestInit = {}) => {
    const r = await ask(url, { ...init, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r?.ok) throw new AnchorTrouble("Stellar's test anchor didn't answer; try again in a minute");
    return r;
  };
  const toml = await (await read(`https://${HOME}/.well-known/stellar.toml`)).text();
  const [door, signer] = [said(toml, "WEB_AUTH_ENDPOINT"), said(toml, "SIGNING_KEY")];
  if (!door || !signer || new URL(door).origin !== `https://${HOME}`)
    throw new AnchorTrouble("Stellar's test anchor doesn't say where to sign in");

  const q = new URLSearchParams({ account: who.publicKey(), memo: customer, home_domain: HOME });
  const { transaction } = (await (await read(`${door}?${q}`)).json()) as { transaction?: string };
  // Only a challenge that this anchor signed, that can never be a real payment, and that is for this customer.
  const { tx, clientAccountID, memo } = challenge(transaction ?? "", signer);
  if (clientAccountID !== who.publicKey() || memo !== customer)
    throw new AnchorTrouble("Stellar's test anchor asked somebody else to sign in");
  tx.sign(who);
  const { token } = (await (
    await read(door, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transaction: tx.toEnvelope().toXDR("base64") }),
    })
  ).json()) as { token?: string };
  if (!token) throw new AnchorTrouble("Stellar's test anchor didn't let us in");
  return token;
}

function challenge(encoded: string, signer: string) {
  try {
    return WebAuth.readChallengeTx(encoded, signer, TESTNET.passphrase, HOME, HOME);
  } catch {
    throw new AnchorTrouble("Stellar's test anchor sent something that isn't a sign-in");
  }
}
