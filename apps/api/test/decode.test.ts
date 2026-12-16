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
