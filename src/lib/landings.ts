/**
 * 1.21.0: the Landings page's data. OFP Tower's recordings (JSONL, one Tower run per file) are read
 * in the browser only: a scan lists each landing (the sample with touchdowns n=1), and a landing
 * opened is cut from 10 min before touchdown to 2 min after and put in its runway's frame (metres
 * along the runway from the threshold, metres right of the centreline, feet above the runway).
 */

export const FT2M = 0.3048;
const EARTH_M = 6_371_000;
const PRE_MS = 10 * 60_000;
const POST_MS = 2 * 60_000;
/** Loading-screen spots (Tower's sim_ready): 0°N at 0, 90 or 180°E/W. */
const PLACEHOLDER_DEG = 1e-3;

export interface RecHeader {
  title: string | null;
  atcId: string | null;
  profile: string | null;
  started: number | null;
}

/** One landing found by the scan. */
export interface LandingRef {
  key: string;
  file: string;
  t: number;
  lat: number;
  lon: number;
  trk: number | null;
  rate: number | null;
  tdSim: number | null;
  peakG: number | null;
  bounces: number;
  /** Contacts too small to count as bounces (Tower 1.17.19). */
  skips: number;
  aircraft: string | null;
  reg: string | null;
  /** From the FMS plan when there is one (Fenix, 777 from 1.20.0). */
  plan: { origin: string | null; destination: string | null; runway: string | null; flight: string | null } | null;
  /** Where this flight took off (its last spot on the ground before it); null when the run began airborne. */
  start: { lat: number; lon: number } | null;
  /** The sim's time of day at touchdown (s), which can differ from the wall clock's. */
  zulu: number | null;
}

export interface Sample {
  t: number;
  zulu: number | null;
  lat: number;
  lon: number;
  alt: number;
  gs: number;
  ias: number | null;
  vs: number | null;
  hdg: number | null;
  trk: number | null;
  onGround: boolean;
  /** Contacts written on this sample: n 1 = the landing, 2+ = bounces. */
  touchdowns: { n: number; rate: number | null }[];
}

export const isPlaceholder = (lat: number | null | undefined, lon: number | null | undefined) =>
  lat == null || lon == null || (Math.abs(lat) < PLACEHOLDER_DEG && [0, 90, 180].some((x) => Math.abs(Math.abs(lon) - x) < PLACEHOLDER_DEG));

/* ---------- sim replays and teleports (Tower's replay.py) ---------- */

const nmBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const k = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * k) / 2) ** 2 + Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(((b.lon - a.lon) * k) / 2) ** 2;
  return 3440.065 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/**
 * 1.21.1: Tower's rule, for recordings from before it marked replays: a jump is more than 0.3 nm
 * and more than 3× what the ground speed could cover (+0.2 nm). The replay is over when the
 * aircraft is back within 0.1 nm of where it was (stopped again if it was), or after 2 min still
 * on the ground; here also after 15 min (a menu reload that spawns in the air, a new flight).
 */
export class ReplayGuard {
  active = false;
  /** When the last jump was (ms): a touchdown soon after one isn't a landing. */
  lastJump: number | null = null;
  private prev: { t: number; zulu: number | null; lat: number; lon: number; gs: number } | null = null;
  private anchor: { lat: number; lon: number; stopped: boolean } | null = null;
  private rest: number | null = null;
  private since = 0;

