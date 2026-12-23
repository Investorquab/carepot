import type { ContextRule } from "smart-account-kit";
import { describe, expect, it } from "vitest";
import { isProtected, pairsFor } from "../src/lib/recoveryBoard";

const MAMA = "CAMAMA";
const helper = (member: string) => ({ member, key: `G${member}` });
const [tunde, bisi, kemi] = [helper("TUNDE"), helper("BISI"), helper("KEMI")];

const rule = (id: number, keys: string[], on = MAMA) =>
  ({
    id,
    context_type: { tag: "CallContract", values: [on] },
    signers: keys.map((k) => ({ tag: "Delegated", values: [k] })),
    policies: [],
  }) as unknown as ContextRule;
/** Her own rule: her passkey, for everything. */
const own = {
  id: 0,
  context_type: { tag: "Default", values: undefined },
  signers: [{ tag: "External", values: ["CVERIFIER", new Uint8Array(65)] }],
  policies: [],
} as unknown as ContextRule;

describe("who can put a new phone on an account", () => {
  it("is every pair of helpers, never one alone and never yourself", () => {
    const pairs = (me: string) => pairsFor(me, [tunde, bisi, kemi]).map((p) => p.map((h) => h.member));
    expect(pairs(MAMA)).toEqual([
      ["TUNDE", "BISI"],
      ["TUNDE", "KEMI"],
      ["BISI", "KEMI"],
    ]);
    expect(pairs("KEMI")).toEqual([["TUNDE", "BISI"]]);
    expect(pairsFor(MAMA, [tunde])).toEqual([]);
  });

  it("is up to date only when every pair is allowed and no former helper is", () => {
    const [a, b, c] = [tunde.key, bisi.key, kemi.key];
    expect(isProtected(MAMA, [tunde, bisi], [own])).toBe(false);
    expect(isProtected(MAMA, [tunde, bisi], [own, rule(1, [b, a])])).toBe(true);
    // Kemi became a helper too, so two pairs are missing.
    expect(isProtected(MAMA, [tunde, bisi, kemi], [own, rule(1, [a, b])])).toBe(false);
    // Bisi made a new key on another phone: the old one has to go.
    expect(isProtected(MAMA, [tunde, kemi], [own, rule(1, [a, b]), rule(2, [a, c])])).toBe(false);
    // A rule for some other contract doesn't count.
    expect(isProtected(MAMA, [tunde, bisi], [own, rule(1, [a, b], "CPOT")])).toBe(false);
  });

  it("isn't settled by a rule that asks for one helper, or that has none at all to ask", () => {
    expect(isProtected(MAMA, [tunde, bisi], [own, rule(1, [tunde.key])])).toBe(false);
    expect(isProtected(MAMA, [], [own])).toBe(false);
  });
});
