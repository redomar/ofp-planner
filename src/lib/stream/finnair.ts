/**
 * Livery for Finnair: "Knotted". A ryijy is Finland's knotted rug, made row by row from the bottom up on warp
 * threads. Here a birch grove at night is on the loom while the flight boards, and the map, seen from above the Pole,
 * is knotted too, with the night in it where it is night now. No known rug, logo or lettering is copied.
 * (The drawing: scripts/craft-textures.py)
 */
import { b, greatCircle, ic, kv, kvs, range, svg, val, xy, JET, type Kit, type LatLon, type Projection, type Screens } from "./parts";

const D = Math.PI / 180;
const INK = "#0c0243";

/** The world from above the Pole, the route's middle straight down (north is up there, as people expect). */
export const POLE: Projection = { la: 90, lo: 0, k: 1000, ox: 2000, oy: 2000, w: 4000, h: 4000, max: 2300 };
/** A meridian is a turn of the same picture, so one outline serves every route. */
const at = (p: LatLon) => {
  const [x, y] = xy(p, POLE);
  return [x - POLE.ox, y - POLE.oy] as [number, number];
};
const turn = ([x, y]: [number, number], a: number): [number, number] => [x * Math.cos(a * D) - y * Math.sin(a * D), x * Math.sin(a * D) + y * Math.cos(a * D)];

/** Where it is night: everything over 90° from the point under the sun (to about a degree). */
export function nightPath(utc: number): string {
  const d = new Date(utc),
    day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5;
  const dec = -23.44 * Math.cos(((day + 10) / 365.25) * 2 * Math.PI) || 0.01;
  const sun = 180 - ((utc % 864e5) / 864e5) * 360;
  const edge = range(120, (i) => {
    const lo = i * 3 - 180;
    const [x, y] = at([Math.atan(-Math.cos((lo - sun) * D) / Math.tan((Math.abs(dec) < 0.4 ? 0.4 * Math.sign(dec) : dec) * D)) / D, lo]);
    return `${i ? "L" : "M"}${x.toFixed(0)} ${y.toFixed(0)}`;
  });
  // in the northern winter the Pole is in the night; in summer the night is all the rest
  return dec < 0 ? `${edge}z` : `M-2000-2000H2000V2000H-2000z${edge}z`;
}

