import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
    expect(s.insert(rows)).toEqual([]);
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

  it("says which money came in by itself", () => {
    const s = new Store();
    s.addPot(potInfo, 6264111);
    // The first is one a member paid in by hand; the second is stored as it was before monthly payments.
    const [byHand, before] = rows.filter((r) => r.kind === "contributed");
    if (!byHand || !before) throw new Error("fixture");
    const deposit = rows.find((r) => r.kind === "deposit" && r.tx === byHand.tx);
    if (!deposit) throw new Error("fixture");
    const third = { tx: "ef".repeat(32), ledger: byHand.ledger + 9 };
    s.insert([
      ...rows.filter((r) => r !== before),
      { ...before, detail: null },
      { ...deposit, ...third, eventId: "z1" },
      { ...byHand, ...third, eventId: "z2", detail: true },
    ]);
    const via = s.ledger(potInfo.id).flatMap((r) => (r.via ? [r.via] : []));
    expect(via).toEqual(["monthly", "w", "app", "app"]);
    // It counts like any other money of theirs.
    const gave = (id: Store) => id.totals(potInfo.id).given.get(deposit.actor) ?? 0n;
    expect(gave(s) - gave(loaded())).toBe(deposit.amount);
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
      demoFamilies: 0,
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

  it("leaves the demo's families and taps out of those counts", () => {
    const s = loaded();
    s.addPot({ ...potInfo, id: "CDEMO" }, 6264111, true);
    s.insert(rows.map((r) => ({ ...r, eventId: `demo-${r.eventId}`, pot: "CDEMO" })));
    s.logRelay("demo-call", "CDEMO", "pay", "abc", true);
    expect(s.proof()).toMatchObject({ pots: 1, deposits: 3, payments: 2, sponsored: 0 });
    expect(s.familyCount()).toBe(1);
    // Reading its rules again after a vote doesn't turn it into a family pot.
    s.addPot({ ...potInfo, id: "CDEMO" }, 6264111);
    expect(s.familyCount()).toBe(1);
    expect(s.ledger("CDEMO")).toHaveLength(7);
  });

  it("counts what a visitor does in their demo family, not the steps that set it up", () => {
    const s = loaded();
    s.addPot({ ...potInfo, id: "CDEMO" }, 6264111, true);
    s.insert(rows.map((r) => ({ ...r, eventId: `demo-${r.eventId}`, pot: "CDEMO" })));
    const payments = rows.filter((r) => r.kind === "paid").map((r) => Date.parse(r.at));
    const taken = Math.max(...payments);
    expect(payments.filter((at) => at === taken)).toHaveLength(1);
    s.db.prepare("INSERT INTO demo_pots VALUES ('CDEMO', 'token', ?, NULL)").run(taken - 60_000);
    expect(s.proof()).toMatchObject({ demoFamilies: 0, payments: 2 });
    s.db.prepare("UPDATE demo_pots SET taken_at = ?").run(taken);
    expect(s.proof()).toMatchObject({ pots: 1, demoFamilies: 1, payments: 3 });
  });

  it("tells an emergency nobody answered from a payment within the limits", () => {
    const s = loaded();
    const paid = rows.find((r) => r.kind === "paid" && r.detail === false);
    if (!paid) throw new Error("no such payment recorded");
    const emergency = { ...paid, eventId: "z1", kind: "held", detail: 6, billId: 900n } as const;
    s.insert([emergency, { ...paid, eventId: "z2", billId: 900n }]);
    const said = s.ledger(potInfo.id).filter((r) => r.kind === "paid" && r.detail === false);
    expect(said.map((r) => [r.billId, r.unanswered])).toEqual([
      [900, true],
      [Number(paid.billId), false],
    ]);
  });

  it("knows everyone a pot has paid or been asked to pay", () => {
    const paid = rows.filter((r) => r.kind === "paid" || r.kind === "held").map((r) => r.to);
    expect(paid.length).toBeGreaterThan(0);
    expect(new Set(loaded().paidTo(potInfo.id))).toEqual(new Set(paid));
    expect(loaded().paidTo("CUNKNOWN")).toEqual([]);
  });

  it("finds the family pots of an account, and leaves the demo's out", () => {
    const s = loaded();
    s.addPot({ ...potInfo, id: "CDEMO" }, 1, true);
    const others = potInfo.members.filter((m) => m.addr !== member("Mama"));
    s.addPot({ ...potInfo, id: "CWITHOUT", members: others }, 1);
    expect(s.potsOf(member("Mama"))).toEqual([{ id: potInfo.id, name: potInfo.name }]);
    expect(
      s
        .potsOf(member("Kemi"))
        .map((p) => p.id)
        .sort(),
    ).toEqual([potInfo.id, "CWITHOUT"].sort());
    expect(s.potsOf("GNOBODY")).toEqual([]);
  });

  it("opens a database from before demo families, whose pots all count", () => {
    const dir = mkdtempSync(join(tmpdir(), "carepot-"));
    try {
      const file = join(dir, "old.sqlite");
      const old = new DatabaseSync(file);
      old.exec(
        "CREATE TABLE pots (id TEXT PRIMARY KEY, token TEXT NOT NULL, info TEXT NOT NULL, next_ledger INTEGER NOT NULL, added_at TEXT NOT NULL)",
      );
      old
        .prepare("INSERT INTO pots VALUES (?, ?, ?, ?, ?)")
        .run(potInfo.id, potInfo.token, JSON.stringify(potInfo), 5, "2026-12-15T00:00:00Z");
      old.close();
      const s = new Store(file);
      expect(s.familyCount()).toBe(1);
      expect(s.pots()[0]).toMatchObject({ id: potInfo.id, nextLedger: 5 });
      s.db.close();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("returns nothing for a pot it does not know", () => {
    expect(loaded().ledger("CUNKNOWN")).toEqual([]);
  });
});
