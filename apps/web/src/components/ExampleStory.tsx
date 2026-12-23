import { Link } from "wouter";
import type { PotView } from "../lib/api";
import { onDay } from "../lib/hooks";

/**
 * What to look at in the example family, whose story apps/api/scripts/example.ts
 * plays: the bill numbers are its own.
 */
export function ExampleStory({ pot }: { pot: PotView }) {
  const bill = (n: number) => `/pot/${pot.id}/bill/${n}`;
  const monthly = pot.monthly?.find((m) => m.left > 0 && m.next * 1000 > Date.now());
  return (
    <section className="note stack" aria-labelledby="example-h">
      <h2 id="example-h">An example, from start to finish</h2>
      <p>
        Everything here happened on Stellar testnet. Nobody holds this family's keys any more, so you can look
        but not act. Some moments worth opening:
      </p>
      <ul className="listed">
        <li>
          <Link href={bill(3)}>Nobody answered Mama's emergency</Link>, so after ten minutes the pot paid the
          clinic from the reserve.
        </li>
        <li>
          <Link href={bill(6)}>A code with the pharmacy's name</Link> led to somebody else's account. The
          money waited, and Tunde said no.
        </li>
        <li>
          <Link href={`/pot/${pot.id}/rules`}>Mama's daily limit went up</Link> when three of the family had
          voted for it.
        </li>
        {monthly && (
          <li>
            <Link href={`/pot/${pot.id}/ledger`}>Kemi signed once to give every month</Link>. Her next payment
            goes in {onDay(monthly.next)}, with nobody left to press anything.
          </li>
        )}
      </ul>
      <p>
        <Link href="/demo">Get a family of your own</Link> to try it yourself.
      </p>
    </section>
  );
}
