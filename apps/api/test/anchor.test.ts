import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { AnchorBoard, anchorRoutes, quote, settle, type Withdrawal } from "../src/anchor.js";
import { Limiter } from "../src/forwarder.js";
import { member, potInfo } from "./helpers.js";

const ANCHOR = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const POT = "CB6R23IY23ZTHRYVEU6KGTWNZQWUWL6NCZQZCFUDDSRRJI3Y35VD7XSL";
const mama = member("Mama");

function setup(publicUrl?: string) {
  let now = 1_000_000;
  const board = new AnchorBoard(new DatabaseSync(":memory:"));
  const app = new Hono();
  anchorRoutes(
    app,
    {
      account: ANCHOR,
      ...(publicUrl ? { publicUrl } : {}),
      board,
      limiter: new Limiter(100, 1000),
      potAsset: (pot) => (pot === POT ? "USDC" : null),
      isSpender: (pot, addr) =>
        pot === POT && potInfo.members.some((m) => m.addr === addr && (m.role === 1 || m.role === 2)),
      ngnPer: async () => 1500,
      now: () => now,
    },
    () => "1.2.3.4",
  );
  return { app, board, tick: (ms: number) => (now += ms), now: () => now };
}

const post = (path: string, body: Record<string, string>, form = false) =>
  new Request(`http://anchor.test${path}`, {
    method: "POST",
    headers: { "content-type": form ? "application/x-www-form-urlencoded" : "application/json" },
    body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
  });

describe("the pretend naira anchor (SEP-24)", () => {
  // Audit F-4: anyone could list any account's cash-outs (bank, last digits, amounts).
  it("doesn't list an account's cash-outs to anyone who asks", async () => {
    const { app } = setup();
    expect((await app.request(`/sep24/transactions?account=${mama}`)).status).toBe(404);
  });

  it("cuts the whole account numbers an older version kept down to four digits", () => {
    const db = new DatabaseSync(":memory:");
    const board = new AnchorBoard(db);
    const old = { bank: "GTBank", accountNo: "0123456789", accountName: "Folake Adeyemi" };
    board.save({ id: "a", pot: POT, account: mama, startedAt: 1, ...old } as unknown as Withdrawal);
    board.save({ id: "b", pot: POT, account: mama, startedAt: 1, last4: null } as Withdrawal);
    const again = new AnchorBoard(db);
    expect(again.get("a")).toEqual({
      id: "a",
      pot: POT,
      account: mama,
      startedAt: 1,
      bank: "GTBank",
      last4: "6789",
    });
    expect(again.get("b")?.last4).toBeNull();
  });

  it("is found through stellar.toml and lists what it takes", async () => {
    const { app } = setup();
    const toml = await (await app.request("http://anchor.test/.well-known/stellar.toml")).text();
    expect(toml).toContain('TRANSFER_SERVER="http://anchor.test/sep6"');
    expect(toml).toContain('TRANSFER_SERVER_SEP0024="http://anchor.test/sep24"');
    expect(toml).toContain(ANCHOR);
    const info = (await (await app.request("/sep24/info")).json()) as { withdraw: Record<string, unknown> };
    expect(Object.keys(info.withdraw)).toEqual(["USDC", "EURC"]);
  });

  it("names the site's address, not its own, when it is served through the site", async () => {
    const { app } = setup("https://carepot.example/api");
    const toml = await (await app.request("http://10.0.0.5:8787/.well-known/stellar.toml")).text();
    expect(toml).toContain('TRANSFER_SERVER_SEP0024="https://carepot.example/api/sep24"');
    const start = (await (
      await app.request(
        post("/sep24/transactions/withdraw/interactive", {
          asset_code: "USDC",
          account: mama,
          pot: POT,
          amount: "40",
        }),
      )
    ).json()) as { url: string };
    expect(start.url).toMatch(/^https:\/\/carepot\.example\/api\/sep24\/interactive\?/);
    // The form posts back next to wherever it was served from.
    const form = await (await app.request(start.url.replace("https://carepot.example/api", ""))).text();
    expect(form).toContain('action="interactive"');
  });

  it("takes Mama through bank details to an amount and reference the pot must send", async () => {
    const { app, board } = setup();
    const start = await app.request(
      post("/sep24/transactions/withdraw/interactive", {
        asset_code: "USDC",
        account: mama,
        pot: POT,
        amount: "40",
      }),
    );
    expect(start.status).toBe(200);
    const s = (await start.json()) as { type: string; url: string; id: string };
    expect(s.type).toBe("interactive_customer_info_needed");
    const url = new URL(s.url);
    const token = url.searchParams.get("token") ?? "";

    let tx = (await (await app.request(`/sep24/transaction?id=${s.id}`)).json()) as {
      transaction: Record<string, unknown>;
    };
    expect(tx.transaction).toMatchObject({ status: "incomplete", withdraw_anchor_account: null, mock: true });

    const form = await (await app.request(`${url.pathname}${url.search}`)).text();
    expect(form).toContain("₦59,400"); // $40 less 1%, at ₦1,500
    expect((await app.request(`/sep24/interactive?id=${s.id}&token=wrong`)).status).toBe(404);

    const bad = await app.request(
      post("/sep24/interactive", { id: s.id, token, bank: "GTBank", account_no: "123" }, true),
    );
    expect(bad.status).toBe(400);
    const ok = await app.request(
      post("/sep24/interactive", { id: s.id, token, bank: "GTBank", account_no: "0123456789" }, true),
    );
    expect(ok.status).toBe(200);
    tx = (await (await app.request(`/sep24/transaction?id=${s.id}`)).json()) as typeof tx;
    const ref = board.get(s.id)?.ref;
    expect(JSON.stringify(board.get(s.id))).not.toContain("0123456789");
    expect(tx.transaction).toMatchObject({
      status: "pending_user_transfer_start",
      amount_in: "40.00",
      amount_fee: "0.40",
      amount_out: "59400",
      amount_out_asset: "iso4217:NGN",
      withdraw_anchor_account: ANCHOR,
      withdraw_memo: ref,
      to: "GTBank ••••6789",
    });
    // The full account number and name never leave the anchor.
    expect(JSON.stringify(tx)).not.toContain("0123456789");
    expect(JSON.stringify(tx)).not.toContain("Folake");
  });

  it("lets only the pot's parent or carer start one, for the pot's own money", async () => {
    const { app } = setup();
    const start = (b: Record<string, string>) =>
      app.request(
        post("/sep24/transactions/withdraw/interactive", {
          asset_code: "USDC",
          pot: POT,
          amount: "10",
          ...b,
        }),
      );
    expect((await start({ account: member("Tunde") })).status).toBe(403);
    expect((await start({ account: member("Dayo") })).status).toBe(200);
    expect((await start({ account: mama, asset_code: "EURC" })).status).toBe(400);
    expect((await start({ account: mama, amount: "5000" })).status).toBe(400);
  });
});

