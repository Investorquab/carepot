import { describe, expect, it, vi } from "vitest";
import { retry, whyOf } from "../src/chain.js";

describe("retry", () => {
  it("tries again after a passing hiccup, also when the error's own message is empty", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // What Node throws when no address of a host answers.
    const silent = Object.assign(new AggregateError([], ""), { code: "ETIMEDOUT" });
    const fn = vi.fn().mockRejectedValueOnce(silent).mockRejectedValueOnce(new Error("preflight queue full"));
    expect(await retry(fn.mockResolvedValue("here"), 3, 1)).toBe("here");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(whyOf(silent)).toBe("AggregateError ETIMEDOUT");
    log.mockRestore();
  });

  it("doesn't repeat what the contract refused, and gives up in the end", async () => {
    const no = vi.fn().mockRejectedValue(new Error("Error(Contract, #31)"));
    await expect(retry(no, 3, 1)).rejects.toThrow("#31");
    expect(no).toHaveBeenCalledTimes(1);
    const down = vi.fn().mockRejectedValue(new Error("fetch failed"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(retry(down, 2, 1)).rejects.toThrow("fetch failed");
    expect(down).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});
