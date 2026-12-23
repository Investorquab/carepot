import { useLocation } from "wouter";
import { ROLE } from "../lib/api";
import { useSession } from "../lib/session";
import { DemoGuide } from "./DemoGuide";

const ROLE_NAME: Record<number, string> = {
  [ROLE.Sibling]: "sibling",
  [ROLE.Parent]: "parent",
  [ROLE.Carer]: "carer",
};

/** Shown on every page while a demo member is chosen: what this is, who you are, and a way out. */
export function DemoBanner() {
  const { demo, demoAs, actAs } = useSession();
  const [, go] = useLocation();
  if (!demo || !demoAs) return null;
  return (
    <>
      <section className="demo-banner" aria-label="Demo">
        <p>
          <b>Your demo family</b> on Stellar testnet. Not real money.
        </p>
        <label className="demo-as">
          <span>You are</span>
          <select value={demoAs} onChange={(e) => actAs(e.target.value)}>
            {demo.members.map((m) => (
              <option key={m.addr} value={m.addr}>
                {m.name} ({ROLE_NAME[m.role] ?? "member"})
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="demo-leave"
          onClick={() => {
            actAs(null);
            go("/demo");
          }}
        >
          Leave demo
        </button>
      </section>
      <DemoGuide />
    </>
  );
}
