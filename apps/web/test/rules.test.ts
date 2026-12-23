import { describe, expect, it } from "vitest";
import { isNoCap, NO_CAP, votesFor, waitText } from "../src/lib/rules";

describe("rule words", () => {
  it("says how long the family waits before an emergency pays itself", () => {
    expect(waitText(600)).toBe("10 minutes");
    expect(waitText(3_600)).toBe("1 hour");
    expect(waitText(21_600)).toBe("6 hours");
    expect(waitText(86_400)).toBe("1 day");
    expect(waitText(172_800)).toBe("2 days");
  });

  it("knows a payee with no cap", () => {
    expect(isNoCap(NO_CAP.toString())).toBe(true);
    expect(isNoCap("1500000000")).toBe(false);
    expect(isNoCap(undefined)).toBe(false);
  });

  it("says how many votes a change takes before there is a pot to ask", () => {
    // Three siblings and a carer, one approval: three of four either way.
    expect(votesFor(4, 1)).toEqual({ stricter: 3, looser: 3 });
    // Three voters, two approvals: letting more money out takes everybody.
    expect(votesFor(3, 2)).toEqual({ stricter: 2, looser: 3 });
    expect(votesFor(3, 1)).toEqual({ stricter: 2, looser: 2 });
    expect(votesFor(9, 5)).toEqual({ stricter: 5, looser: 6 });
  });
});
