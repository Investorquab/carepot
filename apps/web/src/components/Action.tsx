import { useState } from "react";
import { txLink } from "../lib/config";
import { plainError } from "../lib/errors";

type State =
  | { step: "idle" }
  | { step: "working"; title: string }
  | { step: "done"; title: string; detail?: string; hash: string; tone: "ok" | "held" }
  | { step: "error"; message: string };

export interface Outcome {
  title: string;
  detail?: string;
  hash: string;
  tone?: "ok" | "held";
}

/**
 * Runs a signed action and shows what is happening in a bottom sheet:
 * the passkey prompt, sending, then the result with its Stellar link,
 * or a plain error. Nothing is sent when the person cancels the passkey.
 */
export function useAction(onDone?: () => void) {
  const [state, setState] = useState<State>({ step: "idle" });
  const run = async (title: string, fn: () => Promise<Outcome>) => {
    setState({ step: "working", title });
    try {
      const o = await fn();
      setState({ step: "done", title: o.title, detail: o.detail, hash: o.hash, tone: o.tone ?? "ok" });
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
      <div className="sheet-backdrop">
        <div
          className="sheet stack"
          role="dialog"
          aria-modal="true"
          aria-live="polite"
          aria-labelledby="sheet-title"
        >
          {state.step === "working" && (
            <>
              <div className="row">
                <div className="spinner" />
                <h2 id="sheet-title">{state.title}</h2>
              </div>
              <p className="muted">
                Confirm with your fingerprint, face or phone PIN when your phone asks. Fees are covered.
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
              <button type="button" className="btn block" onClick={close}>
                Done
              </button>
            </>
          )}
          {state.step === "error" && (
            <>
              <h2 id="sheet-title">Not sent</h2>
              <p className="note error">{state.message}</p>
              <button type="button" className="btn block" onClick={close}>
                Close
              </button>
            </>
          )}
        </div>
      </div>
    );
  return { run, sheet, busy };
}
