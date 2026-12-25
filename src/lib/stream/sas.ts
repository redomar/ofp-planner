/**
 * Livery for SAS: "Cut in wood". Edvard Munch sawed his woodblocks into pieces, inked each in its own colour and
 * fitted them together again for one print. The pages are printed that way: the figures as wood type, the map and
 * the coast as sawn pieces with the paper showing between them, and the plank's grain in all of it. Boarding prints
 * one piece after another, and the way flown fills the flag band the aircraft wear. None of his pictures is copied, nor the airline's lettering. (Grain: scripts/craft-textures.py)
 */
import { b, ic, kv, kvs, range, val, type Field, type Kit, type Screens } from "./parts";

const dice = (i: number, j = 0) => {
  const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
type Pt = [number, number];
const poly = (l: Pt[]) => `M${l.map((c) => c.map((v) => v.toFixed(1)).join(" ")).join("L")}z`;
/** One cut of the gouge: narrow, wide, narrow again, never quite straight. */
const cut = (x: number, y: number, dx: number, dy: number, w: number) => {
  const L = Math.hypot(dx, dy) || 1,
    nx = (-dy / L) * w,
    ny = (dx / L) * w;
  return `M${x.toFixed(1)} ${y.toFixed(1)}Q${(x + dx * 0.45 + nx).toFixed(1)} ${(y + dy * 0.45 + ny).toFixed(1)} ${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}Q${(x + dx * 0.6 - nx * 0.6).toFixed(1)} ${(y + dy * 0.6 - ny * 0.6).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}z`;
};

/** The coast, 760 x 900: sky, sun, two ranges, sea, a boathouse. Left to right, a ridge is [x, y, foot of its lit side]. */
const FAR: Pt[] = [[0, 420], [70, 352], [118, 388], [196, 262], [262, 344], [318, 306], [402, 398], [470, 350], [548, 410], [640, 330], [700, 372], [760, 338]];
const NEAR: Pt[] = [[0, 300], [44, 226], [92, 292], [138, 262], [214, 420], [262, 452], [330, 540], [372, 584]];
const coast = (() => {
  // snow lies in cuts down the lit side of every peak
  const snow = (l: Pt[], deep: number, w: number, k: number) =>
    l.map((c, i) => {
      const a = l[i - 1],
        d = l[i + 1];
      if (!a || !d || a[1] < c[1] || d[1] < c[1]) return "";
      return range(Math.round(deep / 9), (n) => {
        const t = (n + dice(i, n + k) * 0.8) / (deep / 9);
        const x0 = c[0] + (d[0] - c[0]) * t * 0.8,
          y0 = c[1] + (d[1] - c[1]) * t * 0.8 + 9;
        return cut(x0, y0, -10 - 26 * dice(n, i + k), deep * (1 - t * 0.6) * (0.45 + 0.6 * dice(i + k, n)), w * (0.6 + 0.8 * dice(n + 3, i)));
      });
    }).join("");
  // the sea: level cuts, closest under the sun
  const waves = range(150, (i) => {
    const y = 600 + 292 * Math.pow(i / 150, 0.8),
      under = dice(i, 7) < 0.45,
      w = (under ? 34 : 46) + 90 * dice(i, 2) * (0.5 + i / 150),
      x = under ? 520 + (dice(i, 4) - 0.5) * (70 + i * 0.9) : dice(i, 5) * 760;
    return cut(x - w / 2, y, w, (dice(i, 6) - 0.5) * 5, 1.6 + 3.4 * (i / 150));
  });
  // light in the sky: cuts that leave the sun
  const rays = range(46, (i) => {
    const t = (i / 46) * Math.PI * 2 + dice(i, 1) * 0.09,
      r = 122 + 16 * dice(i, 2),
      n = 50 + 120 * dice(i, 3);
    return cut(520 + Math.cos(t) * r, 190 + Math.sin(t) * r, Math.cos(t) * n, Math.sin(t) * n, 3.2);
  });
  return {
    sky: `<path d="M0 0H760V338L700 372 640 330 548 410 470 350 402 398 318 306 262 344 196 262 118 388 70 352 0 420z"/>`,
    rays,
    far: `<path d="${poly([...FAR, [760, 584], [0, 584]])}"/>`,
    farCut: snow(FAR, 120, 4.5, 1),
    near: `<path d="${poly([...NEAR, [0, 584]])}"/>`,
    nearCut: snow(NEAR, 190, 6, 5),
    sea: `<path d="M0 584H760V900H0z"/>`,
    waves,
  };
})();

export function sas(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-sk">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "ss-pg");
  // the poster's colons are square
  const tt = (s: string) => s.replace(/(\d):(?=\d)/g, '$1<i class="co"></i>');
  /** One line of the timetable: the figures, in one of the three inks, and the small print beside them. */
  const row = (y: number, h: number, w: number, ink: 1 | 2 | 3, big: string, small: string, st = "", sw = 1830 - w) =>
    b(0, y, w, h, `ss-row i${ink}`, `<b class="fit${ink === 1 ? " ct" : ""}${/\d/.test(big) ? "" : " w"}">${tt(big)}</b>`, `font-size:${(h * 1.27).toFixed(0)}px;${st}`) + (small ? b(w + 34, y + 2, sw, 0, sw > 500 ? "ss-no" : "ss-no sm", small) : "");
  const say = (t: string, ...l: (string | null)[]) => `<b class="fit">${t}</b>${l.filter(Boolean).map((s) => `<span class="fit">${s}</span>`).join("")}`;
  const live = (n: string, h: string) => p.live(n, V(h));
  const boarded = x.steps.length ? Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1))) : 0;
  const digits = x.flight.replace(/^\S+\s+/, "");
  const foot = (h: string, y = 980, done = 1) => b(56, y - 12, 1808, 0, "", flags("1808px", 16, done)) + b(56, y + 4, 1808, 0, y === 980 ? "ss-ft one" : "ss-ft", h);
  const facts = () => `${p.fpm ? `<p class="ss-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");
  /**
   * The aircraft's own band below the door: a strip through the flags of Norway, Sweden and Denmark, end to end.
   * In full colour as far as `done`, pale after it.
   */
  const FLAGS: [string, number][] = [["r", 47], ["w", 19], ["b", 47], ["w", 19], ["r", 118], ["b", 47], ["y", 47], ["b", 156], ["r", 47], ["w", 47], ["r", 156]];
  const flags = (w: string, h: number, done: number) => {
    let at = 0;
    const s = FLAGS.map(([c, n]) => { const r = `<rect x="${at}" width="${n}" height="10" class="f${c}"/>`; at += n; return r; }).join("");
    const band = `<svg viewBox="0 0 750 10" preserveAspectRatio="none" shape-rendering="crispEdges">${s}</svg>`;
    return `<span class="ss-fl" style="width:${w};height:${h}px">${band}<i style="clip-path:inset(0 ${((1 - done) * 100).toFixed(1)}% 0 0)">${band}</i></span>`;
  };
  /** The coast as a print. The sun, the boathouse and the sea are always inked; `n` more pieces of three: sky, far range, near range. `view` past 760 goes on into the same coast turned round. */
  const print = (l: number, y: number, w: number, h: number, n: number, view = "0 0 760 900") => {
    const on = (k: number) => (n >= k ? "" : ' class="no"');
    return b(
      l,
      y,
      w,
      h,
      "ss-pr",
      `<svg viewBox="${view}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"><filter id="ss-kn" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="4"/><feDisplacementMap in="SourceGraphic" scale="7"/></filter><g filter="url(#ss-kn)">${/ 1520 /.test(view) ? `<g transform="translate(1518 0) scale(-1 1)"><g fill="#2c84c9">${coast.sky}</g><g fill="#a8c8dc">${coast.far}</g><g fill="#1f3a80">${coast.near}</g><g fill="#1f3a80">${coast.sea}</g><g class="cut"><path d="${coast.farCut}${coast.nearCut}${coast.waves}"/></g></g>` : ""}<g fill="#2c84c9"${on(1)}>${coast.sky}</g><g fill="#a8c8dc"${on(2)}>${coast.far}</g><g fill="#1f3a80"${on(3)}>${coast.near}</g><g fill="#1f3a80">${coast.sea}</g>${/ 1520 /.test(view) ? `<g fill="#a8c8dc" class="join"><path d="M748 380h24v201h-24z"/></g><g fill="#1f3a80" class="join"><path d="M748 588h24v312h-24z"/></g>` : ""}<g class="cut"><path d="${n >= 1 ? coast.rays : ""}${n >= 2 ? coast.farCut : ""}${n >= 3 ? coast.nearCut : ""}${coast.waves}"/></g><circle cx="520" cy="190" r="101" class="gap"/><g fill="#e0402a"><circle cx="520" cy="190" r="92"/></g><path d="M250 640V556L306 508 362 556V640z" class="gap hut"/><g fill="#e0402a"><path d="M260 632V560H352V632z"/></g><g fill="#14285f"><path d="M246 562L306 510 366 562 356 570 306 528 256 570z"/><path d="M292 632V588H320V632z"/><path d="M262 634h12v34h-12zM300 634h12v40h-12zM338 634h12v30h-12z"/></g></g></svg>`,
    );
  };
  const strip = () =>
    `<div class="slim ss-slim ${p.o.strip === "top" ? "up" : ""}"><b class="s-id">${x.flight}</b><span class="s-pr"><b>${x.a}</b>${flags(x.strip.length > 3 ? "370px" : "520px", 34, x.done)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${tt(val(v))}</b></span>`).join("")}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${tt(x.eta)}</b></span>` : ""}</div>`;
  const three: Field[] = [...x.strip.filter((v) => !["Climbing", "Descending"].includes(v[0])).slice(0, 2).map((v): Field => (/^FL\d/.test(v[1]) ? ["Flight level", v[1].slice(2)] : v)), ...(x.eta ? [[p.lands, x.eta] as Field] : x.strip.slice(2, 3))];

  return {
    S: () =>
      V(
        page() +
          print(1104, 0, 816, 948, !x.steps.length ? 3 : Math.max(0, Math.min(3, x.step + 1))) +
          row(48, 290, 740, 1, x.count[1], say(x.count[0]), "", 270) +
          row(358, 290, 740, 2, x.dep ?? x.a, say(x.from, `${x.dep ? "Departs" : "From"} ${x.a}`, x.gate ? `Gate ${x.gate}` : x.flight), "", 270) +
          row(668, 290, 740, 3, x.arr ?? x.b, say(x.to, `${x.arr ? "Arrives" : "To"} ${x.b}`, x.type), "", 270) +
          foot(!x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join(""), 980, x.landed ? 1 : boarded),
      ),
    P: () => {
      const free: [number, number, number, number] = [0.08, 0.12, 0.92, 0.88];
      return V(
        page() +
          // under the sim's window, never behind it: a city in the north sits at the top of the map
          b(1060, 516, 804, 516, "ss-mp", `<div class="ss-wd">${p.map(804, 516, 0, { fs: 1, r: 0.01, rw: 0.01, free })}</div><div class="ss-ov">${p.map(804, 516, x.done, { fs: 38, rw: 9, r: 12, free })}</div>`) +
          row(48, 226, 720, 1, digits, say("Flight", x.flight), "", 270) +
          row(292, 226, 720, 2, x.dep ?? x.a, say(x.a, x.dep ? "Departs" : "From", x.gate && !x.landed ? `Gate ${x.gate}` : null), "", 270) +
          row(536, 226, 720, 3, x.arr ?? x.b, say(x.b, x.arr ? "Arrives" : "To", x.gate && x.landed ? `Gate ${x.gate}` : null), "", 270) +
          b(56, 800, 940, 0, "ss-hd fit", `${x.from} to ${x.to}`) +
          b(56, 872, 940, 0, "ss-su fit", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
          p.win(1120, 48, 744, 418, "rock.jpg", "ss-win") +
          b(56, 962, 940, 0, "ss-kv", kvs(x.pre)),
      );
    },
    F: () => live("cruise.jpg", strip()),
    // three figures along the bottom
    I: () =>
      live(
        "cruise.jpg",
        b(0, 820, 1920, 260, "ss-pg") +
          b(0, 804, 1920, 0, "", flags("1920px", 26, x.done)) +
          three.map((v, i) => b(52 + i * 620, 846, 600, 0, `ss-ic i${i + 1}`, `<small>${v[0]}${v[2] ? `, ${v[2]}` : ""}</small><b class="fit">${tt(v[1])}</b>`)).join("") +
          b(52, 742, 700, 62, "ss-tab", `<b>${x.flight}</b><span class="fit">${p.overOr}</span>`),
      ),
    O: () => V(b(1450, 46 + p.down, 430, 0, "ss-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1392, p.down ? 816 : 716, 490, 244, "ss-ld", `<small>${p.join(p.feel, p.gText)}<em>fpm</em></small><b class="fit">${p.fpm}</b>`) : "")),
    C: () => live("sunset.jpg", b(60, 40, 1800, 0, "ss-big fit", tt(x.big), "font-size:330px") + b(78, 356, 1700, 0, "ss-su ss-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          b(56, 44, 620, 0, "ss-hx", "Be right<br>back", "font-size:150px") +
          p.win(724, 60, 1136, 639, "wing.jpg", "ss-win") +
          print(60, 372, 600, 648, 3, "60 130 700 756") +
          b(724, 740, 1136, 0, "ss-hd fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          b(724, 846, 1136, 0, "", flags("1136px", 24, x.landed ? 1 : x.done)) +
          b(724, 906, 1136, 0, "ss-kv", kvs(x.brb)),
      ),
    E: () => {
      if (p.o.window)
        return V(
          page() +
            b(56, 40, 800, 0, "ss-hx fit", "Thanks<br>for watching", "font-size:124px") +
            b(60, 310, 790, 0, "ss-fx", facts()) +
            print(60, 520, 780, 400, 3, "0 262 760 390") +
            p.gameWindow("ss-win") +
            (p.hasList ? b(900, 630, 960, 0, "ss-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            foot(total(), 960),
        );
      return V(
        page() +
          b(56, 40, 900, 0, "ss-hx fit", "Thanks<br>for watching", `font-size:${p.hasList ? 148 : 160}px`) +
          b(62, p.hasList ? 356 : 390, 860, 0, "ss-fx", facts()) +
          (p.hasList ? print(56, 566, 1808, 356, 3, "0 392 1520 300") + b(1000, 62, 860, 0, "ss-bd", p.list("", 6)) : print(1000, 0, 920, 930, 3)) +
          (x.eta && !p.hasList ? row(660, 250, 860, 1, x.eta, "") : "") +
          foot(total(), 960),
      );
    },
  };
}
