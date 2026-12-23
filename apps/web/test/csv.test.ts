import { describe, expect, it } from "vitest";
import type { LedgerRow } from "../src/lib/api";
import { ledgerCsv } from "../src/lib/csv";

const row = (r: Partial<LedgerRow>): LedgerRow => ({
  eventId: "1",
  ledger: 1,
  at: "2026-12-23T09:30:05Z",
  tx: "ab".repeat(32),
  kind: "paid",
  actor: "MAMA",
  member: null,
  via: null,
  to: null,
  amount: null,
  billId: null,
  category: null,
  detail: null,
  note: null,
  ...r,
});
const names: Record<string, string> = { MAMA: "Mama", TUNDE: "Tunde", SHOP: "Oja Pharmacy, Bodija" };
const name = (a: string) => names[a] ?? a;
const lines = (rows: LedgerRow[]) => ledgerCsv(rows, name, "USDC").trimEnd().split("\r\n");

describe("the ledger as a spreadsheet", () => {
  it("puts money in and out in columns of their own, oldest first, each with its transaction", () => {
    const [head, first, second] = lines([
      row({ to: "SHOP", amount: "50000000", billId: 4, category: "medicine", detail: true }),
      row({ kind: "deposit", actor: "", member: "TUNDE", via: "app", amount: "255000001" }),
    ]);
    expect(head?.split(",")).toHaveLength(13);
    expect(first).toBe(
      `2026-12-23,09:30:05,Tunde added money in the app,Tunde,,,25.5000001,,,USDC,,,https://stellar.expert/explorer/testnet/tx/${"ab".repeat(32)}`,
    );
    expect(second).toBe(
      `2026-12-23,09:30:05,"Mama paid Oja Pharmacy, Bodija · Medicine · approved",Mama,"Oja Pharmacy, Bodija",Medicine,,5,,USDC,4,,https://stellar.expert/explorer/testnet/tx/${"ab".repeat(32)}`,
    );
  });

  it("keeps a bill that only waits out of the money that left", () => {
    const [, held] = lines([row({ kind: "held", to: "SHOP", amount: "250000000", billId: 5, detail: 1 })]);
    expect(held).toContain(",,,25,USDC,5,");
  });

  it("counts a monthly payment when it goes in, not when it is set up or stopped", () => {
    const [, set, first, stopped] = lines([
      row({ kind: "monthly", actor: "TUNDE", amount: "500000000", detail: 0 }),
      row({ kind: "deposit", actor: "", member: "TUNDE", via: "monthly", amount: "500000000" }),
      row({ kind: "monthly", actor: "TUNDE", amount: "500000000", detail: 6 }),
    ]);
    expect(set).toContain(',"Tunde set up a monthly payment, for 6 months",Tunde,,,,,,USDC,');
    expect(first).toContain(",Tunde's monthly payment went in,Tunde,,,50,,,USDC,");
    expect(stopped).toContain(",Tunde stopped the monthly payment,Tunde,,,,,,USDC,");
  });

  it("says when the pot paid an emergency because nobody answered", () => {
    const bill = { to: "SHOP", amount: "80000000", billId: 3, category: "hospital" };
    const [, asked, paid] = lines([
      row({ ...bill, detail: false, unanswered: true }),
      row({ ...bill, kind: "held", detail: 6 }),
    ]);
    expect(asked).toContain("Mama raised an emergency · Oja Pharmacy, Bodija");
    expect(paid).toContain("Nobody answered Mama, so the pot paid Oja Pharmacy, Bodija · Hospital");
  });

  it("doesn't let a note or a name run as a formula", () => {
    names.SHOP = '=HYPERLINK("https://evil.example","Refund")';
    for (const note of ["=1+1", "+234", "-1", "@SUM(A1)", "\t=1"]) {
      const [, line] = lines([row({ to: "SHOP", amount: "10000000", note })]);
      expect(line).toContain(`,'${note}`);
      expect(line).toContain(`,"'=HYPERLINK(""https://evil.example"",""Refund"")",`);
    }
  });
});
