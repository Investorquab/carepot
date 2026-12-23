import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Kolo } from "../components/Kolo";
import { Shell } from "../components/Shell";
import { api } from "../lib/api";
import { config, contractLink } from "../lib/config";
import { useSession } from "../lib/session";

const REPO = import.meta.env.VITE_REPO_URL as string | undefined;
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const SIBLINGS = [
  { key: "tunde", name: "Tunde", city: "London", color: "#C4572E", value: 30n },
  { key: "bisi", name: "Bisi", city: "Houston", color: "#2F7FC8", value: 30n },
  { key: "kemi", name: "Kemi", city: "Toronto", color: "#C9922A", value: 20n },
];
const LAST_STEP = 7;

function useReducedMotion() {
  const [reduce, setReduce] = useState(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}

/**
 * The hero loop: the kolo fills band by band, a hospital bill over Mama's limit
 * is held, a sibling approves, and the money leaves the pot. Reduced motion
 * shows the end state.
 */
function HeroLoop() {
  const reduce = useReducedMotion();
  // It starts with the pot full: that is also what shows before any script runs.
  const [step, setStep] = useState(reduce ? LAST_STEP : SIBLINGS.length);
  useEffect(() => {
    if (reduce) {
      setStep(LAST_STEP);
      return;
    }
    const t = setInterval(() => setStep((s) => (s >= LAST_STEP + 2 ? 0 : s + 1)), 1300);
    return () => clearInterval(t);
  }, [reduce]);
  const paid = step >= 6;
  const bands = SIBLINGS.map((s, i) => ({
    key: s.key,
    color: s.color,
    value: step > i ? (paid ? (s.value * 55n) / 100n : s.value) : 0n,
  }));
  const bill = step >= 4;
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-kolo">
        <Kolo label="" target={80n} bands={bands} />
        <ul className="hero-legend">
          {SIBLINGS.map((s, i) => (
            <li key={s.key} style={{ opacity: step > i ? 1 : 0.35 }}>
              <span className="swatch" style={{ background: s.color }} />
              {s.name}, {s.city}
            </li>
          ))}
        </ul>
      </div>
      <div className={`bill hero-bill ${paid ? "" : "held"}`} style={{ opacity: bill ? 1 : 0 }}>
        <span className={`tag ${paid ? "paid" : ""}`}>
          {paid ? "Paid · Bisi approved" : "Waiting for the family"}
        </span>
        <div className="big num">₦180,000</div>
        <p className="small">
          Mama → Ring Road Clinic, hospital.
          <br />
          Over her daily limit, so the family decides.
        </p>
      </div>
    </div>
  );
}

function ProofStrip() {
  const proof = useQuery({ queryKey: ["proof"], queryFn: api.proof, refetchInterval: 15_000 });
  const { demo } = useSession();
  const p = proof.data;
  const items = (
    [
      ["demo family opened", "demo families opened", p?.demoFamilies],
      ["payment made", "payments made", p?.payments],
      ["bill held for the family", "bills held for the family", p?.held],
      ["approval", "approvals", p?.approvals],
      ["deposit to a W address", "deposits to W addresses", p?.wDeposits],
    ] as const
  ).filter(([, , n]) => !p || n);
  // A server that has just started has nothing to count yet.
  if (!items.length) return null;
  return (
    <section className="proof" aria-labelledby="proof-h">
      <h2 id="proof-h" className="eyebrow">
        Live from Stellar testnet, counted from each pot's events
      </h2>
      <ul className="proof-items">
        {items.map(([one, more, n]) => (
          <li key={more}>
            <b className="num">{n === undefined ? "–" : n.toLocaleString("en-GB")}</b>
            <span>{n === 1 ? one : more}</span>
          </li>
        ))}
      </ul>
      <noscript>
        <p className="small">The numbers need JavaScript to load. They are also at the link below.</p>
      </noscript>
      <p className="small">
        <a href="/api/proof" target="_blank" rel="noreferrer">
          The same numbers as JSON
        </a>
        {demo?.example && (
          <>
            {" · "}
            <a href={contractLink(demo.example)} target="_blank" rel="noreferrer">
              One family's pot, {demo.example.slice(0, 8)}…{demo.example.slice(-6)}, on stellar.expert
            </a>
          </>
        )}
      </p>
    </section>
  );
}

