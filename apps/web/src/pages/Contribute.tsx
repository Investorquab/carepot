import { CURRENCY, MONTHS, monthShare, permissionUntil, toUnits } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { AddressBox } from "../components/AddressBox";
import { BankPayIn } from "../components/BankPayIn";
import { Monthly } from "../components/Monthly";
import { Problem, Shell, Waiting } from "../components/Shell";
import { StellarAnchor } from "../components/StellarAnchor";
import { ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { minutesLabel, monthlyOf, onDay, useMember, usePot, useRefresh } from "../lib/hooks";
import {
  displayAmount,
  potCode,
  potCurrency,
  rateSource,
  show,
  toPotUnits,
  usableCurrency,
} from "../lib/money";
import { useSession } from "../lib/session";
import { latestLedger, send, tokenBalance } from "../lib/wallet";

export function Contribute({ id }: { id: string }) {
  const { pot, rates } = usePot(id);
  const me = useMember(pot.data);
  const { demoAs } = useSession();
  const refresh = useRefresh(id);
  const [amount, setAmount] = useState("");
  const [everyMonth, setEveryMonth] = useState(false);
  const [added, setAdded] = useState(0);
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setAmount("");
    setEveryMonth(false);
    setAdded((n) => n + 1);
  });
  const wallet = useQuery({
    queryKey: ["walletBalance", pot.data?.token, me?.addr],
    queryFn: () => tokenBalance(pot.data?.token ?? "", me?.addr ?? ""),
    enabled: !!pot.data && !!me,
    refetchInterval: 10_000,
  });

  if (!pot.data) return <Waiting id={id} on={pot} />;
  const p = pot.data;
  if (!me || me.role !== ROLE.Sibling)
    return (
      <Shell potId={id} potName={p.name}>
        <Problem>Only the siblings who share the cost add money here. Sign in as one of them.</Problem>
      </Shell>
    );

  const r = rates.data;
  const currency = usableCurrency(me.city, r);
  const units =
    currency === potCurrency() ? safe(amount) : toPotUnits(Number(amount.replace(/,/g, "")), currency, r);
  const have = wallet.data ?? null;
  const running = monthlyOf(p, me.addr);
  // Whoever has given for this month already, even in a payment since stopped, starts with the next.
  const from = p.monthly?.find((m) => m.by === me.addr)?.next ?? 0;
  const later = everyMonth && from * 1000 > Date.now();
  const month = minutesLabel(Math.max(1, Math.round(p.config.periodSecs / 60)));
  const tooMuch = !later && have !== null && units > have;
  const share = p.shares.find((s) => s.addr === me.addr);
  const behind = share && BigInt(share.diff) < 0n ? -BigInt(share.diff) : 0n;
  const parent = p.members.find((m) => m.role === ROLE.Parent);
  const mine = monthShare(p.members, me.addr);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (units <= 0n || tooMuch) return;
    if (everyMonth) give();
    else add(units);
  };
  const add = (much: bigint) =>
    run("Adding to the pot", async () => {
      const res = await send((c) => c.contribute({ from: me.addr, amount: much }), id, {
        method: "contribute",
        amount: unitsToDecimal(much),
      });
      return {
        title: "Added",
        detail: `${show(much, currency, r)} is in the pot for ${parent?.name ?? "the family"}.`,
        hash: res.hash,
      };
    });
  const give = () =>
    run("Setting up your monthly payment", async () => {
      const res = await send(
        async (c) =>
          c.give_monthly({
            by: me.addr,
            amount: units,
            months: MONTHS,
            until_ledger: permissionUntil(await latestLedger()),
          }),
        id,
        { method: "give_monthly", amount: unitsToDecimal(units) },
      );
      const shown = show(units, currency, r);
      return {
        title: "Every month from now on",
        detail: later
          ? `${shown} goes in by itself, starting ${onDay(from)}.`
          : `${shown} is in the pot now, and goes in again every ${month}.`,
        hash: res.hash,
      };
    });
  const stop = () =>
    run("Stopping your monthly payment", async () => {
      const res = await send((c) => c.stop_monthly({ by: me.addr }), id, { method: "stop_monthly" });
      return {
        title: "Stopped",
        detail: "Nothing more goes in by itself, and the pot can't take anything from your account.",
        hash: res.hash,
      };
    });

  return (
    <Shell potId={id} potName={p.name}>
      <div className="narrow stack-lg">
        <div className="stack">
          <h1>Add money</h1>
          {behind > 0n && (
            <p className="muted">
              You're <b className="num">{show(behind, currency, r)}</b> behind your agreed share overall.
            </p>
          )}
        </div>
        {running && (
          <Monthly monthly={running} have={have} currency={currency} rates={r} busy={busy} onStop={stop} />
        )}
        <form className="stack" onSubmit={submit}>
          <label className="field">
            <span>You send</span>
            <div className="amount-input">
              <b>{CURRENCY[currency].symbol}</b>
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
              />
            </div>
          </label>
          {mine > 0n && (
            <button
              type="button"
              className="chip num"
              onClick={() => setAmount(displayAmount(unitsToDecimal(mine), currency, r))}
            >
              Your share of a month: {show(mine, currency, r)}
            </button>
          )}
          {p.monthly && (
            <fieldset className="chips">
              <legend style={{ marginBottom: 8 }}>
                <b>How often</b>
              </legend>
              {[false, true].map((v) => (
                <button
                  type="button"
                  key={String(v)}
                  className="chip"
                  aria-pressed={everyMonth === v}
                  onClick={() => setEveryMonth(v)}
                >
                  {v ? "Every month" : "Once"}
                </button>
              ))}
            </fieldset>
          )}
          <p className="num" aria-live="polite">
            {units > 0n ? (
              <>
                The pot gets{" "}
                <b>
                  {show(units, potCurrency(), r)} {potCode()}
                </b>
                {r?.NGN && <span className="muted"> · about {show(units, "NGN", r)}</span>}
              </>
            ) : (
              <span className="muted">
                Amounts go into the pot as {potCode()}, a digital {potCode() === "EURC" ? "euro" : "dollar"}.
              </span>
            )}
          </p>
          <p className="small muted num">
            Your Carepot account holds {have === null ? "…" : show(have, currency, r)}
            {have !== null && currency !== potCurrency()
              ? ` (${show(have, potCurrency(), r)} ${potCode()})`
              : ""}
            .
          </p>
          {tooMuch && <p className="note error">That's more than your account holds.</p>}
          {everyMonth && (
            <p className="note num">
              {units > 0n ? show(units, currency, r) : "The amount"} goes in {later ? onDay(from) : "now"} and
              then every {month}, {MONTHS} times in all. The pot can never take more or sooner. It comes out
              of your Carepot account, and you can stop it any time.
            </p>
          )}
          <button type="submit" className="btn clay big block" disabled={busy || units <= 0n || tooMuch}>
            {everyMonth
              ? running
                ? "Change my monthly payment"
                : "Give every month"
              : demoAs
                ? "Add to the pot"
                : "Add with my passkey"}
          </button>
          {have === 0n && (
            <div className="note small">
              Your Carepot account has no {potCode()} yet.{" "}
              {potCode() === "USDC" && "Get some from Stellar's test anchor below, or send "}
              {potCode() === "EURC" && "Send "}
              {potCode()} on Stellar to your account address:
              <div className="address" style={{ marginTop: 8 }}>
                {me.addr}
              </div>
            </div>
          )}
        </form>

        {potCode() === "USDC" && (
          <BankPayIn
            account={me.wAddress}
            units={units}
            currency={currency}
            shown={show(units, currency, r)}
            onDone={refresh}
            other={
              // Once its money is in the pot, it starts over.
              <StellarAnchor key={added} account={me.addr} passkey={!demoAs} busy={busy} onAdd={add} />
            }
          />
        )}

        <section className="card stack" aria-labelledby="w-h">
          <h2 id="w-h">Or send to your deposit address</h2>
          <p>
            This address is yours inside the pot. Anything sent to it is counted as from you, with no app
            needed.
          </p>
          <AddressBox address={me.wAddress} label={`${me.name}'s deposit address`} />
          <p className="small muted">
            It's a Stellar "W" address: the pot's address with your member number in it. Send {potCode()} from
            a wallet that supports W addresses. Exchanges can't send to it yet, so use the button above if
            yours won't.
          </p>
        </section>
        {rateSource(currency, r) && <p className="small muted">{rateSource(currency, r)}</p>}
        <Link href={`/pot/${id}`} className="btn secondary block">
          Back to the pot
        </Link>
        {sheet}
      </div>
    </Shell>
  );
}

function safe(s: string): bigint {
  try {
    return toUnits(s || "0");
  } catch {
    return 0n;
  }
}
