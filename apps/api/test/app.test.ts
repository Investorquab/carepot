import { createHash } from "node:crypto";
import { ringRequest } from "@carepot/core";
import { xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createApp, type Deps } from "../src/app.js";
import { BankDesk } from "../src/bank.js";
import { Bell } from "../src/bell.js";
import { accountMadeBy, Births } from "../src/births.js";
import { Store } from "../src/db.js";
import { activityFromEvent } from "../src/decode.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";
import type { ChainReader } from "../src/indexer.js";
import { Receipts } from "../src/receipts.js";
import { RecoveryBoard } from "../src/recovery.js";
import type { Subscription } from "../src/webpush.js";
import { born, member, net, potEvents, potInfo, relay } from "./helpers.js";
import { pushService } from "./push-service.js";
import { softPasskey } from "./soft-passkey.js";

const VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

function setup(over: Partial<Deps> = {}) {
  const store = new Store();
  store.addPot(potInfo, 6264111);
  store.addPot({ ...potInfo, id: relay.pot }, 6264250);
  store.insert(potEvents.flatMap((e) => activityFromEvent(e, potInfo.id, potInfo.token) ?? []));
  const submitted: unknown[] = [];
  const chain: ChainReader = {
    potInfo: async (id) => ({ ...potInfo, id }),
    wasmHash: async (id) => (id.startsWith("CB") ? "pot" : "other"),
    latestLedger: async () => 1,
    events: async () => ({ events: [], latestLedger: 1 }),
  };
  const app = createApp({
    store,
    chain,
    rates: new Rates(async () => null, 1500),
    bills: async () => [],
    proposals: async () => [],
    submit: async (func, auth) => {
      submitted.push({ func, auth });
      return { hash: "f".repeat(64), status: "confirmed", transactionId: "t1" };
    },
    accountWasmHash: relay.accountWasmHash,
    potWasmHashes: ["pot"],
    verifiedBuilds: { pot: "https://github.com/example/releases/tag/v0.1.0" },
    relayLimiter: new Limiter(100, 1000),
    recovery: new RecoveryBoard(store.db),
    births: new Births(store.db, net(), relay.accountWasmHash),
    webauthnVerifier: VERIFIER,
    latestLedger: async () => 1000,
    recoveryLimiter: new Limiter(100, 1000),
    receipts: new Receipts(null, 3_000_000),
    receiptLimiter: new Limiter(100, 1000),
    writeLimiter: new Limiter(100, 1000),
    maxPots: 3,
    allowedOrigins: ["https://carepot.example"],
    ipOf: () => "1.2.3.4",
    now: () => Date.parse("2026-12-15T14:18:00Z"),
    ...over,
  });
  return { app, store, submitted };
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("which code a pot runs", () => {
  it("says whether the pot's code is an attested release build", async () => {
    const { app } = setup();
    const r = await (await app.request(`/pots/${relay.pot}/code`)).json();
    expect(r).toEqual({ wasmHash: "pot", release: "https://github.com/example/releases/tag/v0.1.0" });
    expect((await app.request("/pots/CUNKNOWN/code")).status).toBe(404);
  });
});

describe("API", () => {
  it("serves a pot with members, W addresses, totals and fair shares", async () => {
    const res = await setup().app.request(`/pots/${potInfo.id}`);
    expect(res.status).toBe(200);
    const p = await res.json();
    expect(p.totals).toMatchObject({
      in: "650000000",
      out: "290000000",
      balance: "360000000",
      fromOutside: "0",
    });
    expect(p.members[2]).toMatchObject({ name: "Kemi", given: "150000000" });
    expect(p.members[2].wAddress).toMatch(/^W/);
    expect(p.period).toMatchObject({ index: 0, out: "290000000" });
    expect(p.period.given[member("Kemi")]).toBe("150000000");
    expect(p.shares.map((s: { addr: string }) => s.addr)).toEqual([
      member("Tunde"),
      member("Bisi"),
      member("Kemi"),
    ]);
    expect(p.shares.map((s: { agreedBps: number }) => s.agreedBps)).toEqual([3750, 3750, 2500]);
  });

  it("tells someone who signs in on a new phone which pots are theirs", async () => {
    const { app } = setup();
    const mine = await (await app.request(`/accounts/${member("Mama")}/pots`)).json();
    expect(mine.map((p: { id: string }) => p.id).sort()).toEqual([potInfo.id, relay.pot].sort());
    expect(await (await app.request("/accounts/GNOBODY/pots")).json()).toEqual([]);
  });

  it("serves the ledger and 404s unknown pots", async () => {
    const { app } = setup();
    const l = await (await app.request(`/pots/${potInfo.id}/ledger?limit=2`)).json();
    expect(l.map((r: { kind: string }) => r.kind)).toEqual(["paid", "approved"]);
    expect((await app.request("/pots/CNOPE")).status).toBe(404);
    expect((await app.request("/pots/CNOPE/ledger")).status).toBe(404);
  });

  it("serves rates and proof counts", async () => {
    const { app } = setup();
    expect((await (await app.request("/fx")).json()).NGN).toMatchObject({ source: "display rate" });
    expect((await (await app.request("/proof")).json()).pots).toBe(2);
  });

  it("registers a pot only when it runs the pot wasm, up to the limit", async () => {
    const { app } = setup();
    const good = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    expect(
      (await app.request(post("/pots", { id: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" })))
        .status,
    ).toBe(400);
    expect((await app.request(post("/pots", { id: "not an id" }))).status).toBe(400);
    expect((await app.request(post("/pots", { id: good }))).status).toBe(201);
    expect((await app.request(post("/pots", { id: good }))).status).toBe(200);
    const another = "CBZZTKYF6Q44FWQ24ZU7KFXADDSM7XSJH7E7RDYV3GGFKZOUD6NZOWBN";
    expect((await app.request(post("/pots", { id: another }))).status).toBe(200); // already known
    const fourth = "CBBISN36F7TTBDRTULA4D7AUUKEL3ZCNSY7QBENEV26W4HIVHSAJ4VCO";
    expect((await app.request(post("/pots", { id: fourth }))).status).toBe(503); // limit of 3
  });

  it("doesn't count the demo's families against the limit", async () => {
    const { app, store } = setup();
    for (let i = 0; i < 10; i++) store.addPot({ ...potInfo, id: `CDEMO${i}` }, 1, true);
    const good = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    expect((await app.request(post("/pots", { id: good }))).status).toBe(201);
  });

  it("brings a pot up to date before it answers", async () => {
    const looked: string[] = [];
    const { app } = setup({ look: async (id) => void looked.push(id) });
    await app.request(`/pots/${potInfo.id}`);
    await app.request(`/pots/${potInfo.id}/ledger`);
    await app.request("/pots/CUNKNOWN");
    expect(looked).toEqual([potInfo.id, potInfo.id]);
  });

  it("forwards a checked request and counts it", async () => {
    const { app, store, submitted } = setup();
    const res = await app.request(post("/relay", relay.relayed[1]));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { hash: "f".repeat(64) } });
    expect(submitted).toHaveLength(1);
    expect(store.proof().sponsored).toBe(1);
  });

  it("remembers the accounts it made, for a phone that only has the passkey", async () => {
    const { app, submitted } = setup({
      submit: async (func, auth) => {
        submitted.push({ func, auth });
        return { hash: born.tx };
      },
    });
    const passkey = "/passkeys/not-made-yet";
    expect((await app.request(passkey)).status).toBe(404);
    expect((await app.request(post("/relay", relay.relayed[0]))).status).toBe(200);
    const id = accountMadeBy(xdr.HostFunction.fromXDR(relay.relayed[0]?.func ?? "", "base64"))?.passkey;
    const res = await app.request(`/passkeys/${id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      account: born.account,
      first: true,
      birth: { creationTransactionHash: born.tx, creationLedger: born.ledger },
    });
    expect((await app.request(passkey)).status).toBe(404);
  });

  it("never forwards a refused request", async () => {
    const { app, submitted } = setup();
    const res = await app.request(post("/relay", { xdr: "AAAA" }));
    expect(res.status).toBe(400);
    expect((await app.request(post("/relay", "{not json"))).status).toBe(400);
    expect(submitted).toHaveLength(0);
  });

  it("rate limits the forwarder", async () => {
    const { app } = setup({ relayLimiter: new Limiter(1, 10) });
    expect((await app.request(post("/relay", relay.relayed[1]))).status).toBe(200);
    expect((await app.request(post("/relay", relay.relayed[1]))).status).toBe(429);
  });

  it("reports a failed submission without leaking more than a short message", async () => {
    const { app, store } = setup({
      submit: async () => {
        throw new Error("simulation failed: Error(Contract, #24)");
      },
    });
    const res = await app.request(post("/relay", relay.relayed[1]));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("#24");
    expect(store.proof().sponsored).toBe(0);
  });

  it("refuses large bodies and only allows listed origins", async () => {
    const { app } = setup();
    expect((await app.request(post("/relay", { func: "A".repeat(40_000), auth: [] }))).status).toBe(413);
    const ok = await app.request("/health", { headers: { origin: "https://carepot.example" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://carepot.example");
    const bad = await app.request("/health", { headers: { origin: "https://evil.example" } });
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
    // The anchor is for any wallet, on any site (SEP-1, SEP-24).
    const wallet = await app.request("/sep24/info", { headers: { origin: "https://wallet.example" } });
    expect(wallet.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("bank accounts among a pot's payees", () => {
  it("says which payees are bank accounts, and what the bank sent on", async () => {
    const store = new Store();
    const desk = new BankDesk(store.db, member("Tunde"), Buffer.alloc(32, 1));
    const bank = desk.addressFor("Opay", "0000001164");
    const { app } = setup({
      store,
      bank: {
        desk,
        limiter: new Limiter(10, 10),
        potAsset: () => "USDC",
        isDepositId: () => false,
        perUsd: async () => null,
        send: async () => ({ hash: "" }),
        now: Date.now,
      },
    });
    store.addPot({ ...potInfo, payees: [{ addr: bank, name: "Bodija market stall", limit: "0" }] }, 1);
    const p = await (await app.request(`/pots/${potInfo.id}`)).json();
    expect(p.banks).toEqual({ [bank]: "Opay ••1164" });
    expect(await (await app.request(`/pots/${potInfo.id}/payouts`)).json()).toEqual([]);
    expect((await app.request("/pots/CUNKNOWN/payouts")).status).toBe(404);
    // Wallets on any site may ask the bank; it is part of the anchor.
    const info = await app.request("/sep6/info", { headers: { origin: "https://wallet.example" } });
    expect(info.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("receipts", () => {
  const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]);
  const send = (body: Buffer, pot = potInfo.id) =>
    new Request(`http://x/pots/${pot}/receipts`, {
      method: "POST",
      headers: { "content-type": "image/jpeg" },
      body: new Uint8Array(body),
    });

  it("stores a JPEG under its sha256 and serves it back for that pot only", async () => {
    const { app } = setup();
    const photo = jpeg(100_000); // bigger than the 32 KB limit on other requests
    const res = await app.request(send(photo));
    expect(res.status).toBe(200);
    const { hash } = await res.json();
    expect(hash).toBe(createHash("sha256").update(photo).digest("hex"));
    const got = await app.request(`/pots/${potInfo.id}/receipts/${hash}`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/jpeg");
    expect(got.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect((await app.request("/fx")).headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(Buffer.from(await got.arrayBuffer()).equals(photo)).toBe(true);
    expect((await app.request(`/pots/${relay.pot}/receipts/${hash}`)).status).toBe(404);
    expect((await app.request(`/pots/${potInfo.id}/receipts/../../etc`)).status).toBe(404);
  });

  it("refuses other files, oversized photos, unknown pots and a full store", async () => {
    const { app } = setup();
    expect((await app.request(send(Buffer.from("<svg onload=alert(1)>")))).status).toBe(400);
    expect((await app.request(send(jpeg(1_600_000)))).status).toBe(413);
    expect((await app.request(send(jpeg(10), "CUNKNOWN"))).status).toBe(404);
    const full = setup({ receipts: new Receipts(null, 50) }).app;
    expect((await full.request(send(jpeg(100)))).status).toBe(507);
  });

  it("keeps the 32 KB limit on everything else", async () => {
    const res = await setup().app.request(post("/relay", "x".repeat(40_000)));
    expect(res.status).toBe(413);
  });
});

describe("year in review", () => {
  it("sums the year's money in, out, by category and by month, per member", async () => {
    const res = await setup().app.request(`/pots/${potInfo.id}/year/2026`);
    expect(res.status).toBe(200);
    const y = await res.json();
    expect(y).toMatchObject({ year: 2026, in: "650000000", out: "290000000" });
    expect(y.members.find((m: { name: string }) => m.name === "Kemi")).toMatchObject({ given: "150000000" });
    expect(y.byMonth[11]).toEqual({ in: "650000000", out: "290000000" });
    expect(y.byCategory.medicine).toBe("290000000");
    expect(y.counts).toMatchObject({ payments: 2, held: 1, approvals: 1 });
  });

  it("is empty for a year with no activity, and refuses nonsense", async () => {
    const { app } = setup();
    const y = await (await app.request(`/pots/${potInfo.id}/year/2025`)).json();
    expect(y).toMatchObject({ in: "0", out: "0", counts: { payments: 0 } });
    expect((await app.request(`/pots/${potInfo.id}/year/abc`)).status).toBe(400);
  });
});

describe("phones that ring", () => {
  const FAMILY = { pot: relay.pot, token: "the-visitors-own-key" };
  const tundes = softPasskey();
  /** Tunde's passkey says that this phone rings for him. */
  const signed = (phone: Subscription, by = tundes) =>
    by.sign(ringRequest(potInfo.id, member("Tunde"), phone.endpoint));
  async function ringing() {
    const service = await pushService();
    const store = new Store();
    store.addPot(potInfo, 6264111);
    store.addPot({ ...potInfo, id: FAMILY.pot }, 1, true);
    const bell = new Bell(store.db, {
      site: "https://carepot.example",
      bills: async () => [],
      perUsd: async () => ({}),
    });
    const { app } = setup({
      store,
      phones: {
        bell,
        limiter: new Limiter(20, 1000),
        passkeys: async (account) => (account === member("Tunde") ? [tundes.key] : []),
        services: [service.origin],
      },
      demo: {
        info: { members: [], payees: [] },
        families: {
          ready: () => 0,
          take: () => null,
          full: () => false,
          holds: (pot, token) => pot === FAMILY.pot && token === FAMILY.token,
        },
        act: async () => ({}),
        signInAtTestAnchor: async () => "",
        limiter: new Limiter(1, 1),
        startLimiter: new Limiter(1, 1),
      },
    });
    const turn = (pot: string, body: Record<string, unknown>) =>
      app.request(post(`/pots/${pot}/phones`, { member: member("Tunde"), ...body }));
    const rings = async (pot = potInfo.id) => (await (await app.request(`/pots/${pot}`)).json()).rings;
    return { app, bell, service, turn, rings };
  }

  it("turns a member's phone on, shows that it's on, and turns it off again", async () => {
    const { app, bell, service, turn, rings } = await ringing();
    expect(await (await app.request("/phones/key")).json()).toEqual({ key: bell.keys.public });
    expect(await rings()).toEqual([]);
    const phone = service.phone("tunde");
    expect((await turn(potInfo.id, { phone, lang: "yo", proof: signed(phone) })).status).toBe(201);
    expect(service.got.map((g) => g.message.title)).toEqual(["Fóònù yìí yóò máa dún fún Tunde"]);
    expect(await rings()).toEqual([member("Tunde")]);
    expect(await (await turn(potInfo.id, { off: true, endpoint: phone.endpoint })).json()).toEqual({
      on: false,
    });
    expect(await rings()).toEqual([]);
    service.close();
  });

  it("takes only the family's own phones, at push services browsers use", async () => {
    const { service, turn, rings } = await ringing();
    const phone = service.phone("x");
    expect((await turn("CUNKNOWN", { phone })).status).toBe(404);
    expect((await turn(potInfo.id, { phone, member: "GSTRANGER" })).status).toBe(400);
    const elsewhere = { ...phone, endpoint: "http://169.254.169.254/latest" };
    for (const bad of [undefined, {}, elsewhere])
      expect((await turn(potInfo.id, { phone: bad })).status).toBe(400);
    expect(await rings()).toEqual([]);
    service.close();
  });

  it("rings only a phone that the member's own passkey signed for", async () => {
    const { service, turn, rings } = await ringing();
    const [mine, theirs] = [service.phone("mine"), service.phone("a stranger's")];
    const said = async (body: Record<string, unknown>) => (await turn(potInfo.id, body)).status;
    expect(await said({ phone: theirs })).toBe(403);
    expect(await said({ phone: theirs, proof: signed(theirs, softPasskey()) })).toBe(403);
    // A signature for his phone is no use for another one, nor for another member.
    expect(await said({ phone: theirs, proof: signed(mine) })).toBe(403);
    expect(await said({ phone: mine, member: member("Mama"), proof: signed(mine) })).toBe(403);
    expect(await rings()).toEqual([]);

    expect(await said({ phone: mine, proof: signed(mine) })).toBe(201);
    // From then on the app can say "still here" without asking for the passkey again.
    expect(await said({ phone: mine })).toBe(201);
    expect(await said({ phone: { ...mine, keys: theirs.keys } })).toBe(403);
    expect(await rings()).toEqual([member("Tunde")]);
    expect(service.got.map((g) => g.to)).toEqual(["mine"]);
    service.close();
  });

  it("wants the visitor's key for a demo family", async () => {
    const { service, turn, rings } = await ringing();
    const phone = service.phone("x");
    expect((await turn(FAMILY.pot, { phone })).status).toBe(403);
    expect((await turn(FAMILY.pot, { phone, token: "a guess" })).status).toBe(403);
    expect((await turn(FAMILY.pot, { phone, token: FAMILY.token })).status).toBe(201);
    expect(await rings(FAMILY.pot)).toEqual([member("Tunde")]);
    service.close();
  });

  it("answers plainly on a server that rings no phones", async () => {
    const { app } = setup();
    expect((await app.request("/phones/key")).status).toBe(404);
    expect((await app.request(post(`/pots/${potInfo.id}/phones`, {}))).status).toBe(404);
  });
});
