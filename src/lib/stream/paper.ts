/**
 * Transavia's map: the land cut from sheets of green paper, the sea from white ones, each with its shadow. Which part
 * of the outline the map shows, and the lines the sheets are cut along; components/board/usePaperMap.ts draws them.
 */
import { xy, type LatLon, type Projection } from "./parts";

export interface PaperBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Units of the outline to one pixel of the map. */
  k: number;
}

/** The map on the page, and the part of it nothing covers (the same numbers go to kit().map). */
export const PAPER_MAP = { w: 1060, h: 1080, free: [0.14, 0.1, 0.9, 0.9] as [number, number, number, number] };

/** What the map shows, as kit().map works it out, and a little more on each side. */
export function paperBox(way: LatLon[], m: Projection): PaperBox {
  const { w, h, free: f } = PAPER_MAP;
  const cl = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const p = way.map((v) => xy(v, m));
  const xs = p.map((v) => cl(v[0], m.w)),
    ys = p.map((v) => cl(v[1], m.h));
  const a0 = Math.min(...xs),
    a1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  const W = Math.min(m.max ?? m.w, m.w, (m.h * w) / h, Math.max(((a1 - a0) * 1.5) / (f[2] - f[0]), (((y1 - y0) * 1.35) / (f[3] - f[1])) * (w / h), 430)),
    H = (W * h) / w,
    X = cl((a0 + a1) / 2 - W * ((f[0] + f[2]) / 2), m.w - W),
    Y = cl((y0 + y1) / 2 - H * ((f[1] + f[3]) / 2), m.h - H);
  return { x: X - W * 0.04, y: Y - H * 0.04, w: W * 1.08, h: H * 1.08, k: W / w };
}

/** The coast without the lines where the drawn outline ends (they are no coast, and get no cut edge). */
export function coastOf(land: string, m: Projection): string {
  const onEdge = (a: number[], b: number[]) => [0, 1].some((i) => [0, i ? m.h : m.w].some((e) => Math.abs(a[i] - e) < 0.6 && Math.abs(b[i] - e) < 0.6));
  return land
    .split(/(?=M)/)
    .map((s) => {
      const p = [...s.matchAll(/(-?[\d.]+)[ ,]+(-?[\d.]+)/g)].map((v) => [+v[1], +v[2]]);
      if (p.length < 2) return "";
      let d = "",
        pen = false;
      for (let i = 0; i < p.length; i++) {
        const a = p[i],
          c = p[(i + 1) % p.length];
        if (onEdge(a, c)) pen = false;
        else {
          d += `${pen ? "" : `M${a[0]} ${a[1]}`}L${c[0]} ${c[1]}`;
          pen = true;
        }
      }
      return d;
    })
    .join("");
}

/** The sheets from the bottom up: how far past the coast (or in from it, below 0) in pixels of the map, and the colour. */
export const SEA = "#c9f3dc";
export const SHEETS: [number, string][] = [
  [62, "#dcf8e8"],
  [35, "#ecfcf3"],
  [14, "#fbfffc"],
  [0, "#00d66c"],
  [-13, "#00bd63"],
  [-30, "#00a058"],
  [-52, "#00814a"],
  [-80, "#00623c"],
  [-112, "#054a31"],
];