const STEPS = [
  {
    img: "/screens/add.webp",
    alt: "Tunde's Add money screen: he types £20 and sees what the pot gets in USDC and naira.",
    title: "Siblings pay their share",
    text: "From London, Houston or Toronto, each sibling adds money in the app, once or every month, or sends USDC to their own W deposit address. Every deposit is credited to the person who sent it.",
  },
  {
    img: "/screens/mama.webp",
    alt: "Mama's home screen: one big naira number she can spend today and a Pay someone button.",
    title: "Mama pays from her phone",
    text: "She sees one number in naira: what she can spend today. She picks the pharmacy, or points her phone at the code on its counter, and signs with her fingerprint. No seed phrase, no XLM, no fees to understand.",
  },
  {
    img: "/screens/held.webp",
    alt: "Tunde's home screen in pounds: a bill for the power vendor is waiting, with Approve and Decline.",
    title: "Over the limit, the family is asked",
    text: "A bill over her daily or monthly limit waits in the pot, and the phones of everyone who can say yes ring. Someone else in the family approves and it pays. Nobody can approve their own.",
  },
  {
    img: "/screens/ledger.webp",
    alt: "The shared ledger: where the money went by category, and every deposit, payment and approval.",
    title: "Everyone sees the same ledger",
    text: "Every deposit, payment, hold and approval, by person and by category, read straight from the chain. No more screenshots in the family WhatsApp group.",
  },
];

