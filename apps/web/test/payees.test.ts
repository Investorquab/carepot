import { describe, expect, it } from "vitest";
import type { BillView, PotView } from "../src/lib/api";
import { nameInNote, namer, payeeChoices, payeeOf } from "../src/lib/payees";

const clinic = "M_CLINIC";
const pot = {
  members: [{ addr: "G_MAMA", name: "Mama" }],
  payees: [
    { addr: clinic, name: "Ring Road Clinic", limit: "0" },
    { addr: "M_OJA", name: "Oja", limit: "0" },
  ],
  banks: { [clinic]: "First Bank ••7730", M_STRANGER: "Opay ••6789" },
} as unknown as PotView;
const bill = (to: string, note: string, category = "hospital") => ({ to, note, category }) as BillView;

describe("who an address is", () => {
  it("takes a trusted payee's name from the pot, not from a bill", () => {
    const p = payeeOf(pot, [bill(clinic, "Somebody else, a bill")], clinic);
    expect(p).toMatchObject({ name: "Ring Road Clinic", trusted: true, claimed: false, lookalike: null });
    expect(p.bank).toBe("First Bank ••7730");
  });

  it("shows a name typed on a bill as somebody's word", () => {
    const p = payeeOf(pot, [bill("M_STRANGER", "Dr Bello, check-up")], "M_STRANGER");
    expect(p).toMatchObject({ name: "Dr Bello", trusted: false, claimed: true, lookalike: null });
  });

  it("flags a stranger's account under a trusted payee's name", () => {
    for (const note of ["Ring Road Clinic", "ring-road clinic.", "RING ROAD CLINIC ANNEX, drip", "Ring Road"])
      expect(payeeOf(pot, [bill("M_STRANGER", note)], "M_STRANGER").lookalike, note).toBe("Ring Road Clinic");
    // Short names only count when they are the same: "Oja" isn't "Oja Market Road Pharmacy".
    expect(payeeOf(pot, [bill("M_STRANGER", "oja")], "M_STRANGER").lookalike).toBe("Oja");
    expect(payeeOf(pot, [bill("M_STRANGER", "Ojay Motors")], "M_STRANGER").lookalike).toBeNull();
  });

  it("falls back to the bank, then to the address", () => {
    expect(payeeOf(pot, [], "M_STRANGER").name).toBe("Opay ••6789");
    expect(payeeOf(pot, [], "GABCDEFGHIJKLMNOP").name).toBe("GABC…MNOP");
    expect(namer(pot, [])("G_MAMA")).toBe("Mama");
  });

  it("reads the name in front of a note", () => {
    expect(nameInNote("Oja Pharmacy, blood pressure drugs")).toBe("Oja Pharmacy");
    expect(nameInNote("Oja Pharmacy · drugs")).toBe("Oja Pharmacy");
    expect(nameInNote("Mile-12 market")).toBe("Mile-12 market");
  });
});

describe("the people a pot can pay", () => {
  it("puts trusted payees first, then the newest, and never a member", () => {
    const bills = [bill("M_OLD", "Old shop", "food"), bill("G_MAMA", "x"), bill("M_NEW", "New shop", "food")];
    expect(payeeChoices(pot, bills).map((c) => c.addr)).toEqual([clinic, "M_OJA", "M_NEW", "M_OLD"]);
    expect(payeeChoices(pot, bills).at(-1)?.category).toBe("food");
  });
});
