import { useId } from "react";

/**
 * The kolo: a clay money box that fills in bands, one per sibling, against a
 * dashed line for what the month needs. Drawn in a 200 × 240 box.
 */
export const BODY =
  "M78 30C78 44 74 52 62 60C26 78 10 112 12 148C14 196 52 222 100 222C148 222 186 196 188 148C190 112 174 78 138 60C126 52 122 44 122 30Z";
const TOP = 30;
const BOTTOM = 222;
const H = BOTTOM - TOP;

/**
 * One colour per family member, in this fixed order (checked for colour-blind
 * separation with the dataviz palette validator). Members past the sixth share
 * a neutral gray and are always named next to it. The logo keeps its own colours.
 */
export const BAND_COLORS = ["#C4572E", "#2F7FC8", "#C9922A", "#2E8B5A", "#9A4FB0", "#14A0A0"];
const OTHER = "#8A8F9E";
export const bandColor = (i: number) =>
  i >= 0 && i < BAND_COLORS.length ? (BAND_COLORS[i] as string) : OTHER;
/** A member's colour, by their place in the pot, so it is the same on every screen. */
export const memberColor = (members: { addr: string }[], addr: string | null) =>
  bandColor(members.findIndex((m) => m.addr === addr));

export interface Band {
  key: string;
  value: bigint;
  color: string;
}

export function Kolo({ bands, target, label }: { bands: Band[]; target: bigint; label: string }) {
  const clip = useId();
  const total = bands.reduce((a, b) => a + (b.value > 0n ? b.value : 0n), 0n);
  const cap = Number(total > target ? total : target) * 1.12 || 1;
  let y = BOTTOM;
  const rects = bands.map((b) => {
    const h = (Number(b.value > 0n ? b.value : 0n) / cap) * H;
    y -= h;
    return { ...b, y, h };
  });
  const targetY = target > 0n ? BOTTOM - (Number(target) / cap) * H : null;
  return (
    <svg className="kolo" viewBox="0 0 200 240" role="img" aria-label={label}>
      <defs>
        <clipPath id={clip}>
          <path d={BODY} />
        </clipPath>
      </defs>
      <rect x="70" y="216" width="60" height="12" rx="4" fill="#1C2545" />
      <path d={BODY} fill="#F1E4DA" />
      <g clipPath={`url(#${clip})`}>
        {rects.map((r) => (
          <rect key={r.key} className="band" x="0" y={r.y} width="200" height={r.h} fill={r.color} />
        ))}
        {rects.slice(0, -1).map((r) => (
          <line key={`${r.key}-edge`} x1="0" x2="200" y1={r.y} y2={r.y} stroke="#F6F4F1" strokeWidth="1.5" />
        ))}
      </g>
      <path d={BODY} fill="none" stroke="#1C2545" strokeWidth="4" strokeLinejoin="round" />
      <rect x="68" y="20" width="64" height="14" rx="6" fill="#1C2545" />
      <rect x="88" y="24" width="24" height="5" rx="2.5" fill="#F6F4F1" />
      {targetY !== null && (
        <g>
          <line
            x1="2"
            x2="198"
            y1={targetY}
            y2={targetY}
            stroke="#1C2545"
            strokeWidth="2"
            strokeDasharray="6 5"
          />
          <circle cx="196" cy={targetY} r="4" fill="#1C2545" />
        </g>
      )}
    </svg>
  );
}

/** The mark: a kolo filling in three family colours (also the favicon). */
export function Mark({ size = 28 }: { size?: number }) {
  const clip = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 200 240" aria-hidden="true" className="mark">
      <defs>
        <clipPath id={clip}>
          <path d={BODY} />
        </clipPath>
      </defs>
      <path d={BODY} fill="#F1E4DA" />
      <g clipPath={`url(#${clip})`}>
        <rect x="0" y="176" width="200" height="50" fill="#C4572E" />
        <rect x="0" y="134" width="200" height="42" fill="#D99A2B" />
        <rect x="0" y="100" width="200" height="34" fill="#3E7A5A" />
      </g>
      <path d={BODY} fill="none" stroke="#1C2545" strokeWidth="14" strokeLinejoin="round" />
      <rect x="62" y="14" width="76" height="24" rx="10" fill="#1C2545" />
    </svg>
  );
}

/** The logo: "carepot" with the o of pot drawn as the kolo. Screen readers hear "Carepot". */
export function Wordmark() {
  return (
    <span className="wordmark">
      <span aria-hidden="true">
        carep
        <Mark size={0} />t
      </span>
      <span className="visually-hidden">Carepot</span>
    </span>
  );
}
