// Family recovery on Mama's smart account. Her account has one extra
// context rule per pair of siblings: both siblings' recovery keys (plain
// Stellar keys kept on their phones) must sign before the account may change
// its own signers. Each sibling signs on their own phone; nothing here holds
// more than one key.
import { Address, hash, type Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { computeEntryAuthDigest } from "smart-account-kit";

export const DIGEST_SCHEME = "preimage-v1" as const;

type AddressCreds = xdr.SorobanAddressCredentials;

function credsOf(entry: xdr.SorobanAuthorizationEntry): AddressCreds {
  const c = entry.credentials;
  switch (c.type) {
    case "sorobanCredentialsAddress":
      return c.address;
    case "sorobanCredentialsAddressV2":
      return c.addressV2;
    case "sorobanCredentialsAddressWithDelegates":
      return c.addressWithDelegates.addressCredentials;
  }
  throw new Error("This authorization has no account in it.");
}

export function entryAccount(entry: xdr.SorobanAuthorizationEntry): string {
  return Address.fromScAddress(credsOf(entry).address).toString();
}

function withCreds(
  entry: xdr.SorobanAuthorizationEntry,
  update: { signatureExpirationLedger: number; signature: xdr.ScVal },
): xdr.SorobanAuthorizationEntry {
  const cur = credsOf(entry);
  const next = new xdr.SorobanAddressCredentials({
    address: cur.address,
    nonce: cur.nonce,
    signatureExpirationLedger: update.signatureExpirationLedger,
    signature: update.signature,
  });
  const c = entry.credentials;
  const credentials =
    c.type === "sorobanCredentialsAddressV2"
      ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(next)
      : c.type === "sorobanCredentialsAddressWithDelegates"
        ? xdr.SorobanCredentials.sorobanCredentialsAddressWithDelegates(
            new xdr.SorobanAddressCredentialsWithDelegates({
              addressCredentials: next,
              delegates: c.addressWithDelegates.delegates,
            }),
          )
        : xdr.SorobanCredentials.sorobanCredentialsAddress(next);
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: entry.rootInvocation });
}

const delegated = (g: string) =>
  xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Delegated"),
    xdr.ScVal.scvAddress(Address.fromString(g).toScAddress()),
  ]);

/**
 * The account's own signature: which rule is used and which signers vouch.
 * Delegated signers carry empty bytes; each signs its own nested entry.
 */
export function payloadFor(ruleId: number, signers: string[]): xdr.ScVal {
  const sorted = [...signers].sort((a, b) =>
    Buffer.compare(
      Buffer.from(StrKey.decodeEd25519PublicKey(a)),
      Buffer.from(StrKey.decodeEd25519PublicKey(b)),
    ),
  );
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("context_rule_ids"),
      val: xdr.ScVal.scvVec([xdr.ScVal.scvU32(ruleId)]),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signers"),
      val: xdr.ScVal.scvMap(
        sorted.map(
          (g) => new xdr.ScMapEntry({ key: delegated(g), val: xdr.ScVal.scvBytes(Buffer.alloc(0)) }),
        ),
      ),
    }),
  ]);
}

/** Mama's account entry, with the rule and signers filled in. */
export function accountEntry(
  entry: xdr.SorobanAuthorizationEntry,
  expiration: number,
  ruleId: number,
  signers: string[],
): xdr.SorobanAuthorizationEntry {
  return withCreds(entry, { signatureExpirationLedger: expiration, signature: payloadFor(ruleId, signers) });
}

/** What the account asks to do: contract, function and arguments of the root call. */
export function describeEntry(entry: xdr.SorobanAuthorizationEntry): {
  contract: string;
  fn: string;
  args: xdr.ScVal[];
  nested: number;
} {
  const inv = entry.rootInvocation;
  const f = inv.function;
  if (f.type !== "sorobanAuthorizedFunctionTypeContractFn") throw new Error("Not a contract call.");
  const call = f.contractFn;
  return {
    contract: Address.fromScAddress(call.contractAddress).toString(),
    fn: call.functionName.toString(),
    args: call.args,
    nested: inv.subInvocations.length,
  };
}

function randomNonce(): bigint {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return new DataView(b.buffer).getBigInt64(0, false);
}

/**
 * One sibling's signature, made on their phone: a nested authorization of
 * Mama's account's `__check_auth` for exactly this entry, rule and expiry.
 */
export function signAsHelper(
  passphrase: string,
  entry: xdr.SorobanAuthorizationEntry,
  expiration: number,
  ruleId: number,
  key: Keypair,
): xdr.SorobanAuthorizationEntry {
  const account = entryAccount(entry);
  const { delegatedAuthArgs } = computeEntryAuthDigest(
    passphrase,
    entry,
    expiration,
    [ruleId],
    DIGEST_SCHEME,
  );
  const invocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(account).toScAddress(),
        functionName: "__check_auth",
        args: delegatedAuthArgs,
      }),
    ),
    subInvocations: [],
  });
  const nonce = randomNonce();
  const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
    new xdr.HashIdPreimageSorobanAuthorization({
      networkId: hash(Buffer.from(passphrase)),
      nonce,
      signatureExpirationLedger: expiration,
      invocation,
    }),
  );
  const signature = key.sign(hash(preimage.toXdr()));
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(key.publicKey()).toScAddress(),
        nonce,
        signatureExpirationLedger: expiration,
        signature: xdr.ScVal.scvVec([
          xdr.ScVal.scvMap([
            new xdr.ScMapEntry({
              key: xdr.ScVal.scvSymbol("public_key"),
              val: xdr.ScVal.scvBytes(key.rawPublicKey()),
            }),
            new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature"), val: xdr.ScVal.scvBytes(signature) }),
          ]),
        ]),
      }),
    ),
    rootInvocation: invocation,
  });
}

/** Rule names on the account are at most 20 characters. */
export const recoveryRuleName = (a: string, b: string) =>
  `Help ${a.slice(0, 7)}+${b.slice(0, 7)}`.slice(0, 20);