  check(s: { t: number; zulu: number | null; lat: number; lon: number; gs: number; onGround: boolean }): boolean {
    const prev = this.prev;
    this.prev = { t: s.t, zulu: s.zulu, lat: s.lat, lon: s.lon, gs: s.gs };
    let jumped = false;
    if (prev) {
      let dt = (s.t - prev.t) / 1000;
      if (s.zulu != null && prev.zulu != null) {
        const dz = (((s.zulu - prev.zulu) % 86400) + 86400) % 86400;
        if (dz < 43200) dt = Math.max(dt, dz); // sim rate: the sim clock runs faster than the wall
      }
      dt = Math.max(dt, 0.2);
      const d = nmBetween(prev, s);
      jumped = d > 0.3 && d > ((3 * Math.max(s.gs, prev.gs)) / 3600) * dt + 0.2;
    }
    const end = () => {
      this.active = false;
      this.anchor = null;
      this.rest = null;
      return false;
    };
    if (jumped) {
      this.lastJump = s.t;
      if (!this.active) {
        this.active = true;
        this.anchor = { lat: prev!.lat, lon: prev!.lon, stopped: prev!.gs < 1 };
        this.rest = null;
        this.since = s.t;
      } else if (this.anchor && nmBetween(this.anchor, s) <= 0.1 && s.gs < 1 === this.anchor.stopped) return end();
      else this.rest = null;
    } else if (this.active) {
      if (s.t - this.since > 15 * 60_000) return end();
      if (s.onGround && s.gs < 1) {
        this.rest ??= s.t;
        if (s.t - this.rest >= 120_000) return end();
      } else this.rest = null;
    }
    return this.active;
  }
}

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const str = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x.trim() : null);

/** A sample line (no "type"), else null: replays and loading-screen positions are skipped. */
export function sampleOf(o: Record<string, unknown>): Sample | null {
  if (o.type != null || o.replay === true) return null;
  const lat = num(o.lat), lon = num(o.lon), t = num(o.t), alt = num(o.alt), gs = num(o.gs);
  if (t == null || alt == null || gs == null || isPlaceholder(lat, lon)) return null;
  const tds = Array.isArray(o.touchdowns)
    ? (o.touchdowns as Record<string, unknown>[]).map((x) => ({ n: num(x?.n) ?? 1, rate: num(x?.landingRate) })).filter((x) => x.n >= 1)
    : [];
  return { t, zulu: num(o.zulu), lat: lat!, lon: lon!, alt, gs, ias: num(o.ias), vs: num(o.vs), hdg: num(o.hdg), trk: num(o.trk), onGround: o.onGround === true, touchdowns: tds };
}

/** The lines of a file, streamed (recordings run to ~26 MB). */
export async function* fileLines(file: Blob): AsyncGenerator<string> {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, i);
      buf = buf.slice(i + 1);
    }
  }
  if (buf.trim()) yield buf;
}

