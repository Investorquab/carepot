import { Address, Keypair, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Births } from "../src/births.js";
import { Store } from "../src/db.js";
import type { Activity } from "../src/decode.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";
import { Receipts } from "../src/receipts.js";
import { RecoveryBoard } from "../src/recovery.js";
import { born, member, net, potInfo, relay } from "./helpers.js";

const VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
const MAMA = member("Mama");
const POT = potInfo.id;
const tundeKey = Keypair.random().publicKey();
const bisiKey = Keypair.random().publicKey();
const kemiKey = Keypair.random().publicKey();

function helperEvent(i: number, actor: string, key: string | null): Activity {
  return {
    eventId: `000000000${i}-0000000001`,
    pot: POT,
    ledger: 900 + i,
    at: "2026-12-16T10:00:00Z",
    tx: "a".repeat(64),
    kind: "helper",
    actor,
    muxId: null,
    to: key,
    amount: null,
    billId: null,
    category: null,
    detail: key !== null,
    note: null,
  };
}

function setup(ledger = { n: 1000 }, info = potInfo) {
  const store = new Store();
  store.addPot(info, 1);
  store.insert([
    helperEvent(1, member("Tunde"), tundeKey),
    helperEvent(2, member("Bisi"), bisiKey),
    helperEvent(3, member("Kemi"), kemiKey),
    helperEvent(4, member("Kemi"), null),
  ]);
  const submitted: { func: string; auth: string[] }[] = [];
  const app = createApp({
    store,
    chain: {
      potInfo: async () => potInfo,
      wasmHash: async () => null,
      latestLedger: async () => 1,
      events: async () => ({ events: [], latestLedger: 1 }),
    },
    rates: new Rates(async () => null, 1500),
    bills: async () => [],
    proposals: async () => [],
    submit: async (func, auth) => {
      submitted.push({ func, auth });
      return { hash: String(submitted.length).repeat(64) };
    },
    accountWasmHash: "x",
    potWasmHashes: [],
    verifiedBuilds: { pot: "https://github.com/example/releases/tag/v0.1.0" },
    relayLimiter: new Limiter(100, 1000),
    recovery: new RecoveryBoard(store.db),
    births: new Births(store.db, net(), relay.accountWasmHash),
    webauthnVerifier: VERIFIER,
    latestLedger: async () => ledger.n,
    recoveryLimiter: new Limiter(100, 1000),
    receipts: new Receipts(null, 3_000_000),
    receiptLimiter: new Limiter(100, 1000),
    writeLimiter: new Limiter(100, 1000),
    maxPots: 3,
    allowedOrigins: [],
    ipOf: (c) => c.req.header("x-ip") ?? "1.1.1.1",
    now: () => 1_700_000_000_000,
  });
  return { app, store, submitted, ledger };
}

const sc = (a: string) => xdr.ScVal.scvAddress(Address.fromString(a).toScAddress());
const passkey = (verifier = VERIFIER) =>
  xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    sc(verifier),
    xdr.ScVal.scvBytes(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7), Buffer.from("credential-id")])),
  ]);

function call(contract: string, fn: string, args: xdr.ScVal[]) {
  const op = Operation.invokeContractFunction({ contract, function: fn, args }) as unknown as {
    body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } };
  };
  const func = op.body.invokeHostFunctionOp.hostFunction;
  const invoke = (func as xdr.HostFunction & { invokeContract: xdr.InvokeContractArgs }).invokeContract;
  const entry = (signer: string, rootFn = invoke, expiration = 0) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
        new xdr.SorobanAddressCredentials({
          address: Address.fromString(signer).toScAddress(),
          nonce: xdr.Int64.fromString("42"),
          signatureExpirationLedger: expiration,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(rootFn),
        subInvocations: [],
      }),
    });
  return { func: func.toXDR("base64"), entry: entry(contract).toXDR("base64"), raw: func, entryFor: entry };
}

const add = (account = MAMA, signer = passkey()) =>
  call(account, "add_signer", [xdr.ScVal.scvU32(0), signer]);
const remove = (account = MAMA, rule = 0) =>
  call(account, "remove_signer", [xdr.ScVal.scvU32(rule), xdr.ScVal.scvU32(0)]);

const rules = [
  { id: 1, keys: [tundeKey, bisiKey] },
  { id: 2, keys: [tundeKey, kemiKey] },
];
const body = (over: Record<string, unknown> = {}) => {
  const a = add();
  const r = remove();
  return {
    account: MAMA,
    funcs: [a.func, r.func],
    entries: [a.entry, r.entry],
    expiration: 5000,
    rules,
    ...over,
  };
};

/** A helper's nested signature entries (structure only; the account checks the crypto). */
const helperSigs = (key: string, account = MAMA, expiration = 5000) => {
  const check = new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(account).toScAddress(),
    functionName: "__check_auth",
    args: [],
  });
  const one = add().entryFor(key, check, expiration).toXDR("base64");
  return [one, one];
};