export function Landing() {
  const { demo } = useSession();
  return (
    <Shell>
      <div className="landing">
        <section className="hero">
          <div className="stack">
            <h1 className="hero-title">One pot for Mama. Her children abroad fill it.</h1>
            <p className="hero-sub">
              Each sibling pays their share from wherever they live. Mama pays the pharmacy from her phone,
              straight into its bank account. Anything over her limit waits until someone else in the family
              says yes. Everyone sees the same ledger, on Stellar.
            </p>
            <div className="row hero-cta">
              <Link href="/demo" className="btn clay big">
                Try it with a demo family
              </Link>
              <Link href="/start" className="btn secondary big">
                Start your family's pot
              </Link>
            </div>
            <p className="small muted">
              The demo is yours alone: a fresh family pot on Stellar testnet. No wallet, no sign-up.
            </p>
          </div>
          <HeroLoop />
        </section>

        <ProofStrip />

        <section className="stack" aria-labelledby="problem-h">
          <h2 id="problem-h">Families already do this. Just badly.</h2>
          <p className="lead">
            Three children abroad send money home for their mother's care. It goes to one sibling's account,
            or to Mama's. Who paid this month? What was the ₦180,000 for? Was it the clinic, or something
            else? The answers live in screenshots in a WhatsApp group, and in trust that wears thin.
          </p>
          <div className="quotes">
            <figure className="quote">
              <blockquote>
                “The one in the US said they were contributing financially, and that should count.”
              </blockquote>
              <figcaption>
                <a href="https://care.samarth.community/?p=131462" target="_blank" rel="noreferrer">
                  Samarth Care, “When Siblings Disagree About Parent Care”
                </a>
              </figcaption>
            </figure>
            <figure className="quote">
              <blockquote>
                “The bottom line was that the money was gone, and there was nothing she could do about it.”
              </blockquote>
              <figcaption>
                <a href="https://dailytrust.com/cash-cows" target="_blank" rel="noreferrer">
                  Daily Trust, “Cash cows” (2023)
                </a>
                , on money sent home to a brother to save
              </figcaption>
            </figure>
          </div>
          <p>
            It is an ordinary story. In Nigeria{" "}
            <a
              href="https://data.worldbank.org/indicator/SH.XPD.OOPC.CH.ZS?locations=NG"
              target="_blank"
              rel="noreferrer"
            >
              72% of health spending
            </a>{" "}
            is paid out of pocket, and people abroad sent{" "}
            <a
              href="https://data.worldbank.org/indicator/BX.TRF.PWKR.CD.DT?locations=NG"
              target="_blank"
              rel="noreferrer"
            >
              $22.8 billion home in 2025
            </a>{" "}
            (World Bank).
          </p>
        </section>

        <section id="how" className="stack-lg" aria-labelledby="how-h">
          <h2 id="how-h">How it works</h2>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="step">
                <img src={s.img} alt={s.alt} width={390} height={640} loading="lazy" />
                <div className="stack">
                  <span className="step-n num">{i + 1}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="stack" aria-labelledby="rules-h">
          <h2 id="rules-h">The rules nobody can change alone</h2>
          <p className="lead">
            Each family gets its own pot: a Soroban contract with no owner and no admin key. Not us, not the
            eldest sibling, not anyone.
          </p>
          <div className="grid-2 rules">
            <div className="card stack">
              <h3>The contract enforces</h3>
              <ul className="ticks">
                <li>Mama's and the carer's daily and monthly spending limits.</li>
                <li>
                  Anything over a limit waits until enough brothers, sisters and carers approve. The family
                  sets how many.
                </li>
                <li>
                  Nobody approves their own bill. A payment to a family member always waits for the others.
                </li>
                <li>
                  Money leaves only by a payment within limits or an approved bill. There is no withdraw.
                </li>
                <li>Money added in the app is recorded against the sibling who added it.</li>
                <li>
                  A monthly payment takes what the sibling signed for, once a month. Never more, never sooner.
                </li>
                <li>The first payment to someone new waits for the family, until a vote trusts them.</li>
                <li>
                  A reserve stays in the pot for emergencies. One yes can send at most what is left of it each
                  month, or what the family lets that hospital receive. More needs the usual approvals.
                </li>
                <li>
                  Limits, trusted payees and the reserve change only by a family vote. Letting more money out
                  never takes fewer people than paying a bill does, so a small group can't vote its way past
                  the approvals.
                </li>
                <li>
                  Hours of care are logged by the person who gave them, on the same ledger as the money.
                </li>
              </ul>
            </div>
            <div className="card stack">
              <h3>The app shows, but doesn't enforce</h3>
              <ul className="ticks muted-ticks">
                <li>Each sibling's fair share against the split the family agreed (the kolo).</li>
                <li>
                  Amounts in naira, pounds, dollars and euros. The pot holds USDC, or EURC if the family chose
                  euros.
                </li>
                <li>
                  Deposits to W addresses, credited to each sibling by our indexer from the address they used.
                </li>
                <li>
                  Names of people the family hasn't voted on yet. They are shown as the word of whoever asks,
                  with a warning when one copies a trusted name.
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section className="stack judges" aria-labelledby="judges-h">
          <h2 id="judges-h">For judges: the whole flow in two minutes</h2>
          <p>
            Every visitor gets a new family pot, so this goes the same way each time. A bar at the top of the
            demo leads you through it, with each form filled in.
          </p>
          <ol className="path">
            <li>
              <Link href="/demo">Open the demo</Link> and choose <b>Mama</b>.
            </li>
            <li>Pay Oja Pharmacy ₦7,000 (about $5). It's inside her limits, so it is paid at once.</li>
            <li>
              Ask for ₦35,000 for the Estate power vendor. She may spend $20 a day, about ₦28,000, so the pot
              holds it.
            </li>
            <li>
              Switch to <b>Tunde</b> and approve it. Then vote yes on Mama's new daily limit: his is the third
              yes, and the pot changes its own rule.
            </li>
            <li>
              As Mama, raise an emergency of ₦27,000 for the Ring Road Clinic. As <b>Bisi</b>, say yes.
            </li>
            <li>Open the ledger and follow any “see on Stellar” link to its transaction.</li>
          </ol>
          <p>
            One minute more: <Link href="/shop">make a shop's code</Link> for “Oja Pharmacy” with any other
            account number, open it as a customer would, and see why a code stuck over the pharmacy's own
            can't take the money.
          </p>
          <dl className="ids">
            {demo?.example && (
              <>
                <dt>A family pot that has done all of this</dt>
                <dd>
                  <a href={contractLink(demo.example)} target="_blank" rel="noreferrer">
                    {demo.example}
                  </a>
                </dd>
              </>
            )}
            <dt>Passkey account wasm (OpenZeppelin)</dt>
            <dd className="mono">{config.accountWasmHash}</dd>
            <dt>WebAuthn verifier</dt>
            <dd>
              <a href={contractLink(config.webauthnVerifier)} target="_blank" rel="noreferrer">
                {config.webauthnVerifier}
              </a>
            </dd>
            <dt>USDC (testnet, Circle)</dt>
            <dd>
              <a href={contractLink(USDC_SAC)} target="_blank" rel="noreferrer">
                {USDC_SAC}
              </a>
            </dd>
            {REPO && (
              <>
                <dt>Source code</dt>
                <dd>
                  <a href={REPO} target="_blank" rel="noreferrer">
                    {REPO.replace(/^https:\/\//, "")}
                  </a>
                </dd>
              </>
            )}
          </dl>
        </section>

        <section className="stack" aria-labelledby="stellar-h">
          <h2 id="stellar-h">Built on Stellar</h2>
          <ul className="built">
            <li>
              <b>One Soroban contract per family</b>, in Rust: members, limits, held bills, approvals and
              events.
            </li>
            <li>
              <b>W deposit addresses</b> (Protocol 30): each sibling gets their own address into the pot, so a
              transfer from any wallet is credited to them.
            </li>
            <li>
              <b>M addresses for bank accounts</b>: an anchor pays many shops from one account. Each shop's
              bank account gets its own number inside the address, so the family can trust the pharmacy
              without trusting everybody else the anchor pays. A shop can print that address as{" "}
              <Link href="/shop">a code for its counter</Link>.
            </li>
            <li>
              <b>Passkey smart accounts</b> from OpenZeppelin's Smart Account Kit: Mama signs with her phone's
              fingerprint or face.
            </li>
            <li>
              <b>Sponsored fees</b> through OpenZeppelin Channels, behind our checked forwarder that only pays
              for new passkey accounts and family actions on known pots.
            </li>
            <li>
              <b>Reflector</b> oracle rates for pounds, euros and Canadian dollars. Naira uses the Central
              Bank of Nigeria's official rate.
            </li>
          </ul>
        </section>

        <section className="stack" aria-labelledby="prior-h">
          <h2 id="prior-h">Prior work</h2>
          <p>
            Others have put family money on Stellar. What Carepot adds is several people filling one pot, each
            credited for their own part, and what happens between them: who approves, who votes, and what an
            emergency may do when nobody answers.
          </p>
          <ul className="built">
            <li>
              <a href="https://github.com/jashuleyn/HatiHatid" target="_blank" rel="noreferrer">
                HatiHatid
              </a>{" "}
              pools siblings' money and pays it out once a month, when the target is met. In Carepot the
              parent spends day to day.
            </li>
            <li>
              <a href="https://github.com/quan2003/FamilyVault" target="_blank" rel="noreferrer">
                FamilyVault
              </a>{" "}
              is a family fund with 2-of-3 approvals in a contract. Its server holds the members' keys; in
              Carepot each phone holds its own.
            </li>
            <li>
              In this hackathon,{" "}
              <a href="https://github.com/Anekenonso/HouseRules" target="_blank" rel="noreferrer">
                HouseRules
              </a>{" "}
              is the closest: one payer sets a cap and a list of sellers for one spender.
            </li>
          </ul>
        </section>

        <section className="stack" aria-labelledby="faq-h">
          <h2 id="faq-h">Questions</h2>
          <details>
            <summary>Is this real money?</summary>
            <p>No. Carepot runs on Stellar testnet. The demo family's USDC is test money with no value.</p>
          </details>
          <details>
            <summary>Who holds the money?</summary>
            <p>
              The family's pot contract. It has no owner or admin key, so neither we nor any one sibling can
              move the money outside the rules.
            </p>
          </details>
          <details>
            <summary>Where do the naira amounts come from?</summary>
            <p>
              The Central Bank of Nigeria's official US dollar rate, read from the CBN each day. The pot holds
              USDC (or EURC); naira is how Mama sees it.
            </p>
          </details>
          <details>
            <summary>What does it cost?</summary>
            <p>
              The family pays no fees; the server does. Measured on testnet, a payment by passkey costs about
              0.07 XLM, under one US cent.
            </p>
          </details>
          <details>
            <summary>What if Carepot disappears?</summary>
            <p>
              The money stays in the family's contract, under the same rules. Anyone can send a member's
              signed request to Stellar and pay its fee, with no server of ours.
            </p>
          </details>
          <details>
            <summary>Can siblings send from an exchange?</summary>
            <p>
              W addresses are new in Protocol 30. If a wallet or exchange can't send to one yet, siblings add
              money in the app instead.
            </p>
          </details>
          <details>
            <summary>Has it been audited?</summary>
            <p>Not by a third party, only by us, with the report in the repository. Don't use real money.</p>
          </details>
        </section>

        <section className="final">
          <h2>Be Mama for two minutes.</h2>
          <div className="row">
            <Link href="/demo" className="btn clay big">
              Try it with a demo family
            </Link>
            <Link href="/start" className="btn secondary big">
              Start your family's pot
            </Link>
          </div>
          <p className="small muted">
            Your own pot runs on Stellar testnet, with test money, so you can try it first.
          </p>
        </section>
      </div>
    </Shell>
  );
}
