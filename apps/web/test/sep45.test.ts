import { Address, authorizeEntry, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { type Door, readSignIn, writeList } from "../src/lib/sep45";

const NETWORK = "Test SDF Network ; September 2015";
const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const anchor = Keypair.random();
const MAMA = contract(1);
const door: Door = {
  home: "anchor.example",
  url: "https://auth.anchor.example/sep45",
  contract: contract(9),
  signer: anchor.publicKey(),
};
const asked = {
  account: MAMA,
  home_domain: "anchor.example",
  nonce: "n-1",
  web_auth_domain: "auth.anchor.example",
  web_auth_domain_account: anchor.publicKey(),
};
type Args = Record<string, string>;

const call = (
  args: Args,
  to = door.contract,
  fn = "web_auth_verify",
  inside: xdr.SorobanAuthorizedInvocation[] = [],
) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(to).toScAddress(),
        functionName: fn,
        args: [
          xdr.ScVal.scvMap(
            Object.entries(args).map(
              ([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: xdr.ScVal.scvString(v) }),
            ),
          ),
        ],
      }),
    ),
    subInvocations: inside,
  });
const entry = (who: string, rootInvocation: xdr.SorobanAuthorizedInvocation) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(who).toScAddress(),
        nonce: 7n,
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation,
  });
/** What an anchor sends: our half, and its own, which it has signed. */
const sent = async (ours = call(asked), theirs = call(asked)) =>
  [
    entry(MAMA, ours),
    await authorizeEntry(entry(anchor.publicKey(), theirs), anchor, 1000, NETWORK),
  ] as const;
const read = (list: readonly xdr.SorobanAuthorizationEntry[], who = MAMA, at = door) =>
  readSignIn(writeList([...list]), who, at, NETWORK);

describe("signing in at an anchor with a passkey account", () => {
  it("finds the half that is ours, wherever it is in the list, and changes nothing", async () => {
    const list = await sent();
    expect(read(list).mine).toBe(0);
    expect(read([...list].reverse()).mine).toBe(1);
    expect(writeList(read(list).entries)).toBe(writeList([...list]));
  });

  it("refuses anything but one sign-in of this account at this anchor", async () => {
    const pay = call({ to: "somebody" }, contract(5), "transfer");
    const wrong: Record<string, readonly xdr.SorobanAuthorizationEntry[]> = {
      "another contract": await sent(call(asked, contract(5)), call(asked, contract(5))),
      "another function": await sent(call(asked, door.contract, "pay"), call(asked, door.contract, "pay")),
      "a payment tucked inside": await sent(call(asked, door.contract, "web_auth_verify", [pay])),
      "another account": await sent(
        call({ ...asked, account: contract(2) }),
        call({ ...asked, account: contract(2) }),
      ),
      "another anchor": await sent(call({ ...asked, home_domain: "evil.example" })),
      "more than was asked for": await sent(call({ ...asked, client_domain: "evil.example" })),
      "halves of two sign-ins": await sent(call({ ...asked, nonce: "n-2" })),
      "no half of the anchor's": [entry(MAMA, call(asked))],
      "an anchor's half nobody signed": [entry(MAMA, call(asked)), entry(anchor.publicKey(), call(asked))],
      "a third entry": [...(await sent()), entry(contract(3), call(asked))],
      nothing: [],
    };
    for (const [what, list] of Object.entries(wrong))
      expect(() => read(list), what).toThrow("isn't a sign-in");
  });

  it("refuses a sign-in that somebody else signed in the anchor's name", async () => {
    const [ours, theirs] = await sent();
    const other = Keypair.random();
    const forged = await authorizeEntry(entry(other.publicKey(), call(asked)), other, 1000, NETWORK);
    const creds = (e: xdr.SorobanAuthorizationEntry) =>
      (e.credentials as { address: xdr.SorobanAddressCredentials }).address;
    const { nonce, signatureExpirationLedger, signature } = creds(forged);
    const mixed = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: creds(theirs).address,
          nonce,
          signatureExpirationLedger,
          signature,
        }),
      ),
      rootInvocation: call(asked),
    });
    expect(() => read([ours, mixed])).toThrow("isn't a sign-in");
  });

  it("refuses what it can't read", () => {
    for (const junk of ["", "AAAA", "not base64 at all!"])
      expect(() => readSignIn(junk, MAMA, door, NETWORK)).toThrow("isn't a sign-in");
  });
});
