import { describe, expect, it } from "vitest";
import { english, LANGS, translate, WORDS } from "../src/lib/i18n";
import { waitText } from "../src/lib/rules";

describe("the parent's screens in three languages", () => {
  it("says everything in every language, with the same blanks to fill in", () => {
    const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, said] of Object.entries(WORDS)) {
      expect(said, key).toHaveLength(LANGS.length);
      for (const s of said) {
        expect(s.trim(), key).not.toBe("");
        expect(blanks(s), key).toEqual(blanks(said[0]));
      }
    }
  });

  it("fills in the blanks", () => {
    expect(english("em_one_yes", { names: "Tunde or Bisi" })).toBe(
      "One yes from Tunde or Bisi pays it at once.",
    );
    expect(translate("yo", "em_ask", { amount: "₦30,000" })).toBe("Béèrè ₦30,000 lọ́wọ́ ẹbí nísinsìnyí");
  });

  it("says how long the family has to answer", () => {
    expect(waitText(600, (k, v) => translate("yo", k, v))).toBe("ìṣẹ́jú 10");
    expect(waitText(3_600, (k, v) => translate("pcm", k, v))).toBe("1 hour");
  });
});
