import { describe, expect, it } from "vitest";
import { createApp, type Deps } from "../src/app.js";
import { Store } from "../src/db.js";
import { activityFromEvent } from "../src/decode.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";
import type { ChainReader } from "../src/indexer.js";
import { member, potEvents, potInfo, relay } from "./helpers.js";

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
    relayLimiter: new Limiter(100, 1000),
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

  it("forwards a checked request and counts it", async () => {
    const { app, store, submitted } = setup();
    const res = await app.request(post("/relay", relay.relayed[1]));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { hash: "f".repeat(64) } });
    expect(submitted).toHaveLength(1);
    expect(store.proof().sponsored).toBe(1);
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
  });
});
