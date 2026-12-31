/**
 * 1.22.17: the drawing parts the seven stream designs share (docs/design/stream). Each screen is a
 * 1920 x 1080 box of absolutely placed HTML, written as text: the owner's drawings are kept as they
 * were approved, and only the values come from the flight. Every value is escaped once, in kit().
 */

/** Label, value, unit, and for a wind the way it blows (degrees from the nose). A list never holds a missing value: the field is left out. */
export type Field = [string, string, string?, number?];
export type AirKey = "ba" | "u2" | "lh" | "sk" | "sv" | "lx" | "ay" | "rj" | "wz" | "hv";
export type LatLon = [number, number];

export interface BoardLine {
  time: string;
  where: string;
  flight: string;
  note: string;
  late?: boolean;
}

/** What a screen can say about the flight. null = not known, and then it isn't shown. */
export interface StreamFacts {
  /** The airline's own version, when a design has one. */
  air: AirKey | null;
  airline: string;
  flight: string;
  callsign: string | null;
  type: string | null;
  reg: string | null;
  from: string;
  to: string;
  a: string;
  b: string;
  p: LatLon;
  q: LatLon;
  pos: LatLon | null;
  /** The flown line and the planned one, when known. */
  route: LatLon[] | null;
  dep: string | null;
  arr: string | null;
  eta: string | null;
  landed: boolean;
  stand: string | null;
  /** The gate: the departure's until the aircraft leaves it, the arrival's once it is parked there. */
  gate: string | null;
  /** Now, to five minutes (Finnair's chart draws the night). */
  utc: number | null;
  /** The clock at the departure airport. */
  clock: string;
  status: string;
  offBlocks: string | null;
  /** The countdown: its label and its value ("04:32", "Soon"). */
  count: [string, string];
  steps: [string, string][];
  /** The step now (-1 before the first), and how far to the next (0 to 1). */
  step: number;
  stepPart: number;
  /** How much of the flight is behind it, 0 to 1. */
  done: number;
  /** Where the climb ends and the descent begins, 0 to 1. */
  climb: number;
  descent: number;
  toGo: number | null;
  /** "Over the Mediterranean"; null until the place is known. */
  over: string | null;
  strip: Field[];
  pre: Field[];
  brb: Field[];
  sum: Field[];
  /** The Cinematic scene's big text: the level, or the city on the ground. */
  big: string;
  fpm: number | null;
  feel: string | null;
  g: string | null;
  bounces: number | null;
  runway: string | null;
  /** Minutes early (negative = late) on stand. */
  early: number | null;
  wx: { temp: string | null; text: string | null } | null;
  ias: number | null;
  speedIs: "Speed, kt" | "Ground speed, kt";
  alt: number | null;
  hdg: number | null;
  connections: BoardLine[];
  arrivals: BoardLine[];
  /** The radio, when OFP Tower sends it. */
  radio: RadioNow | null;
}

/** The radio the pilot talks on, who is there, and whether someone is talking now. */
export interface RadioNow {
  /** "COM 1" */
  com: string;
  freq: string;
  station: string | null;
  /** Transmitting (the push-to-talk is held), and receiving. */
  tx: boolean;
  rx: boolean;
  /** The other radio, while it is listened to as well. */
  also: { com: string; freq: string } | null;
}

/** A step of the flight ("Taken off"), and the way the aircraft on it points: -1 up, 0 level, 1 down. */
export interface Sign {
  title: string;
  detail: string | null;
  /** "25C": in a column of its own at the end, never cut. */
  runway?: string | null;
  way: -1 | 0 | 1;
}

/** The parts of the aircraft a pop-up is about: the icon, the name and the new state. */
export interface PopUp {
  key: string;
  icon: number;
  name: string;
  text: string;
}

export interface DrawOptions {
  /** Flying in the design's own shape, not the strip. */
  iconic?: boolean;
  strip: "bottom" | "top";
  list: "none" | "connections" | "arrivals";
  /** The list changes over with the other one: it fades in. */
  turns?: boolean;
  /** The Ending has a window for the game. */
  window?: boolean;
  pops: PopUp[];
  /** Where the radio shows in the Flying scene. */
  radio?: "strip" | "own" | "right" | "off";
  sign?: Sign | null;
  /** Flying at nine tenths of its drawn size. */
  small?: boolean;
  /** Pictures of the sim where the stream shows the live one (the settings page's previews). */
  sample: boolean;
  credits: boolean;
  /** The map's outline, when it isn't the Europe one: drawn for this route (world.ts). */
  proj?: Projection;
  /** Wizz Air's city lights: a picture of the lit tiles, and where it lies on the outline. */
  lights?: { url: string; x: number; y: number; w: number; h: number } | null;
  /** Transavia's map, cut from paper: a picture of it, and where it lies on the outline. */
  paper?: { url: string; x: number; y: number; w: number; h: number } | null;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);
function clean<T>(v: T): T {
  if (typeof v === "string") return esc(v) as T;
  if (Array.isArray(v)) return v.map(clean) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) as T;
  return v;
}

/* ---------- plain helpers ---------- */

export const b = (x: number, y: number, w: number, h: number, c: string, html = "", st = "") =>
  `<div class="${c}" style="left:${x}px;top:${y}px;width:${w}px;${h ? `height:${h}px;` : ""}${st}">${html}</div>`;
