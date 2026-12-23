import { afterEach, describe, expect, it, vi } from "vitest";
import { stellarToml } from "../src/lib/anchor";
import { transferState } from "../src/lib/testanchor";

afterEach(() => vi.unstubAllGlobals());

const served = (...pages: string[]) => {
  const fetch = vi.fn(async () => new Response(pages.length > 1 ? pages.shift() : pages[0]));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

describe("an anchor's stellar.toml", () => {
  it("is asked for once, and read for each key", async () => {
    const fetch = served('A = "https://a.example/auth"\nB="https://b.example/sep24"');
    const said = await stellarToml("https://once.example");
    expect(said("A")).toBe("https://a.example/auth");
    expect((await stellarToml("https://once.example"))("B")).toBe("https://b.example/sep24");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("is asked for again when what came wasn't the file", async () => {
    const fetch = served("<html>Bad gateway</html>", 'A = "https://a.example/auth"');
    await expect(stellarToml("https://again.example").then((said) => said("A"))).rejects.toThrow(
      "The anchor didn't answer. Try again in a minute.",
    );
    expect((await stellarToml("https://again.example"))("A")).toBe("https://a.example/auth");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

it("knows from the anchor's own words whether a transfer waits, comes, came or failed", () => {
  const states = [
    ["incomplete", "waiting"],
    ["pending_user_transfer_start", "coming"],
    ["pending_anchor", "coming"],
    ["completed", "arrived"],
    ["error", "failed"],
    ["too_small", "failed"],
  ] as const;
  for (const [status, state] of states) expect([status, transferState(status)]).toEqual([status, state]);
});
