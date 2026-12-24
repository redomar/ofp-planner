/**
 * 1.22.17: the stream maps' outline for a route the drawn one (Europe and the Mediterranean) doesn't
 * hold: the site's world outline in the same projection, centred on the route.
 */
import type { Outlines } from "../outlines";
import { EUROPE, onEurope, xy, type LatLon, type Projection } from "./parts";

const D = Math.PI / 180;
/** Past this far round the globe from the centre, the outline is held at the edge (the far side can't be drawn flat). */
const FAR = 140 * D;

/**
 * The picture to draw a route on: the drawn outline when it fits with room around it, else the world's. `roomy`:
 * something covers most of the map (the BRB window), so the route has to sit off to one side: the world's.
 */
export function projectionFor(way: LatLon[], roomy = false): Projection {
  if (!roomy && onEurope(way)) {
    const xs = way.map((p) => xy(p)[0]);
    if (Math.max(...xs) - Math.min(...xs) <= 600) return EUROPE;
  }
  const v = way.map(([la, lo]) => [Math.cos(la * D) * Math.cos(lo * D), Math.cos(la * D) * Math.sin(lo * D), Math.sin(la * D)]).reduce((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2]], [0, 0, 0]);
  const at = { la: Math.atan2(v[2], Math.hypot(v[0], v[1])) / D, lo: Math.atan2(v[1], v[0]) / D, k: EUROPE.k, ox: 0, oy: 0, w: 0, h: 0 };
  const pts = way.map((p) => xy(p, at));
  const span = (i: 0 | 1) => Math.max(...pts.map((p) => p[i])) - Math.min(...pts.map((p) => p[i]));
  const s = Math.max(430, span(0), span(1) * 1.4);
  return { ...at, ox: s * 5, oy: s * 5, w: s * 10, h: s * 10, max: s * 4 };
}

/** The outline's paths in a projection. */
export function worldPaths(o: Outlines, m: Projection): { land: string; borders: string } {
  const p = m.la * D;
  // a shape wholly past the edge would be drawn round it, and turn the land and the sea about (Antarctica from the north)
  let seen = false;
  const at = (lo: number, la: number): [number, number] => {
    const a = la * D,
      l = (lo - m.lo) * D,
      c = Math.sin(p) * Math.sin(a) + Math.cos(p) * Math.cos(a) * Math.cos(l);
    if (c > Math.cos(FAR)) {
      seen = true;
      return xy([la, lo], m);
    }
    const x = Math.cos(a) * Math.sin(l),
      y = Math.cos(p) * Math.sin(a) - Math.sin(p) * Math.cos(a) * Math.cos(l),
      n = Math.hypot(x, y) || 1,
      r = m.k * 2 * Math.sin(FAR / 2);
    return [m.ox + (x / n) * r, m.oy - (y / n) * r];
  };
  // only what can be on the map, and no finer than it shows
  const R = (m.max ?? m.w) * 1.1,
    fine = Math.max(0.4, (m.max ?? m.w) / 2400);
  const path = (lines: Float32Array[], close: boolean) =>
    lines
      .map((l) => {
        let d = "",
          near = false,
          px = NaN,
          py = NaN;
        seen = false;
        for (let i = 0; i < l.length; i += 2) {
          const [x, y] = at(l[i], l[i + 1]);
          if (Math.abs(x - m.ox) < R && Math.abs(y - m.oy) < R) near = true;
          if (Math.hypot(x - px, y - py) < fine && i < l.length - 2) continue;
          d += `${d ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
          px = x;
          py = y;
        }
        return near && seen ? d + (close ? "z" : "") : "";
      })
      .join("");
  return { land: path(o.coast, true), borders: path(o.borders, false) };
}

/** The same route's picture is the same object, so its outline is worked out once. */
const known = new Map<string, Projection>();
export function projectionOf(way: string, roomy = false): Projection {
  const key = `${roomy}${way}`;
  let m = known.get(key);
  if (!m) {
    m = projectionFor(JSON.parse(way) as LatLon[], roomy);
    if (known.size > 20) known.clear();
    known.set(key, m);
  }
  return m;
}
