import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Offline, Refused } from "../src/lib/api";
import { CONTRACT, plainError } from "../src/lib/errors";

describe("plainError", () => {
  it("has words for every error the pot contract can give", () => {
    const source = readFileSync(new URL("../../../contracts/pot/src/error.rs", import.meta.url), "utf8");
    const codes = [...source.matchAll(/^\s+\w+ = (\d+),/gm)].map((m) => Number(m[1]));
    expect(codes.length).toBeGreaterThan(30);
    expect(codes.filter((c) => !CONTRACT[c])).toEqual([]);
    // And none for errors it doesn't have.
    expect(Object.keys(CONTRACT).filter((c) => !codes.includes(Number(c)))).toEqual([]);
  });

  it("explains refusals in plain words", () => {
    expect(plainError(new Error("HostError: Error(Contract, #24)"))).toMatch(/isn't enough in the pot/);
    expect(plainError(new Error("Error(Contract, #27)"))).toMatch(/someone else in the family has to decide/);
    expect(
      plainError(new Error("NotAllowedError: The operation either timed out or was not allowed")),
    ).toMatch(/passkey/);
    expect(plainError("weird")).toMatch(/nothing was sent/);
    // Chrome's, Firefox's and Safari's words for a script that can't be loaded.
    for (const said of [
      "Failed to fetch dynamically imported module: https://carepot.example/assets/stellar-1.js",
      "error loading dynamically imported module: https://carepot.example/assets/stellar-1.js",
      "Importing a module script failed.",
    ])
      expect(plainError(new TypeError(said))).toMatch(/Load this page again/);
  });

  it("says what a sign-in that didn't work means", () => {
    // The passkey kit's own words.
    expect(
      plainError(
        new Error(
          "Smart account contract not found on-chain for credential abc. The wallet may not have been deployed yet.",
        ),
      ),
    ).toMatch(/doesn't open a Carepot account/);
    for (const said of [
      "The indexer did not return one complete schema-2 birth claim.",
      "Birth verification failed: the creation transaction is unavailable from RPC and history",
      "Indexer request failed: Failed to fetch",
    ])
      expect(plainError(new Error(said))).toMatch(/Try again in a minute/);
    expect(
      plainError(new Error("The passkey is not one exact live signer on the expected context rule")),
    ).toMatch(/no longer on the account/);
  });

  it("passes on what the server said itself, and says when it can't be reached", () => {
    expect(plainError(new Refused("this link has expired", 403))).toBe("This link has expired.");
    expect(plainError(new Offline())).toBe(new Offline().message);
  });
});
