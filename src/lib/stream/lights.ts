/**
 * The city lights on Wizz Air's map: where it is full night, each roof tile is as bright as the share of the ground
 * behind it that is lit on NASA's picture of the Earth at night (public/stream/lights.webp, scripts/city-lights.py).
 */
import { sunAt, xy, type LatLon, type Projection } from "./parts";

const D = Math.PI / 180;
/** The map's roof tile in the outline's units (wizz.ts draws roof-w*.webp at a fifth of its size). */
export const TILE = { w: 12, row: 7.4, h: 17.6, sheetW: 216, sheetH: 177.6 } as const;
/** Full night: the sun this far below the horizon, where the map's dusk ends. The lights come up over one degree more. */
export const NIGHT = -15;

/** The lit share of the ground, 0 to 255: 0.1° to a cell, from 180° W and 75° N. */
export interface LightGrid {
  w: number;
  h: number;
  d: Uint8Array;
}
export const lightAt = (g: LightGrid, [la, lo]: LatLon) => {
  const j = Math.floor((75 - la) * 10),
    i = Math.floor((((lo + 180) % 360) + 360) * 10) % g.w;
  return j < 0 || j >= g.h ? 0 : g.d[j * g.w + i] / 255;
};

/** The place at a point of the picture (xy() the other way round). */
export function placeAt(px: number, py: number, m: Projection): LatLon {
  const x = (px - m.ox) / m.k,
    y = (m.oy - py) / m.k,
    r = Math.hypot(x, y);
  if (r < 1e-9) return [m.la, m.lo];
  const c = 2 * Math.asin(Math.min(1, r / 2)),
    p = m.la * D;
  return [Math.asin(Math.max(-1, Math.min(1, Math.cos(c) * Math.sin(p) + (y * Math.sin(c) * Math.cos(p)) / r))) / D, m.lo + Math.atan2(x * Math.sin(c), r * Math.cos(p) * Math.cos(c) - y * Math.sin(p) * Math.sin(c)) / D];
}

const shift = (row: number) => (row & 1 ? 0 : 0.5);
/** The tile seen at a point: [column, row]. Each hangs over the two below it, so the highest one there is on top. */
export function tileAt(x: number, y: number): [number, number] {
  const last = Math.floor(y / TILE.row);
  for (let q = Math.ceil((y - TILE.h) / TILE.row); q < last; q++) {
    const a = x / TILE.w - shift(q),
      c = Math.floor(a),
      u = ((a - c) * 2 - 1) * 0.97;
    if ((y - q * TILE.row) / TILE.h <= 1 - (1 - Math.sqrt(1 - u * u)) * (TILE.w / 2 / TILE.h)) return [c, q];
  }
  return [Math.floor(x / TILE.w - shift(last)), last];
}
/** The middle of the part of a tile that is seen. */
export const middle = (c: number, q: number): [number, number] => [(c + shift(q) + 0.5) * TILE.w, q * TILE.row + 13.2];

/** The seen part of a tile, `s` pixels to a unit, as shares of each pixel; (x, y) is its corner from the tile's middle. */
export function stencil(s: number) {
  const x = -TILE.w / 2 - 1,
    y = -13.2 - 1,
    w = Math.ceil((TILE.w + 2) * s),
    h = Math.ceil((TILE.h + 3) * s),
    d = new Float32Array(w * h),
    [mx, my] = middle(0, 0),
    N = 4;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let n = 0;
      for (let a = 0; a < N * N; a++) {
        const t = tileAt(mx + x + (i + ((a % N) + 0.5) / N) / s, my + y + (j + (Math.floor(a / N) + 0.5) / N) / s);
        if (t[0] === 0 && t[1] === 0) n++;
      }
      d[j * w + i] = n / (N * N);
    }
  return { x, y, w, h, d };
}
/** Places spread over the seen part of a tile, from its middle: every tile has the same shape. */
const SPREAD: [number, number][] = (() => {
  const s = stencil(0.75),
    out: [number, number][] = [];
  for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) if (s.d[j * s.w + i] >= 0.5) out.push([s.x + (i + 0.5) / 0.75, s.y + (j + 0.5) / 0.75]);
  return out;
})();

/** How much of the ground behind the seen part of a tile is lit, 0 to 1. */
export function litShare(g: LightGrid, m: Projection, c: number, q: number): number {
  const [mx, my] = middle(c, q);
  return SPREAD.reduce((n, [x, y]) => n + lightAt(g, placeAt(mx + x, my + y, m)), 0) / SPREAD.length;
}

/** The grid from the picture's pixels (RGBA, all grey). */
export function lightGrid(w: number, h: number, rgba: ArrayLike<number>): LightGrid {
  const d = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = rgba[i * 4];
  return { w, h, d };
}

/** How high the sun stands at a place, in degrees. */
export function sunHeight([la, lo]: LatLon, sun: LatLon): number {
  return Math.asin(Math.sin(la * D) * Math.sin(sun[0] * D) + Math.cos(la * D) * Math.cos(sun[0] * D) * Math.cos((lo - sun[1]) * D)) / D;
}
/** 0 until it is full night there, 1 a degree later. */
export const nightAt = (p: LatLon, sun: LatLon) => Math.max(0, Math.min(1, NIGHT - sunHeight(p, sun)));

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The part of the picture the map can show: all of Europe's, and round the route on a wider one. */
export function shownBox(way: LatLon[], m: Projection): Box {
  if (!m.max) return { x: 0, y: 0, w: m.w, h: m.h };
  const p = way.map((v) => xy(v, m)),
    span = (i: 0 | 1) => [Math.min(...p.map((v) => v[i])), Math.max(...p.map((v) => v[i]))],
    [x0, x1] = span(0),
    [y0, y1] = span(1);
  const w = Math.min(m.w, Math.max((x1 - x0) * 1.875, (y1 - y0) * 1.6, 430) * 1.1),
    h = w * 1.1;
  return { x: (x0 + x1 - w) / 2, y: (y0 + y1 - h) / 2, w, h };
}

let kept: { key: string; share: Float32Array } | null = null;
/** How bright each tile in the box is: its lit share where it is full night. Null when nothing is lit. */
export function tileLights(g: LightGrid, m: Projection, box: Box, utc: number) {
  const c0 = Math.floor(box.x / TILE.w) - 1,
    q0 = Math.floor(box.y / TILE.row) - 3,
    cols = Math.ceil(box.w / TILE.w) + 3,
    rows = Math.ceil(box.h / TILE.row) + 5,
    sun = sunAt(utc),
    key = JSON.stringify([m, box]);
  // the ground doesn't change: it is read once for a map, tile by tile as the night gets there
  if (kept?.key !== key) kept = { key, share: new Float32Array(cols * rows).fill(-1) };
  const { share } = kept,
    lit: [number, number, number][] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const [x, y] = middle(c0 + i, q0 + j),
        n = nightAt(placeAt(x, y, m), sun),
        at = j * cols + i;
      if (!n) continue;
      if (share[at] < 0) share[at] = litShare(g, m, c0 + i, q0 + j);
      if (share[at]) lit.push([x, y, n * share[at]]);
    }
  return lit.length ? { n: lit.length, each: (f: (x: number, y: number, share: number) => void) => lit.forEach((t) => f(...t)) } : null;
}