describe("settling a cash-out from the pot's bills", () => {
  const w: Withdrawal = {
    id: "w1",
    token: "t",
    pot: POT,
    account: mama,
    asset: "USDC",
    amountIn: "400000000",
    status: "pending_user_transfer_start",
    ref: "AB12CD34",
    bank: "GTBank",
    last4: "6789",
    ngnPerUnit: 1500,
    billId: null,
    payout: null,
    message: "",
    startedAt: 0,
    completedAt: null,
  };
  const bill = (over: Record<string, unknown> = {}) => ({
    id: "7",
    to: ANCHOR,
    amount: "400000000",
    note: "Cash-out AB12CD34",
    status: 1,
    settledAt: 100,
    ...over,
  });

  it("pays out when the pot has paid the anchor with the reference", () => {
    expect(settle(w, [bill()], ANCHOR, 1000)).toMatchObject({
      status: "completed",
      billId: "7",
      payout: "MOCK-AB12CD34",
    });
  });

  it("waits while the family decides, and ends if they say no", () => {
    expect(settle(w, [bill({ status: 0 })], ANCHOR, 1000)).toMatchObject({
      status: "pending_user_transfer_start",
      message: expect.stringMatching(/waiting for the family/),
    });
    expect(settle(w, [bill({ status: 2 })], ANCHOR, 1000)).toMatchObject({ status: "error" });
  });

  it("ignores payments with another reference, amount or payee, and expires after an hour", () => {
    for (const b of [bill({ note: "Cash-out FFFF0000" }), bill({ amount: "1" }), bill({ to: POT })])
      expect(settle(w, [b], ANCHOR, 1000).status).toBe("pending_user_transfer_start");
    expect(settle(w, [], ANCHOR, 3_600_001).status).toBe("expired");
  });

  // Audit F-3: one payment from the pot must not complete two cash-outs.
  it("lets one pot payment settle only one cash-out", () => {
    const both = bill({ note: "Cash-out AB12CD34 EF56AB78" });
    const w2: Withdrawal = { ...w, id: "w2", ref: "EF56AB78" };
    const first = settle(w, [both], ANCHOR, 1000);
    expect(first.status).toBe("completed");
    const db = new AnchorBoard(new DatabaseSync(":memory:"));
    db.save(first);
    db.save({ ...w2, status: "pending_user_transfer_start" });
    expect(settle(w2, [both], ANCHOR, 1000, db.billsTaken(w2.pot, w2.id)).status).toBe(
      "pending_user_transfer_start",
    );
    // A reference must be the whole word, not part of a longer one.
    expect(settle(w, [bill({ note: "Cash-out XAB12CD34" })], ANCHOR, 1000).status).toBe(
      "pending_user_transfer_start",
    );
  });

  it("quotes naira after a 1% fee", () => {
    expect(quote("1000000000", 1398.19)).toEqual({
      amount_in: "100.00",
      amount_fee: "1.00",
      amount_out: "138420",
    });
  });
});
