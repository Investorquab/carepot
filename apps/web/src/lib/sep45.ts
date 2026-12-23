// Signing in at an anchor with a contract account, which a passkey account is
// (SEP-45). The anchor sends two authorizations of a contract that does nothing
// but check who signed: its own, already signed, and ours. A passkey signs
// whatever it is given, so everything is read here before it is asked.
import { buildAuthorizationEntryPreimage, hash, Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describeEntry, entryAccount } from "./recoveryAuth";

/** Where an anchor lets contract accounts in. Its stellar.toml says all of this but the domain. */
export interface Door {
  home: string;
  url: string;
  /** The contract that checks the signatures. */
  contract: string;
  /** The anchor's own account, which signs first. */
  signer: string;
}
type Entry = xdr.SorobanAuthorizationEntry;

// The entries travel as one list, a type the SDK has no name for. An operation
// that calls a contract ends in the same list, so it is read and written as one.
const HEAD = xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.alloc(0));
const HEAD_BYTES = Buffer.from(HEAD.toXDR());
function readList(encoded: string): Entry[] {
  try {
    return xdr.InvokeHostFunctionOp.fromXDR(Buffer.concat([HEAD_BYTES, Buffer.from(encoded, "base64")])).auth;
  } catch {
    return [];
  }
}
export const writeList = (entries: Entry[]): string =>
  Buffer.from(new xdr.InvokeHostFunctionOp({ hostFunction: HEAD, auth: entries }).toXDR())
    .subarray(HEAD_BYTES.length)
    .toString("base64");

/** Did the anchor sign its own half? Then these entries come from the anchor. */
function anchorSigned(entry: Entry, signer: string, passphrase: string): boolean {
  const c = entry.credentials;
  const creds =
    c.type === "sorobanCredentialsAddress"
      ? c.address
      : c.type === "sorobanCredentialsAddressV2"
        ? c.addressV2
        : null;
  // A list with one public key and its signature, or nothing when nobody has signed.
  const by = creds && (scValToNative(creds.signature) as { signature: Uint8Array }[] | null)?.[0];
  if (!by) return false;
  const preimage = buildAuthorizationEntryPreimage(entry, creds.signatureExpirationLedger, passphrase);
  return Keypair.fromPublicKey(signer).verify(hash(preimage.toXDR()), Buffer.from(by.signature));
}

/**
 * The entries of a sign-in, and which of them is ours to sign. Throws unless
 * they are exactly that: one sign-in, of this account, at this anchor, which
 * has signed it itself, and nothing besides.
 */
export function readSignIn(
  encoded: string,
  account: string,
  door: Door,
  passphrase: string,
): { entries: Entry[]; mine: number } {
  const wrong = () => new Error("the anchor sent something that isn't a sign-in");
  const expected: Record<string, string> = {
    account,
    home_domain: door.home,
    web_auth_domain: new URL(door.url).host,
    web_auth_domain_account: door.signer,
  };
  const entries = readList(encoded);
  const nonces = entries.map((e) => {
    const call = describeEntry(e);
    const { nonce, ...said } = (
      call.args.length === 1 ? scValToNative(call.args[0] as xdr.ScVal) : {}
    ) as Record<string, string>;
    const asExpected =
      call.contract === door.contract &&
      call.fn === "web_auth_verify" &&
      call.nested === 0 &&
      Object.keys(said).length === Object.keys(expected).length &&
      Object.entries(expected).every(([k, v]) => said[k] === v);
    if (!asExpected || !nonce) throw wrong();
    return nonce;
  });
  const by = entries.map(entryAccount);
  const theirs = entries[by.indexOf(door.signer)];
  const mine = by.indexOf(account);
  if (entries.length !== 2 || mine < 0 || !theirs || nonces[0] !== nonces[1]) throw wrong();
  if (!anchorSigned(theirs, door.signer, passphrase)) throw wrong();
  return { entries, mine };
}
