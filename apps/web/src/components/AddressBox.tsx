import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** A deposit address with its QR code and a copy button. */
export function AddressBox({ address, label }: { address: string; label: string }) {
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    QRCode.toDataURL(address, { margin: 0, width: 304, color: { dark: "#1C2545", light: "#FFFFFF" } }).then(
      setQr,
    );
  }, [address]);
  return (
    <div className="row" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
      {qr && <img className="qr" src={qr} alt={`QR code for ${label}`} />}
      <div className="stack" style={{ flex: "1 1 220px" }}>
        <div className="address" data-testid="deposit-address">
          {address}
        </div>
        <button
          type="button"
          className="btn secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : "Copy address"}
        </button>
      </div>
    </div>
  );
}
