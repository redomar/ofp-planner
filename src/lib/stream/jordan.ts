/**
 * Livery for Royal Jordanian: "Laid in stone". The oldest map of the Holy Land is a floor mosaic of the sixth
 * century in Madaba, Jordan, and only a piece of it is left. The route map here is laid the same way, in the
 * aircraft's charcoal, gold and red, and it grows with the boarding. On that map a fish turns back from the Dead
 * Sea; here it does so on BRB. No logo, crown or lettering of the airline's is copied.
 */
import { b, greatCircle, ic, kv, kvs, range, svg, val, xy, EUROPE, JET, type Kit, type Screens } from "./parts";

/** One stone, px. The shades and the grout come from /stream/stones.webp, in the same squares. */
const C = 16;
/** The same "random" number for the same place, always: the picture is drawn again every second. */
const dice = (i: number, j = 0) => {
  const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
const stone = (x: number, y: number, s = C) => `M${x + 1} ${y + 1}h${s - 2}v${s - 2}h${2 - s}z`;

type Edge = { left?: number; top?: number; right?: number; bottom?: number };
/** The outline of a piece that is broken off at some edges, by the stone; `n` = how many stones deep the break runs. */
function broken(w: number, h: number, e: Edge): string {
  const cols = Math.ceil(w / C),
    rows = Math.ceil(h / C);
  const depth = (n: number, i: number, k: number) => n * (0.5 + 0.3 * Math.sin(i / 5 + k) + 0.2 * Math.sin(i / 2.1 + k * 3)) + dice(i, k) * 1.6;
  let d = "";
  for (let j = 0; j < rows; j++) {
    let from = -1;
    for (let i = 0; i <= cols; i++) {
      // how far inside the break this stone is; just outside it a few are left lying
      const inn = Math.min(e.left ? i - depth(e.left, j, 1) : 99, e.right ? cols - 1 - i - depth(e.right, j, 2) : 99, e.top ? j - depth(e.top, i, 3) : 99, e.bottom ? rows - 1 - j - depth(e.bottom, i, 4) : 99);
      const on = i < cols && (inn >= 0 || (inn > -4 && dice(i + 7, j + 3) < 0.34 + inn * 0.08));
      if (on && from < 0) from = i;
      if (!on && from >= 0) {
        d += `M${from * C} ${j * C}h${(i - from) * C}v${C}h${(from - i) * C}z`;
        from = -1;
      }
    }
  }
  return d;
}

/** The fish, stone by stone: b back, g gold, c belly, r fin, e eye. It swims to the left, away from the Dead Sea. */
const FISH = [
  "..........rrrrr...........",
  "........rrbbbbbrr.......bb",
  ".....bbbbbbbbbbbbb.....bbr",
  "...bbbgggggggggggbbb..bbrr",
  "..bbgegbggcggcggcggbbbbrr.",
  ".bbgggggbgggcggcggcggbbrr.",
  "bcggggggbggcggcggcgggbbrr.",
  ".bccccggbcccccccccccbbbrr.",
  "..bbcccbccccccccccbb..bbrr",
  "....bbbbbbccccbbbb.....bbr",
  ".........brrrbb.........bb",
  "..........rr..............",
];

export function jordan(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-rj">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "rj-pg");
  const live = (n: string, h: string) => p.live(n, V(h));

  /** The route on a map of stones. `free`: where the route may run, 0 to 1. */
  const mosaic = (l: number, y: number, w: number, h: number, free: [number, number, number, number], e: Edge) => {
    const base = p.map(w, h, 0, { fs: 1, r: 0.01, rw: 0.01, free });
    const [X, Y, W] = /viewBox="([^"]+)"/.exec(base)![1].split(" ").map(Number);
    const m = p.o.proj ?? EUROPE;
    const P = (c: [number, number]): [number, number] => {
      const [a, d] = xy(c, m);
      return [((a - X) * w) / W, ((d - Y) * w) / W];
    };
    const small = h < 400;
    const way = (x.route && x.route.length > 1 ? x.route : greatCircle(x.p, x.q)).map(P);
    const here = x.pos ? P(x.pos) : null;
    // a stone every 17 px along the way, turned with it
    const laid: [number, number, number][] = [];
    let left = 0;
    for (let i = 1; i < way.length; i++) {
      const [a, c] = [way[i - 1], way[i]],
        L = Math.hypot(c[0] - a[0], c[1] - a[1]),
        t = Math.atan2(c[1] - a[1], c[0] - a[0]);
      for (; left <= L; left += 17) laid.push([a[0] + Math.cos(t) * left, a[1] + Math.sin(t) * left, t]);
      left -= L;
    }
    let near = 0;
    if (here) laid.forEach((s, i) => { if (Math.hypot(s[0] - here[0], s[1] - here[1]) < Math.hypot(laid[near][0] - here[0], laid[near][1] - here[1])) near = i; });
    const flown = x.done >= 1 ? laid.length : here && x.done > 0 ? near : 0;
    const sq = (s: [number, number, number], r = 7) => {
      const c = Math.cos(s[2]) * r,
        d = Math.sin(s[2]) * r;
      return `M${(s[0] - c + d).toFixed(1)} ${(s[1] - d - c).toFixed(1)}L${(s[0] + c + d).toFixed(1)} ${(s[1] + d - c).toFixed(1)}L${(s[0] + c - d).toFixed(1)} ${(s[1] + d + c).toFixed(1)}L${(s[0] - c - d).toFixed(1)} ${(s[1] - d + c).toFixed(1)}z`;
    };
    const A = way[0],
      B = way[way.length - 1];
    const end = (c: [number, number], o: [number, number], n: string, last: boolean) => {
      const above = c[1] < o[1] || (c[1] === o[1] && last),
        // never off the piece: over its broken edge is the page's own text
        up = above ? c[1] > 92 + (e.top ?? 0) * 8 : c[1] > h - 96,
        tw = n.length * 25,
        // a small piece: the airports' codes, beside their ends
        side = small ? (c[0] < o[0] || (c[0] === o[0] && !last) ? -1 : 1) : 0,
        cx = side ? c[0] + side * 42 : Math.max(24 + tw / 2 + (e.left ?? 0) * C, Math.min(w - 24 - tw / 2 - (e.right ?? 0) * C, c[0]));
      return (
        `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="29" class="rj-gr"/><path d="${range(10, (i) => { const t = (i * Math.PI) / 5; return sq([c[0] + Math.cos(t) * 20, c[1] + Math.sin(t) * 20, t], 5.2); })}" class="rj-c"/><circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="10.500" class="${last ? "rj-r" : "rj-c"}"/>` +
        `<text x="${cx.toFixed(1)}" y="${(c[1] + (side ? 14 : up ? -44 : 74)).toFixed(1)}" text-anchor="${side ? (side < 0 ? "end" : "start") : "middle"}" class="rj-nm">${n}</text>`
      );
    };
    const n0 = laid[Math.max(0, near)];
    return b(
      l,
      y,
      w,
      h,
      "rj-mo",
      `<svg width="0" height="0" style="position:absolute"><filter id="rj-px" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood x="7" y="7" width="2" height="2" flood-color="#000"/><feComposite width="${C}" height="${C}"/><feTile result="t"/><feComposite in="SourceGraphic" in2="t" operator="in"/><feMorphology operator="dilate" radius="${C / 2 - 1}"/></filter></svg>` +
        `<div class="rj-cut" style="clip-path:path('${broken(w, h, e)}')"><div class="rj-map" style="width:${w}px;height:${h}px">${base}</div><i class="rj-st"></i></div>` +
        svg(
          w,
          h,
          `<path d="M${way.map((c) => c.map((v) => v.toFixed(1)).join(" ")).join("L")}" class="rj-bed"/><path d="${laid.slice(flown).map((s) => sq(s)).join("")}" class="rj-c"/><path d="${laid.slice(0, flown).map((s) => sq(s)).join("")}" class="rj-r"/>${end(A, B, small ? x.a : x.from, false)}${end(B, A, small ? x.b : x.to, true)}` +
            (here && x.done > 0.03 && x.done < 0.98 ? `<g transform="translate(${here.map((v) => v.toFixed(1)).join(" ")}) rotate(${((n0[2] * 180) / Math.PI).toFixed(1)}) scale(.9) translate(-50 -50)" class="rj-jet"><path d="${JET}"/></g>` : ""),
          "position:absolute;left:0;top:0;overflow:visible",
        ),
    );
  };

  /** A border of stones, `n` across and five deep, laid as far as the flight has come. */
  const border = (n: number, rows: number, s: number, done: number) => {
    const ink: Record<string, string> = { g: "", r: "", c: "", o: "" };
    for (let i = 0; i < n; i++)
      for (let j = 0; j < rows; j++) {
        const m = (rows - 1) / 2,
          v = (i + Math.abs(j - m)) % 6;
        ink[i < Math.round(done * n) ? (v < 2 ? "r" : v < 3 ? "c" : "g") : "o"] += stone(i * s, j * s, s);
      }
    return svg(n * s, rows * s, Object.entries(ink).map(([k, d]) => `<path d="${d}" class="rj-${k}"/>`).join(""), "display:block;flex:none");
  };
  const fish = (l: number, y: number, s: number) => {
    const ink: Record<string, string> = {};
    FISH.forEach((r, j) => [...r].forEach((k, i) => { if (k !== ".") ink[k] = (ink[k] ?? "") + stone(i * s, j * s, s); }));
    return b(l, y, 26 * s, FISH.length * s, "rj-fish", svg(26 * s, FISH.length * s, Object.entries(ink).map(([k, d]) => `<path d="${d}" class="rj-f${k}"/>`).join("")));
  };
  const strip = () =>
    `<div class="slim rj-slim ${p.slimIs}"><b class="s-id">${x.flight}</b><span class="rj-pr"><b>${x.a}</b>${border(Math.round(p.len((x.strip.length > 3 ? 30 : 42) * 13) / 13), 1, 13, x.done)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${p.rad()}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;
  const facts = () => `${p.fpm ? `<p class="rj-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");
  /** The aircraft's gold and red lines over a band of its charcoal. */
  const band = (y: number, h: string) => b(0, y, 1920, 1080 - y, "rj-bd") + b(84, y + 38, 1752, 0, "rj-kv", h);
  const ar = (l: number, y: number, s: number, t: string) => b(l, y, 700, 0, "rj-ar", `<span lang="ar" dir="rtl">${t}</span>`, `font-size:${s}px`);
  const head = (big: string, s: number, small: string) => `<div class="rj-h1 fit" style="font-size:${s}px">${big}</div><div class="rj-su fit" style="margin:18px 0 0 6px">${small}</div>`;
  // the piece grows as the boarding goes on
  const grown = x.steps.length ? Math.max(0, x.step + 1) / x.steps.length : 1;

  return {
    S: () =>
      V(
        page() +
          mosaic(784, 0, 1136, 900, [0.3, 0.2, 0.86, 0.84], { left: 13 - Math.round(grown * 8) }) +
          ar(84, 50, 58, "أهلاً وسهلاً") +
          b(80, 146, 690, 0, "", head(x.to, 168, p.fromAt)) +
          b(86, 524, 720, 0, "rj-la", x.count[0]) +
          b(76, 566, 690, 0, "", `<b class="rj-no fit ct${/\d/.test(x.count[1]) ? "" : " w"}" style="display:block;font-size:270px">${x.count[1]}</b>`) +
          band(900, !x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="kv rj-s${i === x.step ? " on" : i < x.step ? " past" : ""}"><small>${s[0]}</small><b>${s[1]}</b></span>`).join("")),
      ),
    P: () =>
      V(
        page() +
          mosaic(880, 500, 1040, 580, [0.2, 0.25, 0.88, 0.8], { top: 3, left: 6 }) +
          b(80, 60, 980, 0, "", head(x.to, 170, p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null))) +
          b(86, 640, 740, 0, "rj-g2", kvs(x.pre)) +
          p.win(1120, 60, 740, 416, "rock.jpg", "rj-win"),
      ),
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        p.low(b(0, 852, p.W, 228, "rj-tray") +
          b(0, 852, p.W, 80, "", border(Math.ceil(p.W / 16), 5, 16, x.done)) +
          b(84, 954, p.W - 168, 0, "rj-kv rj-ik", `<span class="kv"><small>${x.a} to ${x.b}</small><b>${x.flight}</b></span>${kvs(x.strip)}${kv(p.lands, x.eta)}`)),
      ),
    O: () => V(b(1450, 46 + p.under, 430, 0, "rj-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1430, p.down ? 800 : 706, 452, 256, "rj-ld", `<b class="rj-no">${p.fpm}</b><p>${p.join(p.feel, p.gText)}<span>fpm</span></p>`) : "")),
    C: () => live("sunset.jpg", b(84, 50, 1740, 0, "rj-h1 rj-on fit", x.big, "font-size:250px") + b(92, 350, 420, 0, "rj-ln") + b(92, 378, 1700, 0, "rj-su rj-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          b(80, 44, 620, 0, "rj-h1", "Be right<br>back", "font-size:142px") +
          ar(84, 366, 62, "نعود قريباً") +
          fish(84, 560, 22) +
          b(86, 868, 590, 0, "rj-ca", "On the mosaic map in Madaba, Jordan,<br>a fish turns back from the Dead Sea.") +
          p.win(724, 60, 1136, 639, "wing.jpg", "rj-win") +
          b(724, 744, 1136, 0, "rj-su rj-b fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          b(724, 868, 1136, 0, "rj-kv", kvs(x.brb)),
      ),
    E: () => {
      if (p.o.window)
        return V(
          page() +
            mosaic(0, 566, 868, 354, [0.2, 0.36, 0.8, 0.72], { top: 4, right: 5 }) +
            b(80, 44, 780, 0, "rj-h1 fit", "Thanks<br>for watching", "font-size:118px") +
            ar(84, 306, 48, "شكراً للمشاهدة") +
            b(86, 398, 770, 0, "rj-fx", facts()) +
            p.gameWindow("rj-win") +
            (p.hasList ? b(900, 628, 960, 0, "rj-li", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            band(920, total()),
        );
      return V(
        page() +
          (p.hasList ? mosaic(940, 430, 980, 490, [0.22, 0.26, 0.88, 0.78], { top: 3, left: 6 }) : mosaic(880, 0, 1040, 920, [0.24, 0.16, 0.86, 0.86], { left: 7 })) +
          b(80, 60, p.hasList ? 860 : 780, 0, "rj-h1 fit", "Thanks<br>for watching", `font-size:${p.hasList ? 156 : 144}px`) +
          ar(84, 414, 76, "شكراً للمشاهدة") +
          b(86, 640, 840, 0, "rj-fx", facts()) +
          (p.hasList ? b(1010, 60, 850, 0, "rj-li", p.list("", 6)) : "") +
          band(920, total()),
      );
    },
  };
}
