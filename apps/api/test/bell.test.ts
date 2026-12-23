import { BillStatus, HoldReason } from "@carepot/pot-client";
import { afterEach, describe, expect, it } from "vitest";
import type { BillView } from "../src/app.js";
import { Bell, ringsFor } from "../src/bell.js";
import { type PotRecord, Store } from "../src/db.js";
import type { Activity } from "../src/decode.js";
import { potInfo } from "./helpers.js";
import { pushService } from "./push-service.js";

const NOW = Date.parse("2026-12-15T14:18:00Z");
const addr = (name: string) => `G_${name.toUpperCase()}`;
const person = (name: string, city: string, role: number) => ({
  ...(potInfo.members[0] as PotRecord["members"][number]),
  addr: addr(name),
  name,
  city,
  role,
});
const pot: PotRecord = {
  ...potInfo,
  id: "CPOT",
  members: [
    person("Tunde", "London", 0),
    person("Bisi", "Houston", 0),
    person("Dayo", "Ibadan", 2),
    person("Mama", "Ibadan", 1),
  ],
  payees: [{ addr: "M_CLINIC", name: "Ring Road Clinic", limit: "0" }],
};
const bill = (over: Partial<BillView> = {}): BillView => ({
  id: "7",
  requester: addr("Mama"),
  to: "M_POWER",
  amount: "250000000",
  category: "bills",
  note: "Estate power vendor, light for the month",
  receipt: null,
  status: BillStatus.Held,
  reason: HoldReason.OverDayLimit,
  approvals: [],
  needs: 1,
  createdAt: 0,
  settledAt: 0,
  ...over,
});
const event = (kind: Activity["kind"], actor: string, over: Partial<Activity> = {}): Activity => ({
  eventId: `${kind}-${actor}`,
  pot: "CPOT",
  ledger: 1,
  at: new Date(NOW).toISOString(),
  tx: "ab",
  kind,
  actor: actor && addr(actor),
  muxId: null,
  to: null,
  amount: null,
  billId: 7n,
  category: null,
  detail: null,
  note: null,
  ...over,
});
const perUsd = { GBP: 0.75, NGN: 1400 };
/** Who is rung, and what each phone says. */
const said = (a: Activity, b?: BillView, lang: "en" | "yo" = "en") =>
  ringsFor(pot, a, b, perUsd).flatMap((r) =>
    r.to.map((m) => {
      const { title, body } = r.say(m, lang);
      return `${m.name}${r.urgent ? "!" : ""}${r.quiet ? " (quiet)" : ""}: ${title} | ${body}`;
    }),
  );

