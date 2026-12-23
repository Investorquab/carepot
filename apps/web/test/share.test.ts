import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemberView, PotView, ShareView } from "../src/lib/api";
import { monthlyOf } from "../src/lib/hooks";
import { billRequest, shareReminder, whatsappLink } from "../src/lib/share";

const pot = { id: "CPOT", name: "Adeyemi family" } as PotView;
afterEach(() => vi.unstubAllGlobals());

describe("asking the family on WhatsApp", () => {
  it("says who asks, for how much, and where to answer", () => {
    vi.stubGlobal("window", { location: { origin: "https://carepot.example" } });
    const ask = { pot, billId: "4", asker: "Mama", payee: "Estate power vendor", amount: "$25.00" };
    expect(billRequest({ ...ask, what: "Light for the month" })).toBe(
      [
        "Mama needs a yes for $25.00 to Estate power vendor.",
        "What for: Light for the month",
        "Say yes or no in our Carepot (Adeyemi family): https://carepot.example/pot/CPOT/bill/4",
      ].join("\n"),
    );
    expect(billRequest({ ...ask, what: "", emergency: true })).toMatch(
      /^EMERGENCY: Mama needs \$25.00 for Estate power vendor now\.\nSay yes/,
    );
    expect(whatsappLink("a & b")).toBe("https://wa.me/?text=a%20%26%20b");
  });

  it("nudges a sibling who is behind, and says that it can go in every month", () => {
    vi.stubGlobal("window", { location: { origin: "https://carepot.example" } });
    const kemi = { name: "Kemi", wAddress: "WKEMI" } as MemberView;
    const share = { agreedBps: 2500, diff: "-300000000" } as ShareView;
    const family = { ...pot, members: [{ name: "Mama", role: 1 }], monthly: [] } as unknown as PotView;
    expect(shareReminder(family, kemi, share, "USD", undefined)).toBe(
      [
        "Hi Kemi, a quick one about Mama's pot.",
        "You agreed to 25% of what Mama needs, and you're $30.00 behind so far.",
        "You can add in the app, once or every month: https://carepot.example/pot/CPOT/add",
        "Or send it to your deposit address: WKEMI",
      ].join("\n"),
    );
    // A pot made before monthly payments can't have one.
    const older = { ...family, monthly: undefined };
    expect(shareReminder(older, kemi, share, "USD", undefined)).toContain("You can add in the app: https");
  });
});

describe("someone's monthly payment", () => {
  it("is there while it runs, and gone once it has ended", () => {
    const monthly = [
      { by: "GKEMI", amount: "500000000", left: 5, next: 1 },
      { by: "GTUNDE", amount: "500000000", left: 0, next: 1 },
    ];
    expect(monthlyOf({ ...pot, monthly }, "GKEMI")?.left).toBe(5);
    expect(monthlyOf({ ...pot, monthly }, "GTUNDE")).toBeUndefined();
    expect(monthlyOf(pot, "GKEMI")).toBeUndefined();
  });
});
