import { describe, expect, it } from "vitest";
import { Rates } from "../src/fx.js";

describe("Rates", () => {
  const prices: Record<string, bigint> = {
    GBP: 128_423_000_000_000n,
    EUR: 107_455_000_000_000n,
    CAD: 69_332_000_000_000n,
  };

  it("turns oracle prices into units per dollar and labels naira as a display rate", async () => {
    const r = await new Rates(
      async (c) => (prices[c] ? { price: prices[c], timestamp: 100 } : null),
      1500,
    ).get();
    expect(r.GBP?.perUsd).toBeCloseTo(0.7787, 4);
    expect(r.GBP?.source).toBe("reflector");
    expect(r.NGN).toMatchObject({ perUsd: 1500, source: "display rate" });
    expect(r.USD?.perUsd).toBe(1);
  });

  it("leaves naira out when no display rate is set", async () => {
    const r = await new Rates(async () => null, null).get();
    expect(r.NGN).toBeUndefined();
    expect(Object.keys(r)).toEqual(["USD"]);
  });

  it("caches, and keeps the last good price when the oracle fails", async () => {
    let t = 0;
    let calls = 0;
    let fail = false;
    const rates = new Rates(
      async (c) => {
        calls++;
        if (fail) throw new Error("rpc down");
        return { price: prices[c] ?? 0n, timestamp: 1 };
      },
      null,
      1000,
      () => t,
    );
    await rates.get();
    await rates.get();
    expect(calls).toBe(3);
    fail = true;
    t = 2000;
    const r = await rates.get();
    expect(r.GBP?.perUsd).toBeCloseTo(0.7787, 4);
  });
});
