import { afterEach, describe, expect, it, vi } from "vitest";
import { familyFromLink, familyLink, unitsToDecimal, whoWasRung } from "../src/lib/demo";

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

describe("a page opened from a notification", () => {
  it("says once who it was for, and takes that out of the address", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("history", { replaceState });
    vi.stubGlobal("location", { pathname: "/pot/C1/bill/7", search: "?x=1&as=GTUNDE", hash: "" });
    expect(whoWasRung()).toBe("GTUNDE");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/pot/C1/bill/7?x=1");
    vi.stubGlobal("location", { pathname: "/pot/C1", search: "", hash: "" });
    expect(whoWasRung()).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
  });
});

describe("amounts the demo sends", () => {
  it("are exact decimals", () => {
    expect(unitsToDecimal(125_000_000n)).toBe("12.5");
    expect(unitsToDecimal(1n)).toBe("0.0000001");
    expect(unitsToDecimal(50_000_000n)).toBe("5");
  });
});
