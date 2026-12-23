import { describe, expect, it } from "vitest";
import { guardRate, Rates } from "../src/fx.js";

const NOW_S = 1_800_000_000;
const now = () => NOW_S * 1000;
const P = (usd: number) => BigInt(Math.round(usd * 1e14));
/** Six five-minute records ending `age` seconds ago, all at `usd`. */
const history = (usd: number, age = 60) =>
  Array.from({ length: 6 }, (_, i) => ({ price: P(usd), timestamp: NOW_S - age - i * 300 }));
const prices: Record<string, number> = { GBP: 1.28423, EUR: 1.07455, CAD: 0.69332 };

describe("Rates", () => {
  it("turns oracle prices into units per dollar and labels naira as a display rate", async () => {
    const r = await new Rates(async (c) => (prices[c] ? history(prices[c]) : null), 1500, 0, now).get();
    expect(r.GBP?.perUsd).toBeCloseTo(0.7787, 4);
    expect(r.GBP?.source).toBe("reflector");
    expect(r.GBP?.checks).toEqual(["Reflector FX oracle, latest", "its median over 30 minutes"]);
    expect(r.NGN).toMatchObject({ perUsd: 1500, source: "display rate" });
    expect(r.USD?.perUsd).toBe(1);
  });

  it("leaves naira out when no display rate is set", async () => {
    const r = await new Rates(async () => null, null).get();
    expect(r.NGN).toBeUndefined();
    expect(Object.keys(r)).toEqual(["USD"]);
  });

  it("caches, and keeps the last good price while it is fresh", async () => {
    let t = now();
    let calls = 0;
    let fail = false;
    const rates = new Rates(
      async (c) => {
        calls++;
        if (fail) throw new Error("rpc down");
        return history(prices[c] ?? 0);
      },
      null,
      1000,
      () => t,
    );
    await rates.get();
    await rates.get();
    expect(calls).toBe(3);
    fail = true;
    t += 2000;
    expect((await rates.get()).GBP?.perUsd).toBeCloseTo(0.7787, 4);
    t += 20 * 60_000; // the kept price is now older than the guard allows
    const r = await rates.get();
    expect(r.GBP).toBeUndefined();
    expect(rates.withheld.GBP).toBe("no price");
  });

  it("asks again soon for a currency it couldn't read, and shares one reading between callers", async () => {
    let t = now();
    let calls = 0;
    let naira: { perUsd: number; date: string } | null = null;
    const rates = new Rates(
      async (c) => history(prices[c] ?? 0),
      null,
      5 * 60_000,
      () => t,
      async () => {
        calls++;
        return naira;
      },
    );
    const [a, b] = await Promise.all([rates.get(), rates.get()]);
    expect(a).toBe(b);
    expect([a?.NGN, calls]).toEqual([undefined, 1]);
    naira = { perUsd: 1400, date: new Date(t).toISOString().slice(0, 10) };
    t += 21_000;
    expect((await rates.get()).NGN?.perUsd).toBe(1400);
    // All there: kept for the full five minutes again.
    t += 21_000;
    await rates.get();
    expect(calls).toBe(2);
  });
});

describe("price guard", () => {
  it("refuses a stale price", () => {
    expect(guardRate(history(1.07, 16 * 60), null, NOW_S)).toEqual({ refused: "stale" });
    expect(guardRate(null, null, NOW_S)).toEqual({ refused: "no price" });
    expect("rate" in guardRate(history(1.07, 14 * 60), null, NOW_S)).toBe(true);
  });

  it("refuses a jump away from the last half hour", () => {
    const h = history(1.07);
    h[0] = { ...h[0], price: P(1.2) } as (typeof h)[0];
    const g = guardRate(h, null, NOW_S);
    expect(g).toMatchObject({
      refused: expect.stringMatching(/^Reflector FX oracle, latest is \d+\.\d% off$/),
    });
  });

  it("checks the euro against the EURC market and takes the median", () => {
    const market = { coin: history(1.0689), usdc: history(0.99996) };
    const g = guardRate(history(1.0714), market, NOW_S);
    if (!("rate" in g)) throw new Error(g.refused);
    expect(g.rate.checks).toHaveLength(3);
    expect(1 / g.rate.perUsd).toBeCloseTo(1.0714, 3);
    const off = guardRate(history(1.0714), { coin: history(0.9), usdc: history(1) }, NOW_S);
    expect(off).toMatchObject({ refused: expect.stringContaining("EURC/USDC") });
    // A stale market is simply not a check.
    const old = guardRate(history(1.0714), { coin: history(0.9, 3600), usdc: history(1) }, NOW_S);
    expect("rate" in old && old.rate.checks).toHaveLength(2);
  });

  it("withholds the currency and says why", async () => {
    const lines: string[] = [];
    const rates = new Rates(
      async (c) => history(prices[c] ?? 0, c === "CAD" ? 3600 : 60),
      null,
      0,
      now,
      null,
      0,
      null,
      (m) => lines.push(m),
    );
    const r = await rates.get();
    expect(r.CAD).toBeUndefined();
    expect(r.GBP).toBeDefined();
    expect(rates.withheld).toEqual({ CAD: "stale" });
    expect(lines).toEqual(["price guard: CAD withheld (stale)"]);
  });
});

describe("CBN naira rate", () => {
  const rows = [
    { currency: "US DOLLAR", ratedate: "2026-12-11", centralrate: "1395.9937" },
    { currency: "US DOLLAR", ratedate: "2026-12-14", centralrate: "1397.0317" },
    { currency: "POUNDS STERLING", ratedate: "2026-12-14", centralrate: "1800" },
    { currency: "US DOLLAR", ratedate: "garbage", centralrate: "1" },
  ];

  it("takes the latest US dollar central rate", async () => {
    const { latestUsd } = await import("../src/fx.js");
    expect(latestUsd(rows)).toEqual({ perUsd: 1397.0317, date: "2026-12-14" });
    expect(latestUsd({})).toBeNull();
  });

  it("labels naira with the CBN and its date, and falls back to the display rate", async () => {
    const dec16 = () => Date.parse("2026-12-16T12:00:00Z");
    const ok = new Rates(
      async () => null,
      1500,
      0,
      dec16,
      async () => ({ perUsd: 1397.0317, date: "2026-12-14" }),
    );
    expect((await ok.get()).NGN).toMatchObject({ perUsd: 1397.0317, source: "cbn", asOf: "2026-12-14" });
    const down = new Rates(
      async () => null,
      1500,
      0,
      Date.now,
      async () => {
        throw new Error("cbn down");
      },
    );
    expect((await down.get()).NGN).toMatchObject({ perUsd: 1500, source: "display rate" });
    const weeksLater = new Rates(
      async () => null,
      1500,
      0,
      () => Date.parse("2027-01-10T12:00:00Z"),
      async () => ({ perUsd: 1397.0317, date: "2026-12-14" }),
    );
    expect((await weeksLater.get()).NGN).toMatchObject({ source: "display rate" });
  });

  it("reads the CBN endpoint through fetch", async () => {
    const { cbnReader } = await import("../src/fx.js");
    const fake = (async () => new Response(JSON.stringify(rows))) as unknown as typeof fetch;
    expect(await cbnReader(fake)()).toEqual({ perUsd: 1397.0317, date: "2026-12-14" });
  });
});
