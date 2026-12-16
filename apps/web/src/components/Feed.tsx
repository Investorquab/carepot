import type { Currency } from "@carepot/core";
import { Link } from "wouter";
import type { LedgerRow, PotView, Rates } from "../lib/api";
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
  6: "emergency",
};

export function describe(r: LedgerRow, name: (a: string) => string) {
  switch (r.kind) {
    case "deposit": {
      const who = r.member ? name(r.member) : "Someone outside the family";
      const how = r.via === "w" ? "to their deposit address" : r.via === "app" ? "in the app" : "to the pot";
      return { who, text: `${who} added money ${how}` };
    }
    case "paid":
      return {
        who: name(r.actor),
        text: `${name(r.actor)} paid ${name(r.to ?? "")} · ${categoryLabel(r.category)}${r.detail === true ? " · approved" : ""}`,
      };
    case "held":
      return {
        who: name(r.actor),
        text: `${name(r.actor)} asked the family · ${HOLD_WHY[Number(r.detail)] ?? "held"}`,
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
          ? `The family agreed: ${changeKindLabel(r.category)} changed`
          : `The family said no to ${changeKindLabel(r.category)}`,
      };
  }
}

export function Feed({
  rows,
  pot,
  name,
  currency,
  rates,
  receiptOf,
}: {
  /** The bill page of a paid bill that has a receipt photo, if any. */
  receiptOf?: (billId: number | null) => string | null;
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
        const d = describe(r, name);
        const who = r.kind === "deposit" ? r.member : r.actor || null;
        return (
          <li key={r.eventId}>
            <span className="dot" style={{ background: color(who) }} aria-hidden="true">
              {d.who.slice(0, 1)}
            </span>
            <span className="what">
              {d.text}
              <a className="when" href={txLink(r.tx)} target="_blank" rel="noreferrer">
                {ago(r.at)} · see on Stellar
              </a>
              {r.kind === "paid" && receiptOf?.(r.billId) && (
                <Link className="when" href={receiptOf(r.billId) ?? ""}>
                  receipt
                </Link>
              )}
            </span>
            {r.amount && r.kind !== "care" && (
              <span className={`amt num ${r.kind === "deposit" ? "in" : r.kind === "held" ? "held" : ""}`}>
                {r.kind === "deposit" ? "+" : r.kind === "paid" ? "−" : ""}
                {show(r.amount, currency, rates)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
