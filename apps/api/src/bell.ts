import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { copiesName, currencyFor, nameInNote, type PerUsd, showIn, whatFor } from "@carepot/core";
import { BillStatus, HoldReason, Role } from "@carepot/pot-client";
import type { BillView } from "./app.js";
import { EURC_SAC, whyOf } from "./chain.js";
import type { PotRecord } from "./db.js";
import type { Activity } from "./decode.js";
import { newPushKeys, type PushKeys, push, type Subscription } from "./webpush.js";

/**
 * Rings the family's phones when a bill or a vote needs them, and the phone of
 * whoever asked when there is an answer. It says nothing that isn't on the
 * public ledger already, and only to phones whose owner turned it on.
 */

type Member = PotRecord["members"][number];
/** The parent's screens come in three languages (see the web app's i18n.ts), and so do her notifications. */
export const LANGS = ["en", "pcm", "yo"] as const;
export type Lang = (typeof LANGS)[number];

export interface Ring {
  to: Member[];
  /** What one person's phone shows: amounts in the money they think in. */
  say(who: Member, lang: Lang): { title: string; body: string };
  /** The page it opens. */
  path: string;
  /** Rings about the same thing replace each other on the phone, so an answered request doesn't stay there. */
  about: string;
  /** Someone has to act now. */
  urgent?: boolean;
  /** Only updates what the phone already showed. */
  quiet?: boolean;
}

/** Like the web app's own translations, these still need a native speaker's review. */
const WORDS = {
  paid: ["Paid: {amount} to {payee}", "E don pay: {amount} to {payee}", "A ti san án: {amount} sí {payee}"],
  said_yes: ["{names} said yes.", "{names} don say yes.", "{names} ti gbà á."],
  nobody: [
    "Nobody answered in time, so it came from the reserve, as the family agreed.",
    "Nobody answer in time, so e come from the emergency money, as family agree.",
    "Kò sí ẹni tó dáhùn ní àkókò, nítorí náà owó pàjáwìrì ni a fi san án, bí ẹbí ṣe fọwọ́ sí i.",
  ],
  not_paid: [
    "Not paid: {amount} to {payee}",
    "E no pay: {amount} to {payee}",
    "A kò san án: {amount} sí {payee}",
  ],
  said_no: [
    "{names} said no. Call them, or ask again.",
    "{names} say no. Call am, or ask again.",
    "{names} kò gbà á. Ẹ pè é, tàbí kí ẹ tún béèrè.",
  ],
  rule: ["The family changed a rule", "Family don change one rule", "Ẹbí ti yí òfin kan padà"],
  rule_see: [
    "Open it to see what changed.",
    "Open am make you see wetin change.",
    "Ẹ ṣí i láti rí ohun tó yí padà.",
  ],
  on: [
    "This phone now rings for {name}",
    "Dis phone go dey ring for {name}",
    "Fóònù yìí yóò máa dún fún {name}",
  ],
  on_asker: [
    "It tells you when the family has answered.",
    "E go tell you when family don answer.",
    "Yóò sọ fún yín nígbà tí ẹbí bá ti dáhùn.",
  ],
} as const;
const words = (lang: Lang, key: keyof typeof WORDS, vars: Record<string, string> = {}) =>
  WORDS[key][LANGS.indexOf(lang)]?.replace(/\{(\w+)\}/g, (_, v: string) => vars[v] ?? "") ?? "";

const WHY: Partial<Record<HoldReason, string>> = {
  [HoldReason.OverDayLimit]: "It's over the limit for a day.",
  [HoldReason.OverPeriodLimit]: "It's over the limit for the month.",
  [HoldReason.ToMember]: "It pays someone in the family.",
  [HoldReason.UsesReserve]: "It would use the emergency reserve.",
};
const RULE: Record<string, string> = {
  limits: "how much someone can spend",
  weight: "how the cost is shared",
  trust: "trusting a payee",
  untrust: "no longer trusting a payee",
  payeelim: "a payee's own limit",
  emwait: "emergencies nobody answers",
  reserve: "the emergency reserve",
  approvals: "how many approvals a bill needs",
  add: "someone new in the family",
  remove: "someone leaving the family",
};
const listOf = (names: string[]) =>
  names.length < 2 ? (names[0] ?? "Someone") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** "22 January", from the pot's own clock (seconds). */