export function finnair(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-ay">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "ay-pg");
  const way: LatLon[] = x.route && x.route.length > 1 ? x.route : greatCircle(x.p, x.q);

  /** The chart: the Pole at cx, cy (or the route in the middle of `free`), cut to a round 24-hour clock with `dial`. */
  const chart = (w: number, h: number, q: { cx?: number; cy?: number; free?: [number, number, number, number] }) => {
    const pts0 = way.map(at);
    const mid = pts0.reduce((a, c) => [a[0] + c[0], a[1] + c[1]], [0, 0]);
    const rot = 90 - Math.atan2(mid[1], mid[0]) / D;
    const pts = pts0.map((c) => turn(c, rot));
    const xs = pts.map((c) => c[0]),
      ys = pts.map((c) => c[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const f = q.free ?? [0, 0, w, h];
    const s = Math.min(2.6, (f[2] - f[0]) / Math.max(1, box[2] - box[0]), (f[3] - f[1]) / Math.max(1, box[3] - box[1]));
    const cx = q.cx ?? (f[0] + f[2]) / 2 - ((box[0] + box[2]) / 2) * s,
      cy = q.cy ?? (f[1] + f[3]) / 2 - ((box[1] + box[3]) / 2) * s;
    const P = ([a, c]: [number, number]) => [cx + a * s, cy + c * s] as [number, number];
    const line = (l: [number, number][]) => "M" + l.map((c) => P(c).map((v) => v.toFixed(1)).join(" ")).join("L");
    const here = x.pos ? turn(at(x.pos), rot) : null;
    let near = 0;
    if (here) pts.forEach((c, i) => { if (Math.hypot(c[0] - here[0], c[1] - here[1]) < Math.hypot(pts[near][0] - here[0], pts[near][1] - here[1])) near = i; });
    const flown = x.done >= 1 ? pts : here ? [...pts.slice(0, Math.max(1, near)), here] : null;
    const n0 = pts[Math.max(0, near - 1)],
      n1 = pts[Math.min(pts.length - 1, near + 1)];
    const ends = [[x.from, pts[0], pts[pts.length - 1]], [x.to, pts[pts.length - 1], pts[0]]] as [string, [number, number], [number, number]][];
    const K = 12;
    return (
      `<svg width="0" height="0" style="position:absolute"><filter id="ay-px" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood x="5" y="5" width="2" height="2" flood-color="#000"/><feComposite width="${K}" height="${K}"/><feTile result="t"/><feComposite in="SourceGraphic" in2="t" operator="in"/><feMorphology operator="dilate" radius="${K / 2 - 1}"/></filter></svg>` +
      `<div class="ay-wool">${svg(w, h, `<rect width="${w}" height="${h}" fill="var(--sea)"/><g transform="translate(${cx} ${cy}) rotate(${rot.toFixed(2)}) scale(${s})"><use href="#sd-geo" x="-2000" y="-2000" width="4000" height="4000"/>${x.utc ? `<path d="${nightPath(x.utc)}" fill="${INK}" fill-rule="evenodd" class="ay-night"/>` : ""}</g>`, "display:block;overflow:hidden")}</div><i class="ay-pile"></i>` +
      svg(
      w,
      h,
        `<path d="${line(pts)}" class="ay-way"/>${flown ? `<path d="${line(flown)}" class="ay-flown"/>` : ""}` +
        ends
          .map(([city, c, o], i) => {
            const n = city;
            const [a, d] = P(c),
              left = c[0] < o[0] || (c[0] === o[0] && !i);
            const tw = n.length * 21,
              out = left ? a - 26 - tw > f[0] - 60 : a + 26 + tw < f[2] + 60;
            const l = out ? left : !left;
            return `<circle cx="${a.toFixed(1)}" cy="${d.toFixed(1)}" r="11" class="ay-pt${i ? " to" : ""}"/><text x="${(a + (l ? -26 : 26)).toFixed(1)}" y="${(d + (out ? 12 : c[1] > o[1] ? 52 : -28)).toFixed(1)}" text-anchor="${l ? "end" : "start"}" class="ay-nm">${n}</text>`;
          })
          .join("") +
        (here && x.done > 0.02 && x.done < 0.99 ? `<g transform="translate(${P(here).map((v) => v.toFixed(1)).join(" ")}) rotate(${(Math.atan2(n1[1] - n0[1], n1[0] - n0[0]) / D).toFixed(1)}) scale(.68) translate(-50 -50)" class="ay-jet"><path d="${JET}"/></g>` : ""),
      "position:absolute;left:0;top:0;overflow:hidden",
      )
    );
  };

  /** A rug `done` of the way up its warp; `at`: which part of the grove (px from the left and the top, picture 1000 x 900 times `k`). */
  const rug = (l: number, y: number, w: number, h: number, done = 1, at: [number, number] = [0, 0], k = 1, fringe = 34) => {
    const row = 10 * k;
    return b(l, y, w, h, "ay-rug", `${done < 1 ? "<s></s>" : ""}<i style="background-size:${1000 * k}px;background-position:${-at[0]}px ${-at[1]}px;clip-path:inset(${(Math.round((h * (1 - done)) / row) * row).toFixed(0)}px 0 0)"></i>${fringe ? `<u style="height:${fringe}px;bottom:${2 - fringe}px"></u>` : ""}`);
  };
  /** The way as a border on the loom: knotted as far as the flight has come. */
  const woven = (w: number, h: number) => `<span class="ay-wv" style="width:${w}px;height:${h}px"><i style="clip-path:inset(0 ${(Math.round(((1 - x.done) * w) / 10) * 10).toFixed(0)}px 0 0)"></i></span>`;
  // the rug is off the loom by pushback
  const boarded = x.landed || !x.steps.length ? 1 : Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1)));
  const strip = () =>
    `<div class="slim ay-slim ${p.slimIs}"><b class="s-id">${x.flight}</b><span class="ay-pr"><b>${x.a}</b>${woven(p.len(x.strip.length > 3 ? 370 : 520), 36)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${p.rad()}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;
  const live = (n: string, h: string) => p.live(n, V(h));
  const facts = () => `${p.fpm ? `<p class="ay-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");

  return {
    S: () =>
      V(
        page() +
          b(90, 70, 780, 0, "", `<div class="ay-h1 fit" style="font-size:190px">${x.to}</div><div class="ay-sub fit" style="margin:14px 0 0 8px">${p.fromAt}</div>`) +
          b(98, 430, 760, 0, "ay-cd", `<small>${x.count[0]}</small><b class="fit ct" style="max-width:760px">${x.count[1]}</b>`) +
          rug(880, 0, 1040, 860, 0.45 + 0.55 * boarded, [0, 76], 1.04) +
          b(0, 900, 1920, 180, "ay-ft") +
          b(98, 936, 1724, 0, "ay-steps", !x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="${i === x.step ? "on" : i < x.step ? "past" : ""}"><u></u><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")),
      ),
    P: () =>
      V(
        page() +
          b(780, 0, 1140, 1080, "ay-ch", chart(1140, 1080, { free: [240, 210, 910, 850] })) +
          b(72, 74, 660, 0, "", `<div class="ay-h1 fit" style="font-size:128px">${x.to}</div><div class="ay-sub fit" style="margin:10px 0 0 6px">${p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)}</div>`) +
          p.win(78, 312, 640, 384, "rock.jpg", "ay-win") +
          b(78, 742, 640, 0, "ay-g2", kvs(x.pre)),
      ),
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        p.low(b(0, 860, p.W, 220, "ay-pg") + b(0, 860, p.W, 90, "", woven(p.W, 90)) + b(84, 968, p.W - 168, 0, "ay-ic", `<b>${x.flight}</b><span class="kv"><small>${x.from} to</small><b>${x.to}</b></span>${kvs(x.strip)}${kv(p.lands, x.eta)}`)),
      ),
    O: () => V(b(1450, 46 + p.under, 430, 0, "ay-to", p.shown((q) => `<div>${ic(q.icon, 70)}<p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () =>
      live(
        "touch.jpg",
        strip() +
          (p.fpm ? b(1470, p.down ? 836 : 754, 412, 210, "ay-ld", `<b>${p.fpm}<i>fpm</i></b><p>${p.join(p.feel, p.gText)}</p>`) : ""),
      ),
    C: () => live("sunset.jpg", b(90, 66, 1740, 0, "ay-h1 ay-on fit", x.big, "font-size:230px") + b(102, 330, 1700, 0, "ay-sub ay-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          rug(0, 430, 660, 616, 0.72, [480, 284]) +
          b(72, 40, 600, 0, "ay-h1", "Be right<br>back", "font-size:132px;line-height:1.02") +
          b(78, 340, 600, 0, "ay-sub fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}`) +
          p.win(724, 60, 1136, 639, "wing.jpg", "ay-win") +
          b(724, 748, 1136, 0, "ay-row", kvs(x.brb)) +
          b(724, 924, 1136, 0, "ay-ca", `A ryijy, the Finnish rug, is knotted by hand, row by row. This one waits too.${p.landing ? ` ${p.cap(p.landing)}.` : ""}`),
      ),
    E: () => {
      const said = `${x.flight} flew from ${x.from} to ${x.to}`;
      if (p.o.window)
        return V(
          page() +
            b(76, 50, 780, 0, "ay-h1 fit", "Thanks<br>for watching", "font-size:112px;line-height:1.02") +
            b(80, 300, 770, 0, "ay-sub fit", said) +
            b(80, 366, 770, 0, "ay-fx", facts()) +
            rug(0, 560, 850, 320, 1, [60, 460]) +
            p.gameWindow("ay-win") +
            (p.hasList ? b(900, 628, 960, 0, "ay-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            b(80, 930, 1780, 0, "ay-tot", total()),
        );
      return V(
        page() +
          b(80, 60, p.hasList ? 860 : 860, 0, "ay-h1 fit", "Thanks<br>for watching", `font-size:${p.hasList ? 132 : 144}px;line-height:1.02`) +
          b(86, p.hasList ? 350 : 386, 840, 0, "ay-sub fit", said) +
          b(86, p.hasList ? 424 : 462, 840, 0, "ay-fx", facts()) +
          (p.hasList ? b(1040, 70, 800, 0, "ay-bd", p.list("", 6)) + rug(0, 650, 1920, 220, 1, [0, 1270], 1.92) : rug(980, 0, 940, 860, 1, [40, 40]) + b(86, 690, 840, 0, "ay-pf", p.prof(840, 130, 1, { top: 30, j: 26 }))) +
          b(86, 924, 1754, 0, "ay-tot", total()),
      );
    },
  };
}
