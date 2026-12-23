import { useState } from "react";
import { Link } from "wouter";
import { CopyButton } from "../components/CopyButton";
import { Wordmark } from "../components/Kolo";
import { NewPayeeFields, NOBODY } from "../components/NewPayee";
import { Qr } from "../components/Qr";
import { Shell } from "../components/Shell";
import { CATEGORIES } from "../lib/hooks";
import { whatsappLink } from "../lib/share";
import { readShopCode, type ShopCode, shopLink } from "../lib/shopCode";

/** For a shop: a code to print for the counter, or one bill to send. */
export function Shop() {
  const [who, setWho] = useState(NOBODY);
  const [category, setCategory] = useState("medicine");
  const [ngn, setNgn] = useState("");
  const [note, setNote] = useState("");
  const link = shopLink({ to: who.addr, name: who.name, category, ngn, note }, location.origin);
  // What a customer's phone will make of it, so the poster never promises more than the link holds.
  const code = readShopCode(new URL(link).search);

  return (
    <Shell>
      <div className="shop stack-lg">
        <div className="stack narrow no-print" style={{ marginInline: 0 }}>
          <p className="eyebrow">For shops, clinics and landlords</p>
          <h1>Get paid from a family's pot</h1>
          <p>
            Put a code on your counter. A customer whose family uses Carepot points their phone at it, types
            the amount, and the pot pays your bank account. You need no app, no wallet and no account with us.
          </p>
          <p className="note">
            This runs on Stellar testnet with a test bank: customers in the demo can really scan and pay, but
            no naira reaches any account.
          </p>
        </div>
        <div className="shop-grid">
          <form className="card stack no-print" onSubmit={(e) => e.preventDefault()}>
            <h2>Your shop</h2>
            <NewPayeeFields value={who} onChange={setWho} bankOnly mine />
            <label className="field">
              <span>What people pay you for</span>
              <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="stack">
              <legend>
                <h3>Only for one bill</h3>
              </legend>
              <p className="small muted">Leave these empty for a code that stays on the counter.</p>
              <div className="pair">
                <label className="field">
                  <span>Amount (₦)</span>
                  <input
                    className="input num"
                    inputMode="decimal"
                    value={ngn}
                    maxLength={9}
                    onChange={(e) => setNgn(e.target.value.replace(/[^\d.]/g, ""))}
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span>What it is for</span>
                  <input
                    className="input"
                    value={note}
                    maxLength={90}
                    onChange={(e) => setNote(e.target.value)}
                    autoComplete="off"
                  />
                </label>
              </div>
            </fieldset>
          </form>

          <div className="stack" aria-live="polite">
            {code ? (
              <Poster code={code} link={link} bank={who.where} />
            ) : (
              <div className="card stack no-print shop-empty">
                <p className="muted">Your code appears here once the name and the account are filled in.</p>
              </div>
            )}
          </div>
        </div>

        <section className="stack narrow no-print" style={{ marginInline: 0 }} aria-labelledby="swap-h">
          <h2 id="swap-h">What if someone sticks their own code over mine?</h2>
          <p>
            A family votes to trust your account, not your name. A code with your name and another account
            isn't yours to the pot: the payment waits, the customer is warned, and so is everyone in the
            family who could say yes.
          </p>
        </section>
      </div>
    </Shell>
  );
}

function Poster({ code, link, bank }: { code: ShopCode; link: string; bank: string }) {
  const amount = code.ngn ? `₦${Number(code.ngn).toLocaleString("en-NG")}` : "";
  return (
    <>
      <section className="poster" aria-label="The code" data-testid="poster">
        <Wordmark />
        <h2>{code.name}</h2>
        {amount && (
          <p>
            <b className="num">{amount}</b>
            {code.note && `, ${code.note}`}
          </p>
        )}
        <Qr text={link} label={`paying ${code.name}`} />
        <p>Point your phone's camera here to pay from your family's pot.</p>
        <p className="small muted">{bank} · test money only</p>
      </section>
      <div className="row actions no-print" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={() => print()}>
          Print it
        </button>
        <CopyButton text={link}>Copy link</CopyButton>
        <a
          className="btn secondary"
          href={whatsappLink(
            [`Pay ${code.name}${amount && ` ${amount}`} from your family's Carepot:`, link].join("\n"),
          )}
          target="_blank"
          rel="noreferrer"
        >
          Send it on WhatsApp
        </a>
      </div>
      <p className="small no-print">
        <Link href={link.slice(location.origin.length)}>Try it the way a customer would</Link>
      </p>
    </>
  );
}
