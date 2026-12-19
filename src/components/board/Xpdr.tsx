/**
 * 1.22.1: the HUD's transponder block, the mode over the squawk, ported as-is from the owner's
 * approved sketches (14G squawk, 14H–14K mode) as the PC sent them. Sizes are the sketch's px
 * (1x at 960 × 540) times the HUD's `--p`, so the block always fits its 36 px bar (mode window 15 +
 * gap 2 + squawk window 18 = 35). Everything is display:block with line-height 0 (an inline SVG's
 * baseline gap is what clipped it), and the glow is a CSS drop-shadow, so the block doesn't clip.
 */
import type { CSSProperties } from "react";
import type { XpdrMode } from "@/lib/feed/core";
import type { HudSeg } from "@/lib/board/looks";

type Colours = { on: string; off: string; glow: string | null };
export const COLOURS: Record<"green" | "amber" | "orange" | "white", Colours> = {
  green: { on: "#8ff5b8", off: "rgba(120,240,170,.10)", glow: "rgba(80,220,140,.55)" },
  amber: { on: "#ffc861", off: "rgba(255,190,80,.12)", glow: "rgba(255,190,80,.6)" },
  orange: { on: "#ff7a3d", off: "rgba(255,122,61,.12)", glow: "rgba(255,122,61,.6)" },
  white: { on: "#f2f3f5", off: "rgba(255,255,255,.08)", glow: null },
};

/** n sketch px. */
const px = (n: number) => `calc(var(--p) * ${n})`;
const WIN: CSSProperties = { display: "block", lineHeight: 0, padding: `${px(1)} ${px(3)}`, background: "#0b0d0f", border: `${px(1)} solid #33373c`, borderRadius: px(2) };
const glow = (c: Colours) => (c.glow ? `drop-shadow(0 0 ${px(2)} ${c.glow})` : undefined);

/* ---------- 7-segment squawk (14G): digit cell 9 wide, 13 pitch, 16 tall; viewBox 0 0 48 16 ---------- */
const SEG7: Record<string, (x: number) => string> = {
  a: (x) => `M${x + 1} 0h7l-1 2h-5z`,
  b: (x) => `M${x + 9} 1v6l-2 -1v-4z`,
  c: (x) => `M${x + 9} 9v6l-2 -1v-4z`,
  d: (x) => `M${x + 1} 16h7l-1 -2h-5z`,
  e: (x) => `M${x} 9v6l2 -1v-4z`,
  f: (x) => `M${x} 1v6l2 -1v-4z`,
  g: (x) => `M${x + 1} 8l1 -1h5l1 1l-1 1h-5z`,
};
const DIGITS: Record<string, string> = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };

export function SquawkSvg({ code, c = COLOURS.amber, dim }: { code: string; c?: Colours; dim?: boolean }) {
  let lit = "", off = "";
  [...code.padStart(4, "0")].forEach((ch, n) => {
    const x = n * 13, on = DIGITS[ch] ?? "";
    for (const k of "abcdefg") {
      if (on.includes(k)) lit += SEG7[k](x);
      else off += SEG7[k](x);
    }
  });
  return (
    <svg width="42" height="14" viewBox="0 0 48 16" role="img" aria-label={`Squawk ${code}`} style={{ display: "block", width: px(42), height: px(14), filter: dim ? undefined : glow(c), opacity: dim ? 0.45 : undefined }}>
      <path d={off} fill={c.off} />
      <path d={lit} fill={c.on} />
    </svg>
  );
}

/* ---------- 14-segment mode (14H, 14I, 14K): cell 6 × 10 units, 1.6 gap ---------- */
const SEG14: Record<string, [number, number, number, number]> = {
  a: [1, 0.5, 5, 0.5], d: [1, 9.5, 5, 9.5],
  f: [0.5, 1, 0.5, 4.5], e: [0.5, 5.5, 0.5, 9], b: [5.5, 1, 5.5, 4.5], c: [5.5, 5.5, 5.5, 9],
  g1: [1, 5, 2.8, 5], g2: [3.2, 5, 5, 5], i: [3, 1, 3, 4.5], l: [3, 5.5, 3, 9],
  h: [1, 1.2, 2.7, 4.4], j: [5, 1.2, 3.3, 4.4], k: [2.7, 5.6, 1, 8.8], m: [3.3, 5.6, 5, 8.8],
};
const F14: Record<string, string> = {
  T: "a i l", A: "a b c e f g1 g2", R: "a b e f g1 g2 m", "/": "j k", L: "d e f",
  S: "a f g1 g2 c d", B: "a b c d i l g2", Y: "h j l", O: "a b c d e f", N: "b c e f h m", " ": "",
};

