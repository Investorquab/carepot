import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { memberColor } from "../components/Kolo";
import { Loading, Problem, Shell } from "../components/Shell";
import { api, ROLE, type YearView } from "../lib/api";
import {
  CARE_KINDS,
  careLabel,
  categoryLabel,
  hoursLabel,
  useMember,
  usePot,
  viewerCurrency,
} from "../lib/hooks";
import { show } from "../lib/money";
import { potLink, whatsappLink, yearSummary } from "../lib/share";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pct = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 1000n) / whole) / 10 : 0);

/** The family's year: who gave, where it went, the care given, and how the family decided. */
export function Year({ id, year }: { id: string; year: number }) {
  const { pot, rates } = usePot(id);
  const me = useMember(pot.data);
  const y = useQuery({ queryKey: ["year", id, year], queryFn: () => api.year(id, year) });
  if (y.isError)
    return (
      <Shell potId={id}>
        <Problem>We couldn't load this year.</Problem>
      </Shell>
    );
  if (!y.data || !pot.data)
    return (
      <Shell potId={id}>
        <Loading what={`${year}`} />
      </Shell>
    );
  return (
    <YearBody
      y={y.data}
      members={pot.data.members}
      currency={viewerCurrency(me, rates.data)}
      rates={rates.data}
    />
  );
}

