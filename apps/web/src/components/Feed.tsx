import type { Currency } from "@carepot/core";
import { Link } from "wouter";
import type { BillView, LedgerRow, PotView, Rates } from "../lib/api";
import { txLink } from "../lib/config";
import { ago, careLabel, categoryLabel, changeKindLabel, minutesLabel } from "../lib/hooks";
import { show } from "../lib/money";
import { memberColor } from "./Kolo";

const HOLD_WHY: Record<number, string> = {
  1: "over the daily limit",
  2: "over the monthly limit",
  3: "paying a family member",
  4: "a new payee",
  5: "it would use the reserve",
};
const EMERGENCY = 6;

export function describe(r: LedgerRow, name: (a: string) => string) {
  switch (r.kind) {
    case "deposit": {
      const who = r.member ? name(r.member) : "Someone outside the family";
      if (r.via === "monthly") return { who, text: `${who}'s monthly payment went in` };
      const how = r.via === "w" ? "to their deposit address" : r.via === "app" ? "in the app" : "to the pot";
      return { who, text: `${who} added money ${how}` };
    }
    case "monthly":
      return {
        who: name(r.actor),
        text: r.detail
          ? `${name(r.actor)} set up a monthly payment, for ${r.detail} ${r.detail === 1 ? "month" : "months"}`
          : `${name(r.actor)} stopped the monthly payment`,
      };
    case "paid":
      return {
        who: name(r.actor),
        text: r.unanswered
          ? `Nobody answered ${name(r.actor)}, so the pot paid ${name(r.to ?? "")} · ${categoryLabel(r.category)}`
          : `${name(r.actor)} paid ${name(r.to ?? "")} · ${categoryLabel(r.category)}${r.detail === true ? " · approved" : ""}`,
      };
    case "held":
      return {
        who: name(r.actor),
        text:
          Number(r.detail) === EMERGENCY
            ? `${name(r.actor)} raised an emergency · ${name(r.to ?? "")}`
            : `${name(r.actor)} asked to pay ${name(r.to ?? "")} · ${HOLD_WHY[Number(r.detail)] ?? "held"}`,
      };
    case "approved":
      return { who: name(r.actor), text: `${name(r.actor)} approved bill ${r.billId}` };
    case "declined":
      return { who: name(r.actor), text: `${name(r.actor)} declined bill ${r.billId}` };
    case "cancelled":
      return { who: name(r.actor), text: `${name(r.actor)} cancelled bill ${r.billId}` };
    case "care":
      return {
        who: name(r.actor),
        text: `${name(r.actor)} gave care · ${careLabel(r.category)}, ${minutesLabel(r.amount ?? 0)}${r.note ? ` · “${r.note}”` : ""}`,
      };
    case "proposed":
      return {
        who: name(r.actor),
        text: `${name(r.actor)} asked the family to vote on ${changeKindLabel(r.category)}`,
      };
    case "voted":
      return {
        who: name(r.actor),
        text: `${name(r.actor)} voted ${r.detail ? "yes" : "no"} on change ${r.billId}`,
      };
    case "helper":
      return {
        who: name(r.actor),
        text: r.detail
          ? `${name(r.actor)} became a helper for lost phones`
          : `${name(r.actor)} stopped being a helper for lost phones`,
      };
    case "decided":
      return {
        who: "Family",
        text: r.detail
          ? `The family voted yes on ${changeKindLabel(r.category)}`
          : `The family voted no on ${changeKindLabel(r.category)}`,
      };
  }
}

/** The money a row is about: "+£30" in, "−£5" out, "£20" when it was only asked for or set up. */
export function signed(r: LedgerRow, currency: Currency, rates: Rates | undefined): string {
  // A row of care keeps its minutes there, and a monthly payment that was stopped is over.
  if (!r.amount || r.kind === "care" || (r.kind === "monthly" && !r.detail)) return "";
  return `${r.kind === "deposit" ? "+" : r.kind === "paid" ? "−" : ""}${show(r.amount, currency, rates)}`;
}

/**
 * What a row says, with a way to the page of its bill, where the note and the
 * receipt are. Without `bills` there are no links: that page itself needs none.
 */
export function Said({
  row,
  name,
  pot,
  bills,
}: {
  row: LedgerRow;
  name: (a: string) => string;
  pot: string;
  bills?: BillView[];
}) {
  const { text } = describe(row, name);
  const [before, after] = text.split(` bill ${row.billId}`);
  if (!bills || after === undefined) return text;
  return (
    <>
      {before} <Link href={`/pot/${pot}/bill/${row.billId}`}>bill {row.billId}</Link>
      {after}
    </>
  );
}

/** The same way for rows that say who was paid instead of the bill's number. */
export function BillLink({ row, pot, bills }: { row: LedgerRow; pot: string; bills: BillView[] }) {
  if (row.billId === null || (row.kind !== "paid" && row.kind !== "held")) return null;
  const receipt = row.kind === "paid" && bills.some((b) => b.id === String(row.billId) && b.receipt);
  return (
    <Link className="when" href={`/pot/${pot}/bill/${row.billId}`}>
      bill {row.billId}
      {receipt && ", with its receipt"}
    </Link>
  );
}

export function Feed({
  rows,
  pot,
  name,
  currency,
  rates,
  bills,
}: {
  /** Gives every bill's rows a link to its page. The bill's own page leaves this out. */
  bills?: BillView[];
  rows: LedgerRow[];
  pot: PotView;
  name: (a: string) => string;
  currency: Currency;
  rates: Rates | undefined;
}) {
  if (!rows.length)
    return (
      <p className="muted">
        Nothing yet. When someone adds money or pays a bill, it shows here for everyone.
      </p>
    );
  const color = (addr: string | null) => {
    return pot.members.some((m) => m.addr === addr) ? memberColor(pot.members, addr) : "#5D6275";
  };
  return (
    <ul className="feed">
      {rows.map((r) => {
        const { who: initial } = describe(r, name);
        const who = r.kind === "deposit" ? r.member : r.actor || null;
        const amount = signed(r, currency, rates);
        return (
          <li key={r.eventId} className="feed-row">
            <span className="dot" style={{ background: color(who) }} aria-hidden="true">
              {initial.slice(0, 1)}
            </span>
            <span className={amount ? "said" : "said wide"}>
              <Said row={r} name={name} pot={pot.id} bills={bills} />
            </span>
            {amount && (
              <span className={`amt num ${r.kind === "deposit" ? "in" : r.kind === "held" ? "held" : ""}`}>
                {amount}
              </span>
            )}
            <span className="meta">
              <a className="when" href={txLink(r.tx)} target="_blank" rel="noreferrer">
                {ago(r.at)} · see on Stellar
              </a>
              {bills && <BillLink row={r} pot={pot.id} bills={bills} />}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
