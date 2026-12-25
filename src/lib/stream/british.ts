/**
 * Livery for British Airways: "The Flag Loft". Its tail is named after Chatham Dockyard, where women sewed the Navy's
 * flags. The page is flag cloth in breadths, the strips such flags were made up from. Boarding sews a Union Flag from
 * its 31 pieces, in the order a flag maker joins them, and the way flown is a red band stitched down between white ones.
 * The flag is the public one, flat, as it is made: not the airline's tail, ribbon, arms or lettering. (Cloth: scripts/craft-textures.py)
 */
import { b, ic, kv, kvs, val, type Kit, type Screens } from "./parts";

type Pt = [number, number];
const W = 1800,
  H = 900;
/** What is left of a polygon on the side of a line where a·x + b·y + c is not negative. */
const half = (l: Pt[], a: number, bb: number, c: number): Pt[] => {
  const v = (p: Pt) => a * p[0] + bb * p[1] + c;
  return l.flatMap((p, i) => {
    const q = l[(i + 1) % l.length],
      s = v(p),
      e = v(q),
      cut: Pt = [p[0] + ((q[0] - p[0]) * s) / (s - e), p[1] + ((q[1] - p[1]) * s) / (s - e)];
    return [...(s >= 0 ? [p] : []), ...(s >= 0 !== e >= 0 ? [cut] : [])];
  });
};
/** The 31 pieces in sewing order: the quarters, then the white borders, then the red bands. */
const PIECES = (() => {
  const L = Math.hypot(W, H),
    c = W / L,
    s = H / L,
    O = H / 6,
    R = H / 10;
  const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  // bands across a quarter, counted from the diagonal: the broad white, the red, the narrow white, and a blue on either side
  const bands: [number, number][] = [[H / 10, 9999], [-9999, -H / 10], [0, H / 10], [-H / 15, 0], [-H / 10, -H / 15]];
  const quarter = (left: boolean, top: boolean) => {
    const box = rect(left ? 0 : W / 2 + O, top ? 0 : H / 2 + O, left ? W / 2 - O : W, top ? H / 2 - O : H),
      k = left ? 1 : -1;
    // px above the diagonal here, turned over at the fly
    const a = (left === top ? s : -s) * k,
      e = -c * k,
      f = (left === top ? 0 : W * s) * k;
    return bands.map(([lo, hi]) => half(half(box, a, e, f - lo), -a, -e, hi - f));
  };
  const q = [quarter(true, true), quarter(false, false), quarter(false, true), quarter(true, false)];
  const l: Pt[][] = [];
  // the quarters go on together, so that the picture grows evenly
  for (let i = 0; i < 5; i++) for (const k of q) l.push(k[i]);
  for (const top of [true, false])
    for (const left of [true, false]) {
      const y = top ? H / 2 - O : H / 2 + R,
        x = left ? W / 2 - O : W / 2 + R;
      l.push(rect(left ? 0 : W / 2 + R, y, left ? W / 2 - R : W, y + O - R), rect(x, top ? 0 : H / 2 + O, x + O - R, top ? H / 2 - O : H));
    }
  l.push(rect(W / 2 - R, 0, W / 2 + R, H / 2 - R), rect(W / 2 - R, H / 2 + R, W / 2 + R, H), rect(0, H / 2 - R, W, H / 2 + R));
  return l;
})();
const path = (l: Pt[]) => `M${l.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L")}z`;
const mid = (l: Pt[]): Pt => [l.reduce((a, p) => a + p[0], 0) / l.length, l.reduce((a, p) => a + p[1], 0) / l.length];

