import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { Loading, Shell, Waiting } from "../components/Shell";
import { type PotView, ROLE } from "../lib/api";
import { plainError } from "../lib/errors";
import { orList, useMember, usePot } from "../lib/hooks";
import {
  accountRules,
  askForHelp,
  becomeHelper,
  codeOf,
  finishRecovery,
  helperKeypair,
  helpWith,
  type PendingRecovery,
  pendingRecovery,
  protectAccount,
} from "../lib/recovery";
import { type Helper, isProtected, type RecoveryRequestView, recoveryApi } from "../lib/recoveryBoard";
import { useSession } from "../lib/session";

/**
 * If a phone is lost. Siblings keep a helper key on their phones; any two of
 * them can add a new phone's passkey to a family member's account, and nobody
 * can do it alone. The money stays in the pot the whole time.
 */
export function Recovery({ id }: { id: string }) {
  const { pot } = usePot(id);
  const { demo, wallet } = useSession();
  const board = useQuery({
    queryKey: ["recovery", id],
    queryFn: () => recoveryApi.board(id),
    refetchInterval: 5000,
  });
  // Kept in state: it stays on screen after the new phone signs in.
  const [pending, setPending] = useState(() => pendingRecovery());

  if (!pot.data) return <Waiting id={id} on={pot} />;
  const p = pot.data;
  const isDemo = demo?.pot === id;

  return (
    <Shell potId={id} potName={p.name}>
      <div className="narrow stack-lg">
        <div className="stack">
          <h1>If a phone is lost</h1>
          <p className="muted">
            Each person signs with a passkey on their phone. If a phone is lost, any two of the brothers and
            sisters can put a new phone on that person's account together. One of them alone can't, and the
            money never leaves the pot.
          </p>
        </div>

        {isDemo ? (
          <section className="card stack" aria-labelledby="demo-h">
            <h2 id="demo-h">Not in the demo family</h2>
            <p>
              The demo family's keys are held by the Carepot server so you can try every role, so there is no
              phone to lose here. Recovery works on a real family pot, where everyone signs with their own
              passkey. It is tested end to end on testnet, with the test passkeys built into Chrome.
            </p>
          </section>
        ) : (
          <>
            {pending && pending.pot === id && <NewPhone pot={p} pending={pending} />}
            {wallet && p.members.some((m) => m.addr === wallet) ? (
              <SignedIn pot={p} helpers={board.data?.helpers} requests={board.data?.requests} />
            ) : (
              !pending && (
                <LostPhone pot={p} hasHelpers={(board.data?.helpers.length ?? 0) >= 2} onAsked={setPending} />
              )
            )}
          </>
        )}
      </div>
    </Shell>
  );
}

const nameIn = (pot: PotView) => (addr: string) =>
  pot.members.find((m) => m.addr === addr)?.name ?? "someone";

