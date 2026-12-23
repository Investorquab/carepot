import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { activityFromEvent } from "../src/decode.js";
import { member, potEvents, potInfo, U } from "./helpers.js";

const decodeAll = () => potEvents.map((e) => activityFromEvent(e, potInfo.id, potInfo.token));

describe("activityFromEvent on real pot events", () => {
  it("keeps deposits and pot events, drops money leaving the pot", () => {
    const kinds = decodeAll().map((a) => a?.kind ?? null);
    expect(kinds).toEqual([
      "deposit",
      "contributed",
      "deposit",
      "contributed",
      "deposit",
      null, // token transfer out to the pharmacy; the paid event records it
      "paid",
      "held",
      "approved",
      null,
      "paid",
    ]);
  });

  it("reads the W id of Kemi's deposit", () => {
    const w = decodeAll()[4];
    expect(w?.muxId).toBe(3n);
    expect(w?.amount).toBe(15n * U);
    expect(w?.actor).toBe(member("Kemi"));
  });

  it("reads bills: requester, payee, amount, category, reason", () => {
    const [paid, held, approved, , paid2] = decodeAll().slice(6);
    expect(paid).toMatchObject({
      billId: 1n,
      actor: member("Mama"),
      amount: 4n * U,
      category: "medicine",
      detail: false,
    });
    expect(held).toMatchObject({ billId: 2n, amount: 25n * U, detail: 1 }); // OverDayLimit
    expect(approved).toMatchObject({ billId: 2n, actor: member("Kemi"), detail: 1 });
    expect(paid2).toMatchObject({ billId: 2n, detail: true });
    expect(paid?.to).toBe(held?.to);
  });

  it("ignores the same events when they come from another token or contract", () => {
    const fakeToken = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
    for (const e of potEvents) {
      expect(activityFromEvent({ ...e, contractId: fakeToken }, potInfo.id, potInfo.token)).toBeNull();
    }
  });

  it("ignores transfers to another address", () => {
    const deposit = potEvents[0];
    if (!deposit) throw new Error("fixture");
    expect(
      activityFromEvent(deposit, "CBZZTKYF6Q44FWQ24ZU7KFXADDSM7XSJH7E7RDYV3GGFKZOUD6NZOWBN", potInfo.token),
    ).toBeNull();
  });
});

describe("activityFromEvent on vote and care events", () => {
  const b64 = (v: xdr.ScVal) => v.toXDR("base64");
  const sym = (s: string) => xdr.ScVal.scvSymbol(s);
  const addr = (a: string) => nativeToScVal(a, { type: "address" });
  const u64 = (n: number) => nativeToScVal(n, { type: "u64" });
  const map = (o: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(Object.entries(o).map(([key, val]) => new xdr.ScMapEntry({ key: sym(key), val })));
  const first = potEvents[6];
  if (!first) throw new Error("fixture");
  const decodeOne = (topic: xdr.ScVal[], value: xdr.ScVal) =>
    activityFromEvent(
      { ...first, contractId: potInfo.id, topic: topic.map(b64), value: b64(value) },
      potInfo.id,
      potInfo.token,
    );
  const dayo = member("Dayo");

  it("reads a care entry with its note", () => {
    const a = decodeOne(
      [sym("care"), addr(dayo)],
      map({
        kind: sym("night"),
        minutes: xdr.ScVal.scvU32(600),
        note: xdr.ScVal.scvString("Stayed with Mama"),
        period: u64(0),
      }),
    );
    expect(a).toMatchObject({
      kind: "care",
      actor: dayo,
      amount: 600n,
      category: "night",
      note: "Stayed with Mama",
    });
  });

  it("reads a monthly payment being set, coming in by itself, and stopped", () => {
    const kemi = member("Kemi");
    const amount = nativeToScVal(20n * U, { type: "i128" });
    const set = (months: number) =>
      decodeOne([sym("monthly"), addr(kemi)], map({ amount, months: xdr.ScVal.scvU32(months) }));
    expect(set(6)).toMatchObject({ kind: "monthly", actor: kemi, amount: 20n * U, detail: 6 });
    expect(set(0)).toMatchObject({ kind: "monthly", detail: 0 });
    const gave = (more: Record<string, xdr.ScVal>) =>
      decodeOne([sym("contributed"), addr(kemi)], map({ amount, ...more, period: u64(1) }));
    expect(gave({ monthly: xdr.ScVal.scvBool(true) })).toMatchObject({ kind: "contributed", detail: true });
    expect(gave({ monthly: xdr.ScVal.scvBool(false) })?.detail).toBe(false);
    // Pots made before monthly payments don't say.
    expect(gave({})?.detail).toBe(false);
  });

  it("reads a recovery helper key being set and cleared", () => {
    const tunde = member("Tunde");
    const key = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
    const set = decodeOne([sym("helper"), addr(tunde)], map({ key: addr(key) }));
    expect(set).toMatchObject({ kind: "helper", actor: tunde, to: key, detail: true });
    const cleared = decodeOne([sym("helper"), addr(tunde)], map({ key: xdr.ScVal.scvVoid() }));
    expect(cleared).toMatchObject({ kind: "helper", actor: tunde, to: null, detail: false });
  });

  it("reads proposals, votes and decisions", () => {
    expect(decodeOne([sym("proposed"), u64(3), addr(dayo)], map({ kind: sym("trust") }))).toMatchObject({
      kind: "proposed",
      actor: dayo,
      billId: 3n,
      category: "trust",
    });
    expect(
      decodeOne([sym("voted"), u64(3), addr(dayo)], map({ yes: xdr.ScVal.scvBool(false) })),
    ).toMatchObject({
      kind: "voted",
      billId: 3n,
      detail: false,
    });
    expect(
      decodeOne([sym("decided"), u64(3)], map({ kind: sym("trust"), passed: xdr.ScVal.scvBool(true) })),
    ).toMatchObject({ kind: "decided", actor: "", billId: 3n, category: "trust", detail: true });
  });
});
