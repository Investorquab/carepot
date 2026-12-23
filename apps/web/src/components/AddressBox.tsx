import { CopyButton } from "./CopyButton";
import { Qr } from "./Qr";

/** An address or a link, with its QR code and a copy button. */
export function AddressBox({
  address,
  label,
  what = "address",
}: {
  address: string;
  label: string;
  what?: "address" | "link";
}) {
  return (
    <div className="row" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
      <Qr text={address} label={label} />
      <div className="stack" style={{ flex: "1 1 220px" }}>
        <div className="address" data-testid={what === "address" ? "deposit-address" : "link"}>
          {address}
        </div>
        <CopyButton text={address}>{`Copy ${what}`}</CopyButton>
      </div>
    </div>
  );
}
