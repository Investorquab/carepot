import { afterEach, describe, expect, it, vi } from "vitest";
import type { PotView } from "../src/lib/api";
import { billRequest, whatsappLink } from "../src/lib/share";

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
});
