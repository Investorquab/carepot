import { DatabaseSync } from "node:sqlite";
import { mAddress } from "@carepot/core";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Store } from "../src/db.js";
import { checkNew, constructorArgs, type Draft, DraftBoard, NO_CAP, problems } from "../src/drafts.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";
import { potInfo, relay } from "./helpers.js";

// Real-looking addresses: passkey accounts are C addresses, payees G or C.
const TUNDE = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const BISI = "CBZZTKYF6Q44FWQ24ZU7KFXADDSM7XSJH7E7RDYV3GGFKZOUD6NZOWBN";
const MAMA = "CBBISN36F7TTBDRTULA4D7AUUKEL3ZCNSY7QBENEV26W4HIVHSAJ4VCO";
const CLINIC = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const U = 10_000_000n;

function started() {
  const board = new DraftBoard(new DatabaseSync(":memory:"));
  const v = checkNew({
    by: TUNDE,
    name: "Adeyemi family",
    token: "USDC",
    me: { name: "Tunde", city: "London", role: 0 },
  });
  if (!v.ok) throw new Error(v.error);
  const made = board.create(v);
  const join = (addr: string, name: string, role: number) => {
    const r = board.join(made.draft.id, { invite: made.invite, addr, name, city: "x", role });
    if (!r.ok) throw new Error(r.error);
    return r.value.memberKey;
  };
  return { board, ...made, join };
}

const rulesFor = (d: Draft, over: Record<string, unknown> = {}) => ({
  members: d.members.map((m) => ({
    addr: m.addr,
    weight: m.role === 0 ? 1 : 0,
    day: m.role === 1 ? String(40n * U) : "0",
    period: m.role === 1 ? String(250n * U) : "0",
  })),
  payees: [{ addr: CLINIC, name: "Ring Road Clinic", limit: String(500n * U) }],
  approvals: 1,
  reserve: String(30n * U),
  emergencyWait: 6 * 3600,
  ...over,
});

