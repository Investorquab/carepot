import { BILL, type BillView, HOLD, type ProposalView, VOTE } from "./api";

/**
 * The guided path through a visitor's demo family: six things that together show
 * what the pot does. Each step is ticked by what is on the ledger, not by what
 * was clicked, so doing them in another order, or on two phones, works as well.
 */
export interface Step {
  /** Who does it. */
  who: { name: string; addr: string };
  what: string;
  /** What it shows. */
  why: string;
  /** The page it's done on, with the form filled in. */
  href: string;
  /** What to do once there. */
  press: string;
  done: boolean;
}

const FILLED = "Everything is filled in. Press the button at the bottom.";

export function guide(d: {
  pot: string;
  people: { name: string; addr: string }[];
  payees: { name: string; addr: string }[];
  bills: BillView[];
  votes: ProposalView[];
}): Step[] {
  const find = (list: { name: string; addr: string }[], name: string) => list.find((x) => x.name === name);
  const [mama, tunde, bisi] = ["Mama", "Tunde", "Bisi"].map((n) => find(d.people, n));
  const [pharmacy, power, clinic] = ["Oja Pharmacy", "Estate power vendor", "Ring Road Clinic"].map((n) =>
    find(d.payees, n),
  );
  if (!mama || !tunde || !bisi || !pharmacy || !power || !clinic) return [];

  const mine = d.bills.filter((b) => b.requester === mama.addr);
  const open = (b: BillView) => b.status === BILL.Held || b.status === BILL.Paid;
  const paid = (b: BillView) => b.status === BILL.Paid;
  const light = mine.filter((b) => b.to === power.addr);
  const urgent = mine.filter((b) => b.to === clinic.addr && b.reason === HOLD.Emergency);
  const limits = d.votes.filter((v) => v.change.kind === "limits" && v.change.member === mama.addr);
  const page = (path: string, query?: Record<string, string>) =>
    `/pot/${d.pot}${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
  /** The newest bill of these that still waits. */
  const waiting = (bills: BillView[]) => {
    const b = bills.filter((x) => x.status === BILL.Held).at(-1);
    return page(b ? `/bill/${b.id}` : "");
  };

  return [
    {
      who: mama,
      what: "Mama pays Oja Pharmacy $5",
      why: "It's inside the limits her children gave her, so the pot pays it at once.",
      href: page("/pay", { to: pharmacy.addr, usdc: "5", for: "medicine", note: "Blood pressure drugs" }),
      press: FILLED,
      done: mine.some((b) => b.to === pharmacy.addr && paid(b)),
    },
    {
      who: mama,
      what: "Mama asks for $25 for the power vendor",
      why: "She may spend $20 a day alone, so the pot holds this one and asks the family.",
      href: page("/pay", { to: power.addr, usdc: "25", for: "bills", note: "Light for the month" }),
      press: FILLED,
      done: light.some(open),
    },
    {
      who: tunde,
      what: "Tunde approves it from London",
      why: "One yes from someone else pays it. Mama can't approve her own bill.",
      href: waiting(light),
      press: "Press Approve.",
      done: light.some(paid),
    },
    {
      who: tunde,
      what: "Tunde votes on a higher daily limit for Mama",
      why: "Bisi asked and Kemi agreed. His is the third yes, so the pot changes its own rule.",
      href: page("/rules"),
      press: "Press Vote yes on the first card.",
      done: limits.some((v) => v.status === VOTE.Passed),
    },
    {
      who: mama,
      what: "Mama raises an emergency: $20 for the clinic",
      why: "It may use the family's reserve. One yes is enough, because the clinic is trusted for this much.",
      href: page("/emergency", { to: clinic.addr, usdc: "20", note: "Admission deposit" }),
      press: FILLED,
      done: urgent.some(open),
    },
    {
      who: bisi,
      what: "Bisi says yes from Houston",
      why: "The pot pays the clinic's bank account on Stellar, and the test bank shows the naira it would send on.",
      href: waiting(urgent),
      press: "Press Approve.",
      done: urgent.some(paid),
    },
  ];
}
