import { type Family, familyLink } from "../lib/demo";
import { AddressBox } from "./AddressBox";
import { Sheet } from "./Sheet";

/** Opens this same demo family on another phone, so two people can be two members at once. */
export function SecondPhone({ family, onClose }: { family: Family; onClose: () => void }) {
  return (
    <Sheet title="second-h" onClose={onClose}>
      <h2 id="second-h">Open this family on a second phone</h2>
      <p>
        Point the other phone's camera at the code. Be Tunde there, tap <b>Ring this phone</b> and put it
        away. Then ask for something big as Mama here: his phone rings, and one tap opens her bill.
      </p>
      <AddressBox address={familyLink(family)} label="this demo family" what="link" />
      <p className="small muted">
        Whoever has this link can act in your demo family, and only there. It holds test money only.
      </p>
      <button type="button" className="btn block" onClick={onClose}>
        Close
      </button>
    </Sheet>
  );
}
