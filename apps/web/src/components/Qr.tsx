import { useEffect, useState } from "react";

/** A QR code, drawn as shapes so it stays sharp on paper. Its maker loads with the first one. */
export function Qr({ text, label }: { text: string; label: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let shown = true;
    import("qrcode")
      .then((q) =>
        q.default.toString(text, {
          type: "svg",
          margin: 4, // the white edge a camera needs to find the code
          color: { dark: "#1C2545", light: "#FFFFFF" },
        }),
      )
      .then(
        (svg) => shown && setSrc(`data:image/svg+xml,${encodeURIComponent(svg)}`),
        () => {},
      );
    return () => {
      shown = false;
    };
  }, [text]);
  return src ? <img className="qr" src={src} alt={`QR code for ${label}`} /> : <div className="qr" />;
}