describe("whose phone rings", () => {
  it("rings everyone who can say yes when a bill waits, in their own money", () => {
    expect(said(event("held", "Mama"), bill())).toEqual([
      "Tunde: Mama needs a yes: £18.75 to Estate power vendor | “light for the month” It's over the limit for a day. The family hasn't trusted them yet. One yes pays it at once.",
      "Bisi: Mama needs a yes: $25.00 to Estate power vendor | “light for the month” It's over the limit for a day. The family hasn't trusted them yet. One yes pays it at once.",
      "Dayo: Mama needs a yes: ₦35,000 to Estate power vendor | “light for the month” It's over the limit for a day. The family hasn't trusted them yet. One yes pays it at once.",
    ]);
  });

  it("marks an emergency, with what happened in full", () => {
    const b = bill({ reason: HoldReason.Emergency, to: "M_CLINIC", note: "Fell at home, needs an X-ray" });
    expect(said(event("held", "Mama"), b)[1]).toBe(
      "Bisi!: EMERGENCY: Mama needs $25.00 for Ring Road Clinic | “Fell at home, needs an X-ray” One yes pays it at once.",
    );
  });

  it("says when a stranger's account carries a trusted name", () => {
    const b = bill({
      reason: HoldReason.Emergency,
      to: "M_THIEF",
      note: "Ring Road Clinic, deposit",
      needs: 2,
    });
    expect(said(event("held", "Mama"), b)[1]).toBe(
      "Bisi!: EMERGENCY: Mama needs $25.00 for Ring Road Clinic | Careful: this is not the Ring Road Clinic your family trusts. “deposit” It needs 2 people to say yes.",
    );
  });

  it("leaves out whoever asked and whoever the bill pays: they can't answer", () => {
    const b = bill({ requester: addr("Dayo"), to: addr("Tunde"), reason: HoldReason.ToMember, note: "" });
    expect(said(event("held", "Dayo"), b).map((s) => s.split(":")[0])).toEqual(["Bisi"]);
  });

  it("tells whoever asked about the answer, and clears it from the other phones", () => {
    const paid = bill({ status: BillStatus.Paid, approvals: [addr("Tunde")] });
    expect(said(event("paid", "Mama"), paid)).toEqual([
      "Mama: Paid: ₦35,000 to Estate power vendor | Tunde said yes.",
      "Bisi (quiet): Paid: $25.00 to Estate power vendor | Tunde said yes. Nothing left to do.",
      "Dayo (quiet): Paid: ₦35,000 to Estate power vendor | Tunde said yes. Nothing left to do.",
    ]);
    const no = bill({ status: BillStatus.Declined });
    expect(said(event("declined", "Bisi"), no)).toEqual([
      "Mama: Not paid: ₦35,000 to Estate power vendor | Bisi said no. Call them, or ask again.",
      "Tunde (quiet): Not paid: £18.75 to Estate power vendor | Bisi said no.",
      "Dayo (quiet): Not paid: ₦35,000 to Estate power vendor | Bisi said no.",
    ]);
    const cancelled = bill({ status: BillStatus.Cancelled });
    expect(said(event("cancelled", "Mama"), cancelled).map((s) => s.split(" | ")[1])).toEqual(
      Array(3).fill("Mama cancelled it."),
    );
  });

  it("says when an emergency paid itself because nobody answered", () => {
    const b = bill({ reason: HoldReason.Emergency, to: "M_CLINIC", status: BillStatus.Paid, note: "drip" });
    expect(said(event("paid", "Mama"), b)[0]).toBe(
      "Mama: Paid: ₦35,000 to Ring Road Clinic | Nobody answered in time, so it came from the reserve, as the family agreed.",
    );
  });

  it("speaks the parent's language", () => {
    const b = bill({ status: BillStatus.Paid, approvals: [addr("Tunde"), addr("Bisi")] });
    expect(said(event("paid", "Mama"), b, "yo")[0]).toBe(
      "Mama: A ti san án: ₦35,000 sí Estate power vendor | Tunde and Bisi ti gbà á.",
    );
  });

  it("asks for votes, and says how they end", () => {
    const vote = { category: "limits", billId: 2n };
    expect(said(event("proposed", "Bisi", vote))).toEqual(
      ["Tunde", "Dayo"].map(
        (n) =>
          `${n}: Bisi asks the family to change a rule | It's about how much someone can spend. The vote is open for a week.`,
      ),
    );
    expect(said(event("decided", "", { ...vote, detail: true }))).toHaveLength(4);
    expect(said(event("decided", "", { ...vote, detail: false }))).toHaveLength(3);
  });

  it("tells a giver that their monthly payment went in, and when it was the last", () => {
    const next = Date.parse("2027-01-14T14:18:00Z") / 1000;
    const giving = (left: number): PotRecord => ({
      ...pot,
      monthly: [{ by: addr("Tunde"), amount: "500000000", left, next }],
    });
    const rung = (p: PotRecord, detail: boolean) =>
      ringsFor(p, event("contributed", "Tunde", { amount: 500_000_000n, detail }), undefined, perUsd);
    const [one] = rung(giving(5), true);
    const tunde = one?.to[0];
    if (!one || !tunde) throw new Error("nobody was rung");
    expect([one.to.map((m) => m.name), one.path, one.quiet]).toEqual([["Tunde"], "/pot/CPOT/add", true]);
    expect(one.say(tunde, "en")).toEqual({
      title: `£37.50 went into ${pot.name}`,
      body: "Your monthly payment, 5 more to go. The next is on 14 January.",
    });
    const [last] = rung(giving(0), true);
    expect(last?.quiet).toBe(false);
    expect(last?.say(tunde, "en").body).toBe(
      "That was the last of your monthly payments. Open Carepot to go on.",
    );
    // Whoever pays by hand is looking at the answer already.
    expect(rung(giving(5), false)).toEqual([]);
  });

  it("stays silent about everything else", () => {
    const direct = bill({ status: BillStatus.Paid, reason: HoldReason.None });
    expect(said(event("paid", "Mama"), direct)).toEqual([]);
    // Asked and answered before anyone could be rung.
    expect(said(event("held", "Mama"), bill({ status: BillStatus.Paid }))).toEqual([]);
    for (const kind of ["deposit", "care", "approved", "voted", "helper", "monthly"] as const)
      expect(said(event(kind, "Tunde"), bill())).toEqual([]);
  });
});

