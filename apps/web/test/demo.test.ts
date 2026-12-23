import { afterEach, describe, expect, it, vi } from "vitest";
import { familyFromLink, familyLink, unitsToDecimal } from "../src/lib/demo";

const family = { pot: `C${"A".repeat(55)}`, token: "k3y-of_this-family" };
afterEach(() => vi.unstubAllGlobals());

describe("a demo family on a second phone", () => {
  it("travels in the part of the link that is never sent to a server", () => {
    vi.stubGlobal("location", { origin: "https://carepot.example" });
    const link = new URL(familyLink(family));
    expect(link.pathname + link.search).toBe("/demo");
    expect(familyFromLink(link.hash)).toEqual(family);
  });

  it("ignores anything that isn't such a link", () => {
    for (const h of [
      "",
      "#",
      "#top",
      `#${family.pot}`,
      `#${family.pot}.short`,
      `#X${family.pot}.${family.token}`,
    ])
      expect(familyFromLink(h), h).toBeNull();
  });
});

describe("amounts the demo sends", () => {
  it("are exact decimals", () => {
    expect(unitsToDecimal(125_000_000n)).toBe("12.5");
    expect(unitsToDecimal(1n)).toBe("0.0000001");
    expect(unitsToDecimal(50_000_000n)).toBe("5");
  });
});
