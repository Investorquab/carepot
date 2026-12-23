import { CURRENCY, toUnits } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { AddressBox } from "../components/AddressBox";
import { BankPayIn } from "../components/BankPayIn";
import { Problem, Shell, Waiting } from "../components/Shell";
import { ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { useMember, usePot, useRefresh } from "../lib/hooks";
import { potCode, potCurrency, rateSource, show, toPotUnits, usableCurrency } from "../lib/money";
import { useSession } from "../lib/session";
import { tokenBalance } from "../lib/token";
import { send } from "../lib/wallet";

export function Contribute({ id }: { id: string }) {
  const { pot, rates } = usePot(id);
  const me = useMember(pot.data);
  const { demoAs } = useSession();
  const refresh = useRefresh(id);
  const [amount, setAmount] = useState("");
  const { run, sheet, busy } = useAction(refresh);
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
  const tooMuch = have !== null && units > have;
  const share = p.shares.find((s) => s.addr === me.addr);
  const behind = share && BigInt(share.diff) < 0n ? -BigInt(share.diff) : 0n;
  const parent = p.members.find((m) => m.role === ROLE.Parent);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (units <= 0n || tooMuch) return;
    run("Adding to the pot", async () => {
      const res = await send((c) => c.contribute({ from: me.addr, amount: units }), id, {
        method: "contribute",
        amount: unitsToDecimal(units),
      });
      return {
        title: "Added",
        detail: `${show(units, currency, r)} is in the pot for ${parent?.name ?? "the family"}.`,
        hash: res.hash,
      };
    });
  };

  return (
    <Shell potId={id} potName={p.name}>
      <div className="narrow stack-lg">
        <form className="stack" onSubmit={submit}>
          <h1>Add money</h1>
          {behind > 0n && (
            <p className="muted">
              You're <b className="num">{show(behind, currency, r)}</b> behind your agreed share overall.
            </p>
          )}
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
          <button type="submit" className="btn clay big block" disabled={busy || units <= 0n || tooMuch}>
            {demoAs ? "Add to the pot" : "Add with my passkey"}
          </button>
          {have === 0n && (
            <div className="note small">
              Your Carepot account has no {potCode()} yet. Send {potCode()} on Stellar to your account
              address:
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