function SignedIn({
  pot,
  helpers,
  requests,
}: {
  pot: PotView;
  helpers?: Helper[];
  requests?: RecoveryRequestView[];
}) {
  const me = useMember(pot);
  const qc = useQueryClient();
  const nameOf = nameIn(pot);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["recovery", pot.id] });
    qc.invalidateQueries({ queryKey: ["rules", me?.addr] });
  };
  const { run, sheet, busy } = useAction(refresh);
  const rules = useQuery({
    queryKey: ["rules", me?.addr],
    queryFn: () => accountRules(me?.addr ?? ""),
    enabled: !!me?.addr.startsWith("C"),
  });
  if (!me || !helpers) return <Loading />;

  const isSibling = me.role === ROLE.Sibling;
  const onPot = helpers.find((h) => h.member === me.addr);
  const here = helperKeypair(pot.id, me.addr);
  const holdsKey = !!onPot && here?.publicKey() === onPot.key;

  const upToDate = isProtected(me.addr, helpers, rules.data ?? []);
  const others = helpers.filter((h) => h.member !== me.addr);
  const names = orList(
    others.map((h) => nameOf(h.member)),
    "and",
  );
  const siblings = pot.members.filter((m) => m.role === ROLE.Sibling && m.addr !== me.addr).length;

  // Open requests, and finished ones this phone helped with in the last day.
  const myKey = here?.publicKey();
  const open = (requests ?? []).filter(
    (r) =>
      r.account !== me.addr &&
      (r.status === "open" ||
        (r.status === "recovered" &&
          !!myKey &&
          r.helped.includes(myKey) &&
          Date.now() - r.createdAt < 86_400_000)),
  );

  return (
    <>
      {isSibling && (
        <section className="card stack" aria-labelledby="helper-h">
          <h2 id="helper-h">Your helper key</h2>
          {holdsKey ? (
            <p data-testid="helper-ready">
              This phone holds your helper key. If someone in the family loses their phone, you and one other
              helper can put their new phone on their account.
            </p>
          ) : (
            <>
              <p>
                {onPot
                  ? "Your helper key is on another phone. Make a new one here if that phone is gone; the old key stops counting."
                  : "Be a helper: this phone keeps a key that, together with another helper's, can put a lost phone's replacement on a family member's account."}
              </p>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  run("Making your helper key", async () => {
                    const hash = await becomeHelper(pot.id, me.addr);
                    return {
                      title: "You're a helper",
                      detail: "Ask the family to update who can restore their accounts.",
                      hash,
                    };
                  })
                }
              >
                {onPot ? "Make a new helper key here" : "Be a helper"}
              </button>
            </>
          )}
        </section>
      )}

      {me.addr.startsWith("C") && (
        <section className="card stack" aria-labelledby="mine-h">
          <h2 id="mine-h">Who can restore your account</h2>
          {siblings < 2 ? (
            <p>
              It takes two other brothers or sisters, and this family has{" "}
              {siblings === 1 ? "only one" : "none"}. You can sign in on any phone that has your passkey. If
              you lose every one of them, the others can still move the money to a new pot.
            </p>
          ) : others.length < 2 ? (
            <p>
              Two other brothers or sisters need to be helpers first.{" "}
              {others.length === 1 ? `${nameOf(others[0]?.member ?? "")} is one.` : "Nobody is yet."}
            </p>
          ) : rules.isLoading ? (
            <Loading />
          ) : (
            <>
              <p data-testid="protect-status">
                {others.length === 2
                  ? upToDate
                    ? `${names} together can put a new phone on your account.`
                    : `${names} are helpers. Let them put a new phone on your account, together, if you lose yours.`
                  : upToDate
                    ? `Any two of ${names} can put a new phone on your account.`
                    : `${names} are helpers. Let any two of them put a new phone on your account if you lose yours.`}
              </p>
              {!upToDate && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    run("Updating your account", async () => {
                      const hashes = await protectAccount(pot.id, me.addr, helpers, nameOf);
                      return {
                        title: "Done",
                        detail:
                          "Any two helpers can now restore your account. Your passkey was asked once per pair.",
                        hash: hashes[hashes.length - 1] ?? "",
                      };
                    })
                  }
                >
                  Let them restore my account
                </button>
              )}
            </>
          )}
        </section>
      )}

      {holdsKey && open.length > 0 && (
        <section className="stack" aria-labelledby="asks-h">
          <h2 id="asks-h">Asking for help</h2>
          {open.map((r) => (
            <HelpCard key={r.id} pot={pot} me={me.addr} req={r} onDone={refresh} />
          ))}
        </section>
      )}
      {sheet}
    </>
  );
}