export const svg = (w: number, h: number, inner: string, st = "", c = "") => `<svg class="${c}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="${st}">${inner}</svg>`;
export const range = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join("");
/** The wind's arrow: up = from behind, along the aircraft; it points where the wind blows to. */
const arrow = (deg: number) => `<svg class="wd" viewBox="0 0 24 24" style="transform:rotate(${Math.round(deg)}deg)" aria-hidden="true"><path d="M12 2l7 9h-4.500v11h-5V11H5z"/></svg>`;
/** A field's value as it is drawn: the arrow, the number, the unit. */
export const val = ([, v, u, deg]: Field) => `${deg == null ? "" : arrow(deg)}${v}${u ? `<i>${u}</i>` : ""}`;
export const kv = (k: string, v: string | null, u = "", deg?: number) => (v == null || v === "" ? "" : `<span class="kv"><small>${k}</small><b>${val([k, v, u, deg])}</b></span>`);
export const kvs = (l: Field[]) => l.map((v) => kv(...v)).join("");

/** An airliner from above, nose to the right. */
export const JET = "M98 50c0-2.200-4-4.300-9-4.300H64L43 11h-6l9.500 34.700H23L14 36H9.500l3.500 14-3.500 14H14l9-9.700h23.500L37 89h6l21-34.700h25c5 0 9-2.100 9-4.300zM55 27.500h9.500v5.500H57zM55 72.500h9.500V67H57z";
export const jet = (s: number, st = "") => `<svg viewBox="0 0 100 100" width="${s}" height="${s}" style="flex:none;fill:currentColor;${st}"><path d="${JET}"/></svg>`;

/* ---------- the pop-up icons: "From above", the owner's choice ----------
   The aircraft is currentColor and the part that moved var(--hi) (--hd on the two faded ones). */