const dayOf = (secs: number) =>
  new Date(secs * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
/** The money a pot holds, by its token. */
const moneyOf = (pot: PotRecord) => (pot.token === EURC_SAC ? "EUR" : "USD");

/** Whose phones ring for one thing that happened, and what they say. Most things ring nobody. */
export function ringsFor(
  pot: PotRecord,
  a: Activity,
  bill: BillView | undefined,
  perUsd: PerUsd = {},
): Ring[] {
  const nameOf = (addr: string) => pot.members.find((m) => m.addr === addr)?.name;
  const actor = nameOf(a.actor) ?? "Someone";
  /** Who answers for the family: every sibling and carer. */
  const deciders = pot.members.filter((m) => m.role !== Role.Parent);

  if (a.kind === "proposed" || a.kind === "decided") {
    const rule = RULE[a.category ?? ""] ?? "the pot's rules";
    const page = { path: `/pot/${pot.id}/rules`, about: `vote-${a.billId}` };
    if (a.kind === "proposed")
      return [
        {
          ...page,
          to: deciders.filter((m) => m.addr !== a.actor),
          say: () => ({
            title: `${actor} asks the family to change a rule`,
            body: `It's about ${rule}. The vote is open for a week.`,
          }),
        },
      ];
    if (a.detail !== true)
      return [
        {
          ...page,
          to: deciders,
          say: () => ({ title: "The rules stay as they are", body: `The vote about ${rule} didn't pass.` }),
          quiet: true,
        },
      ];
    return [
      {
        ...page,
        to: pot.members,
        say: (who, lang) => ({
          title: words(lang, "rule"),
          body: who.role === Role.Parent ? words(lang, "rule_see") : `The vote about ${rule} passed.`,
        }),
      },
    ];
  }

  if (a.kind === "contributed") {
    // Only what came in by itself: whoever pays by hand is looking at the answer already.
    const m = a.detail === true ? pot.monthly?.find((x) => x.by === a.actor) : undefined;
    if (!m) return [];
    return [
      {
        path: `/pot/${pot.id}/add`,
        about: "monthly",
        to: pot.members.filter((x) => x.addr === a.actor),
        say: (who) => ({
          title: `${showIn(a.amount ?? 0n, moneyOf(pot), currencyFor(who.city), perUsd)} went into ${pot.name}`,
          body: m.left
            ? `Your monthly payment, ${m.left} more to go. The next is on ${dayOf(m.next)}.`
            : "That was the last of your monthly payments. Open Carepot to go on.",
        }),
        quiet: m.left > 0,
      },
    ];
  }

  // A bill that was never held is nobody else's business right now: it's on the ledger.
  if (!bill || bill.reason === HoldReason.None) return [];
  const asker = pot.members.find((m) => m.addr === bill.requester);
  if (!asker) return [];
  const trusted = pot.payees?.find((p) => p.addr === bill.to);
  const typed = nameInNote(bill.note);
  const payee = nameOf(bill.to) ?? trusted?.name ?? (typed || "someone new");
  const amount = (who: Member) => showIn(BigInt(bill.amount), moneyOf(pot), currencyFor(who.city), perUsd);
  const page = { path: `/pot/${pot.id}/bill/${bill.id}`, about: `bill-${bill.id}` };
  /** Everyone who was asked, for the moment they no longer have to do anything. */
  const asked = deciders.filter((m) => ![bill.requester, bill.to, a.actor].includes(m.addr));
  const settled = (title: (who: Member) => string, body: string): Ring => ({
    ...page,
    to: asked.filter((m) => !bill.approvals.includes(m.addr)),
    say: (who) => ({ title: title(who), body }),
    quiet: true,
  });

  if (a.kind === "held") {
    if (bill.status !== BillStatus.Held) return [];
    const urgent = bill.reason === HoldReason.Emergency;
    const stranger = !trusted && !nameOf(bill.to);
    const copied = stranger ? pot.payees?.find((p) => copiesName(typed, p.name))?.name : undefined;
    const what = whatFor(bill.note, payee);
    const needs = bill.needs ?? 1;
    const body = [
      copied && `Careful: this is not the ${copied} your family trusts.`,
      what && `“${what}”`,
      WHY[bill.reason as HoldReason],
      stranger && !copied && "The family hasn't trusted them yet.",
      needs === 1 ? "One yes pays it at once." : `It needs ${needs} people to say yes.`,
    ];
    return [
      {
        ...page,
        to: asked,
        say: (who) => ({
          title: urgent
            ? `EMERGENCY: ${asker.name} needs ${amount(who)} for ${payee}`
            : `${asker.name} needs a yes: ${amount(who)} to ${payee}`,
          body: body.filter(Boolean).join(" "),
        }),
        urgent,
      },
    ];
  }
  if (a.kind === "paid") {
    const said = listOf(bill.approvals.flatMap((x) => nameOf(x) ?? []));
    const answered = bill.approvals.length > 0;
    return [
      {
        ...page,
        to: [asker],
        say: (who, lang) => ({
          title: words(lang, "paid", { amount: amount(who), payee }),
          body: answered ? words(lang, "said_yes", { names: said }) : words(lang, "nobody"),
        }),
      },
      settled(
        (who) => `Paid: ${amount(who)} to ${payee}`,
        answered ? `${said} said yes. Nothing left to do.` : words("en", "nobody"),
      ),
    ];
  }
  if (a.kind === "declined")
    return [
      {
        ...page,
        to: [asker],
        say: (who, lang) => ({
          title: words(lang, "not_paid", { amount: amount(who), payee }),
          body: words(lang, "said_no", { names: actor }),
        }),
      },
      settled((who) => `Not paid: ${amount(who)} to ${payee}`, `${actor} said no.`),
    ];
  if (a.kind === "cancelled")
    return [settled((who) => `Not needed any more: ${amount(who)} to ${payee}`, `${actor} cancelled it.`)];
  return [];
}

/** Older news than this rings nobody (after a server was off, or for a pot just added). */
const FRESH_MS = 15 * 60_000;
/** The most phones one person has in one pot; a new one replaces the one seen longest ago. */
const PER_PERSON = 6;
/** How long a phone keeps ringing after its owner last opened the app. */
const KEEP_MS = 90 * 86_400_000;
const KEEP_DEMO_MS = 86_400_000;

interface Phone {
  endpoint: string;
  pot: string;
  addr: string;
  p256dh: string;
  auth: string;
  lang: Lang;
  demo: number;
  at: number;
}

export class Bell {
  readonly keys: PushKeys;
  private now: () => number;

  constructor(
    private db: DatabaseSync,
    private d: {
      /** The app's address: push services may use it to reach whoever runs this. */
      site: string;
      /** A pot's bills, read from the network now. */
      bills(pot: string): Promise<BillView[]>;
      perUsd(): Promise<PerUsd>;
      now?: () => number;
      /** Between two looks for a bill that one network node knows about and another doesn't yet. */
      waitMs?: number;
    },
  ) {
    this.now = d.now ?? Date.now;
    db.exec(`CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public TEXT, private TEXT);
    CREATE TABLE IF NOT EXISTS phones (
      endpoint TEXT NOT NULL, pot TEXT NOT NULL, addr TEXT NOT NULL,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, lang TEXT NOT NULL,
      demo INTEGER NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (endpoint, pot, addr)
    )`);
    const kept = db.prepare("SELECT public, private FROM push_keys").get() as PushKeys | undefined;
    this.keys = kept ?? newPushKeys();
    if (!kept)
      db.prepare("INSERT INTO push_keys (id, public, private) VALUES (1, ?, ?)").run(
        this.keys.public,
        this.keys.private,
      );
  }

  /** Is this phone on for this member already? */
  knows(pot: string, addr: string, phone: Subscription): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM phones WHERE endpoint = ? AND pot = ? AND addr = ? AND p256dh = ? AND auth = ?")
      .get(phone.endpoint, pot, addr, phone.keys.p256dh, phone.keys.auth);
  }

  /**
   * Turns one phone on for one member, and rings it once so they see that it
   * works. A phone that is on already is only noted as seen.
   */
  async turnOn(pot: PotRecord, who: Member, phone: Subscription, o: { lang?: Lang; demo?: boolean } = {}) {
    const lang = o.lang ?? "en";
    const known = this.knows(pot.id, who.addr, phone);
    this.db
      .prepare(
        `INSERT INTO phones (endpoint, pot, addr, p256dh, auth, lang, demo, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint, pot, addr) DO UPDATE SET
           p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, at = excluded.at`,
      )
      .run(
        phone.endpoint,
        pot.id,
        who.addr,
        phone.keys.p256dh,
        phone.keys.auth,
        lang,
        o.demo ? 1 : 0,
        this.now(),
      );
    this.db
      .prepare(
        `DELETE FROM phones WHERE pot = ?1 AND addr = ?2 AND endpoint NOT IN
           (SELECT endpoint FROM phones WHERE pot = ?1 AND addr = ?2 ORDER BY at DESC, rowid DESC LIMIT ${PER_PERSON})`,
      )
      .run(pot.id, who.addr);
    if (known) return;
    await this.ring(
      pot.id,
      {
        to: [who],
        say: (m, l) => ({
          title: words(l, "on", { name: m.name }),
          body:
            m.role === Role.Parent
              ? words(l, "on_asker")
              : `It rings when someone in ${pot.name} needs your yes, even with the app closed.`,
        }),
        path: `/pot/${pot.id}`,
        about: "on",
      },
      phone.endpoint,
    );
  }

  turnOff(pot: string, addr: string, endpoint: string): void {
    this.db
      .prepare("DELETE FROM phones WHERE pot = ? AND addr = ? AND endpoint = ?")
      .run(pot, addr, endpoint);
  }

  private phones(pot: string): Phone[] {
    const rows = this.db.prepare("SELECT * FROM phones WHERE pot = ?").all(pot) as unknown as Phone[];
    return rows.filter((p) => this.now() - p.at < (p.demo ? KEEP_DEMO_MS : KEEP_MS));
  }

  /** Who in this pot has a phone that rings. */
  on(pot: string): string[] {
    return [...new Set(this.phones(pot).map((p) => p.addr))];
  }

  /** A monthly payment couldn't go in: its giver's account has only `has`, or (null) the permission is gone. */
  async missed(pot: PotRecord, m: { by: string; amount: string }, has: bigint | null): Promise<void> {
    if (!this.on(pot.id).includes(m.by)) return;
    const perUsd = await this.d.perUsd().catch(() => ({}));
    const show = (who: Member, units: bigint) => showIn(units, moneyOf(pot), currencyFor(who.city), perUsd);
    await this.ring(pot.id, {
      path: `/pot/${pot.id}/add`,
      about: "monthly",
      to: pot.members.filter((x) => x.addr === m.by),
      say: (who) => ({
        title: `Your monthly ${show(who, BigInt(m.amount))} couldn't go in`,
        body:
          has === null
            ? "The pot no longer has your permission to take it. Open Carepot to set it up again."
            : `Your Carepot account holds ${show(who, has)}. Once it has enough, the payment goes in by itself.`,
      }),
    });
  }

  /** Something new happened in a pot. */
  async heard(pot: PotRecord, news: Activity[]): Promise<void> {
    const recent = news.filter((a) => this.now() - Date.parse(a.at) < FRESH_MS);
    if (!recent.length || !this.on(pot.id).length) return;
    const wanted = recent.filter((a) => ["held", "paid", "declined", "cancelled"].includes(a.kind));
    let bills: BillView[] = [];
    const billOf = (a: Activity) => bills.find((b) => b.id === String(a.billId));
    for (let i = 0; i < 4 && !wanted.every(billOf); i++) {
      if (i) await new Promise((r) => setTimeout(r, this.d.waitMs ?? 1500));
      bills = await this.d.bills(pot.id);
    }
    const perUsd = await this.d.perUsd().catch(() => ({}));
    for (const a of recent)
      for (const ring of ringsFor(pot, a, billOf(a), perUsd)) await this.ring(pot.id, ring);
  }

  private async ring(pot: string, r: Ring, only?: string): Promise<void> {
    await Promise.all(
      this.phones(pot).map(async (p) => {
        const who = r.to.find((m) => m.addr === p.addr);
        if (!who || (only && p.endpoint !== only)) return;
        const about = createHash("sha256").update(`${pot} ${r.about} ${p.addr}`).digest("base64url");
        const topic = about.slice(0, 32);
        try {
          const done = await push(
            { endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } },
            {
              ...r.say(who, p.lang),
              // In a demo family one browser can be several people: the link says who was meant.
              path: p.demo ? `${r.path}?as=${p.addr}` : r.path,
              about: topic,
              urgent: !!r.urgent,
              quiet: !!r.quiet,
            },
            { keys: this.keys, contact: this.d.site, now: this.now },
            { urgent: r.urgent, topic },
          );
          if (done === "gone") this.db.prepare("DELETE FROM phones WHERE endpoint = ?").run(p.endpoint);
        } catch (e) {
          console.error("[bell]", whyOf(e));
        }
      }),
    );
  }
}
