import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readConfig } from "../src/server.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const example = Object.fromEntries(
  read("../.env.example")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

describe("settings", () => {
  it("runs the whole of Carepot on testnet with nothing set", () => {
    const c = readConfig({});
    expect(c).toMatchObject({
      channelsKey: "",
      demo: true,
      anchor: true,
      testMoney: true,
      trustProxy: false,
    });
    expect(c.potDeployHash).toMatch(/^[0-9a-f]{64}$/);
    expect(c.potWasmHashes[0]).toBe(c.potDeployHash);
  });

  it("means the same with the example file copied and left as it is", () => {
    expect(readConfig(example)).toEqual(readConfig({}));
  });

  it("explains every setting in the example file, and only settings that exist", () => {
    const used = new Set([...read("../src/server.ts").matchAll(/\benv\.([A-Z_]+)/g)].map((m) => m[1]));
    expect(new Set(Object.keys(example))).toEqual(used);
  });

  it("adds listed code to the releases, never instead of them", () => {
    const c = readConfig({ POT_WASM_HASHES: "aa, bb", VERIFIED_BUILDS: "aa=https://example.com/a" });
    expect(c.potWasmHashes).toEqual([...readConfig({}).potWasmHashes, "aa", "bb"]);
    expect(c.potDeployHash).toBe(readConfig({}).potDeployHash);
    expect(c.verifiedBuilds.aa).toBe("https://example.com/a");
    expect(Object.keys(c.verifiedBuilds).length).toBeGreaterThan(1);
  });
});
