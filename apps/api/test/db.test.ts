import { describe, expect, it } from "vitest";
import { creditedMember, Store } from "../src/db.js";
import { activityFromEvent } from "../src/decode.js";
import { member, potEvents, potInfo, U } from "./helpers.js";

const rows = potEvents.flatMap((e) => {
  const a = activityFromEvent(e, potInfo.id, potInfo.token);
  return a ? [a] : [];
});

function loaded() {
  const s = new Store();
  s.addPot(potInfo, 6264111);
  s.insert(rows);
  return s;
}

describe("Store", () => {
  it("stores each event once, however often it is seen", () => {
    const s = loaded();
    expect(s.insert(rows)).toBe(0);
    expect(s.ledger(potInfo.id)).toHaveLength(7);
  });

  it("lists the family ledger newest first, with in-app contributions shown once", () => {
    const l = loaded().ledger(potInfo.id);
    expect(l.map((r) => [r.kind, r.via])).toEqual([
      ["paid", null],
      ["approved", null],
      ["held", null],
      ["paid", null],
      ["deposit", "w"],
      ["deposit", "app"],
      ["deposit", "app"],
    ]);
    expect(l[4]?.member).toBe(member("Kemi"));
    expect(l[6]?.member).toBe(member("Tunde"));
  });

  it("pages with before", () => {
    const s = loaded();
    const first = s.ledger(potInfo.id, 3);
    const next = s.ledger(potInfo.id, 10, first.at(-1)?.eventId);
    expect(first).toHaveLength(3);
    expect(next.map((r) => r.eventId)).toEqual(
      s
        .ledger(potInfo.id)
        .slice(3)
        .map((r) => r.eventId),
    );
  });

  it("totals money in per member and out per category", () => {
    const t = loaded().totals(potInfo.id);
    expect(t.inTotal).toBe(65n * U);
    expect(t.outTotal).toBe(29n * U);
    expect(t.byCategory.get("medicine")).toBe(29n * U);
    expect(t.given.get(member("Tunde"))).toBe(30n * U);
    expect(t.given.get(member("Kemi"))).toBe(15n * U);
    expect(t.unattributed).toBe(0n);
  });

  it("credits deposits by W id first, then by sender, else nobody", () => {
    expect(creditedMember(potInfo, "GOUTSIDER", 2)).toBe(member("Bisi"));
    expect(creditedMember(potInfo, member("Tunde"), null)).toBe(member("Tunde"));
    expect(creditedMember(potInfo, "GOUTSIDER", null)).toBeNull();
    expect(creditedMember(potInfo, member("Tunde"), 99)).toBeNull();
  });

  it("counts activity for the proof strip", () => {
    const s = loaded();
    s.logRelay("pot-call", potInfo.id, "pay", "abc", true);
    s.logRelay("pot-call", potInfo.id, "pay", null, false);
    expect(s.proof()).toEqual({
      pots: 1,
      deposits: 3,
      wDeposits: 1,
      payments: 2,
      held: 1,
      approvals: 1,
      emergencies: 0,
      careEntries: 0,
      rulesChanged: 0,
      sponsored: 1,
    });
  });

  it("returns nothing for a pot it does not know", () => {
    expect(loaded().ledger("CUNKNOWN")).toEqual([]);
  });
});