export function british(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-ba">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "bw-pg");
  const live = (n: string, h: string) => p.live(n, V(h));
  const boarded = !x.steps.length || x.landed ? 1 : Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1)));

  /**
   * The flag on the loft's table, `h` px high with its canvas and rope, its first piece at l, t. `n` of its pieces are sewn;
   * the rest are chalked on the cloth, and the one in hand is held by pins.
   */
  const flag = (l: number, t: number, h: number, n = 31) => {
    const k = h / H,
      whole = n >= 31,
      next = PIECES[n];
    const pin = ([px, py]: Pt, a: number, c: string) => `<g transform="translate(${px.toFixed(0)} ${py.toFixed(0)}) rotate(${a})"><path d="M-26 0H26" class="pin"/><circle cx="26" r="7.5" fill="${c}"/><circle cx="24" cy="-2.500" r="2.200" fill="#fff" opacity=".8"/></g>`;
    const pins = () => {
      const m = mid(next),
        long = next.map((q, i) => [q, next[(i + 1) % next.length]] as const).sort((a, c) => Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) - Math.hypot(a[1][0] - a[0][0], a[1][1] - a[0][1]))[0];
      const dx = long[1][0] - long[0][0],
        dy = long[1][1] - long[0][1],
        turn = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      return [-0.34, -0.12, 0.12, 0.34].map((f, i) => pin([m[0] + dx * f * 0.55, m[1] + dy * f * 0.55], turn + (i % 2 ? 9 : -7), ["#e8344a", "#f3efe2", "#8fc1ee", "#f3efe2"][i])).join("");
    };
    const img = `<image href="/stream/flag.webp" width="${W}" height="${H}"/>`;
    return (
      b(l - 90 * k, t - 100 * k, 100 * k, 1100 * k, "bw-ho") +
      b(l, t, W * k, h, "bw-fl", `<svg viewBox="0 0 ${W} ${H}" width="${W * k}" height="${h}">${whole ? img : `<defs><clipPath id="bw-on"><path d="${PIECES.slice(0, n).map(path).join("")}"/></clipPath><clipPath id="bw-nx"><path d="${path(next)}"/></clipPath><filter id="bw-ch" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency=".5" numOctaves="2" seed="8" result="n"/><feColorMatrix in="n" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -9 5.600" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter></defs><path d="${PIECES.slice(n).map(path).join("")}" class="chalk" filter="url(#bw-ch)"/><g class="cloth"><g clip-path="url(#bw-on)">${img}</g></g><g class="cloth" transform="rotate(${n % 2 ? 0.7 : -0.7} ${mid(next).map((v) => v.toFixed(0)).join(" ")})"><g clip-path="url(#bw-nx)" opacity=".96">${img}</g></g>${pins()}`}</svg>`)
    );
  };

  /** The way flown: a red band between white ones, stitched down as far as `done`, chalk after it. */
  const way = (w: string, h: number, done: number, c = "") => `<span class="bw-wy ${c}" style="width:${w};height:${h}px"><i style="width:${(done * 100).toFixed(2)}%"></i></span>`;
  /** Figures cut from white cloth and sewn on, their edge stitched down. */
  const cut = (t: string, w: number, h: number) => {
    // a figure is .53 of its size across, a colon .25, a small letter about .47
    const long = [...t.replace(/&[^;]+;/g, "x")].reduce((n, c) => n + (/[0-9A-Z−]/.test(c) ? (/[MW]/.test(c) ? 0.86 : 0.6) : /[:.,il1 ]/.test(c) ? 0.28 : 0.52), 0);
    const fs = Math.min(h * 1.3, w / long);
    const y = h / 2 + fs * 0.33;
    const text = (c: string) => `<text x="${(fs * 0.02 + 8).toFixed(0)}" y="${y.toFixed(1)}" class="${c}">${t}</text>`;
    return `<svg class="bw-cut" role="img" aria-label="${t}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-size="${fs.toFixed(1)}"><defs><pattern id="bw-cv" width="320" height="320" patternUnits="userSpaceOnUse"><image href="/stream/canvas.webp" width="320" height="320"/></pattern></defs><g class="cloth">${text("on")}</g>${text("st")}${text("in")}</svg>`;
  };
  const steps = () => `<div class="bw-st">${x.steps.map((s, i) => `<span class="${i === x.step ? "on" : i < x.step ? "was" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")}</div>`;
  const foot = (h: string, done: number) => b(0, 912, 1920, 0, "", way("1920px", 26, done)) + b(72, 958, 1776, 0, "bw-kv", h);
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");
  const facts = () => `${p.fpm ? `<p class="bw-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const strip = () =>
    `<div class="slim bw-slim ${p.slimIs}"><b class="s-id">${x.flight}</b><span class="s-pr"><b>${x.a}</b>${way(`${p.len(x.strip.length > 3 ? 340 : 480)}px`, 26, x.done)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${p.rad()}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;

  return {
    S: () =>
      V(
        page() +
          flag(960, 66, 780, Math.round(boarded * 31)) +
          b(72, 60, 760, 0, "bw-la fit", x.count[0]) +
          b(64, 116, 780, 300, "", /\d/.test(x.count[1]) || !x.count[1].includes(" ") ? cut(x.count[1], 780, 270) : x.count[1].split(/ (?=\S+$)/).map((t) => cut(t, 780, 165)).join("")) +
          b(72, 500, 760, 0, "bw-hx fit", x.to, "font-size:168px") +
          b(72, 706, 760, 0, "bw-su fit", p.fromAt) +
          b(72, 764, 760, 0, "bw-su dim fit", p.join(x.flight, x.type)) +
          b(0, 912, 1920, 0, "", way("1920px", 26, boarded)) +
          b(72, 952, 1776, 0, x.steps.length ? "" : "bw-kv", x.steps.length ? steps() : kvs(p.about)),
      ),
    P: () => {
      const free: [number, number, number, number] = [0.12, 0.1, 0.9, 0.9];
      const o = { fs: 38, rw: 10, r: 12, js: 0.8, free };
      return V(
        page() +
          b(960, 0, 960, 1080, "bw-mp", `<div class="bw-ld">${p.map(960, 1080, 0, { ...o, fs: 1, r: 0.01, rw: 0.01 })}</div><i></i><div class="bw-ov edge">${p.map(960, 1080, x.done, { ...o, fs: 1, rw: 21 })}</div><div class="bw-ov">${p.map(960, 1080, x.done, o)}</div>`) +
          b(880, 0, 84, 1080, "bw-sl", `<span>${x.flight}</span><span>${x.a} ${x.b}</span>`) +
          b(72, 46, 750, 0, "bw-hx fit", x.to, "font-size:150px") +
          b(72, 236, 750, 0, "bw-su fit", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
          p.win(72, 330, 744, 418, "rock.jpg", "bw-win") +
          b(72, 800, 744, 0, "bw-kv two", kvs(x.pre)),
      );
    },
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        p.low(b(0, 922, p.W, 158, "bw-pg lo") +
          b(0, 904, p.W, 0, "", way(`${p.W}px`, 26, x.done)) +
          b(0, 930, 330, 150, "bw-id", `<b class="fit">${x.flight}</b><small>${x.a} ${x.b}</small>`) +
          b(400, 952, p.W - 472, 0, "bw-kv", kvs(x.strip) + kv(p.lands, x.eta)) +
          b(0, 842, 900, 62, "bw-tab", `<span>${p.overOr}</span>`)),
      ),
    O: () => V(b(1440, 46 + p.under, 430, 0, "bw-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1370, p.down ? 806 : 706, 500, 254, "bw-lc", `<div>${cut(p.fpm, 400, 150)}<i>fpm</i></div>${way("500px", 22, 1)}<p class="fit">${p.join(p.feel, p.gText)}</p>`) : "")),
    C: () => live("sunset.jpg", b(76, 34, 1760, 0, "bw-hx bw-on fit", x.big, "font-size:300px") + b(88, 372, 1700, 0, "bw-su bw-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          flag(150, 440, 580) +
          b(690, 0, 1230, 1080, "bw-pg over") +
          b(72, 30, 620, 0, "bw-hx", "Be right<br>back", "font-size:166px") +
          p.win(724, 60, 1136, 639, "wing.jpg", "bw-win") +
          b(724, 728, 1136, 0, "bw-hd fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          b(724, 812, 1136, 0, "", way("1136px", 26, x.landed ? 1 : x.done)) +
          b(724, 858, 1136, 0, "bw-kv", kvs(x.brb)) +
          b(724, 986, 1136, 0, "bw-ca fit", "British Airways named its tail after Chatham Dockyard, where women sewed the Navy’s flags."),
      ),
    E: () => {
      const thanks = (s: number) => b(72, 30, 900, 0, "bw-hx fit", "Thanks<br>for watching", `font-size:${s}px`);
      if (p.o.window)
        return V(
          page() +
            flag(118, 566, 322) +
            thanks(132).replace("width:900px", "width:790px") +
            b(72, 318, 780, 0, "bw-fx", facts()) +
            p.gameWindow("bw-win") +
            (p.hasList ? b(900, 626, 960, 0, "bw-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            foot(total() || kvs(p.about), x.landed ? 1 : x.done),
        );
      return V(
        page() +
          (p.hasList ? flag(1050, 470, 400) + b(1000, 56, 848, 0, "bw-bd", p.list()) : flag(1040, 80, 760)) +
          thanks(160) +
          b(72, 390, 860, 0, "bw-fx", facts()) +
          (x.eta ? b(72, 606, 400, 0, "bw-la", p.lands) + b(64, 650, 780, 230, "", cut(x.eta, 620, 230)) : "") +
          foot(kvs(x.sum.length ? x.sum : p.about), x.landed ? 1 : x.done),
      );
    },
  };
}
