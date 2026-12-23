import { xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { accountMadeBy, Births, ownAccountOf } from "../src/births.js";
import { Store } from "../src/db.js";
import { born, net, relay } from "./helpers.js";
import { softPasskey } from "./soft-passkey.js";

const call = (i: number) => xdr.HostFunction.fromXDR(relay.relayed[i]?.func ?? "", "base64");
const made = accountMadeBy(call(0));
if (!made) throw new Error("the fixture makes an account");

const birth = {
  birthWasmHash: relay.accountWasmHash,
  creationTransactionHash: born.tx,
  creationLedger: born.ledger,
  birthConstructorArgsHash: made.args,
};

function setup(over: Parameters<typeof net>[0] = {}) {
  const store = new Store(":memory:");
  const births = new Births(store.db, net(over), relay.accountWasmHash);
  return { store, births };
}

/** A passkey as a signer on an account keeps it: its key, then its id. */
const signer = (id: string, key = softPasskey().key) => Buffer.concat([key, Buffer.from(id, "base64url")]);

describe("the account a passkey opens", () => {
  it("is read from the call that made it, as the wallet kit works it out", () => {
    expect(made).toMatchObject({ account: born.account, wasm: relay.accountWasmHash });
    expect(ownAccountOf(made.passkey)).toBe(born.account);
    expect(Buffer.from(made.key, "base64url")).toHaveLength(65);
    // A payment makes no account.
    expect(accountMadeBy(call(1))).toBeNull();
  });

  it("is known for every account this server made, once the network shows it", async () => {
    let shown = false;
    const { store, births } = setup({ hostCall: async (tx) => (shown ? net().hostCall(tx) : null) });
    store.logRelay("create-wallet", null, null, born.tx, true);
    await births.catchUp();
    expect(births.opens(made.passkey)).toBeNull();
    shown = true;
    await births.catchUp();
    expect(births.opens(made.passkey)).toEqual({
      account: born.account,
      key: made.key,
      first: true,
      birth,
    });
    expect(births.birth(born.account)).toEqual(birth);
  });

  it("asks the network once for each account", async () => {
    let asked = 0;
    const { store, births } = setup({
      hostCall: (tx) => {
        asked++;
        return net().hostCall(tx);
      },
    });
    store.logRelay("create-wallet", null, null, born.tx, true);
    store.logRelay("pot-call", relay.pot, "pay", "cd".repeat(32), true);
    await Promise.all([births.catchUp(), births.catchUp()]);
    await births.catchUp();
    expect(asked).toBe(1);
  });

  it("is only read from accounts with the code Carepot uses", async () => {
    const { store } = setup();
    const births = new Births(store.db, net(), "00".repeat(32));
    expect(await births.read(born.tx)).toBeNull();
    expect(births.birth(born.account)).toBeNull();
  });
});

describe("a passkey added after a lost phone", () => {
  it("opens the account too, with where that account was made", async () => {
    const { births } = setup();
    await births.read(born.tx);
    const key = softPasskey().key;
    const id = Buffer.from("new-phone").toString("base64url");
    await births.alsoOpens(signer(id, key), born.account);
    expect(births.opens(id)).toEqual({
      account: born.account,
      key: key.toString("base64url"),
      first: false,
      birth,
    });
    // The account is still found by the passkey it was made with.
    expect(births.opens(made.passkey)?.first).toBe(true);
  });

  it("can't be somebody else's: a passkey with its own account keeps opening that one", async () => {
    const attacker = "CB6R23IY23ZTHRYVEU6KGTWNZQWUWL6NCZQZCFUDDSRRJI3Y35VD7XSL";
    // An account this server never saw being made, but it's there on Stellar.
    const unseen = setup();
    await unseen.births.alsoOpens(signer(made.passkey), attacker);
    expect(unseen.births.opens(made.passkey)).toBeNull();
    // One it knows, even if the network looked empty for a moment.
    const known = setup({ exists: async () => false });
    await known.births.read(born.tx);
    await known.births.alsoOpens(signer(made.passkey), attacker);
    expect(known.births.opens(made.passkey)?.account).toBe(born.account);
    // And one it learns about later takes its place back.
    const later = setup({ exists: async () => false });
    await later.births.alsoOpens(signer(made.passkey), attacker);
    await later.births.read(born.tx);
    expect(later.births.opens(made.passkey)?.account).toBe(born.account);
  });
});
