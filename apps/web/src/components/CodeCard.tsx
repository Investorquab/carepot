import type { Say } from "../lib/i18n";
import { type Payee, short } from "../lib/payees";

/** The shop a scanned code asks to pay, and how far the family can believe it. */
export function CodeCard({
  payee,
  unknown,
  usual,
  onUsual,
  t,
}: {
  payee: Payee;
  /** The bank says it never gave out this address. */
  unknown: boolean;
  /** The trusted payee this code could be mistaken for. */
  usual: string | undefined;
  onUsual: (addr: string) => void;
  t: Say;
}) {
  const careful = unknown || !!payee.lookalike;
  return (
    <div className="card stack" data-testid="shop-code">
      <p className="eyebrow">{t("code_from")}</p>
      <p className="lead">
        <b>{payee.name}</b>
        <br />
        <span className="muted">{payee.bank ?? short(payee.addr)}</span>
      </p>
      <p
        className={careful ? "note error" : payee.trusted ? "note ok" : "note"}
        role={careful ? "alert" : undefined}
      >
        {unknown
          ? t("code_unknown")
          : payee.lookalike
            ? t("code_lookalike", { name: payee.lookalike })
            : payee.trusted
              ? t("code_trusted")
              : t("code_new")}
      </p>
      {payee.lookalike && usual && (
        <button type="button" className="btn secondary" onClick={() => onUsual(usual)}>
          {t("code_usual", { name: payee.lookalike })}
        </button>
      )}
    </div>
  );
}
