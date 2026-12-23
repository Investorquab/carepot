import { createHash, createPublicKey, verify } from "node:crypto";
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { ask, retry } from "./chain.js";

/**
 * Proof that a request comes from a member's own phone: their passkey signs
 * it. Nobody registers a passkey here. The key that checks the signature is
 * the one on the member's account on Stellar, read when it is needed, so a
 * phone that was replaced stops counting at once.
 */

/** The passkeys that can act for an account (its main rule): uncompressed P-256 public keys. */
export async function passkeysOf(account: string): Promise<Buffer[]> {
  if (!StrKey.isValidContract(account)) return [];
  const rule = await retry(() =>
    ask<{ signers?: [string, ...unknown[]][] }>(account, "get_context_rule", xdr.ScVal.scvU32(0)),
  );
  // A signer is ["External", verifier, key and credential id], or ["Delegated", address].
  return (rule?.signers ?? []).flatMap(([, , key]) =>
    key instanceof Uint8Array && key.length > 65 && key[0] === 4 ? [Buffer.from(key.subarray(0, 65))] : [],
  );
}

const text = (v: unknown) => (typeof v === "string" && v.length <= 4096 ? v : "");

/**
 * Whether one of these passkeys signed exactly this request, with its owner
 * there (`proof` is what the browser hands back, in base64url). A passkey only
 * answers on Carepot's own address, so no other site can collect one.
 */
export function signedBy(keys: Buffer[], request: string, proof: unknown): boolean {
  const p = (proof ?? {}) as Record<string, unknown>;
  const authenticator = Buffer.from(text(p.authenticatorData), "base64url");
  const client = Buffer.from(text(p.clientDataJSON), "base64url");
  const signature = Buffer.from(text(p.signature), "base64url");
  const sha256 = (v: string | Buffer) => createHash("sha256").update(v).digest();
  try {
    const { type, challenge } = JSON.parse(client.toString());
    if (type !== "webauthn.get" || challenge !== sha256(request).toString("base64url")) return false;
    // Flags: 1 is "somebody was there", 4 is "it was them" (a fingerprint, a face or the phone's code).
    if (((authenticator[32] ?? 0) & 5) !== 5) return false;
    return keys.some((k) => {
      const [x, y] = [k.subarray(1, 33), k.subarray(33, 65)].map((n) => n.toString("base64url"));
      const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x, y }, format: "jwk" });
      return verify("sha256", Buffer.concat([authenticator, sha256(client)]), key, signature);
    });
  } catch {
    return false;
  }
}
