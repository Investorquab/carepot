import { useLocation } from "wouter";
import { Loading, OutOfReach, Problem, Shell } from "../components/Shell";
import { ROLE } from "../lib/api";
import { useSession } from "../lib/session";

const WHAT: Record<number, string> = {
  [ROLE.Parent]:
    "Lives in Ibadan. Pays the pharmacy, the market and the clinic from her phone. Small bills pay at once; bigger ones wait for a sibling.",
  [ROLE.Sibling]:
    "Lives abroad. Adds money, sees every payment, and approves or declines what Mama's limits hold back.",
  [ROLE.Carer]: "Lives near Mama. Pays day-to-day costs within a smaller limit than hers.",
};
const CITY: Record<string, string> = {
  Tunde: "London",
  Bisi: "Houston",
  Kemi: "Toronto",
  Dayo: "Ibadan",
  Mama: "Ibadan",
};

/** Pick a member of the demo family and use Carepot as them, with no wallet. */
export function Demo() {
  const { demo, ready, actAs, offline, retry } = useSession();
  const [, go] = useLocation();
  if (!ready)
    return (
      <Shell>
        <Loading what="the demo family" />
      </Shell>
    );
  if (offline && !demo)
    return (
      <Shell>
        <OutOfReach onRetry={retry} />
      </Shell>
    );
  if (!demo)
    return (
      <Shell>
        <Problem>This server isn't running the demo family right now.</Problem>
      </Shell>
    );
  // Mama first: her screen is the one most people should see.
  const order = [...demo.members].sort((a, b) =>
    a.role === ROLE.Parent ? -1 : b.role === ROLE.Parent ? 1 : 0,
  );
  return (
    <Shell>
      <div className="stack-lg">
        <div className="stack narrow" style={{ marginInline: 0 }}>
          <p className="eyebrow">Try it</p>
          <h1>Be one of the Adeyemis</h1>
          <p className="muted">
            Three siblings abroad share the cost of caring for their mother in Ibadan. Their pot is a real
            contract on Stellar testnet, with real payments and approvals. Choose who you want to be. Every
            action you take is a testnet transaction; fees are paid for you.
          </p>
        </div>
        <ul className="demo-people">
          {order.map((m) => (
            <li key={m.addr}>
              <button
                type="button"
                className={`demo-person ${m.role === ROLE.Parent ? "is-parent" : ""}`}
                onClick={() => {
                  actAs(m.addr);
                  go(`/pot/${demo.pot}`);
                }}
              >
                <span className="demo-name">{m.name}</span>
                <span className="small muted">
                  {m.role === ROLE.Parent ? "Parent" : m.role === ROLE.Carer ? "Carer" : "Sibling"}
                  {CITY[m.name] ? `, ${CITY[m.name]}` : ""}
                </span>
                <span>{WHAT[m.role]}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="small muted">
          Demo amounts are capped at 50 USDC and payments go only to the family's usual payees.
        </p>
      </div>
    </Shell>
  );
}
