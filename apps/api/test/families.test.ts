import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { Families } from "../src/families.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const HOUR = 3_600_000;

function shelf(want = { ready: 2, perDay: 100 }, make?: () => Promise<string>) {
  let t = Date.parse("2026-12-23T00:00:00Z");
  let n = 0;
  const db = new DatabaseSync(":memory:");
  const f = new Families(db, make ?? (async () => `C${++n}`), want, () => t);
  return { f, pass: (ms: number) => (t += ms), made: () => n };
}

describe("the shelf of demo families", () => {
  it("keeps the wanted number ready and gives the oldest out first", async () => {
    const { f, pass, made } = shelf();
    expect(f.take()).toBeNull();
    f.tend();
    f.tend(); // already making two: starts no more
    await tick();
    expect([f.ready(), made()]).toEqual([2, 2]);
    pass(1000);
    const a = f.take();
    expect(a?.pot).toBe("C1");
    expect(f.taken()).toBe(1);
    f.tend();
    await tick();
    expect([f.ready(), made()]).toEqual([2, 3]);
    expect(f.take()?.pot).toBe("C2");
    expect(f.take()?.pot).toBe("C3");
    expect(f.take()).toBeNull();
  });

  it("lets only the visitor with the token act in a family", async () => {
    const { f } = shelf();
    f.tend();
    await tick();
    const a = f.take();
    const b = f.take();
    expect(f.holds(a?.pot, a?.token)).toBe(true);
    expect(f.holds(a?.pot, b?.token)).toBe(false);
    for (const bad of ["", "x", null, 5]) expect(f.holds(a?.pot, bad)).toBe(false);
    expect(f.holds("CUNKNOWN", "")).toBe(false);
    expect(f.holds(undefined, undefined)).toBe(false);
  });

  it("nobody can use a family that is still on the shelf", async () => {
    const db = new DatabaseSync(":memory:");
    const f = new Families(db, async () => "C1", { ready: 1, perDay: 5 });
    f.tend();
    await tick();
    const { token } = db.prepare("SELECT token FROM demo_pots").get() as { token: string };
    expect(f.holds("C1", token)).toBe(false);
    f.take();
    expect(f.holds("C1", token)).toBe(true);
  });

  it("replaces families that waited too long, whose open vote would run out", async () => {
    const { f, pass, made } = shelf({ ready: 1, perDay: 100 });
    f.tend();
    await tick();
    pass(49 * HOUR);
    expect(f.ready()).toBe(0);
    expect(f.take()).toBeNull();
    f.tend();
    await tick();
    expect(made()).toBe(2);
    expect(f.take()?.pot).toBe("C2");
  });

  it("stops at the day's limit and starts again the next day", async () => {
    const { f, pass, made } = shelf({ ready: 1, perDay: 2 });
    for (let i = 0; i < 4; i++) {
      f.tend();
      await tick();
      f.take();
    }
    expect([made(), f.full()]).toEqual([2, true]);
    pass(24 * HOUR + 1);
    f.tend();
    await tick();
    expect([made(), f.full()]).toEqual([3, false]);
  });

  it("waits longer after each failure, then carries on", async () => {
    let tries = 0;
    const { f, pass } = shelf({ ready: 1, perDay: 5 }, async () => {
      if (++tries < 3) throw new Error("the network is busy");
      return "COK";
    });
    f.tend();
    await tick();
    f.tend();
    await tick();
    expect(tries).toBe(1);
    pass(20_000);
    f.tend();
    await tick();
    expect(tries).toBe(2);
    pass(20_000);
    f.tend();
    await tick();
    expect(tries).toBe(2); // the second pause is twice as long
    pass(20_000);
    f.tend();
    await tick();
    expect([tries, f.ready()]).toEqual([3, 1]);
  });
});
