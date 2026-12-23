import { describe, expect, it } from "vitest";
import type { BillView, PotView } from "../src/lib/api";
import { copied, namer, payeeChoices, payeeOf } from "../src/lib/payees";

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

  it("takes a shop's code at its word for the name only, and flags a copied one", () => {
    const says = (name: string) => ({ name, bank: "Opay ••6789" });
    // A code for the clinic's own account: the family's name for it wins.
    expect(payeeOf(pot, [], clinic, says("Anything"))).toMatchObject({
      name: "Ring Road Clinic",
      trusted: true,
      bank: "First Bank ••7730",
    });
    // The clinic's name on somebody else's account.
    expect(payeeOf(pot, [], "M_NEW", says("Ring Road Clinic"))).toMatchObject({
      bank: "Opay ••6789",
      trusted: false,
      claimed: true,
      lookalike: "Ring Road Clinic",
    });
    expect(payeeOf(pot, [], "M_NEW", says("Mama Put"))).toMatchObject({ name: "Mama Put", lookalike: null });
  });

  it("falls back to the bank, then to the address", () => {
    expect(payeeOf(pot, [], "M_STRANGER").name).toBe("Opay ••6789");
    expect(payeeOf(pot, [], "GABCDEFGHIJKLMNOP").name).toBe("GABC…MNOP");
    expect(namer(pot, [])("G_MAMA")).toBe("Mama");
    const says = namer(pot, [bill("M_STRANGER", "Ring Road Clinic, X-ray")]);
    expect(says("M_STRANGER")).toBe("Ring Road Clinic (another account)");
  });

  it("knows whose name an account borrows, for a payee typed in or put to the vote", () => {
    expect(copied(pot, "Ring Road Clinic", "M_STRANGER")?.addr).toBe(clinic);
    // The clinic's own account is the clinic's, whatever name is typed over it.
    expect(copied(pot, "Ring Road Clinic", clinic)).toBeUndefined();
    expect(copied(pot, "Oja", clinic)).toBeUndefined();
    expect(copied(pot, "Dr Bello", "M_STRANGER")).toBeUndefined();
    expect(copied(undefined, "Oja", "M_STRANGER")).toBeUndefined();
  });
});

describe("the people a pot can pay", () => {
  it("puts trusted payees first, then the newest, and never a member", () => {
    const bills = [bill("M_OLD", "Old shop", "food"), bill("G_MAMA", "x"), bill("M_NEW", "New shop", "food")];
    expect(payeeChoices(pot, bills).map((c) => c.addr)).toEqual([clinic, "M_OJA", "M_NEW", "M_OLD"]);
    expect(payeeChoices(pot, bills).at(-1)?.category).toBe("food");
  });

  it("leaves out an account under a trusted payee's name, so it can't be picked by mistake", () => {
    const bills = [bill("M_NEW", "New shop", "food"), bill("M_STRANGER", "Ring Road Clinic, X-ray")];
    expect(payeeChoices(pot, bills).map((c) => c.addr)).toEqual([clinic, "M_OJA", "M_NEW"]);
  });
});