const post = (app: ReturnType<typeof setup>["app"], path: string, b: unknown, ip = "1.1.1.1") =>
  app.request(path, {
    method: "POST",
    body: JSON.stringify(b),
    headers: { "content-type": "application/json", "x-ip": ip },
  });

describe("lost-phone recovery requests", () => {
  it("lists the family's helper keys from the pot's events", async () => {
    const { app } = setup();
    const r = await (await app.request(`/pots/${POT}/recovery`)).json();
    expect(r.helpers).toEqual([
      { member: member("Tunde"), key: tundeKey },
      { member: member("Bisi"), key: bisiKey },
    ]);
    expect(r.requests).toEqual([]);
  });

  it("opens a request with a code to read out, and sends it once two helpers sign", async () => {
    const { app, submitted } = setup();
    const res = await post(app, `/pots/${POT}/recovery`, body());
    expect(res.status).toBe(201);
    const req = await res.json();
    expect(req.code).toMatch(/^\d{3} \d{3}$/);
    expect(req.status).toBe("open");

    const help = (key: string) =>
      post(app, `/pots/${POT}/recovery/${req.id}/help`, { helper: key, sigs: { 1: helperSigs(key) } });
    const one = await (await help(tundeKey)).json();
    expect(one.helped).toEqual([tundeKey]);
    expect(submitted).toHaveLength(0);

    const two = await (await help(bisiKey)).json();
    expect(two.status).toBe("recovered");
    expect(two.done).toBe(2);
    expect(submitted).toHaveLength(2);
    // Add first, then remove; each with the account's entry and both helpers' entries.
    expect(submitted.map((s) => s.func)).toEqual(body().funcs);
    const first = submitted[0] as { auth: string[] };
    const accountEntry = xdr.SorobanAuthorizationEntry.fromXDR(first.auth[0] as string, "base64");
    expect(first.auth).toHaveLength(3);
    const creds = (
      accountEntry.credentials as xdr.SorobanCredentials & { addressV2: xdr.SorobanAddressCredentials }
    ).addressV2;
    expect(creds.signatureExpirationLedger).toBe(5000);
    const payload = scValToNative(creds.signature) as { context_rule_ids: number[]; signers: unknown };
    expect(payload.context_rule_ids).toEqual([1]);
    expect(Object.keys(payload.signers as object)).toHaveLength(2);
    // Done: no more signatures accepted.
    expect((await help(bisiKey)).status).toBe(409);
  });

  it("refuses helpers who aren't in the family, or sign a rule without them", async () => {
    const { app } = setup();
    const req = await (await post(app, `/pots/${POT}/recovery`, body())).json();
    const path = `/pots/${POT}/recovery/${req.id}/help`;
    // Kemi cleared her key, so it no longer counts.
    expect((await post(app, path, { helper: kemiKey, sigs: { 2: helperSigs(kemiKey) } })).status).toBe(400);
    expect((await post(app, path, { helper: bisiKey, sigs: { 2: helperSigs(bisiKey) } })).status).toBe(400);
    // Signatures for another account, or another expiry, are refused.
    const other = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    expect((await post(app, path, { helper: bisiKey, sigs: { 1: helperSigs(bisiKey, other) } })).status).toBe(
      400,
    );
    expect(
      (await post(app, path, { helper: bisiKey, sigs: { 1: helperSigs(bisiKey, MAMA, 4999) } })).status,
    ).toBe(400);
    expect((await post(app, path, { helper: bisiKey, sigs: { 1: [helperSigs(bisiKey)[0]] } })).status).toBe(
      400,
    );
  });

  it("only lets a request add a passkey and remove the lost signer", async () => {
    const { app } = setup();
    const refused = async (b: unknown) => {
      const r = await post(app, `/pots/${POT}/recovery`, b);
      expect(r.status).toBe(400);
      return (await r.json()).error as string;
    };
    const r = remove();
    expect(await refused(body({ funcs: [r.func, r.func], entries: [r.entry, r.entry] }))).toMatch(
      /add a passkey/,
    );
    const g = add(MAMA, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Delegated"), sc(tundeKey)]));
    expect(await refused(body({ funcs: [g.func, r.func], entries: [g.entry, r.entry] }))).toMatch(
      /add a passkey/,
    );
    const wrongVerifier = add(MAMA, passkey("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"));
    expect(
      await refused(body({ funcs: [wrongVerifier.func, r.func], entries: [wrongVerifier.entry, r.entry] })),
    ).toMatch(/add a passkey/);
    const a = add();
    const up = call(MAMA, "upgrade", [xdr.ScVal.scvU32(0), xdr.ScVal.scvU32(0)]);
    expect(await refused(body({ funcs: [a.func, up.func], entries: [a.entry, up.entry] }))).toMatch(/remove/);
    const other = remove(MAMA, 1);
    expect(await refused(body({ funcs: [a.func, other.func], entries: [a.entry, other.entry] }))).toMatch(
      /main rule/,
    );
    // Authorization for a different call than the one sent.
    expect(await refused(body({ funcs: [a.func, r.func], entries: [r.entry, r.entry] }))).toMatch(/match/);
    // Only pot members' accounts, and sane expiry.
    const dayo = add(potInfo.id);
    expect(await refused(body({ account: potInfo.id, funcs: [dayo.func, r.func] }))).toMatch(/member/);
    expect(await refused(body({ expiration: 1100 }))).toMatch(/expiration/);
    expect(await refused(body({ expiration: 1000 + 40_000 }))).toMatch(/expiration/);
    expect(await refused(body({ rules: [{ id: 1, keys: [tundeKey] }] }))).toMatch(/two helper keys/);
  });

  /** The same family, with a Mama whose account is made on the test's network. */
  const family = {
    ...potInfo,
    members: potInfo.members.map((m) => (m.name === "Mama" ? { ...m, addr: born.account } : m)),
  };

  it("reads where a member's account was made from Stellar, whatever a request claims", async () => {
    const { app } = setup(undefined, family);
    const tell = (account: string, creationTransactionHash: unknown) =>
      post(app, `/pots/${POT}/recovery/birth`, { account, birth: { creationTransactionHash } });
    const known = async () =>
      (await app.request(`/pots/${POT}/recovery/birth/${born.account}`)).json() as Promise<unknown[]>;
    // Made-up records are never kept, so no number of them can crowd out the right one.
    for (let i = 10; i < 20; i++) expect((await tell(born.account, `${i}`.repeat(32))).status).toBe(400);
    expect((await tell(born.account, "not a transaction")).status).toBe(400);
    expect((await tell(member("Tunde"), born.tx)).status).toBe(400);
    expect((await tell(MAMA, born.tx)).status).toBe(400);
    expect(await known()).toEqual([]);
    expect((await tell(born.account, born.tx)).status).toBe(200);
    expect(await known()).toEqual([
      expect.objectContaining({
        birthWasmHash: relay.accountWasmHash,
        creationTransactionHash: born.tx,
        creationLedger: born.ledger,
      }),
    ]);
    // Once it is known, a phone's own word isn't needed any more.
    expect((await tell(born.account, undefined)).status).toBe(200);
    expect((await app.request(`/pots/${POT}/recovery/birth/${MAMA}`)).status).toBe(404);
  });

  it("lets the new passkey open the account on any phone it syncs to", async () => {
    const { app } = setup(undefined, family);
    await post(app, `/pots/${POT}/recovery/birth`, {
      account: born.account,
      birth: { creationTransactionHash: born.tx },
    });
    const [a, r] = [add(born.account), remove(born.account)];
    const opened = await post(
      app,
      `/pots/${POT}/recovery`,
      body({ account: born.account, funcs: [a.func, r.func], entries: [a.entry, r.entry] }),
    );
    const { id } = await opened.json();
    const link = `/passkeys/${Buffer.from("credential-id").toString("base64url")}`;
    for (const helper of [tundeKey, bisiKey]) {
      expect((await app.request(link)).status).toBe(404);
      await post(app, `/pots/${POT}/recovery/${id}/help`, {
        helper,
        sigs: { 1: helperSigs(helper, born.account) },
      });
    }
    expect(await (await app.request(link)).json()).toMatchObject({
      account: born.account,
      first: false,
      birth: { creationTransactionHash: born.tx },
    });
  });

  it("expires requests nobody finished, and limits open ones per account", async () => {
    const { app, ledger } = setup();
    for (let i = 0; i < 3; i++) expect((await post(app, `/pots/${POT}/recovery`, body())).status).toBe(201);
    expect((await post(app, `/pots/${POT}/recovery`, body())).status).toBe(429);
    ledger.n = 6000;
    const r = await (await app.request(`/pots/${POT}/recovery`)).json();
    expect(r.requests.map((x: { status: string }) => x.status)).toEqual(["expired", "expired", "expired"]);
    ledger.n = 1000;
    expect((await post(app, `/pots/${POT}/recovery`, body())).status).toBe(201);
  });

  // Audit F-5: a stranger could fill every open slot for Mama's account and keep
  // her new phone from ever asking her helpers.
  it("doesn't let a stranger's requests lock a member out of recovery", async () => {
    const { app, ledger } = setup();
    for (let i = 0; i < 3; i++)
      expect((await post(app, `/pots/${POT}/recovery`, body(), "6.6.6.6")).status).toBe(201);
    expect((await post(app, `/pots/${POT}/recovery`, body(), "6.6.6.6")).status).toBe(429);
    // Mama's new phone, elsewhere, can still ask.
    expect((await post(app, `/pots/${POT}/recovery`, body(), "2.2.2.2")).status).toBe(201);
    // Expired requests stop counting even if nobody has looked at the list.
    ledger.n = 6000;
    expect((await post(app, `/pots/${POT}/recovery`, body({ expiration: 7000 }), "6.6.6.6")).status).toBe(
      201,
    );
  });
});
