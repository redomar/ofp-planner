/**
 * Livery for Finnair: "Over the top". The page is a chart of the world seen from above the North Pole
 * (Finnair flew to Tokyo over it in 1983, and again in 2022), with the night drawn where it is night now.
 * The strip counts the way in ticks, like the edge of a chart. No logo or lettering of the airline's is copied.
 */
import { b, greatCircle, ic, kv, kvs, range, svg, xy, JET, type Kit, type LatLon, type Projection, type Screens } from "./parts";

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
  const chart = (w: number, h: number, q: { cx?: number; cy?: number; free?: [number, number, number, number]; dial?: number }) => {
    const pts0 = way.map(at);
    const mid = pts0.reduce((a, c) => [a[0] + c[0], a[1] + c[1]], [0, 0]);
    const rot = 90 - Math.atan2(mid[1], mid[0]) / D;
    const pts = pts0.map((c) => turn(c, rot));
    const xs = pts.map((c) => c[0]),
      ys = pts.map((c) => c[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const f = q.free ?? [0, 0, w, h];
    const s = q.dial ? Math.min(0.95, (q.dial * 0.78) / Math.max(...pts.map((c) => Math.hypot(...c)))) : Math.min(2.6, (f[2] - f[0]) / Math.max(1, box[2] - box[0]), (f[3] - f[1]) / Math.max(1, box[3] - box[1]));
    const cx = q.cx ?? (f[0] + f[2]) / 2 - ((box[0] + box[2]) / 2) * s,
      cy = q.cy ?? (f[1] + f[3]) / 2 - ((box[1] + box[3]) / 2) * s;
    const P = ([a, c]: [number, number]) => [cx + a * s, cy + c * s] as [number, number];
    const line = (l: [number, number][]) => "M" + l.map((c) => P(c).map((v) => v.toFixed(1)).join(" ")).join("L");
    const r = (la: number) => 2 * POLE.k * Math.sin(((90 - la) / 2) * D) * s;
    const R = r(0);
    const here = x.pos ? turn(at(x.pos), rot) : null;
    let near = 0;
    if (here) pts.forEach((c, i) => { if (Math.hypot(c[0] - here[0], c[1] - here[1]) < Math.hypot(pts[near][0] - here[0], pts[near][1] - here[1])) near = i; });
    const flown = x.done >= 1 ? pts : here ? [...pts.slice(0, Math.max(1, near)), here] : null;
    const n0 = pts[Math.max(0, near - 1)],
      n1 = pts[Math.min(pts.length - 1, near + 1)];
    const ends = [[x.from, pts[0], pts[pts.length - 1]], [x.to, pts[pts.length - 1], pts[0]]] as [string, [number, number], [number, number]][];
    return svg(
      w,
      h,
      (q.dial ? `<clipPath id="ay-cp"><circle cx="${cx}" cy="${cy}" r="${q.dial}"/></clipPath><g clip-path="url(#ay-cp)">` : "<g>") +
      `<g transform="translate(${cx} ${cy}) rotate(${rot.toFixed(2)}) scale(${s})"><use href="#sd-geo" x="-2000" y="-2000" width="4000" height="4000"/>${x.utc ? `<path d="${nightPath(x.utc)}" fill="${INK}" fill-rule="evenodd" class="ay-night"/>` : ""}</g>` +
        `<g fill="none" stroke="var(--grid)" stroke-width="1.500">${range(8, (i) => `<circle cx="${cx}" cy="${cy}" r="${r(80 - i * 10).toFixed(1)}"/>`)}${range(24, (i) => {
          const a = (rot + i * 15 + 90) * D;
          return `<path d="M${(cx + Math.cos(a) * r(i % 2 ? 80 : 89)).toFixed(1)} ${(cy + Math.sin(a) * r(i % 2 ? 80 : 89)).toFixed(1)}L${(cx + Math.cos(a) * R).toFixed(1)} ${(cy + Math.sin(a) * R).toFixed(1)}"/>`;
        })}</g><circle cx="${cx}" cy="${cy}" r="7" fill="${INK}"/></g>` +
        (q.dial && x.utc
          ? `<circle cx="${cx}" cy="${cy}" r="${q.dial}" fill="none" stroke="${INK}" stroke-width="3"/>` + range(24, (i) => {
              // the time by the sun along each meridian: the chart as a 24-hour clock
              const lo = i * 15,
                hr = (((Math.round((x.utc! % 864e5) / 36e5 + i) % 24) + 24) % 24).toString().padStart(2, "0"),
                a = (rot - lo + 90) * D;
              return `<text x="${(cx + Math.cos(a) * (q.dial! + 34)).toFixed(1)}" y="${(cy + Math.sin(a) * (q.dial! + 34) + 10).toFixed(1)}" text-anchor="middle" class="ay-hr">${hr}</text>`;
            })
          : "") +
        `<path d="${line(pts)}" class="ay-way"/>${flown ? `<path d="${line(flown)}" class="ay-flown"/>` : ""}` +
        ends
          .map(([city, c, o], i) => {
            const n = q.dial ? [x.a, x.b][i] : city;
            const [a, d] = P(c),
              left = c[0] < o[0] || (c[0] === o[0] && !i);
            const tw = n.length * 21,
              out = left ? a - 26 - tw > f[0] - 60 : a + 26 + tw < f[2] + 60;
            const l = out ? left : !left;
            return `<circle cx="${a.toFixed(1)}" cy="${d.toFixed(1)}" r="11" class="ay-pt${i ? " to" : ""}"/><text x="${(a + (l ? -26 : 26)).toFixed(1)}" y="${(d + (out ? 12 : c[1] > o[1] ? 52 : -28)).toFixed(1)}" text-anchor="${l ? "end" : "start"}" class="ay-nm">${n}</text>`;
          })
          .join("") +
        (here && x.done > 0.02 && x.done < 0.99 ? `<g transform="translate(${P(here).map((v) => v.toFixed(1)).join(" ")}) rotate(${(Math.atan2(n1[1] - n0[1], n1[0] - n0[0]) / D).toFixed(1)}) scale(.68) translate(-50 -50)" class="ay-jet"><path d="${JET}"/></g>` : ""),
      "display:block;overflow:hidden",
    );
  };

  /** The way as the scale on a chart's edge: thick as far as the flight has come. */
  const ticks = (w: number, n: number) =>
    svg(w, 34, range(n + 1, (i) => `<path d="M${(2 + (i * (w - 4)) / n).toFixed(1)} ${i % 5 ? 10 : 2}V32" class="ay-tk${i <= x.done * n && x.done > 0 ? " on" : ""}"/>`), "display:block;flex:none");
  const strip = () =>
    `<div class="slim ay-slim ${p.o.strip === "top" ? "up" : ""}"><b class="s-id">${x.flight}</b><span class="ay-pr"><b>${x.a}</b>${ticks(560, 40)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${v[1]}${v[2] ? `<i>${v[2]}</i>` : ""}</b></span>`).join("")}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;
  const live = (n: string, h: string) => p.live(n, V(h));
  const facts = () => `${p.fpm ? `<p class="ay-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");

  return {
    S: () =>
      V(
        page() +
          b(700, 0, 1220, 900, "ay-ch", chart(1220, 900, { cx: 700, cy: 236, dial: 600 })) +
          b(90, 84, 640, 0, "", `<div class="ay-h1 fit" style="font-size:190px">${x.to}</div><div class="ay-sub fit" style="margin:14px 0 0 8px">from ${x.from}${x.dep ? ` at ${x.dep}` : ""}</div>`) +
          b(98, 470, 640, 0, "ay-cd", `<small>${x.count[0]}</small><b class="fit ct" style="max-width:640px">${x.count[1]}</b>`) +
          b(0, 900, 1920, 180, "ay-ft") +
          b(98, 936, 1724, 0, "ay-steps", !x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="${i === x.step ? "on" : i < x.step ? "past" : ""}"><u></u><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")),
      ),
    P: () =>
      V(
        page() +
          b(760, 0, 1160, 1080, "ay-ch", chart(1160, 1080, { free: [250, 210, 930, 850] })) +
          b(72, 74, 660, 0, "", `<div class="ay-h1 fit" style="font-size:128px">${x.to}</div><div class="ay-sub fit" style="margin:10px 0 0 6px">${p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)}</div>`) +
          p.win(78, 312, 640, 384, "rock.jpg", "ay-win") +
          b(78, 742, 640, 0, "ay-g2", kvs(x.pre)),
      ),
    F: () => live("cruise.jpg", strip()),
    I: () => {
      // the edge of the globe, with the route along it
      const R = 3400,
        cy = 878 + R,
        a = (t: number) => (-90 + (t - 0.5) * 22) * D,
        pt = (t: number, r = R) => `${(960 + Math.cos(a(t)) * r).toFixed(1)} ${(cy + Math.sin(a(t)) * r).toFixed(1)}`;
      return live(
        "cruise.jpg",
        svg(
          1920,
          1080,
          `<circle cx="960" cy="${cy}" r="${R + 44}" fill="#fff"/><g fill="none" stroke="var(--grid)" stroke-width="1.500">${range(3, (i) => `<circle cx="960" cy="${cy}" r="${R - 40 - i * 62}"/>`)}${range(25, (i) => `<path d="M${pt(-0.7 + i * 0.1, R - 40)}L${pt(-0.7 + i * 0.1, R - 400)}"/>`)}</g><path d="M${pt(0)}A${R} ${R} 0 0 1 ${pt(1)}" class="ay-way"/><path d="M${pt(0)}A${R} ${R} 0 0 1 ${pt(Math.max(0.001, x.done))}" class="ay-flown"/><circle cx="${pt(0).split(" ")[0]}" cy="${pt(0).split(" ")[1]}" r="11" class="ay-pt"/><circle cx="${pt(1).split(" ")[0]}" cy="${pt(1).split(" ")[1]}" r="11" class="ay-pt to"/>${x.done > 0.01 && x.done < 0.99 ? `<g transform="translate(${pt(x.done)}) rotate(${((x.done - 0.5) * 22).toFixed(1)}) scale(.8) translate(-50 -50)" class="ay-jet"><path d="${JET}"/></g>` : ""}`,
          "position:absolute;left:0;top:0",
        ) +
          b(90, 908, 200, 0, "ay-code", x.a) +
          b(1630, 908, 200, 0, "ay-code r", x.b) +
          b(330, 958, 1260, 0, "ay-ic", `<b>${x.flight}</b>${kvs(x.strip)}${kv(p.lands, x.eta)}`),
      );
    },
    O: () => V(b(1450, 46 + p.down, 430, 0, "ay-to", p.shown((q) => `<div>${ic(q.icon, 70)}<p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () =>
      live(
        "touch.jpg",
        strip() +
          (p.fpm ? b(1470, p.down ? 836 : 754, 412, 210, "ay-ld", `<b>${p.fpm}<i>fpm</i></b><p>${p.join(p.feel, p.gText)}</p>${svg(412, 52, `<g stroke="#fff" stroke-width="2" opacity=".5">${range(9, (i) => `<path d="M${206 + (i - 4) * 14} 0L${206 + (i - 4) * 62} 52"/>`)}</g>`, "position:absolute;left:0;bottom:0")}`) : ""),
      ),
    C: () => live("sunset.jpg", b(90, 66, 1740, 0, "ay-h1 ay-on fit", x.big, "font-size:230px") + b(102, 330, 1700, 0, "ay-sub ay-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          b(0, 460, 690, 620, "ay-ch", chart(690, 620, { free: [150, 120, 560, 520] })) +
          b(72, 62, 600, 0, "ay-h1", "Be right<br>back", "font-size:132px;line-height:1.02") +
          b(78, 372, 600, 0, "ay-sub fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          p.win(724, 60, 1136, 639, "wing.jpg", "ay-win") +
          b(724, 740, 1136, 0, "ay-row", kvs(x.brb)),
      ),
    E: () => {
      const seal = (s: number) => svg(300, 300, `<circle cx="150" cy="150" r="146" fill="${INK}"/><g fill="none" stroke="#fff" opacity=".45" stroke-width="1.500">${range(4, (i) => `<circle cx="150" cy="150" r="${22 + i * 26}"/>`)}${range(24, (i) => `<path d="M150 ${i % 2 ? 128 : 146}V50" transform="rotate(${i * 15} 150 150)"/>`)}</g><g transform="translate(150 150) rotate(-38) scale(1.150) translate(-50 -50)" fill="#fff" stroke="${INK}" stroke-width="7" paint-order="stroke"><path d="${JET}"/></g><path id="ay-sl" d="M150 150m-121 0a121 121 0 0 1 242 0" fill="none"/><path id="ay-sm" d="M150 150m-133 0a133 133 0 0 0 266 0" fill="none"/><g fill="#fff" class="ay-st" text-anchor="middle"><text><textPath href="#ay-sl" startOffset="50%">${x.flight}</textPath></text><text><textPath href="#ay-sm" startOffset="50%">${x.a} – ${x.b}</textPath></text></g>`, `display:block;width:${s}px;height:${s}px`);
      const said = `${x.flight} flew from ${x.from} to ${x.to}`;
      if (p.o.window)
        return V(
          page() +
            b(28, 28, 1864, 1024, "ay-cert") +
            b(76, 70, 780, 0, "ay-h1 fit", "Thanks<br>for watching", "font-size:112px;line-height:1.02") +
            b(80, 322, 770, 0, "ay-sub fit", said) +
            b(80, 392, 770, 0, "ay-fx", facts()) +
            b(80, 600, 270, 270, "", seal(270)) +
            p.gameWindow("ay-win") +
            (p.hasList ? b(900, 628, 940, 0, "ay-bd", p.list()) : b(900, 626, 940, 250, "", p.flown())) +
            b(80, 908, 1760, 0, "ay-tot", total()),
        );
      return V(
        page() +
          b(28, 28, 1864, 1024, "ay-cert") +
          b(96, 96, p.hasList ? 860 : 1300, 0, "ay-h1 fit", "Thanks<br>for watching", `font-size:${p.hasList ? 132 : 150}px;line-height:1.02`) +
          b(102, p.hasList ? 398 : 436, 840, 0, "ay-sub fit", said) +
          b(102, p.hasList ? 480 : 512, 840, 0, "ay-fx", facts()) +
          (p.hasList ? b(1010, 356, 800, 0, "ay-bd", p.list("", 5)) + b(1590, 84, 220, 220, "", seal(220)) : b(1410, 96, 400, 400, "", seal(400))) +
          b(102, 700, 1708, 0, "ay-pf", p.prof(1708, 160, 1, { top: 40, j: 26 })) +
          b(102, 890, 1708, 0, "ay-tot", total()),
      );
    },
  };
}