const parse = (line: string): Record<string, unknown> | null => {
  const s = line.trim();
  // the MCDU and probe lines (~20%) are never needed
  if (!s.startsWith("{") || s.startsWith('{"type":"mcdu"') || s.startsWith('{"type":"probe"')) return null;
  try {
    const o = JSON.parse(s);
    return o && typeof o === "object" ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * Every landing in one recording, from its lines. A file is one Tower run and can hold several
 * flights (a reload through the menu): the plan and the start position belong to the flight they
 * come in, so both are reset after each landing.
 */
export async function scanLines(name: string, lines: AsyncIterable<string> | Iterable<string>): Promise<{ header: RecHeader | null; landings: LandingRef[] }> {
  let header: RecHeader | null = null;
  const out: LandingRef[] = [];
  let plan: LandingRef["plan"] = null;
  // the last spot on the ground, a lift-off from it, and the one the flight took off from: a lift-off
  // counts once the aircraft has stayed airborne for a minute (a bounce or a blip doesn't)
  let ground: { lat: number; lon: number } | null = null;
  let lift: { t: number; zulu: number | null; from: { lat: number; lon: number } } | null = null;
  let start: LandingRef["start"] = null;
  const guard = new ReplayGuard();
  let first = true;
  for await (const line of lines) {
    const o = parse(line);
    if (!o) continue;
    if (first && o.kind === "ofp-recording") {
      header = { title: str(o.title), atcId: str(o.atcId), profile: str(o.profile), started: num(o.started) };
      first = false;
      continue;
    }
    first = false;
    if (o.type === "plan") {
      const arr = Array.isArray(o.runways) ? (o.runways as Record<string, unknown>[]).find((r) => r?.role === "arrival") : null;
      const p = { origin: str(o.origin), destination: str(o.destination), runway: str(o.destinationRunway) ?? str(arr?.runway), flight: str(o.flightNumber) };
      // 1.21.3: a plan without both ends, or from and to the same airport (the Fenix left EBBR → EBBR with no
      // flight number while the approach was reworked), doesn't replace the flight's real one; its runway still counts
      if (p.origin && p.destination && p.origin !== p.destination) plan = p;
      else if (plan && p.runway && (!p.destination || p.destination === plan.destination)) plan = { ...(plan as NonNullable<LandingRef["plan"]>), runway: p.runway };
      continue;
    }
    const s = sampleOf(o);
    if (!s) {
      // peak g comes a couple of seconds after the contact
      const pk = o.tdPeakG as Record<string, unknown> | undefined;
      if (pk && num(pk.n) === 1 && out.length && out[out.length - 1].peakG == null) out[out.length - 1].peakG = num(pk.peakG);
      continue;
    }
    if (guard.check(s)) continue;
    if (s.onGround) {
      ground = { lat: s.lat, lon: s.lon };
      lift = null;
    } else if (s.gs > 40) {
      if (!lift && ground) lift = { t: s.t, zulu: s.zulu, from: ground };
      // a minute on the wall clock or the sim's (sim rate)
      const simS = lift && lift.zulu != null && s.zulu != null ? (((s.zulu - lift.zulu) % 86400) + 86400) % 86400 : 0;
      if (lift && (s.t - lift.t >= 60_000 || (simS >= 60 && simS < 43200))) {
        start = lift.from;
        ground = null;
        lift = null;
      }
    }
    const pk = o.tdPeakG as Record<string, unknown> | undefined;
    if (pk && num(pk.n) === 1 && out.length && out[out.length - 1].peakG == null && s.t - out[out.length - 1].t < 30_000) out[out.length - 1].peakG = num(pk.peakG);
    const last = out[out.length - 1];
    for (const td of s.touchdowns) {
      if (td.n >= 2 && last && s.t - last.t < 60_000) last.bounces = Math.max(last.bounces, td.n - 1);
    }
    if (last && s.t - last.t < 60_000 && num(o.skips) != null) last.skips = Math.max(last.skips, num(o.skips)!);
    const land = s.touchdowns.find((x) => x.n === 1);
    // a touchdown within 3 min of a jump is a replay or a teleport, not a landing
    if (!land || s.gs < 30 || (guard.lastJump != null && s.t - guard.lastJump < 3 * 60_000)) continue;
    out.push({
      key: `${name}#${s.t}`,
      file: name,
      t: s.t,
      lat: s.lat,
      lon: s.lon,
      trk: s.trk ?? s.hdg,
      rate: land.rate ?? num(o.landingRate),
      tdSim: num(o.tdSim),
      peakG: null,
      bounces: Math.max(0, ...s.touchdowns.map((x) => x.n - 1)),
      skips: num(o.skips) ?? 0,
      aircraft: header?.title ?? header?.profile ?? null,
      reg: header?.atcId ?? null,
      plan,
      start,
      zulu: s.zulu,
    });
    plan = null;
    start = null;
    ground = null;
    lift = null;
  }
  return { header, landings: out };
}

/** The samples of one landing: 10 min before touchdown to 2 min after. */
export async function windowLines(lines: AsyncIterable<string> | Iterable<string>, tdT: number): Promise<Sample[]> {
  const out: Sample[] = [];
  // the replay guard needs every sample from the start of the run
  const guard = new ReplayGuard();
  for await (const line of lines) {
    const m = /^\{"t":(\d+)/.exec(line);
    if (m && +m[1] > tdT + POST_MS) break;
    const o = parse(line);
    const s = o && sampleOf(o);
    if (!s || guard.check(s)) continue;
    if (s.t >= tdT - PRE_MS && s.t <= tdT + POST_MS) out.push(s);
  }
  return out.sort((a, b) => a.t - b.t);
}

/* ---------- runways ---------- */

/** One runway end to land on: its threshold (displaced ones moved in), heading, length and width. */
export interface RunwayEnd {
  airport: string;
  ident: string;
  lat: number;
  lon: number;
  elevFt: number | null;
  trueHdg: number;
  /** From the threshold to the far end (m). */
  lenM: number;
  widthM: number;
}

type EndRow = [string, number, number, number | null, number];
export type RunwayRow = [string, number, EndRow, EndRow];

/** Local flat metres around a point: x east, y north. */
export function enu(o: { lat: number; lon: number }, p: { lat: number; lon: number }): { x: number; y: number } {
  const k = Math.PI / 180;
  return { x: (p.lon - o.lon) * k * EARTH_M * Math.cos(o.lat * k), y: (p.lat - o.lat) * k * EARTH_M };
}

const bearing = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const v = enu(a, b);
  return (Math.atan2(v.x, v.y) * 180) / Math.PI;
};
const angleOff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** Both landing directions of a runway row. */
export function runwayEnds(r: RunwayRow): RunwayEnd[] {
  const [apt, w, lo, hi] = r;
  const P = (e: EndRow) => ({ lat: e[1], lon: e[2] });
  const full = Math.hypot(enu(P(lo), P(hi)).x, enu(P(lo), P(hi)).y);
  const one = (a: EndRow, b: EndRow): RunwayEnd => {
    const hdg = (bearing(P(a), P(b)) + 360) % 360;
    // the displaced threshold, moved down the runway
    const k = Math.PI / 180, d = a[4] / EARTH_M;
    const lat = a[1] + ((d * Math.cos(hdg * k)) / k), lon = a[2] + ((d * Math.sin(hdg * k)) / Math.cos(a[1] * k)) / k;
    return { airport: apt, ident: a[0], lat, lon, elevFt: a[3], trueHdg: hdg, lenM: full - a[4], widthM: w };
  };
  return [one(lo, hi), one(hi, lo)];
}

/** A point in a runway's frame: metres along from the threshold, metres right of the centreline. */
export function toFrame(rw: RunwayEnd, p: { lat: number; lon: number }): { a: number; c: number } {
  const v = enu(rw, p);
  const k = (rw.trueHdg * Math.PI) / 180;
  const ux = Math.sin(k), uy = Math.cos(k);
  return { a: v.x * ux + v.y * uy, c: v.x * uy - v.y * ux };
}

/** The runway a touchdown was on: along its direction (±30°), on it lengthwise, nearest its centreline. */
export function matchRunway(rows: RunwayRow[], td: { lat: number; lon: number; trk: number | null }, prefer: string | null = null): RunwayEnd | null {
  let best: { rw: RunwayEnd; c: number } | null = null;
  for (const r of rows) {
    const [, , lo] = r;
    if (Math.abs(lo[1] - td.lat) > 0.1 || Math.abs(lo[2] - td.lon) > 0.2) continue;
    for (const rw of runwayEnds(r)) {
      if (td.trk != null && angleOff(td.trk, rw.trueHdg) > 30) continue;
      const f = toFrame(rw, td);
      if (f.a < -600 || f.a > rw.lenM + 300 || Math.abs(f.c) > Math.max(120, rw.widthM * 2)) continue;
      // the FMS plan's runway first, then the nearest centreline
      const c = Math.abs(f.c) - (prefer && rw.ident === prefer.replace(/^RW/, "") ? 1000 : 0);
      if (!best || c < best.c) best = { rw, c };
    }
  }
  return best?.rw ?? null;
}

/* ---------- one landing, in its runway's frame ---------- */

export interface TrackPoint {
  t: number;
  zulu: number | null;
  /** m along the runway from the threshold (negative before it). */
  a: number;
  /** m right of the centreline. */
  c: number;
  /** ft above the runway. */
  h: number;
  gs: number;
  ias: number | null;
  vs: number | null;
  g: boolean;
  /** Landing rate on a contact sample (fpm). */
  lr: number | null;
}

export interface LandingData {
  runway: RunwayEnd;
  /** False when no runway matched: a stand-in along the touchdown's track. */
  known: boolean;
  track: TrackPoint[];
  td: number;
  stats: {
    landingRate: number | null;
    contactRates: number[];
    touchdownPastThrM: number;
    touchdownOffC: number;
    at1000: TrackPoint | null;
    at500: TrackPoint | null;
    exit: TrackPoint | null;
    exitPastThrM: number | null;
    rollTimeS: number | null;
    groundAltFt: number;
  };
}

export const TCH_FT = 50;
export const GS_DEG = 3;
const tanGs = Math.tan((GS_DEG * Math.PI) / 180);
/** ft above the runway on the nominal 3° path, `a` m along it. */
export const pathFt = (a: number) => TCH_FT + (-a * tanGs) / FT2M;

export function buildLanding(samples: Sample[], ref: LandingRef, rows: RunwayRow[]): LandingData | null {
  const tdI = samples.findIndex((s) => s.t === ref.t);
  if (tdI < 0) return null;
  const td = samples[tdI];
  const matched = matchRunway(rows, { lat: td.lat, lon: td.lon, trk: ref.trk }, ref.plan?.runway ?? null);
  // no runway in the table: a stand-in along the track, its threshold 400 m before the touchdown
  const runway: RunwayEnd = matched ?? (() => {
    const hdg = ref.trk ?? td.hdg ?? 0, k = Math.PI / 180, d = -400 / EARTH_M;
    return { airport: "", ident: "", lat: td.lat + (d * Math.cos(hdg * k)) / k, lon: td.lon + (d * Math.sin(hdg * k)) / Math.cos(td.lat * k) / k, elevFt: null, trueHdg: hdg, lenM: 3000, widthM: 45 };
  })();
  // the runway's height: the median on the ground in the minute after touchdown, else its published elevation
  const roll = samples.filter((s) => s.t >= td.t && s.t <= td.t + 60_000 && s.onGround).map((s) => s.alt).sort((a, b) => a - b);
  const groundAltFt = roll.length ? roll[Math.floor(roll.length / 2)] : (runway.elevFt ?? td.alt);
  const all: TrackPoint[] = samples.map((s) => {
    const f = toFrame(runway, s);
    const lr = s.touchdowns.length ? (s.touchdowns[0].rate ?? null) : null;
    return { t: s.t, zulu: s.zulu, a: f.a, c: f.c, h: s.alt - groundAltFt, gs: s.gs, ias: s.ias, vs: s.vs, g: s.onGround, lr };
  });
  // the exit: the first point after touchdown off the runway's side; the track ends 12 s after it
  const exitI = all.findIndex((p, i) => i > tdI && Math.abs(p.c) > runway.widthM / 2 + 5);
  const track = exitI >= 0 ? all.filter((p) => p.t <= all[exitI].t + 12_000) : all;
  const exit = exitI >= 0 ? track[exitI] : null;
  const T = track[tdI];
  const before = track.slice(0, tdI);
  const gate = (ft: number) => before.find((p, i) => !p.g && p.h <= ft && (i === 0 || before[i - 1].h > ft)) ?? null;
  const contactRates = samples.slice(tdI, tdI + 60).flatMap((s) => s.touchdowns).sort((a, b) => a.n - b.n).map((x) => x.rate).filter((x): x is number => x != null);
  return {
    runway,
    known: !!matched,
    track,
    td: tdI,
    stats: {
      landingRate: ref.rate,
      contactRates,
      touchdownPastThrM: T.a,
      touchdownOffC: T.c,
      at1000: gate(1000),
      at500: gate(500),
      exit,
      exitPastThrM: exit ? exit.a : null,
      rollTimeS: exit ? Math.round((exit.t - T.t) / 1000) : null,
      groundAltFt,
    },
  };
}

/** The nearest airport to a point within `maxNm`. */
export function nearestAirport<A extends { lat: number; lon: number }>(list: Iterable<A>, p: { lat: number; lon: number }, maxNm = 8): A | null {
  let best: A | null = null, bd = maxNm * 1852;
  for (const a of list) {
    if (Math.abs(a.lat - p.lat) > 0.3) continue;
    const v = enu(p, a), d = Math.hypot(v.x, v.y);
    if (d < bd) (best = a), (bd = d);
  }
  return best;
}

/* ---------- the summary, in words ---------- */

const onFinalPt = (p: TrackPoint) => !p.g && p.a < 0 && p.a > -22000 && Math.abs(p.c) < 400;
export const devOf = (p: TrackPoint) => p.h - pathFt(p.a);
const nmOut = (a: number) => (-a / 1852).toFixed(1);
const ft = (x: number) => Math.round(x).toLocaleString("en-GB");
const side = (c: number) => (c > 0 ? "right" : "left");

/** A few plain sentences: the worst of the final, where it settled on the path, the touchdown and the exit. */
export function summaryText(d: LandingData, ref: Pick<LandingRef, "bounces" | "skips" | "peakG">): string {
  const T = d.track, st = d.stats, out: string[] = [];
  const fin = T.slice(0, d.td).filter((p) => onFinalPt(p) && p.a > -12000);
  if (fin.length) {
    let hi = fin[0], lo = fin[0];
    for (const p of fin) {
      if (devOf(p) > devOf(hi)) hi = p;
      if (devOf(p) < devOf(lo)) lo = p;
    }
    const worst = Math.abs(devOf(hi)) >= Math.abs(devOf(lo)) ? hi : lo;
    const w = devOf(worst);
    // the last point off the path (±75 ft) before 200 ft: on it for good after that
    const offI = fin.findLastIndex((p) => Math.abs(devOf(p)) > 75 && p.h > 200);
    const settled = offI >= 0 ? fin[offI + 1] : fin[0];
    if (Math.abs(w) <= 75) out.push(`You stayed within 75 ft of the 3° path from ${nmOut(fin[0].a)} nm in.`);
    else {
      out.push(`On the final the furthest from the 3° path was ${ft(Math.abs(w))} ft ${w > 0 ? "high" : "low"} at ${nmOut(worst.a)} nm.`);
      if (settled && settled.h > 200) out.push(`You were on the path for good from ${nmOut(settled.a)} nm (${ft(settled.h)} ft).`);
      else out.push("You weren't back within 75 ft of it before 200 ft.");
    }
  } else out.push("The recording doesn't show a straight-in final before the touchdown.");
  const gateTxt = (g: TrackPoint | null, name: string) => {
    if (!g) return null;
    const dv = Math.round(devOf(g));
    return `${name} ${Math.abs(dv) <= 75 ? "on the path" : `${ft(Math.abs(dv))} ft ${dv > 0 ? "high" : "low"}`}${g.ias != null ? ` at ${Math.round(g.ias)} kt` : ""}`;
  };
  const gates = [gateTxt(st.at1000, "1,000 ft:"), gateTxt(st.at500, "500 ft:")].filter(Boolean);
  if (gates.length) out.push(`${gates.join("; ")}.`);
  const off = Math.abs(st.touchdownOffC);
  const extra = [ref.bounces ? `${ref.bounces} bounce${ref.bounces > 1 ? "s" : ""}` : null, !ref.bounces && ref.skips ? "a light skip" : null, ref.peakG != null ? `${ref.peakG.toFixed(2)} g` : null].filter(Boolean).join(", ");
  out.push(
    `Touchdown was ${ft(st.touchdownPastThrM)} m past the threshold, ${off < 3 ? "on the centreline" : `${ft(off)} m ${side(st.touchdownOffC)} of the centreline`}${st.landingRate != null ? `, at ${ft(st.landingRate)} fpm` : ""}${extra ? ` (${extra})` : ""}.`,
  );
  if (st.exit && st.exitPastThrM != null) out.push(`You turned off to the ${side(st.exit.c)} ${ft(st.exitPastThrM)} m down the runway, ${st.rollTimeS} s later.`);
  else out.push("The recording ends before you left the runway.");
  return out.join(" ");
}

/** "17:35:34Z" from the sim's seconds of the day, else the wall clock. */
export function zClock(p: { zulu: number | null; t: number }): string {
  const s = p.zulu != null ? Math.round(p.zulu) % 86400 : Math.round(p.t / 1000) % 86400;
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}Z`;
}