export const ICON = { spoilers: 0, gear: 1, flaps: 2, brakeLow: 3, brakeMed: 4, brakeMax: 5, plain: 6, on: 7, off: 8, info: 9 } as const;
const ICONS = (() => {
  const ink = 'fill="currentColor"',
    H = 'fill="var(--hi)"',
    HD = 'fill="var(--hd,var(--hi))"';
  const mir = (s: string) => s + `<g transform="matrix(-1 0 0 1 120 0)">${s}</g>`;
  const rr = (x: number, y: number, w: number, h: number, r: number, f = ink) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ${f}/>`;
  const po = (p: string, f = ink) => `<path d="M${p}Z" ${f}/>`;
  const plane =
    `<path d="M60 3c5 0 7.500 8 7.500 17v72c0 10-3 22-7.500 25-4.500-3-7.500-15-7.500-25V20c0-9 2.500-17 7.500-17z" ${ink}/>` + mir(po("54 37 5 70 4 77 7 77 34 69 54 69") + po("55 94 35 107 35 112 56 108") + rr(29, 40, 9, 18, 4));
  const faded = `<g opacity=".32">${plane}</g>`;
  const spoilers = mir(po("14 65.500 32 55 32 67.800 14 73.200", H) + po("34.500 54.500 50.500 51 50.500 67 34.500 67", H));
  const flaps = mir(po("6 80 33 72.500 33 84 8 90", H) + po("37 72 51 72 51 86 37 86", H));
  const gear = mir(rr(41, 54, 5.5, 17, 2.5, HD) + rr(48, 54, 5.5, 17, 2.5, HD)) + rr(54.5, 17, 4.5, 13, 2, HD) + rr(61, 17, 4.5, 13, 2, HD);
  // autobrake: the main wheels (low), and 1 row of marks behind them (medium) or 3 (max)
  const brake = (rows: number) =>
    faded + mir(rr(41, 48, 5.5, 17, 2.5, HD) + rr(48, 48, 5.5, 17, 2.5, HD) + Array.from({ length: rows }, (_, j) => rr(41, 70 + j * 12, 12.5, 7.5, 2, HD)).join(""));
  // no icon chosen yet: a plain mark, full for on, a ring for off, a bar for a value
  const marks = [`<circle cx="60" cy="60" r="27" ${ink}/>`, `<circle cx="60" cy="60" r="22" fill="none" stroke="currentColor" stroke-width="10"/>`, rr(33, 53, 54, 14, 7)];
  return [plane + spoilers, faded + gear, plane + flaps, brake(0), brake(1), brake(3), plane, ...marks];
})();
export const ic = (i: number, s = 56, st = "") => `<svg class="hi" viewBox="0 0 120 120" width="${s}" height="${s}" style="${st}">${ICONS[i]}</svg>`;

/* ---------- the map ---------- */

/** A Lambert equal-area picture of the world: where it is centred, and its units. */
export interface Projection {
  la: number;
  lo: number;
  k: number;
  ox: number;
  oy: number;
  /** The most of the picture one map shows across (its whole width without one). */
  max?: number;
  /** The picture's size in its own units. */
  w: number;
  h: number;
}
/** The drawn outline: Europe, North Africa and the Middle East. It is not Mercator. */
export const EUROPE: Projection = { la: 36.592, lo: 14.1431, k: 1524.4871, ox: 547.8246, oy: 536.646, w: 1100, h: 1067 };
const D = Math.PI / 180;
export function xy([la, lo]: LatLon, m: Projection = EUROPE): [number, number] {
  const a = la * D,
    p = m.la * D,
    l = (lo - m.lo) * D;
  const k = m.k * Math.sqrt(2 / Math.max(1e-6, 1 + Math.sin(p) * Math.sin(a) + Math.cos(p) * Math.cos(a) * Math.cos(l)));
  return [m.ox + k * Math.cos(a) * Math.sin(l), m.oy - k * (Math.cos(p) * Math.sin(a) - Math.sin(p) * Math.cos(a) * Math.cos(l))];
}
/** The point under the sun (to about a degree). */
export function sunAt(utc: number): LatLon {
  const d = new Date(utc),
    day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5;
  return [-23.44 * Math.cos(((day + 10) / 365.25) * 2 * Math.PI) || 0.01, 180 - ((utc % 864e5) / 864e5) * 360];
}
/** The part of a picture where the sun is lower than `alt` degrees, as a path (fill-rule evenodd). */
export function duskPath(utc: number, alt: number, m: Projection = EUROPE): string {
  const [la, lo] = sunAt(utc),
    // round the point opposite the sun
    a = -la * D,
    l = lo + 180;
  // the far side of the globe from the picture's middle is all round its edge: when that is dark, the curve is the hole of day
  const off = Math.acos(Math.max(-1, Math.min(1, Math.sin(-m.la * D) * Math.sin(a) + Math.cos(m.la * D) * Math.cos(a) * Math.cos((m.lo + 180 - l) * D))));
  const far = off < (90 + alt) * D;
  // a curve through that very point has no inside: keep it most of a degree away (nobody sees that)
  const r = far ? Math.max((90 + alt) * D, off + 0.7 * D) : Math.min((90 + alt) * D, off - 0.7 * D);
  let edge = "",
    was: [number, number] | null = null;
  const add = (x: number, y: number) => (edge += `${edge ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`);
  // every three degrees; every half near the far side, where a step goes a long way round the edge
  for (let i = 0; i <= 720; i++) {
    const q = (i / 2) * D,
      s = Math.asin(Math.sin(a) * Math.cos(r) + Math.cos(a) * Math.sin(r) * Math.cos(q)),
      [x, y] = xy([s / D, l + Math.atan2(Math.sin(q) * Math.sin(r) * Math.cos(a), Math.cos(r) - Math.sin(a) * Math.sin(s)) / D], m);
    const R = Math.hypot(x - m.ox, y - m.oy),
      t = Math.atan2(y - m.oy, x - m.ox),
      rim = R > 1.97 * m.k;
    if (i % 6 && !rim) continue;
    if (rim && was) {
      const turn = ((t - was[0] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI,
        n = Math.floor(Math.abs(turn) / (10 * D));
      for (let j = 1; j <= n; j++) add(m.ox + Math.max(R, was[1]) * Math.cos(was[0] + (turn * j) / (n + 1)), m.oy + Math.max(R, was[1]) * Math.sin(was[0] + (turn * j) / (n + 1)));
    }
    add(x, y);
    was = rim ? [t, R] : null;
  }
  const B = m.k * 4;
  return `${far ? `M${m.ox - B} ${m.oy - B}h${2 * B}v${2 * B}h${-2 * B}z` : ""}${edge}z`;
}
/** Both ends (and the way between them) are on the drawn outline. */
export const onEurope = (pts: LatLon[]) => pts.every((p) => { const [x, y] = xy(p); return x >= 0 && x <= EUROPE.w && y >= 0 && y <= EUROPE.h; });

const vec = ([la, lo]: LatLon) => [Math.cos(la * D) * Math.cos(lo * D), Math.cos(la * D) * Math.sin(lo * D), Math.sin(la * D)];
/** The shortest way between two points, in n steps. */
export function greatCircle(p: LatLon, q: LatLon, n = 40): LatLon[] {
  const a = vec(p),
    c = vec(q),
    w = Math.acos(Math.max(-1, Math.min(1, a[0] * c[0] + a[1] * c[1] + a[2] * c[2])));
  if (w < 1e-6 || Math.PI - w < 1e-6) return [p, q];
  return Array.from({ length: n + 1 }, (_, i) => {
    const f = i / n,
      s = Math.sin((1 - f) * w) / Math.sin(w),
      z = Math.sin(f * w) / Math.sin(w),
      v = [0, 1, 2].map((j) => s * a[j] + z * c[j]);
    return [Math.asin(v[2]) / D, Math.atan2(v[1], v[0]) / D] as LatLon;
  });
}

export interface MapOptions {
  grid?: number;
  fs?: number;
  rw?: number;
  r?: number;
  js?: number;
  /** The part of the picture nothing covers (left, top, right, bottom; 0 to 1): the route goes there. */
  free?: [number, number, number, number];
  /** Drawn over the land and the sea, under the route, in the outline's own units. */
  over?: string;
}

const rnd = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** The Ending's window for the game: a quarter of the screen, in one place in every design, so OBS is set up once. */
export const END_WINDOW = { x: 900, y: 60, w: 960, h: 540 } as const;

/** Flying's size since 1.24.5. */
export const SMALL = 0.9;

export type Kit = ReturnType<typeof kit>;
export type Screens = Record<"S" | "P" | "F" | "I" | "O" | "L" | "C" | "B" | "E", () => string>;

/** Everything a design draws with, for one flight. */
export function kit(facts: StreamFacts, o: DrawOptions) {
  const x = clean(facts);
  const pops = clean(o.pops);
  const sign = clean(o.sign ?? null);
  const m = o.proj ?? EUROPE;
  const known = x.air ?? "ba";

  /* ---- pictures ---- */
  const CREDIT: Partial<Record<AirKey, string>> = {
    u2: "G-UZHM by Alec Wilson, CC BY-SA 2.0, cut out",
    lh: "D-AINO by Mitchul Hope, CC BY-SA 2.0, cut out",
    sk: "SE-ROZ by HawkeyeUK, CC BY-SA 2.0, cut out",
    sv: "HZ-ASAM by MarcelX42, CC BY-SA 4.0, cut out",
    lx: "HB-IPT by Anidaat, CC BY-SA 4.0, cut out",
  };
  /** The photographer, where the airline's own picture is on screen. */
  const credit = (st: string) => (o.credits && x.air && CREDIT[x.air] ? `<span class="wm" style="${st}">Photo: ${CREDIT[x.air]}</span>` : "");
  const photo = (n: string, st = "") => `<img class="ph" src="/stream/${n}" alt="" style="${st}">`;
  /** Where the stream shows the live sim: a hole in the picture (a sample one in a preview). */
  const win = (px: number, y: number, w: number, h: number, n: string, c = "", st = "") => b(px, y, w, h, `win ${c}`, hole(n), st);
  const hole = (n: string) => (o.sample ? `<img src="/stream/${n}" alt="">` : "");
  /** The Ending's window; `edge`: the width of the frame its class draws around it. */
  const gameWindow = (c = "", edge = 0) => win(END_WINDOW.x - edge, END_WINDOW.y - edge, END_WINDOW.w + 2 * edge, END_WINDOW.h + 2 * edge, "wing.jpg", c);
  const live = (n: string, h: string) => (o.sample ? photo(n) : "") + h;
  /** The airline's aircraft, cut out; null when there's no picture of this airline's. */
  const plane = x.air && x.air !== "ay" && x.air !== "rj" && x.air !== "wz" && x.air !== "hv" ? `/stream/${x.air === "ba" ? "plane" : `p_${x.air}`}.webp` : null;
  /** It faces right: it comes in from the left, with the words on the right. */
  const facesRight = x.air === "ba" || x.air === "u2" || x.air === "sv";

  /* ---- words ---- */
  const lands = x.landed ? "Landed" : "Lands";
  const title = x.type ? `, on ${/^[AEIOU]/i.test(x.type) ? "an" : "a"} ${x.type}` : "";
  const overOr = x.over ? `Over ${x.over}` : `To ${x.to}`;
  const landing = x.eta ? (x.landed ? `landed at ${x.eta}` : `landing at ${x.eta}`) : "";
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const early = x.early == null ? null : x.early === 0 ? "on time" : `${Math.abs(x.early)} min ${x.early > 0 ? "early" : "late"}`;
  const onStand = x.stand || (x.landed && x.gate) ? `${x.gate ? `Gate ${x.gate}${x.stand ? ` at ${x.stand}` : ""}` : `On stand ${x.stand}`}${x.early == null ? "" : x.early === 0 ? ", on time" : `, ${Math.abs(x.early)} ${Math.abs(x.early) === 1 ? "minute" : "minutes"} ${x.early > 0 ? "early" : "late"}`}` : null;
  const weather = x.wx && (x.wx.temp || x.wx.text) ? `${[x.wx.temp, x.wx.text].filter(Boolean).join(" and ")} in ${x.to}` : null;
  const wxField: Field[] = x.wx?.temp ? [[x.to, x.wx.temp, x.wx.text ?? ""]] : [];
  const wxShort: Field[] = x.wx?.temp ? [[x.to, `${x.wx.temp} ${x.wx.text ?? ""}`.trim()]] : [];
  const fpm = x.fpm == null ? null : `−${Math.abs(Math.round(x.fpm))}`;
  const bounce = x.bounces == null ? null : x.bounces === 0 ? "no bounce" : `${x.bounces} bounce${x.bounces > 1 ? "s" : ""}`;
  const gText = x.g ? `${x.g} G` : null;
  const join = (...l: (string | null)[]) => l.filter(Boolean).join(", ");
  const feel = x.feel ?? "Landed";
  /** Where the schedule's steps would be, when there is no schedule. */
  /** Where it parked: the gate, with the time; else the time alone. */
  const parked: Field[] = x.landed && x.gate ? [[x.stand ? `Gate, ${x.stand}` : "Gate", x.gate]] : x.stand ? [["On stand", x.stand]] : [];
  /** "from Helsinki at 15:10, gate 24" */
  const fromAt = `from ${x.from}${x.dep ? ` at ${x.dep}` : ""}${x.gate && !x.landed ? `, gate ${x.gate}` : ""}`;
  const about: Field[] = [["Flight", x.flight], ...(x.type ? [["Aircraft", x.type] as Field] : []), ...x.pre];

  /* ---- the flight from the side: climb, cruise, descent ---- */
  const prof = (w: number, h: number, t: number, q: { top?: number; ticks?: number; j?: number } = {}) => {
    const up = x.climb,
      dn = x.descent;
    const lv = (v: number) => (v <= 0 || v >= 1 ? 0 : v < up ? 1 - Math.pow(1 - v / up, 1.7) : v > dn ? 1 - Math.pow((v - dn) / (1 - dn), 1.15) : 1);
    const X = (v: number) => v * w,
      Y = (v: number) => h - 4 - v * (h - (q.top || 24));
    const pts = (z: number) => {
      const s: string[] = [];
      for (let i = 0; i <= 200; i++) if (i / 200 <= z) s.push(`${X(i / 200).toFixed(1)},${Y(lv(i / 200)).toFixed(1)}`);
      s.push(`${X(z).toFixed(1)},${Y(lv(z)).toFixed(1)}`);
      return s.join(" ");
    };
    const j = q.j || 21;
    return svg(
      w,
      h,
      `${q.ticks === 0 ? "" : range(20, (i) => `<path d="M${(X(i) / 19.37).toFixed(1)} ${h}v${i % 5 ? -7 : -14}" stroke="currentColor" stroke-width="2" opacity=".55"/>`)}<polygon points="0,${h - 4} ${pts(t)} ${X(t)},${h - 4}" fill="var(--pf,currentColor)" opacity=".22"/><polyline points="${pts(1)}" fill="none" stroke="currentColor" stroke-width="2.500" opacity=".5"/><polyline points="${pts(t)}" fill="none" stroke="var(--ac)" stroke-width="5"/><path d="M0 ${h - 2}H${w}" stroke="currentColor" stroke-width="2.500"/><g transform="translate(${X(t) - j} ${Y(lv(t)) - j}) scale(${j / 50})${t > dn && t < 1 ? " rotate(18 50 50)" : ""}" fill="var(--jet,currentColor)" stroke="var(--jo,none)" stroke-width="7" paint-order="stroke"><path d="${JET}"/></g>`,
      "overflow:visible;display:block",
    );
  };

  /** The whole flight on one line between its airports: under the Ending's window when there's no list. */
  const flown = () => `<div class="e-way"><b>${x.a}</b>${prof(720, 170, 1, { top: 34, j: 28 })}<b>${x.b}</b></div>`;

  /* ---- the route map ---- */
  const map = (w: number, h: number, done: number, q: MapOptions = {}) => {
    const cl = (v: number, max: number) => Math.max(0, Math.min(max, v));
    const A = xy(x.p, m),
      B = xy(x.q, m);
    const way = (x.route && x.route.length > 1 ? x.route : greatCircle(x.p, x.q)).map((p) => xy(p, m));
    const xs = way.map((p) => p[0]),
      ys = way.map((p) => p[1]);
    const a0 = cl(Math.min(...xs), m.w),
      a1 = cl(Math.max(...xs), m.w),
      y0 = cl(Math.min(...ys), m.h),
      y1 = cl(Math.max(...ys), m.h);
    const f = q.free || [0, 0, 1, 1],
      fw = f[2] - f[0],
      fh = f[3] - f[1];
    const W = Math.min(m.max ?? m.w, m.w, (m.h * w) / h, Math.max(((a1 - a0) * 1.5) / fw, (((y1 - y0) * 1.35) / fh) * (w / h), 430)),
      H = (W * h) / w,
      X = cl((a0 + a1) / 2 - W * (f[0] + fw / 2), m.w - W),
      Y = cl((y0 + y1) / 2 - H * (f[1] + fh / 2), m.h - H);
    const k = W / w;
    const line = (a: [number, number][]) => "M" + a.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L");
    const cross = (a: [number, number][], n: 0 | 1, v: number) => {
      for (let i = 1; i < a.length; i++) {
        const s = a[i - 1],
          e = a[i];
        if ((s[n] - v) * (e[n] - v) <= 0 && s[n] !== e[n]) return s[1 - n] + ((e[1 - n] - s[1 - n]) * (v - s[n])) / (e[n] - s[n]);
      }
      return null;
    };
    let g = "";
    if (q.grid) {
      const step = W / m.k > 1.1 ? 10 : 5,
        c0 = Math.round(m.lo / step) * step,
        r0 = Math.round(m.la / step) * step;
      for (let i = c0 - 8 * step; i <= c0 + 8 * step; i += step) {
        const a = Array.from({ length: 25 }, (_, j) => xy([Math.min(85, r0 - 30 + j * 2.5), i], m)),
          at = cross(a, 1, Y + H),
          lo = ((i + 540) % 360) - 180;
        g += `<path d="${line(a)}"/>`;
        if (at !== null && at > X && at < X + W - 60 * k) g += `<text x="${at + 5 * k}" y="${Y + H - 8 * k}">${Math.abs(lo)}°${lo < 0 ? "W" : lo ? "E" : ""}</text>`;
      }
      for (let i = r0 - 6 * step; i <= r0 + 6 * step; i += step) {
        if (Math.abs(i) > 85) continue;
        const a = Array.from({ length: 41 }, (_, j) => xy([i, m.lo - 50 + j * 2.5], m)),
          at = cross(a, 0, X + W - 10 * k);
        g += `<path d="${line(a)}"/>`;
        if (at !== null && at > Y + 24 * k && at < Y + H - 40 * k) g += `<text x="${X + W - 10 * k}" y="${at - 6 * k}" text-anchor="end">${Math.abs(i)}°${i < 0 ? "S" : "N"}</text>`;
      }
      g = g.replace(/<text/g, `<text stroke="none" fill="var(--grid)" font-size="${17 * k}"`);
    }
    // where the aircraft is, and which way it goes along the route
    const at = x.pos ? xy(x.pos, m) : null;
    let near = 0;
    if (at) way.forEach((p, i) => { if (Math.hypot(p[0] - at[0], p[1] - at[1]) < Math.hypot(way[near][0] - at[0], way[near][1] - at[1])) near = i; });
    const n0 = way[Math.max(0, near - 1)],
      n1 = way[Math.min(way.length - 1, near + 1)],
      rot = (Math.atan2(n1[1] - n0[1], n1[0] - n0[0]) * 180) / Math.PI;
    const d = line(way),
      rw = (q.rw || 5) * k;
    // the flown part ends at the aircraft
    const flown = done >= 1 ? way : at && done > 0 ? [...way.slice(0, Math.max(1, near)), at] : null;
    const ends = [
      { n: x.from, p: A, other: B, first: true },
      { n: x.to, p: B, other: A, first: false },
    ]
      .map((c) => {
        const right = c.p[0] > X + W * (f[0] + fw * 0.7);
        let up = c.p[1] < (A[1] + B[1]) / 2;
        if (Math.abs(A[1] - B[1]) < 40 * k) up = c.first;
        if (c.p[1] - Y < 56 * k) up = false;
        if (Y + H - c.p[1] < 62 * k) up = true;
        // the usual side unless the route runs through the name there; then the first side it doesn't
        const fs = (q.fs || 28) * k,
          tw = c.n.length * fs * 0.6;
        const hits = (r: boolean, u: boolean) => {
          const x0 = c.p[0] + (r ? -12 * k - tw : 14 * k),
            y1 = c.p[1] + (u ? -26 : 46) * k + fs * 0.25,
            y0 = y1 - fs * 1.15;
          if (x0 < X || x0 + tw > X + W || y0 < Y || y1 > Y + H) return 1e6;
          let n = 0;
          for (let i = 1; i < way.length; i++)
            for (let j = 0; j <= 8; j++) {
              const px = way[i - 1][0] + ((way[i][0] - way[i - 1][0]) * j) / 8,
                py = way[i - 1][1] + ((way[i][1] - way[i - 1][1]) * j) / 8;
              if (px > x0 && px < x0 + tw && py > y0 && py < y1) n++;
            }
          return n;
        };
        const sides: [boolean, boolean][] = [[right, up], [right, !up], [!right, up], [!right, !up]];
        const [r, u] = sides.reduce((a, s) => (hits(...s) < hits(...a) ? s : a));
        return (
          `<circle cx="${c.p[0]}" cy="${c.p[1]}" r="${(q.r || 10) * k}" fill="var(--pt,#fff)" stroke="var(--rt)" stroke-width="${4.5 * k}"/>` +
          (q.fs === 1 ? "" : `<text class="ml" x="${c.p[0] + (r ? -12 : 14) * k}" y="${c.p[1] + (u ? -26 : 46) * k}" font-size="${(q.fs || 28) * k}" stroke-width="${7 * k}" text-anchor="${r ? "end" : "start"}">${c.n}</text>`)
        );
      })
      .join("");
    return `<svg class="mp" viewBox="${X} ${Y} ${W} ${H}" width="${w}" height="${h}"><use href="#sd-geo" width="${m.w}" height="${m.h}"/>${q.over ?? ""}<g fill="none" stroke="var(--grid)" stroke-width="${1.2 * k}">${g}</g><path d="${d}" fill="none" stroke="var(--rh,none)" stroke-width="${rw * 2.4}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="var(--rt)" stroke-width="${rw}" stroke-dasharray="${2 * k} ${9 * k}" stroke-linecap="round" opacity=".6"/>${flown ? `<path d="${line(flown)}" fill="none" stroke="var(--rt)" stroke-width="${rw}"/>` : ""}${ends}${at && done > 0.03 && done < 0.98 ? `<g transform="translate(${at[0]} ${at[1]}) rotate(${rot}) scale(${(q.js || 0.55) * k}) translate(-50 -50)" fill="var(--jm,#fff)" stroke="var(--rt)" stroke-width="7" paint-order="stroke"><path d="${JET}"/></g>` : ""}</svg>`;
  };

  /* ---- the landing rate on a scale, and the runway ---- */
  const scale = (w: number, c: string[]) =>
    x.fpm == null
      ? ""
      : svg(
          w,
          84,
          `<rect width="${w / 3}" height="16" y="34" fill="${c[0]}"/><rect x="${w / 3}" width="${w / 3}" height="16" y="34" fill="${c[1]}"/><rect x="${(w * 2) / 3}" width="${w / 3}" height="16" y="34" fill="${c[2]}"/>${range(13, (i) => `<path d="M${Math.min(w - 1, (i * w) / 12)} 50v${i % 4 ? 8 : 14}" stroke="currentColor" stroke-width="2"/>`)}<g font-size="20" fill="currentColor"><text y="82">0</text><text x="${w / 3}" y="82" text-anchor="middle">200</text><text x="${(w * 2) / 3}" y="82" text-anchor="middle">400</text><text x="${w}" y="82" text-anchor="end">600</text></g><path d="M${(w * Math.min(600, Math.abs(x.fpm))) / 600} 32l-13-22h26z" fill="currentColor"/>`,
          "display:block;overflow:visible",
        );
  const rwy = (w: number, h: number, q: { road: string; paint: string }) => {
    if (!x.runway) return "";
    const u = w / 2990,
      p = q.paint;
    return svg(
      w,
      h,
      `<rect width="${w}" height="${h}" fill="${q.road}"/>${range(8, (i) => `<rect x="${20 * u + 6}" y="${h * (0.08 + i * 0.107)}" width="${150 * u}" height="${h * 0.06}" fill="${p}"/><rect x="${w - 20 * u - 6 - 150 * u}" y="${h * (0.08 + i * 0.107)}" width="${150 * u}" height="${h * 0.06}" fill="${p}"/>`)}<text transform="translate(${235 * u + h * 0.05} ${h / 2}) rotate(90)" text-anchor="middle" font-size="${h * 0.42}" font-weight="700" fill="${p}">${x.runway}</text><rect x="${740 * u}" y="${h * 0.16}" width="${110 * u}" height="${h * 0.2}" fill="${p}"/><rect x="${740 * u}" y="${h * 0.64}" width="${110 * u}" height="${h * 0.2}" fill="${p}"/>${range(16, (i) => `<rect x="${(960 + i * 112) * u}" y="${h / 2 - 1.5}" width="${70 * u}" height="3" fill="${p}"/>`)}`,
      "display:block",
    );
  };
  /** A boarding pass's bar code (a pattern, not a code that reads as anything). */
  const code = (w: number, h: number, ink = "#16202c") => {
    const r = rnd(966),
      rows = Math.round(h / 13);
    let d = "";
    for (let y = 0; y < rows; y++) {
      d += `M0 ${y * 13}h9v13h-9zM12 ${y * 13}h3v13h-3z`;
      let c = 19;
      while (c < w - 22) {
        const a = 3 * (1 + Math.floor(r() * 4)),
          g = 3 * (1 + Math.floor(r() * 3));
        if (c + a < w - 20) d += `M${c} ${y * 13}h${a}v13h-${a}z`;
        c += a + g;
      }
      d += `M${w - 15} ${y * 13}h9v13h-9zM${w - 3} ${y * 13}h3v13h-3z`;
    }
    return svg(w, rows * 13, `<path d="${d}" fill="${ink}"/>`, "display:block");
  };

  /* ---- Flying, a tenth smaller ---- */
  /** How wide the picture is inside low(): what reaches both edges is drawn this wide. */
  const W = o.small ? Math.ceil(1920 / SMALL) : 1920;
  /** What stands along the bottom, made smaller from the bottom left corner. */
  const low = (h: string) => (o.small ? `<div class="low" style="width:${W}px">${h}</div>` : h);

  /* ---- the radio ---- */
  const r = x.radio;
  const lamps = r ? `<span class="s-lp"><i class="${r.tx ? "tx" : ""}">TX</i><i class="${r.rx ? "rx" : ""}">RX</i></span>` : "";
  const inStrip = !!r && o.radio === "strip";
  /** The radio in the strip, between the figures and the landing time. */
  const rad = () => (r && inStrip ? `<span class="s-rd">${lamps}<span><b>${r.freq}</b><small>${r.station ?? r.com}</small></span></span>` : "");
  /** The strip's classes: at the top, and with the radio in it (then it keeps the whole width). */
  const slimIs = `${o.strip === "top" ? "up" : ""}${inStrip ? " rd" : ""}`;
  /** How long the way flown is in the strip: shorter beside the radio. */
  const len = (n: number) => (inStrip ? Math.max(110, n - (o.small ? 110 : 270)) : n);
  /** The radio on a line of its own, away from the strip. */
  const own = (edge: "top" | "bottom") =>
    r ? `<div class="slim own${edge === "bottom" ? " dn" : o.radio === "right" ? " tr" : ""}"><b class="s-id">${r.com}</b>${lamps}<b class="s-fq">${r.freq}</b>${r.station ? `<span class="s-stn">${r.station}</span>` : ""}${r.also ? `<span class="s-v"><small>${r.also.com}</small><b>${r.also.freq}</b></span>` : ""}</div>` : "";
  /** A step of the flight, in the middle at the top; `rows`: how many lines are above it. */
  const signs = (rows: number) =>
    sign ? `<div class="slim mo" style="top:${30 + rows * 78}px"><b class="s-id">${jet(40, `transform:rotate(${sign.way * 24}deg)`)}</b><b>${sign.title}</b>${sign.detail ? `<span class="s-stn">${sign.detail}</span>` : ""}${sign.runway ? `<span class="s-rw"><small>Runway</small><b>${sign.runway}</b></span>` : ""}</div>` : "";

  /* ---- the slim strip: one line, dressed by each design ---- */
  const slim = () =>
    `<div class="slim ${slimIs}"><b class="s-id">${x.flight}</b><span class="s-pr"><b>${x.a}</b><i class="s-ln" style="width:${len(270)}px"><u style="width:${(x.done * 100).toFixed(1)}%"></u><em style="left:${(x.done * 100).toFixed(1)}%">${jet(30)}</em></i><b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${rad()}${x.eta ? `<span class="s-v s-end"><small>${lands}</small><b>${x.eta}</b></span>` : ""}</div>`;
  /** What sits at the top moves down when the strip is there. */
  const down = o.strip === "top" ? 84 : 0;
  /** The same for the pop-ups at the top right, which also stand under the radio in that corner. */
  const under = r && o.radio === "right" ? 84 : down;
  const shown = (f: (p: PopUp) => string) => pops.map(f).join("");

  /* ---- the ending's list ---- */
  const lines = o.list === "connections" ? x.connections : o.list === "arrivals" ? x.arrivals : [];
  const hasList = lines.length > 0;
  const list = (c = "", rows = 4) =>
    `<div class="bd ${c}${o.turns ? ` turn-${o.list === "arrivals" ? "arr" : "dep"}` : ""}"><h4 class="fit">${o.list === "connections" ? `Connections from ${x.to}` : `Arrivals in ${x.to}`}</h4>${lines
      .slice(0, rows)
      .map((r) => `<p><b>${r.time}</b><span>${r.where}</span><small>${r.flight}</small><em class="${r.late ? "lt" : ""}">${r.note}</em></p>`)
      .join("")}</div>`;

  /* ---- the cockpit view: speed, height and heading tapes ---- */
  const cock = () => {
    const H = 640,
      M = H / 2;
    const tx = (px: number, y: number, t: string | number, c = "var(--ci)", s = 28, a = "start", w = 600) => `<text x="${px}" y="${y}" fill="${c}" font-size="${s}" text-anchor="${a}" font-weight="${w}">${t}</text>`;
    const gone = (y: number) => y < 20 || y > H - 20 || Math.abs(y - M) < 40;
    // a number is taller than its mark: left out sooner, so the box never cuts it
    const cut = (y: number) => Math.abs(y - M) < 56;
    const spd = (v: number) =>
      svg(
        170,
        H,
        `<rect width="118" height="${H}" fill="var(--cb)"/><path d="M118 0V${H}" stroke="var(--ci)" stroke-width="3"/>${range(41, (i) => {
          const s = Math.round(v / 10) * 10 + (i - 20) * 10,
            y = M - (s - v) * 5.4;
          return gone(y) || s < 0 ? "" : `<path d="M${s % 20 ? 104 : 98} ${y}h${s % 20 ? 14 : 20}" stroke="var(--ci)" stroke-width="3"/>${s % 20 || cut(y) ? "" : tx(88, y + 11, s, "var(--ci)", 31, "end")}`;
        })}<path d="M0 ${M - 36}H118L150 ${M} 118 ${M + 36}H0z" fill="var(--ca)"/>${tx(104, M + 16, v, "var(--ct)", 46, "end", 700)}`,
        "display:block",
      );
    const alt = (ft: number) => {
      const v = ft / 100;
      return svg(
        200,
        H,
        `<rect x="60" width="140" height="${H}" fill="var(--cb)"/><path d="M60 0V${H}" stroke="var(--ci)" stroke-width="3"/>${range(31, (i) => {
          const s = Math.round(v) + i - 15,
            y = M - (s - v) * 44;
          return gone(y) || s < 0 ? "" : `<path d="M60 ${y}h${s % 5 ? 14 : 20}" stroke="var(--ci)" stroke-width="3"/>${s % 5 || cut(y) ? "" : tx(92, y + 11, s * 100, "var(--ci)", 31)}`;
        })}<path d="M200 ${M - 36}H60L28 ${M} 60 ${M + 36}H200z" fill="var(--ca)"/>${tx(72, M + 15, Math.round(ft / 10) * 10, "var(--ct)", 40, "start", 700)}`,
        "display:block",
      );
    };
    const hdg = (v: number) =>
      svg(
        760,
        74,
        `<rect width="760" height="74" fill="var(--cb)"/>${range(61, (i) => {
          const s = Math.round(v) + (i - 30),
            px = 380 + (s - v) * 19,
            n = (s + 360) % 360 || 360;
          return px < 14 || px > 746 ? "" : `<path d="M${px} 0v${n % 5 ? 9 : n % 10 ? 14 : 20}" stroke="var(--ci)" stroke-width="3"/>${n % 10 || px < 36 || px > 724 ? "" : tx(px, 56, String(n).padStart(3, "0"), "var(--ci)", 30, "middle")}`;
        })}<path d="M380 26l-14-26h28z" fill="var(--ca)"/>`,
        "display:block;overflow:visible",
      );
    return live(
      "sunset.jpg",
      `<div class="cock">${x.ias != null ? b(44, 200, 170, 0, "", `<small>${x.speedIs}</small>${spd(Math.round(x.ias))}`) : ""}${x.alt != null ? b(1676, 200, 200, 0, "", `<small style="padding-left:64px">Height, ft</small>${alt(x.alt)}`) : ""}${x.hdg != null ? b(580, 960, 760, 0, "", hdg(x.hdg)) : ""}${b(580, 36, 760, 0, "ck-top", `<b>${overOr}</b><span>${cap(join(x.over ? x.to : null, landing || null))}</span>`)}</div>`,
    );
  };

  return {
    x, o, known, credit, photo, win, gameWindow, hole, live, plane, facesRight, lands, title, overOr, landing, cap, early, onStand, parked, fromAt, weather, wxField, wxShort, fpm, bounce, gText, join, feel, about,
    prof, flown, map, scale, rwy, code, slim, slimIs, len, rad, own, signs, W, low, down, under, shown, hasList, list, cock,
  };
}