describe("ringing", () => {
  const open: { close(): void }[] = [];
  afterEach(() => {
    for (const o of open.splice(0)) o.close();
  });
  const who = (name: string) => pot.members.find((m) => m.name === name) as PotRecord["members"][number];
  async function setup(bills: () => BillView[] = () => [bill()]) {
    const service = await pushService();
    open.push(service);
    const store = new Store();
    let t = NOW;
    const make = () =>
      new Bell(store.db, {
        site: "https://carepot.example",
        bills: async () => bills(),
        perUsd: async () => perUsd,
        now: () => t,
        waitMs: 1,
      });
    return { service, bell: make(), make, pass: (ms: number) => (t += ms) };
  }

  it("rings once to show that it works, then when the phone's owner is needed", async () => {
    const { service, bell } = await setup();
    await bell.turnOn(pot, who("Tunde"), service.phone("tunde"));
    expect(service.got.at(-1)?.message).toMatchObject({
      title: "This phone now rings for Tunde",
      path: "/pot/CPOT",
    });
    await bell.heard(pot, [event("held", "Mama")]);
    expect(service.got).toHaveLength(2);
    expect(service.got[1]?.message).toMatchObject({
      title: "Mama needs a yes: £18.75 to Estate power vendor",
      path: "/pot/CPOT/bill/7",
      urgent: false,
      quiet: false,
    });
    expect(service.got[1]?.headers).toMatchObject({ "content-encoding": "aes128gcm", urgency: "normal" });
    expect(service.got[1]?.headers.authorization).toContain(`k=${bell.keys.public}`);
    // The answer carries the same mark as the question, so it takes its place on the phone.
    await bell.heard(pot, [event("cancelled", "Mama")]);
    expect(service.got[2]?.message.about).toBe(service.got[1]?.message.about);
    expect(service.got[2]?.headers.topic).toBe(service.got[1]?.headers.topic);
    expect(service.got[2]?.message.quiet).toBe(true);
  });

  it("opens a demo family as the person it rang for", async () => {
    const { service, bell } = await setup();
    const one = service.phone("one");
    await bell.turnOn(pot, who("Tunde"), one, { demo: true });
    await bell.turnOn(pot, who("Bisi"), one, { demo: true });
    service.got.length = 0;
    await bell.heard(pot, [event("held", "Mama")]);
    expect(service.got.map((g) => g.message.path).sort()).toEqual([
      "/pot/CPOT/bill/7?as=G_BISI",
      "/pot/CPOT/bill/7?as=G_TUNDE",
    ]);
    expect(new Set(service.got.map((g) => g.message.about)).size).toBe(2);
  });

  it("tells only the giver when a monthly payment couldn't go in", async () => {
    const { service, bell } = await setup();
    const m = { by: addr("Tunde"), amount: "500000000" };
    await bell.turnOn(pot, who("Bisi"), service.phone("bisi"));
    await bell.missed(pot, m, 160_000_000n);
    expect(service.got).toHaveLength(1);
    await bell.turnOn(pot, who("Tunde"), service.phone("tunde"));
    await bell.missed(pot, m, 160_000_000n);
    expect(service.got.slice(2).map((g) => [g.to, g.message])).toEqual([
      [
        "tunde",
        expect.objectContaining({
          title: "Your monthly £37.50 couldn't go in",
          body: "Your Carepot account holds £12.00. Once it has enough, the payment goes in by itself.",
          path: "/pot/CPOT/add",
        }),
      ],
    ]);
    await bell.missed(pot, m, null);
    expect(service.got.at(-1)?.message.body).toContain("no longer has your permission");
  });

  it("waits for a bill that this network node doesn't have yet", async () => {
    let asked = 0;
    const { service, bell } = await setup(() => (++asked < 3 ? [] : [bill()]));
    await bell.turnOn(pot, who("Tunde"), service.phone("tunde"));
    await bell.heard(pot, [event("held", "Mama")]);
    expect(asked).toBe(3);
    expect(service.got).toHaveLength(2);
  });

  it("rings nobody about old news, and asks the network nothing when no phone is on", async () => {
    let asked = 0;
    const { service, bell } = await setup(() => {
      asked++;
      return [bill()];
    });
    await bell.heard(pot, [event("held", "Mama")]);
    expect(asked).toBe(0);
    await bell.turnOn(pot, who("Tunde"), service.phone("tunde"));
    await bell.heard(pot, [event("held", "Mama", { at: new Date(NOW - 3_600_000).toISOString() })]);
    expect(service.got).toHaveLength(1);
  });

  it("forgets phones that were turned off, that are gone, and those not seen for long", async () => {
    const { service, bell, pass } = await setup();
    const [a, b, c] = [service.phone("a"), service.phone("b"), service.phone("c")];
    await bell.turnOn(pot, who("Tunde"), a);
    await bell.turnOn(pot, who("Bisi"), b);
    await bell.turnOn(pot, who("Dayo"), c, { demo: true });
    expect(bell.on("CPOT")).toEqual([addr("Tunde"), addr("Bisi"), addr("Dayo")]);
    bell.turnOff("CPOT", addr("Tunde"), a.endpoint);
    service.gone.add("b");
    await bell.heard(pot, [event("held", "Mama")]);
    expect(bell.on("CPOT")).toEqual([addr("Dayo")]);
    pass(2 * 86_400_000);
    expect(bell.on("CPOT")).toEqual([]);
  });

  it("keeps a person's newest phones, and rings a phone that is on already only when needed", async () => {
    const { service, bell, pass } = await setup();
    const phones = Array.from({ length: 7 }, (_, i) => service.phone(`p${i}`));
    for (const p of phones) {
      await bell.turnOn(pot, who("Tunde"), p);
      pass(1000);
    }
    await bell.turnOn(pot, who("Tunde"), phones[6] as (typeof phones)[number]);
    expect(service.got).toHaveLength(7);
    service.got.length = 0;
    await bell.heard(pot, [event("held", "Mama")]);
    expect(service.got.map((g) => g.to).sort()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
  });

  it("keeps its key, so phones still ring after a restart", async () => {
    const { bell, make } = await setup();
    expect(make().keys).toEqual(bell.keys);
  });
});
