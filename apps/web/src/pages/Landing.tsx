import { useState } from "react";
import { useLocation } from "wouter";
import { Kolo } from "../components/Kolo";
import { Shell } from "../components/Shell";

/** A plain front door until the full landing page (milestone 4). */
export function Landing() {
  const [, go] = useLocation();
  const [id, setId] = useState("");
  return (
    <Shell>
      <div className="grid-2" style={{ alignItems: "center" }}>
        <div className="stack">
          <h1 style={{ fontSize: 44 }}>One pot for Mum. Her children abroad fill it.</h1>
          <p>
            Each sibling pays their share from wherever they live. Mum pays the pharmacy with her phone.
            Anything over her limit waits until a sibling approves. Everyone sees the same ledger.
          </p>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (id.trim()) go(`/pot/${id.trim()}`);
            }}
          >
            <input
              className="input"
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="Pot address (C…)"
              aria-label="Pot address"
            />
            <button type="submit" className="btn">
              Open
            </button>
          </form>
        </div>
        <div style={{ maxWidth: 280, justifySelf: "center", width: "100%" }}>
          <Kolo
            label="A kolo filled by four siblings"
            target={100n}
            bands={[
              { key: "a", value: 30n, color: "#C4572E" },
              { key: "b", value: 25n, color: "#D99A2B" },
              { key: "c", value: 20n, color: "#3E7A5A" },
              { key: "d", value: 15n, color: "#6A3E6E" },
            ]}
          />
        </div>
      </div>
    </Shell>
  );
}
