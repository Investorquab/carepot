import { type ReactNode, useCallback, useState } from "react";
import { plainError } from "../lib/errors";
import { useSession } from "../lib/session";
import { Problem } from "./Shell";

type Ask = Parameters<ReturnType<typeof useSession>["startDemo"]>[0];

/** Asks for a demo family, and says so while one is being made. */
export function useStartFamily(): {
  start: (o?: Ask) => Promise<string | null>;
  busy: boolean;
  status: ReactNode;
} {
  const { startDemo } = useSession();
  const [step, setStep] = useState<"idle" | "asking" | "making">("idle");
  const [error, setError] = useState("");
  const start = useCallback(
    async (o?: Ask) => {
      setError("");
      setStep("asking");
      try {
        return await startDemo({ ...o, onWait: () => setStep("making") });
      } catch (e) {
        setError(plainError(e));
        return null;
      } finally {
        setStep("idle");
      }
    },
    [startDemo],
  );
  const status = (
    <div aria-live="polite">
      {step === "making" && (
        <div className="note row" data-testid="making">
          <div className="spinner" />
          <p>
            Making your family on Stellar testnet: its pot, its first payments and its first votes. This takes
            about half a minute.
          </p>
        </div>
      )}
      {error && <Problem>{error}</Problem>}
    </div>
  );
  return { start, busy: step !== "idle", status };
}
