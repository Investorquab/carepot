import { describe, expect, it } from "vitest";
import { copiesName, nameInNote, whatFor } from "../src/index.js";

describe("the payee's name on a bill", () => {
  it("is what comes first in the note", () => {
    expect(nameInNote("Oja Pharmacy, blood pressure drugs")).toBe("Oja Pharmacy");
    expect(nameInNote("Oja Pharmacy · drugs")).toBe("Oja Pharmacy");
    expect(nameInNote("Mile-12 market")).toBe("Mile-12 market");
  });

  it("is left out of what the bill is for, and only then", () => {
    expect(whatFor("Oja Pharmacy, blood pressure drugs", "Oja Pharmacy")).toBe("blood pressure drugs");
    expect(whatFor("Oja Pharmacy · drugs", "Oja Pharmacy")).toBe("drugs");
    expect(whatFor("Oja Pharmacy", "Oja Pharmacy")).toBe("");
    // An emergency to a trusted payee has no name in its note.
    expect(whatFor("Fell at home, needs an X-ray", "Ring Road Clinic")).toBe("Fell at home, needs an X-ray");
  });

  it("is caught when it could be mistaken for a trusted one", () => {
    for (const typed of ["Ring Road Clinic", "ring-road clinic.", "RING ROAD CLINIC ANNEX", "Ring Road"])
      expect(copiesName(typed, "Ring Road Clinic"), typed).toBe(true);
    expect(copiesName("Dr Bello", "Ring Road Clinic")).toBe(false);
    // Short names only count when they are the same: "Oja" isn't "Ojay Motors".
    expect(copiesName("oja", "Oja")).toBe(true);
    expect(copiesName("Ojay Motors", "Oja")).toBe(false);
  });
});
