import { describe, expect, it } from "vitest";
import { BILL, type BillView, HOLD, type ProposalView, VOTE } from "../src/lib/api";
import { guide } from "../src/lib/guide";

const people = ["Mama", "Tunde", "Bisi"].map((name) => ({ name, addr: name.toUpperCase() }));
const payees = ["Oja Pharmacy", "Estate power vendor", "Ring Road Clinic"].map((name) => ({
  name,
  addr: name.split(" ")[0] as string,
}));
const bill = (id: number, to: string, status: number, reason: number = HOLD.None, requester = "MAMA") =>
  ({ id: String(id), to, status, reason, requester }) as BillView;
const vote = (status: number) =>
  ({ id: "2", status, change: { kind: "limits", member: "MAMA" } }) as unknown as ProposalView;
const steps = (bills: BillView[], votes: ProposalView[] = []) =>
  guide({ pot: "C1", people, payees, bills, votes });
const ticks = (bills: BillView[], votes: ProposalView[] = []) =>
  steps(bills, votes)
    .map((s) => (s.done ? "x" : "-"))
    .join("");

describe("the guided path", () => {
  it("is ticked by what is on the ledger, in any order", () => {
    expect(ticks([])).toBe("------");
    expect(ticks([bill(3, "Oja", BILL.Paid)])).toBe("x-----");
    const asked = [bill(3, "Oja", BILL.Paid), bill(4, "Estate", BILL.Held, HOLD.OverDayLimit)];
    expect(ticks(asked)).toBe("xx----");
    expect(ticks([bill(4, "Estate", BILL.Paid)], [vote(VOTE.Passed)])).toBe("-xxx--");
    expect(ticks([bill(5, "Ring", BILL.Held, HOLD.Emergency)])).toBe("----x-");
    expect(ticks([bill(5, "Ring", BILL.Paid, HOLD.Emergency)])).toBe("----xx");
  });

  it("isn't ticked by somebody else's bill, a declined one, or a payment that was no emergency", () => {
    expect(ticks([bill(2, "Estate", BILL.Held, HOLD.OverDayLimit, "DAYO")])).toBe("------");
    expect(ticks([bill(4, "Estate", BILL.Declined)])).toBe("------");
    expect(ticks([bill(5, "Ring", BILL.Paid)])).toBe("------");
    expect(ticks([], [vote(VOTE.Open)])).toBe("------");
  });

  it("opens each step's page with the form filled in, and the bill that waits", () => {
    const s = steps([
      bill(4, "Estate", BILL.Held),
      bill(7, "Estate", BILL.Held),
      bill(8, "Estate", BILL.Paid),
    ]);
    expect(s[0]?.href).toBe("/pot/C1/pay?to=Oja&usdc=5&for=medicine&note=Blood+pressure+drugs");
    expect(s[2]?.href).toBe("/pot/C1/bill/7");
    expect(s[5]?.href).toBe("/pot/C1");
  });

  it("isn't shown for a family without these people and payees", () => {
    expect(guide({ pot: "C1", people, payees: [], bills: [], votes: [] })).toEqual([]);
  });
});
