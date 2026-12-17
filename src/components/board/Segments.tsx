/**
 * 1.22.0: segment displays for the HUD, drawn as SVG (no font): 7-segment digits for the squawk,
 * 14-segment and a 5×7 dot matrix for words (the transponder mode, the lights). Unlit segments are
 * drawn faintly, as on a real display; they're decoration (the lit ones carry the meaning).
 */

/* ---------- 7 and 14 segments: lines in a 10 × 18 cell ---------- */

const L = 1, R = 9, T = 1, M = 9, B = 17, C = 5, g = 0.9, d = 1.4;
const SEG: Record<string, [number, number, number, number]> = {
  a: [L + g, T, R - g, T],
  b: [R, T + g, R, M - g],
  c: [R, M + g, R, B - g],
  d: [L + g, B, R - g, B],
  e: [L, M + g, L, B - g],
  f: [L, T + g, L, M - g],
  g1: [L + g, M, C - g, M],
  g2: [C + g, M, R - g, M],
  h: [L + d, T + d, C - d * 0.6, M - d],
  i: [C, T + g, C, M - g],
  j: [R - d, T + d, C + d * 0.6, M - d],
  k: [C - d * 0.6, M + d, L + d, B - d],
  l: [C, M + g, C, B - g],
  m: [C + d * 0.6, M + d, R - d, B - d],
};
const SEG7 = ["a", "b", "c", "d", "e", "f", "g1", "g2"];
const SEG14 = Object.keys(SEG);

/** Lit segments per character (7-segment uses g1 + g2 as its middle bar). */
const GLYPH: Record<string, string> = {
  "0": "a b c d e f", "1": "b c", "2": "a b g1 g2 e d", "3": "a b g2 g1 c d", "4": "f g1 g2 b c", "5": "a f g1 g2 c d",
  "6": "a f g1 g2 e c d", "7": "a b c", "8": "a b c d e f g1 g2", "9": "a b f g1 g2 c d",
  A: "a b c e f g1 g2", B: "a b c d i l g2", C: "a d e f", D: "a b c d i l", E: "a d e f g1 g2", F: "a e f g1",
  G: "a c d e f g2", H: "b c e f g1 g2", I: "a d i l", J: "b c d e", K: "e f g1 j m", L: "d e f", M: "b c e f h j",
  N: "b c e f h m", O: "a b c d e f", P: "a b e f g1 g2", Q: "a b c d e f m", R: "a b e f g1 g2 m", S: "a f g1 g2 c d",
  T: "a i l", U: "b c d e f", V: "e f k j", W: "b c e f k m", X: "h j k m", Y: "h j l", Z: "a j k d",
  "/": "j k", "-": "g1 g2", " ": "",
};

/* ---------- 5 × 7 dot matrix ---------- */

const DOTS: Record<string, string> = {
  A: "01110100011000111111100011000110001", B: "11110100011000111110100011000111110", C: "01110100011000010000100001000101110",
  D: "11110100011000110001100011000111110", E: "11111100001000011110100001000011111", F: "11111100001000011110100001000010000",
  G: "01110100011000010111100011000101111", H: "10001100011000111111100011000110001", I: "01110001000010000100001000010001110",
  K: "10001100101010011000101001001010001", L: "10000100001000010000100001000011111", M: "10001110111010110101100011000110001",
  N: "10001100011100110101100111000110001", O: "01110100011000110001100011000101110", P: "11110100011000111110100001000010000",
  R: "11110100011000111110101001001010001", S: "01111100001000001110000010000111110", T: "11111001000010000100001000010000100",
  U: "10001100011000110001100011000101110", V: "10001100011000110001100010101000100", W: "10001100011000110101101011010101010",
  X: "10001100010101000100010101000110001", Y: "10001100010101000100001000010000100", "/": "00001000100001000100010000100010000",
  "-": "00000000000000011111000000000000000", " ": "00000000000000000000000000000000000",
  "0": "01110100011001110101110011000101110", "1": "00100011000010000100001000010001110", "2": "01110100010000100010001000100011111",
  "3": "11111000100010000010000011000101110", "4": "00010001100101010010111110001000010", "5": "11111100001111000001000011000101110",
  "6": "00110010001000011110100011000101110", "7": "11111000010001000100010000100001000", "8": "01110100011000101110100011000101110",
  "9": "01110100011000101111000010001001100",
};

export type SegKind = "7" | "14" | "dot";

/**
 * Text on a segment display, every character in its own cell. `cells` pads (right-aligned for
 * digits, centred for words) so displays of one width line up; unlit segments show faintly.
 */
export function SegText({ text, kind, cells, className, label }: { text: string; kind: SegKind; cells?: number; className?: string; label?: string }) {
  const up = text.toUpperCase();
  const n = Math.max(cells ?? up.length, up.length);
  const pad = n - up.length;
  const chars = (kind === "7" ? " ".repeat(pad) + up : " ".repeat(Math.floor(pad / 2)) + up + " ".repeat(Math.ceil(pad / 2))).split("");
  const W = 12;
  return (
    <svg className={`sgd sgd-${kind}${className ? ` ${className}` : ""}`} viewBox={`0 0 ${n * W} 18`} role="img" aria-label={label ?? text}>
      {chars.map((ch, i) => (
        <g key={i} transform={`translate(${i * W + 1} 0)`}>
          {kind === "dot" ? <DotCell ch={ch} /> : <SegCell ch={ch} segs={kind === "7" ? SEG7 : SEG14} />}
        </g>
      ))}
    </svg>
  );
}

function SegCell({ ch, segs }: { ch: string; segs: string[] }) {
  const lit = new Set((GLYPH[ch] ?? "").split(" "));
  return (
    <>
      {segs.map((s) => {
        const [x1, y1, x2, y2] = SEG[s];
        return <line key={s} x1={x1} y1={y1} x2={x2} y2={y2} className={lit.has(s) ? "on" : "off"} />;
      })}
    </>
  );
}

function DotCell({ ch }: { ch: string }) {
  const rows = DOTS[ch] ?? DOTS[" "];
  const out = [];
  for (let r = 0; r < 7; r++)
    for (let c = 0; c < 5; c++) out.push(<circle key={`${r}-${c}`} cx={1 + c * 2} cy={1.4 + r * 2.53} r={0.78} className={rows[r * 5 + c] === "1" ? "on" : "off"} />);
  return <>{out}</>;
}