describe("starting a family pot in the app", () => {
  it("lets the family join by invite, agree to the rules, and only then create it", () => {
    const { board, draft, invite, organiserKey, memberKey, join } = started();
    expect(board.get(draft.id, "wrong")).toBeNull();
    expect(board.join(draft.id, { invite: "wrong", addr: BISI, name: "Bisi", role: 0 })).toMatchObject({
      ok: false,
    });
    const bisiKey = join(BISI, "Bisi", 0);
    const mamaKey = join(MAMA, "Mama", 1);
    let d = board.get(draft.id, invite) as Draft;
    expect(d.members.map((m) => m.name)).toEqual(["Tunde", "Bisi", "Mama"]);

    // Only the organiser sets the rules.
    expect(board.setRules(draft.id, { organiserKey: "x", ...rulesFor(d) })).toMatchObject({ ok: false });
    const set = board.setRules(draft.id, { organiserKey, ...rulesFor(d) });
    expect(set.ok).toBe(true);
    d = board.get(draft.id, invite) as Draft;
    expect(d.members.find((m) => m.name === "Mama")).toMatchObject({ day: String(40n * U), weight: 0 });
    expect(problems(d)).toEqual(["Waiting for Tunde, Bisi and Mama to agree to these rules."]);
    expect(board.startCreate(draft.id, organiserKey)).toMatchObject({ ok: false });

    // Each person agrees from their own phone, to the version they read.
    expect(
      board.agree(draft.id, { invite, addr: MAMA, memberKey: bisiKey, version: d.version }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      board.agree(draft.id, { invite, addr: MAMA, memberKey: mamaKey, version: d.version - 1 }),
    ).toMatchObject({ ok: false });
    for (const [addr, k] of [
      [TUNDE, memberKey],
      [BISI, bisiKey],
      [MAMA, mamaKey],
    ])
      expect(board.agree(draft.id, { invite, addr, memberKey: k, version: d.version }).ok).toBe(true);
    expect(problems(board.get(draft.id, invite) as Draft)).toEqual([]);

    // Any change to the rules means everyone agrees again.
    board.setRules(draft.id, { organiserKey, ...rulesFor(d, { reserve: String(40n * U) }) });
    expect(problems(board.get(draft.id, invite) as Draft)[0]).toMatch(/^Waiting for Tunde, Bisi and Mama/);

    d = board.get(draft.id, invite) as Draft;
    for (const [addr, k] of [
      [TUNDE, memberKey],
      [BISI, bisiKey],
      [MAMA, mamaKey],
    ])
      board.agree(draft.id, { invite, addr, memberKey: k, version: d.version });
    expect(board.startCreate(draft.id, "wrong")).toMatchObject({ ok: false });
    expect(board.startCreate(draft.id, organiserKey).ok).toBe(true);
    expect(board.startCreate(draft.id, organiserKey)).toMatchObject({ ok: false }); // already creating
    board.finishCreate(draft.id, { pot: "CPOT" });
    expect(board.get(draft.id, invite)).toMatchObject({ status: "created", pot: "CPOT" });
    expect(board.join(draft.id, { invite, addr: CLINIC, name: "Late", role: 0 })).toMatchObject({
      ok: false,
    });

    // The contract gets exactly the agreed members and rules.
    const args = constructorArgs(board.get(draft.id, invite) as Draft, "CTOKEN");
    expect(args.config).toMatchObject({ approvals_needed: 1, reserve: 40n * U, emergency_wait: 21_600n });
    expect(args.members.map((m) => [m.name, m.role, m.day_limit])).toEqual([
      ["Tunde", 0, 0n],
      ["Bisi", 0, 0n],
      ["Mama", 1, 40n * U],
    ]);
    expect(args.payees).toEqual([{ addr: CLINIC, name: "Ring Road Clinic", limit: 500n * U }]);
  });

  it("says what is missing before a pot can be made", () => {
    const { board, draft, invite, organiserKey, join } = started();
    expect(problems(board.get(draft.id, invite) as Draft)).toEqual([
      "At least three people need to join.",
      "Someone needs to join as the parent.",
      "A held bill needs 1 approval from someone other than the person asking, so at least 2 brothers, sisters or carers must join.",
      "Waiting for Tunde to agree to these rules.",
    ]);
    join(MAMA, "Mama", 1);
    // The organiser can take out someone who joined by mistake, but not themselves.
    expect(board.setRules(draft.id, { organiserKey, remove: MAMA }).ok).toBe(true);
    expect(board.setRules(draft.id, { organiserKey, remove: TUNDE })).toMatchObject({ ok: false });
    expect((board.get(draft.id, invite) as Draft).members).toHaveLength(1);
  });

  it("refuses rules the contract would refuse", () => {
    const { board, draft, invite, organiserKey, join } = started();
    join(MAMA, "Mama", 1);
    const d = board.get(draft.id, invite) as Draft;
    const bad = (over: Record<string, unknown>) =>
      board.setRules(draft.id, { organiserKey, ...rulesFor(d, over) });
    expect(bad({ emergencyWait: 5 })).toMatchObject({ ok: false });
    expect(bad({ approvals: 0 })).toMatchObject({ ok: false });
    expect(bad({ reserve: "-1" })).toMatchObject({ ok: false });
    expect(bad({ payees: [{ addr: MAMA, name: "Mama", limit: "0" }] })).toMatchObject({ ok: false });
    expect(bad({ payees: [{ addr: "nope", name: "X", limit: "0" }] })).toMatchObject({ ok: false });
    const swapped = rulesFor(d);
    (swapped.members[1] as { day: string }).day = String(300n * U);
    expect(board.setRules(draft.id, { organiserKey, ...swapped })).toMatchObject({ ok: false });
    // A bank account at an anchor is a payee too: the anchor's account and the bank account's id.
    const bank = mAddress(CLINIC, 4821n);
    expect(bad({ payees: [{ addr: bank, name: "Clinic's bank", limit: "0" }] }).ok).toBe(true);
    // "No cap" is allowed for a hospital the family fully trusts.
    expect(bad({ payees: [{ addr: CLINIC, name: "Clinic", limit: NO_CAP.toString() }] }).ok).toBe(true);
  });
});

describe("the setup routes", () => {
  const app = (create: (d: Draft) => Promise<{ pot: string; fromLedger: number }>) => {
    const store = new Store(":memory:");
    return createApp({
      drafts: { board: new DraftBoard(store.db), limiter: new Limiter(100, 1000), create },
      store,
      chain: {
        potInfo: async (id) => ({ ...potInfo, id }),
        wasmHash: async () => "pot",
        latestLedger: async () => 1,
        events: async () => ({ events: [], latestLedger: 1 }),
      },
      rates: new Rates(async () => null, 1500),
      bills: async () => [],
      proposals: async () => [],
      submit: async () => ({}),
      accountWasmHash: relay.accountWasmHash,
      potWasmHashes: ["pot"],
      verifiedBuilds: {},
      relayLimiter: new Limiter(100, 1000),
      recovery: undefined as never,
      births: undefined as never,
      webauthnVerifier: "",
      latestLedger: async () => 1,
      recoveryLimiter: new Limiter(100, 1000),
      receipts: undefined as never,
      receiptLimiter: new Limiter(100, 1000),
      writeLimiter: new Limiter(100, 1000),
      maxPots: 3,
      allowedOrigins: [],
      ipOf: () => "1.2.3.4",
      now: () => 0,
    });
  };
  const post = (path: string, body: unknown) =>
    new Request(`http://x${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("creates the pot and starts indexing it once everyone agreed", async () => {
    const made: Draft[] = [];
    const a = app(async (d) => {
      made.push(d);
      return { pot: "CB6R23IY23ZTHRYVEU6KGTWNZQWUWL6NCZQZCFUDDSRRJI3Y35VD7XSL", fromLedger: 5 };
    });
    const start = await a.request(
      post("/drafts", {
        by: TUNDE,
        name: "Adeyemi family",
        token: "EURC",
        me: { name: "Tunde", city: "London", role: 0 },
      }),
    );
    expect(start.status).toBe(201);
    const s = (await start.json()) as {
      draft: Draft & { problems: string[] };
      invite: string;
      organiserKey: string;
      memberKey: string;
    };
    expect(s.draft.token).toBe("EURC");
    expect(JSON.stringify(s.draft)).not.toContain(s.organiserKey);
    const id = s.draft.id;
    const joined = await a.request(
      post(`/drafts/${id}/join`, { invite: s.invite, addr: BISI, name: "Bisi", role: 0 }),
    );
    const bisiKey = ((await joined.json()) as { memberKey: string }).memberKey;
    const mamaJoin = await a.request(
      post(`/drafts/${id}/join`, { invite: s.invite, addr: MAMA, name: "Mama", role: 1 }),
    );
    const mamaKey = ((await mamaJoin.json()) as { memberKey: string }).memberKey;
    const view = (await (await a.request(`/drafts/${id}?invite=${s.invite}`)).json()) as Draft;
    const ruled = (await (
      await a.request(post(`/drafts/${id}/rules`, { organiserKey: s.organiserKey, ...rulesFor(view) }))
    ).json()) as Draft;
    expect((await a.request(post(`/drafts/${id}/create`, { organiserKey: s.organiserKey }))).status).toBe(
      400,
    );
    for (const [addr, k] of [
      [TUNDE, s.memberKey],
      [BISI, bisiKey],
      [MAMA, mamaKey],
    ])
      expect(
        (
          await a.request(
            post(`/drafts/${id}/agree`, { invite: s.invite, addr, memberKey: k, version: ruled.version }),
          )
        ).status,
      ).toBe(200);
    const done = await a.request(post(`/drafts/${id}/create`, { organiserKey: s.organiserKey }));
    expect(await done.json()).toMatchObject({
      status: "created",
      pot: "CB6R23IY23ZTHRYVEU6KGTWNZQWUWL6NCZQZCFUDDSRRJI3Y35VD7XSL",
    });
    expect(made).toHaveLength(1);
    expect((await a.request("/pots/CB6R23IY23ZTHRYVEU6KGTWNZQWUWL6NCZQZCFUDDSRRJI3Y35VD7XSL")).status).toBe(
      200,
    );
  });

  it("reopens the draft when creating fails", async () => {
    const a = app(async () => {
      throw new Error("rpc down");
    });
    const s = (await (
      await a.request(
        post("/drafts", { by: TUNDE, name: "F", token: "USDC", me: { name: "Tunde", city: "", role: 0 } }),
      )
    ).json()) as { draft: Draft; invite: string; organiserKey: string; memberKey: string };
    const id = s.draft.id;
    const j = (await (
      await a.request(post(`/drafts/${id}/join`, { invite: s.invite, addr: MAMA, name: "Mama", role: 1 }))
    ).json()) as { memberKey: string };
    const b = (await (
      await a.request(post(`/drafts/${id}/join`, { invite: s.invite, addr: BISI, name: "Bisi", role: 0 }))
    ).json()) as { memberKey: string; draft: Draft };
    for (const [addr, k] of [
      [TUNDE, s.memberKey],
      [MAMA, j.memberKey],
      [BISI, b.memberKey],
    ])
      await a.request(
        post(`/drafts/${id}/agree`, { invite: s.invite, addr, memberKey: k, version: b.draft.version }),
      );
    const r = (await (
      await a.request(post(`/drafts/${id}/create`, { organiserKey: s.organiserKey }))
    ).json()) as Draft;
    expect(r).toMatchObject({ status: "open", pot: null });
    expect(r.error).toMatch(/failed/);
  });
});