function HelpCard({
  pot,
  me,
  req,
  onDone,
}: {
  pot: PotView;
  me: string;
  req: RecoveryRequestView;
  onDone: () => void;
}) {
  const nameOf = nameIn(pot);
  const who = nameOf(req.account);
  const code = useQuery({ queryKey: ["code", req.id], queryFn: () => codeOf(req) });
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const kp = helperKeypair(pot.id, me);
  const signed = !!kp && req.helped.includes(kp.publicKey());
  const mismatch = code.data && code.data !== req.code;

  return (
    <article className="card stack" data-testid="help-request">
      <h3>{who} has a new phone</h3>
      <p>Call {who} first, on a number you know. Help only if the code on their new phone is:</p>
      <p className="big-code" data-testid="their-code">
        {code.data ?? "…"}
      </p>
      {mismatch && <p className="note error">This request doesn't add up. Don't help with it.</p>}
      <p className="muted">
        {req.helped.length === 0
          ? "No helper has signed yet. Two are needed."
          : `${req.helped.length} helper${req.helped.length > 1 ? "s have" : " has"} signed. Two are needed.`}
      </p>
      {req.status === "recovered" ? (
        <p className="note" role="status">
          {who}'s new phone is on their account.
        </p>
      ) : signed ? (
        <p className="note">You've helped. Waiting for one more helper.</p>
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>
              I spoke to {who} and the code on their new phone is {code.data ?? "…"}
            </span>
          </label>
          <button
            type="button"
            className="btn"
            disabled={!checked || busy || !!mismatch || !code.data}
            onClick={async () => {
              setBusy(true);
              setMsg("");
              try {
                const r = await helpWith(pot.id, me, req);
                setMsg(
                  r.status === "recovered"
                    ? `${who}'s new phone is on their account.`
                    : r.error
                      ? `Signed, but sending failed: ${r.error}`
                      : "Signed. Waiting for one more helper.",
                );
                onDone();
              } catch (e) {
                setMsg(plainError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Help {who}
          </button>
        </>
      )}
      {msg && req.status !== "recovered" && (
        <p className="note" role="status">
          {msg}
        </p>
      )}
    </article>
  );
}

function LostPhone({
  pot,
  hasHelpers,
  onAsked,
}: {
  pot: PotView;
  hasHelpers: boolean;
  onAsked: (p: PendingRecovery) => void;
}) {
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const people = pot.members.filter((m) => m.addr.startsWith("C"));
  return (
    <section className="card stack" aria-labelledby="lost-h">
      <h2 id="lost-h">Lost your phone?</h2>
      {!hasHelpers ? (
        <p>This family has fewer than two helpers, so a lost phone can't be replaced yet.</p>
      ) : (
        <>
          <p>
            Make a passkey on this phone, then call two of your brothers or sisters. They see a code; read
            them the one on this screen, and they put this phone on your account.
          </p>
          <label className="field">
            <span>Who are you?</span>
            <select className="input" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Choose your name</option>
              {people.map((m) => (
                <option key={m.addr} value={m.addr}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            disabled={!who || busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                onAsked(await askForHelp(pot.id, who, pot.members.find((m) => m.addr === who)?.name ?? ""));
              } catch (e) {
                setError(plainError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Asking…" : "Make a passkey here and ask for help"}
          </button>
          {error && <p className="note error">{error}</p>}
        </>
      )}
    </section>
  );
}

function NewPhone({ pot, pending }: { pot: PotView; pending: PendingRecovery }) {
  const { adopt } = useSession();
  const [error, setError] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const board = useQuery({
    queryKey: ["recovery", pot.id],
    queryFn: () => recoveryApi.board(pot.id),
    refetchInterval: 5000,
  });
  const req = board.data?.requests.find((r) => r.id === pending.requestId);
  const name = nameIn(pot)(pending.account);
  return (
    <section className="card stack" aria-labelledby="new-h" data-testid="new-phone">
      <h2 id="new-h">
        {signedIn
          ? `Welcome back, ${name}`
          : req?.status === "recovered"
            ? `Your account is back, ${name}`
            : `Waiting for your helpers, ${name}`}
      </h2>
      {req?.status === "recovered" ? (
        signedIn ? (
          <p data-testid="recovered">
            This phone is on your account now, and the old one is off it.{" "}
            <Link href={`/pot/${pot.id}`}>Go to the pot</Link>
          </p>
        ) : (
          <>
            <p>Your helpers put this phone on your account. Sign in with the passkey you just made.</p>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                setError("");
                try {
                  adopt(await finishRecovery(pending));
                  setSignedIn(true);
                } catch (e) {
                  setError(plainError(e));
                }
              }}
            >
              Sign in on this phone
            </button>
          </>
        )
      ) : req?.status === "expired" ? (
        <p>This request ran out of time. Ask again.</p>
      ) : (
        <>
          <p>Call two of your brothers or sisters and read them this code:</p>
          <p className="big-code" data-testid="my-code">
            {pending.code}
          </p>
          <p className="muted">
            {req
              ? `${req.helped.length} of 2 helpers have signed.${req.error ? ` Last try failed: ${req.error}` : ""}`
              : "…"}
          </p>
        </>
      )}
      {error && <p className="note error">{error}</p>}
    </section>
  );
}
