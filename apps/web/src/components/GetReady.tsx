import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "wouter";
import { type MemberView, type PotView, ROLE } from "../lib/api";
import { orList } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { isProtected, recoveryApi } from "../lib/recoveryBoard";

const LATER = "carepot.ready-later";
const WEEK = 7 * 86_400_000;

/**
 * A lost phone can only be replaced if the family got ready before: two of the
 * brothers and sisters are helpers, and each person has let them. Nobody goes
 * looking for that on a good day, so the home pages bring it up until it's done.
 */
export function GetReady({ pot, me }: { pot: PotView; me: MemberView }) {
  const { t } = useI18n();
  const [later, setLater] = useState(() => Date.now() - Number(localStorage.getItem(LATER)) < WEEK);
  // Only passkey accounts can get a new phone; the demo family's are plain keys on the server.
  const passkey = me.addr.startsWith("C");
  const board = useQuery({
    queryKey: ["recovery", pot.id],
    queryFn: () => recoveryApi.board(pot.id),
    enabled: passkey && !later,
  });
  const helpers = board.data?.helpers ?? [];
  const others = helpers.filter((h) => h.member !== me.addr);
  const rules = useQuery({
    queryKey: ["rules", me.addr],
    queryFn: async () => (await import("../lib/recovery")).accountRules(me.addr),
    enabled: passkey && !later && others.length >= 2,
  });
  if (later || !passkey || !board.data) return null;

  const parent = me.role === ROLE.Parent;
  const canHelp = me.role === ROLE.Sibling && !helpers.some((h) => h.member === me.addr);
  const canAllow = !!rules.data && !isProtected(me.addr, helpers, rules.data);
  if (!canHelp && !canAllow) return null;

  const names = orList(
    others.map((h) => pot.members.find((m) => m.addr === h.member)?.name ?? "someone"),
    parent ? t("and") : "and",
  );
  const title = canHelp ? "Get ready for a lost phone" : parent ? t("ready_offer") : "If you lose this phone";
  return (
    <section className="note ring" aria-label={title} data-testid="get-ready">
      <div className="stack-sm">
        <p>
          <b>{title}</b>
        </p>
        <p className="small">
          {canHelp
            ? "If someone in the family loses their phone, two brothers or sisters together can put the new one on their account. That only works if you set it up before."
            : parent
              ? t("ready_why", { names })
              : `${names} can put your next phone on this account, if you let them now. The money stays in the pot.`}
        </p>
      </div>
      <div className="row actions">
        <Link href={`/pot/${pot.id}/recovery`} className="btn">
          {canHelp ? "Be a helper" : parent ? t("ready_do") : "Let them"}
        </Link>
        <button
          type="button"
          className="btn quiet"
          onClick={() => {
            localStorage.setItem(LATER, String(Date.now()));
            setLater(true);
          }}
        >
          {parent ? t("not_now") : "Not now"}
        </button>
      </div>
    </section>
  );
}