function Seg14Svg({ text, c }: { text: string; c: Colours }) {
  const cw = 6, gap = 1.6, vw = text.length * cw + (text.length - 1) * gap;
  const lit: [number, number, number, number][] = [], off: [number, number, number, number][] = [];
  [...text].forEach((ch, n) => {
    const x0 = n * (cw + gap), on = (F14[ch] ?? "").split(" ");
    for (const [s, [x1, y1, x2, y2]] of Object.entries(SEG14)) (on.includes(s) ? lit : off).push([x0 + x1, y1, x0 + x2, y2]);
  });
  const lines = (ls: [number, number, number, number][]) => ls.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1.toFixed(1)} y1={y1} x2={x2.toFixed(1)} y2={y2} />);
  return (
    <svg width="42" height="11" viewBox={`-0.6 -0.2 ${vw + 1.2} 10.4`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Transponder mode ${text.trim()}`} style={{ display: "block", width: px(42), height: px(11), filter: glow(c) }}>
      <g stroke={c.off} strokeWidth={1.1} strokeLinecap="round">
        {lines(off)}
      </g>
      <g stroke={c.on} strokeWidth={1.1} strokeLinecap="round">
        {lines(lit)}
      </g>
    </svg>
  );
}

/* ---------- 5 × 7 dot matrix mode (14J) ---------- */
const DOTS: Record<string, string[]> = {
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"], A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"], "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"], O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"], S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"], Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  " ": Array(7).fill("00000"),
};

function DotsSvg({ text, c }: { text: string; c: Colours }) {
  const cols = text.length * 5 + (text.length - 1);
  const on: [number, number][] = [], off: [number, number][] = [];
  [...text].forEach((ch, n) => (DOTS[ch] ?? DOTS[" "]).forEach((row, r) => [...row].forEach((bit, k) => (bit === "1" ? on : off).push([n * 6 + k + 0.5, r + 0.5]))));
  const dots = (ds: [number, number][]) => ds.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r={0.42} />);
  return (
    <svg width="42" height="11" viewBox={`0 0 ${cols} 7`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Transponder mode ${text.trim()}`} style={{ display: "block", width: px(42), height: px(11), filter: glow(c) }}>
      <g fill={c.off}>{dots(off)}</g>
      <g fill={c.on}>{dots(on)}</g>
    </svg>
  );
}

/** Five cells for every mode, so each one has the same letter size. */
const MODE_TEXT: Record<XpdrMode, string> = { "TA/RA": "TA/RA", TA: " TA  ", ALT: " ALT ", ON: " ON  ", STBY: "STBY " };

/** h green 14-seg window, i amber 14-seg window (STBY orange), j dot matrix window, k 14-seg without a window. */
function modeColours(mode: XpdrMode, style: HudSeg): Colours {
  if (style === "i") return mode === "STBY" ? COLOURS.orange : COLOURS.amber;
  if (mode === "STBY") return COLOURS.amber;
  if (mode === "TA/RA" || mode === "TA") return COLOURS.green;
  return COLOURS.white;
}

/** The radio end's transponder block: the mode (when OFP Tower sends it) over the squawk. */
export function XpdrBlock({ mode, code, style = "h", off, ident }: { mode: XpdrMode | null; code: string; style?: HudSeg; off?: boolean; ident?: boolean }) {
  const t = mode ? MODE_TEXT[mode] : null;
  const c = mode ? modeColours(mode, style) : null;
  const glyph = t && c ? (style === "j" ? <DotsSvg text={t} c={c} /> : <Seg14Svg text={t} c={c} />) : null;
  return (
    <div className="hud-xpdr" style={{ display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", gap: px(2), padding: `0 ${px(10)}`, borderLeft: `${px(1)} solid #3a3e44`, lineHeight: 0, overflow: "visible" }}>
      {glyph && (style === "k" ? glyph : <span style={WIN}>{glyph}</span>)}
      {/* 1.22.8: IDENT lights the squawk's window while it's on */}
      <span className={ident ? "hud-ident" : undefined} style={ident ? { ...WIN, borderColor: COLOURS.amber.on, boxShadow: `0 0 ${px(6)} ${COLOURS.amber.on}`, background: "#2a1f05" } : WIN} title={ident ? "IDENT" : undefined}>
        <SquawkSvg code={code} dim={off} />
      </span>
    </div>
  );
}
