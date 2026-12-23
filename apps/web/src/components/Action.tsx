import { useState } from "react";
import { txLink } from "../lib/config";
import { plainError } from "../lib/errors";
import { useSession } from "../lib/session";
import { Sheet } from "./Sheet";

export interface Outcome {
  title: string;
  detail?: string;
  hash: string;
  tone?: "ok" | "held";
  /** Something to do next, like telling the family on WhatsApp. */
  link?: { label: string; href: string };
}

type State =
  | { step: "idle" }
  | { step: "working"; title: string }
  | ({ step: "done" } & Outcome)
  | { step: "error"; message: string };

/**
 * Runs a signed action and shows what is happening in a bottom sheet:
 * the passkey prompt, sending, then the result with its Stellar link,
 * or a plain error. Nothing is sent when the person cancels the passkey.
 */
export function useAction(onDone?: () => void) {
  const [state, setState] = useState<State>({ step: "idle" });
  const { demoAs } = useSession();
  const run = async (title: string, fn: () => Promise<Outcome>) => {
    setState({ step: "working", title });
    try {
      setState({ step: "done", ...(await fn()) });
      onDone?.();
    } catch (e) {
      console.error(e);
      setState({ step: "error", message: plainError(e) });
    }
  };
  const close = () => setState({ step: "idle" });
  const busy = state.step === "working";
  const sheet =
    state.step === "idle" ? null : (
      <Sheet title="sheet-title" onClose={busy ? undefined : close}>
        <div className="stack" aria-live="polite">
          {state.step === "working" && (
            <>
              <div className="row">
                <div className="spinner" />
                <h2 id="sheet-title">{state.title}</h2>
              </div>
              <p className="muted">
                {demoAs
                  ? "Sending it to Stellar testnet. In the demo the server signs for the person you chose; in a real pot this is their passkey."
                  : "Confirm with your fingerprint, face or phone PIN when your phone asks. Fees are covered."}
              </p>
            </>
          )}
          {state.step === "done" && (
            <>
              <h2 id="sheet-title">{state.title}</h2>
              {state.detail && <p className={`note ${state.tone === "held" ? "" : "ok"}`}>{state.detail}</p>}
              <p>
                <a href={txLink(state.hash)} target="_blank" rel="noreferrer">
                  See it on Stellar
                </a>
              </p>
              {state.link && (
                <a className="btn secondary block" href={state.link.href} target="_blank" rel="noreferrer">
                  {state.link.label}
                </a>
              )}
            </>
          )}
          {state.step === "error" && (
            <>
              <h2 id="sheet-title">Not sent</h2>
              <p className="note error">{state.message}</p>
            </>
          )}
        </div>
        {!busy && (
          <button type="button" className="btn block" onClick={close}>
            {state.step === "done" ? "Done" : "Close"}
          </button>
        )}
      </Sheet>
    );
  return { run, sheet, busy };
}