function YearBody({
  y,
  members,
  currency,
  rates,
}: {
  y: YearView;
  members: { addr: string }[];
  currency: ReturnType<typeof viewerCurrency>;
  rates: Parameters<typeof show>[2];
}) {
  const parent = y.members.find((m) => m.role === ROLE.Parent)?.name ?? "Mama";
  const sibs = y.members.filter((m) => m.role === ROLE.Sibling);
  const totalIn = BigInt(y.in);
  const givenBySibs = sibs.reduce((a, m) => a + BigInt(m.given), 0n);
  const weights = sibs.reduce((a, m) => a + m.weight, 0);
  const maxGiven = sibs.reduce((a, m) => (BigInt(m.given) > a ? BigInt(m.given) : a), 1n);
  const cats = Object.entries(y.byCategory).sort((a, b) => Number(BigInt(b[1]) - BigInt(a[1])));
  const maxCat = cats.reduce((a, [, v]) => (BigInt(v) > a ? BigInt(v) : a), 1n);
  const carers = y.members.filter((m) => Number(m.care) > 0).sort((a, b) => Number(b.care) - Number(a.care));
  const careTotal = carers.reduce((a, m) => a + Number(m.care), 0);
  const maxCare = Math.max(1, ...carers.map((m) => Number(m.care)));
  const activeMonths = y.byMonth.filter((m) => BigInt(m.in) > 0n || BigInt(m.out) > 0n).length;
  const maxMonth = y.byMonth.reduce((a, m) => (BigInt(m.out) > a ? BigInt(m.out) : a), 1n);
  const since = y.firstActivity
    ? new Date(y.firstActivity).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;
  const share = yearSummary({
    year: y.year,
    potName: y.pot.name,
    parent,
    in: y.in,
    out: y.out,
    topCategory: cats[0]?.[0] ?? null,
    careMinutes: careTotal,
    givers: sibs.filter((m) => BigInt(m.given) > 0n).length,
    currency,
    rates,
    link: potLink(y.pot.id, `/year/${y.year}`),
  });

  return (
    <Shell potId={y.pot.id} potName={y.pot.name}>
      <div className="stack-lg year">
        <div className="stack">
          <p className="eyebrow">{y.pot.name} · year in review</p>
          <h1>
            {parent}'s {y.year}
          </h1>
          {since && new Date(y.firstActivity ?? 0).getUTCFullYear() === y.year && (
            <p className="muted">
              This pot started on {since}
              {activeMonths <= 1 ? ", so this year is one month long so far." : "."}
            </p>
          )}
        </div>

        <section className="stats" aria-label="The year in three numbers">
          <div className="stat">
            <span>Sent home</span>
            <b className="num">{show(y.in, currency, rates)}</b>
          </div>
          <div className="stat">
            <span>Spent on {parent}</span>
            <b className="num">{show(y.out, currency, rates)}</b>
          </div>
          <div className="stat">
            <span>Care given</span>
            <b className="num">{hoursLabel(careTotal)}</b>
          </div>
        </section>

        <div className="grid-2">
          <section className="card stack" aria-labelledby="gave-h">
            <h2 id="gave-h">Who gave</h2>
            {givenBySibs === 0n ? (
              <p className="muted">Nothing added in {y.year}.</p>
            ) : (
              <ul className="bars">
                {sibs.map((m) => (
                  <li
                    key={m.addr}
                    title={`${m.name}: ${show(m.given, currency, rates)}, ${pct(BigInt(m.given), givenBySibs)}% of what the siblings gave; agreed ${Math.round((m.weight / weights) * 100)}%`}
                  >
                    <span>
                      <b>{m.name}</b>
                    </span>
                    <span className="track" aria-hidden="true">
                      <span
                        className="fill"
                        style={{
                          display: "block",
                          width: `${pct(BigInt(m.given), maxGiven)}%`,
                          background: memberColor(members, m.addr),
                        }}
                      />
                    </span>
                    <span className="num">
                      {show(m.given, currency, rates)}
                      <span className="muted small">
                        {" "}
                        · {Math.round(pct(BigInt(m.given), givenBySibs))}% (agreed{" "}
                        {Math.round((m.weight / weights) * 100)}%)
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {BigInt(y.fromOutside) > 0n && (
              <p className="small muted">
                {show(y.fromOutside, currency, rates)} came from outside the family (
                {pct(BigInt(y.fromOutside), totalIn)}% of everything in).
              </p>
            )}
          </section>

          <section className="card stack" aria-labelledby="went-h">
            <h2 id="went-h">Where it went</h2>
            {cats.length === 0 ? (
              <p className="muted">Nothing spent in {y.year}.</p>
            ) : (
              <ul className="bars">
                {cats.map(([c, v]) => (
                  <li key={c} title={`${categoryLabel(c)}: ${show(v, currency, rates)}`}>
                    <span>{categoryLabel(c)}</span>
                    <span className="track" aria-hidden="true">
                      <span
                        className="fill"
                        style={{ display: "block", width: `${pct(BigInt(v), maxCat)}%` }}
                      />
                    </span>
                    <span className="num">{show(v, currency, rates)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="grid-2">
          <section className="card stack" aria-labelledby="care-y-h">
            <h2 id="care-y-h">Care given</h2>
            {carers.length === 0 ? (
              <p className="muted">No care logged in {y.year}.</p>
            ) : (
              <>
                <ul className="bars">
                  {carers.map((m) => (
                    <li key={m.addr} title={`${m.name}: ${hoursLabel(m.care)}`}>
                      <span>{m.name}</span>
                      <span className="track" aria-hidden="true">
                        <span
                          className="fill"
                          style={{
                            display: "block",
                            width: `${(Number(m.care) / maxCare) * 100}%`,
                            background: memberColor(members, m.addr),
                          }}
                        />
                      </span>
                      <span className="num">{hoursLabel(m.care)}</span>
                    </li>
                  ))}
                </ul>
                <p className="small muted">
                  {CARE_KINDS.filter((k) => Number(y.careByKind[k.id] ?? 0) > 0)
                    .map((k) => `${careLabel(k.id)}: ${hoursLabel(y.careByKind[k.id] ?? 0)}`)
                    .join(" · ")}
                </p>
              </>
            )}
          </section>

          <section className="card stack" aria-labelledby="decide-h">
            <h2 id="decide-h">How the family decided</h2>
            <ul className="counts">
              <li>
                <b className="num">{y.counts.payments}</b> payments
              </li>
              <li>
                <b className="num">{y.counts.held}</b> bills asked the family first
              </li>
              <li>
                <b className="num">{y.counts.approvals}</b> approvals
              </li>
              <li>
                <b className="num">{y.counts.declined}</b> said no
              </li>
              <li>
                <b className="num">{y.counts.emergencies}</b> emergencies
              </li>
              <li>
                <b className="num">{y.counts.rulesChanged}</b> rules changed by vote
              </li>
            </ul>
          </section>
        </div>

        {activeMonths >= 2 && (
          <section className="card stack" aria-labelledby="months-h">
            <h2 id="months-h">Spent each month</h2>
            <ol className="months">
              {y.byMonth.map((m, i) => (
                <li key={MONTHS[i]} title={`${MONTHS[i]}: ${show(m.out, currency, rates)} spent`}>
                  <span className="col" aria-hidden="true">
                    <span style={{ height: `${pct(BigInt(m.out), maxMonth)}%` }} />
                  </span>
                  <span className="small">{MONTHS[i]}</span>
                  <span className="visually-hidden">{show(m.out, currency, rates)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        <div className="row" style={{ flexWrap: "wrap" }}>
          <a className="btn clay" href={whatsappLink(share)} target="_blank" rel="noreferrer">
            Share our year on WhatsApp
          </a>
          <Link href={`/pot/${y.pot.id}/ledger`} className="btn secondary">
            Every payment in the ledger
          </Link>
        </div>
      </div>
    </Shell>
  );
}
