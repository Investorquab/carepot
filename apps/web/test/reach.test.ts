import { describe, expect, it } from "vitest";
import { type PotView, ROLE } from "../src/lib/api";
import { deciders, reach } from "../src/lib/hooks";

const people = {
  Tunde: ROLE.Sibling,
  Bisi: ROLE.Sibling,
  Kemi: ROLE.Sibling,
  Dayo: ROLE.Carer,
  Mama: ROLE.Parent,
};
const pot = {
  members: Object.entries(people).map(([name, role]) => ({ name, role, addr: name })),
  rings: ["Tunde", "Dayo", "Mama"],
} as unknown as PotView;

describe("who can answer a request", () => {
  it("is every brother, sister and carer, but never the asker, the parent or whoever it pays", () => {
    const names = (asker: string, payee?: string) => deciders(pot, asker, payee).map((m) => m.name);
    expect(names("Mama")).toEqual(["Tunde", "Bisi", "Kemi", "Dayo"]);
    expect(names("Mama", "Dayo")).toEqual(["Tunde", "Bisi", "Kemi"]);
    expect(names("Tunde", "GCLINIC")).toEqual(["Bisi", "Kemi", "Dayo"]);
  });

  it("is told apart by whose phone rings and who has to be called", () => {
    expect(reach(pot, "Mama", "GCLINIC")).toEqual({ rung: "Tunde and Dayo", silent: "Bisi and Kemi" });
    // Dayo can't approve money for himself, so it is no use that his phone rings.
    expect(reach(pot, "Mama", "Dayo")).toEqual({ rung: "Tunde", silent: "Bisi and Kemi" });
    expect(reach({ ...pot, rings: undefined }, "Mama", "GCLINIC").rung).toBe("");
  });
});
