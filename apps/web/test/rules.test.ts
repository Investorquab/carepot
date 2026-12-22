import { describe, expect, it } from "vitest";
import { isNoCap, NO_CAP, waitText } from "../src/lib/rules";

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
});
