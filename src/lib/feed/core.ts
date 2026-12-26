/**
 * The gate screen's live feed, the part without React or the network: one message shape for every
 * source (OFP Tower, a recorded flight, VATSIM), the reader for recorded flights, and the phase
 * detector that turns samples into what the screen says (the rules table on the 1.9 design sheet
 * 05, to be tuned on the sim PC).
 *
 * This file imports nothing, so scripts/verify.mjs can load it straight into Node and feed it a
 * recorded flight.
 */

/** One reading from the aircraft. Anything a source can't tell is null. */
export interface FeedSample {
  /** UTC time of the reading in sim time (ms). */
  t: number;
  lat: number;
  lon: number;
  /** True altitude (ft above sea level): for the map and heights above an airport, not for flight levels. */
  alt: number;
  /** Pressure altitude (ft, on 1013 hPa / 29.92): flight levels. OFP Tower from the sim; null elsewhere. */
  pressAlt: number | null;
  /** What the altimeter shows on the baro set (ft): altitudes below the transition. */
  indAlt: number | null;
  /** Ground speed (kt). */
  gs: number;
  /** Heading (deg true). */
  hdg: number | null;
  /** Vertical speed (ft/min). */
  vs: number | null;
  onGround: boolean | null;
  parkBrake: boolean | null;
  /** One entry per engine: running. */
  engines: boolean[] | null;
  beacon: boolean | null;
  /** Door positions (0 shut … 100 open). */
  doors: number[] | null;
  seatbelts: boolean | null;
  noSmoking: "off" | "auto" | "on" | null;
  /** The emergency exit lights' switch (OFP Tower's aircraft profiles). */
  emerExitLt?: "off" | "arm" | "on" | null;
  /** Touchdown rate (ft/min, negative = down), only on the reading where the wheels touch. */
  landingRate: number | null;
  /** The sim's own latched touchdown velocity (ft/min, negative), kept for the record. */
  tdSim: number | null;
  /** 1.11, OFP Tower only (null elsewhere): magnetic heading and ground track (deg). */
  hdgMag?: number | null;
  trk?: number | null;
  /** Indicated airspeed (kt) and Mach. */
  ias?: number | null;
  mach?: number | null;
  /** The wind where the aircraft is: [from deg, kt]. */
  wind?: [number, number] | null;
  /** Fuel on board (kg) and the total fuel flow (kg/h). */
  fobKg?: number | null;
  ffKgH?: number | null;
  /** G load (OFP Tower). */
  g?: number | null;
  /** Each wheel contact OFP Tower saw since this reading's last (n = 1 the landing, 2+ bounces; resets above 200 ft). */
  touchdowns?: { n: number; bounce: boolean; landingRate: number | null }[] | null;
  /** 1.17.19: contacts after the landing too small to be bounces (OFP Tower: under 2 ft or 1 s off the ground). */
  skips?: number | null;
  /** 1.18.1: the PMDG 777's own figures (OFP Tower 1.18.0, tower/pmdg777.py), checked field by field. */
  pmdg?: Record<string, number | string | boolean | null | Record<string, boolean>> | null;
  /** 1.22.1: the transponder's mode, when OFP Tower sends it (HUD spec 5.2: "xpdr": {"mode": …}). */
  xpdrMode?: XpdrMode | null;
  /** 1.22.4: the squawk from OFP Tower's "xpdr": {"code": …}. */
  xpdrCode?: string | null;
  /** 1.22.8: OFP Tower's "xpdr": {"ident": true} while IDENT is on; null when not sent. */
  xpdrIdent?: boolean | null;
  /** 1.22.1: the radios, when OFP Tower sends them (HUD spec 5.2: "radio" and "si"). */
  radio?: Radio | null;
  /** The peak G of the landing (contact n), sent a couple of seconds after it. */
  tdPeakG?: { n: number; peakG: number } | null;
}

/**
 * A real position: in range, and not a spot the sim parks the aircraft at while loading or in the
 * menu: 0°N at 0°, 90°E/W or 180° (MSFS 2020 uses 0,0 "null island", MSFS 2024 0°N 90°E). 0,0 is also
 * what the FMS gives an entry it hasn't resolved yet (the origin before a runway, a typed ident).
 * 1.17.18: the same spots and tolerance (about 110 m) as OFP Tower's sim_ready.placeholder.
 */
export function realPos(lat: number, lon: number): boolean {
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return false;
  if (Math.abs(lat) >= 1e-3) return true;
  const a = Math.abs(lon);
  return ![0, 90, 180].some((x) => Math.abs(a - x) < 1e-3);
}

/** [deg, kt] from a two-number array, else null. */
function windOf(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const d = num(v[0]);
  const k = num(v[1]);
  return d != null && k != null && k >= 0 && k < 400 ? [((d % 360) + 360) % 360, k] : null;
}

export type FeedSource = "link" | "replay" | "vatsim" | "clock";

/* ---------- recorded flights (OFP Tower recorder, .jsonl) ---------- */

export interface Recording {
  version: number;
  title: string | null;
  atcId: string | null;
  /** OFP Tower's aircraft profile ("Fenix", "iniBuilds A350"); null = none matched; undefined = a recording from before it. */
  profile: string | null | undefined;
  samples: FeedSample[];
  /** 1.16: the probe's lines (changed values) and the MCDU pages seen, on the samples' clock. */
  /** `quiet`: read during the sim's replay (kept, so the cockpit stays right, but no pop-ups). */
  probes: { t: number; v: Record<string, unknown>; quiet?: boolean }[];
  mcdu: { t: number; unit: number; rows: unknown }[];
  /** 1.17.3: the FMS plan as it changed (OFP Tower's plan lines), on the samples' clock: a replay sends them too. */
  plans: { t: number; plan: FlightPlan }[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const tri = (v: unknown): FeedSample["noSmoking"] => (v === "off" || v === "on" ? v : v === "auto" || v === "arm" ? "auto" : null);
const down = (v: number | null) => (v == null ? null : -Math.abs(v));

/** The PMDG 777's figures: numbers, short strings and booleans only, and the lights as booleans. */
const PMDG_KEYS = ["flt", "crzFt", "v1", "vr", "v2", "toFlaps", "vref", "ldgFlaps", "thrLim", "todNm", "destNm", "perfDone", "flaps", "gearDown", "speedbrake", "autobrake", "ap", "at", "lnav", "vnav", "mcpAlt", "mcpHdg", "mcpSpd", "apu", "chocks", "fuelKg"];
export type XpdrMode = "TA/RA" | "TA" | "ALT" | "ON" | "STBY";
export interface Com {
  /** "133.875" */
  freq: string;
  /** Selected to transmit (the ▸). */
  tx: boolean;
  /** Selected to listen. */
  rx: boolean;
  /** The station on it, when known (SayIntentions, through OFP Tower). */
  station: string | null;
}
export interface Radio {
  com1: Com | null;
  com2: Com | null;
  /** The push-to-talk button held. */
  ptt: boolean;
  /** Someone talking on the radio (vPilot or SayIntentions playing). */
  rx: boolean;
}
const freqOf = (v: unknown): string | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 108 && n < 137 ? n.toFixed(3) : null;
};
/** OFP Tower's "radio" (and "si" for the station names); nothing without at least one frequency. */
function radioOf(v: unknown, si: unknown): Radio | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>, names = (si && typeof si === "object" ? si : {}) as Record<string, unknown>;
  const com = (x: unknown, name: unknown): Com | null => {
    const c = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
    const freq = c ? freqOf(c.freq) : null;
    return c && freq ? { freq, tx: c.txSel === true, rx: c.rxSel === true, station: typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : null } : null;
  };
  const com1 = com(r.com1, names.com1Station), com2 = com(r.com2, names.com2Station);
  if (!com1 && !com2) return null;
  const rx = r.rx && typeof r.rx === "object" ? Object.values(r.rx as Record<string, unknown>).some((x) => x === true) : r.rx === true;
  return { com1, com2, ptt: r.ptt === true, rx };
}
const XPDR_MODES: XpdrMode[] = ["TA/RA", "TA", "ALT", "ON", "STBY"];
/** The transponder mode from OFP Tower's "xpdr" block; anything else is ignored. */
function xpdrModeOf(v: unknown): XpdrMode | null {
  const m = v && typeof v === "object" ? (v as { mode?: unknown }).mode : null;
  // "TA-RA", "TARA", "ta/ra" all read as TA/RA
  const u = typeof m === "string" ? m.trim().toUpperCase().replace(/^TA[-\s]?RA$/, "TA/RA") : null;
  return u && (XPDR_MODES as string[]).includes(u) ? (u as XpdrMode) : null;
}
/** 1.22.4: the squawk from OFP Tower's "xpdr" block ("2201" or 2201), when the probe doesn't send it. */
function xpdrCodeOf(v: unknown): string | null {
  const c = v && typeof v === "object" ? (v as { code?: unknown }).code : null;
  const s = typeof c === "number" ? String(Math.round(c)).padStart(4, "0") : typeof c === "string" ? c.trim() : "";
  return /^[0-7]{4}$/.test(s) ? s : null;
}

function pmdgOf(v: unknown): FeedSample["pmdg"] {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const m = v as Record<string, unknown>;
  const out: NonNullable<FeedSample["pmdg"]> = {};
  for (const k of PMDG_KEYS) {
    const x = m[k];
    if (typeof x === "number" ? Number.isFinite(x) : typeof x === "boolean" || x === null || (typeof x === "string" && x.length <= 12)) out[k] = x as number | string | boolean | null;
  }
  if (m.lights && typeof m.lights === "object") {
    const l: Record<string, boolean> = {};
    for (const [k, x] of Object.entries(m.lights as Record<string, unknown>)) if (typeof x === "boolean" && k.length <= 12) l[k] = x;
    out.lights = l;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * One reading in the shared shape from a recorder line or an OFP Tower message (same field names).
 * Version 1 recordings: parking brake unknown, "td" is the sim's touchdown velocity.
 */
export function toSample(r: Record<string, unknown>, t: number, version = 2): FeedSample | null {
  const lat = num(r.lat);
  const lon = num(r.lon);
  if (lat == null || lon == null || !realPos(lat, lon)) return null;
  return {
    t,
    lat,
    lon,
    alt: num(r.alt) ?? 0,
    pressAlt: num(r.pressAlt),
    indAlt: num(r.indAlt),
    gs: num(r.gs) ?? 0,
    hdg: num(r.hdg),
    vs: num(r.vs),
    onGround: bool(r.onGround),
    parkBrake: version === 1 ? null : bool(r.parkBrake),
    engines: Array.isArray(r.engines) ? r.engines.map(Boolean) : null,
    beacon: bool(r.beacon),
    doors: Array.isArray(r.doors) ? r.doors.map((d: unknown) => num(d) ?? 0) : null,
    seatbelts: bool(r.seatbelts),
    noSmoking: tri(r.noSmoking),
    emerExitLt: r.emerExitLt === "off" || r.emerExitLt === "arm" || r.emerExitLt === "on" ? r.emerExitLt : null,
    landingRate: version === 1 ? null : num(r.landingRate),
    tdSim: version === 1 ? down(num(r.td)) : num(r.tdSim),
    hdgMag: num(r.hdgMag),
    trk: num(r.trk),
    ias: num(r.ias),
    mach: num(r.mach),
    wind: windOf(r.wind),
    fobKg: num(r.fobKg),
    ffKgH: num(r.ffKgH),
    g: num(r.g),
    touchdowns: Array.isArray(r.touchdowns)
      ? r.touchdowns.slice(0, 10).flatMap((x: Record<string, unknown>) => {
          const n = num(x?.n);
          return n != null && n >= 1 ? [{ n, bounce: x.bounce === true || n > 1, landingRate: num(x.landingRate) }] : [];
        })
      : null,
    skips: (() => {
      const n = num(r.skips);
      return n != null && n >= 1 && n <= 20 ? Math.round(n) : null;
    })(),
    pmdg: pmdgOf(r.pmdg),
    xpdrMode: xpdrModeOf(r.xpdr),
    xpdrCode: xpdrCodeOf(r.xpdr),
    xpdrIdent: r.xpdr && typeof r.xpdr === "object" && typeof (r.xpdr as { ident?: unknown }).ident === "boolean" ? (r.xpdr as { ident: boolean }).ident : null,
    radio: radioOf(r.radio, r.si),
    tdPeakG: (() => {
      const p = r.tdPeakG as Record<string, unknown> | undefined;
      const n = p ? num(p.n) : null;
      const g = p ? num(p.peakG) : null;
      return n != null && g != null && g > 0 && g < 10 ? { n, peakG: g } : null;
    })(),
  };
}

/* ---------- the flight plan from the aircraft's FMS (OFP Tower, Fenix only for now) ---------- */

export interface PlanLeg {
  id: string;
  lat: number;
  lon: number;
  via: string | null;
  kind: string | null;
  /** overfly (Δ), turnLeft (←), turnRight (→) */
  flags: string[];
  /** The altitude constraint as the MCDU shows it ("+6000" at or above, "-" at or below, else at). */
  alt: { ft: number; type: "at" | "atOrAbove" | "atOrBelow"; text: string } | null;
  /** An altitude-terminated leg ("3000"): a point on the line, not a fix to name. */
  pseudo: boolean;
  /** After the destination runway: the missed approach. */
  missed: boolean;
  /** The turn at this fix as OFP Tower works it out (about 25° bank): fly-by turns start leadNm early, fly-overs swing outside. */
  turn: { style: "flyby" | "flyover"; radiusNm: number; leadNm: number | null } | null;
  /** The FMS's predicted time over the fix, "hh:mm" UTC (1.11). */
  eta: string | null;
  /** The FMS's wind at the fix, [from deg, kt], where it has one. */
  wind: [number, number] | null;
  /** Already flown: OFP Tower keeps the fixes the Fenix drops as it passes them. */
  passed: boolean;
}

export interface FlightPlan {
  source: string;
  origin: string;
  destination: string;
  alternate: string | null;
  flightNumber: string | null;
  cruiseFt: number | null;
  phase: string | null;
  legs: PlanLeg[];
  /** Departure and arrival runways as display lines (OFP Tower: threshold + 5 km along the course, stylised, not true length). */
  runways: { role: "departure" | "arrival"; airport: string; runway: string; start: [number, number]; end: [number, number] }[];
  /** Which legs are the last fix passed and the one flown to (1.11; the Fenix drops passed fixes, so from 0, to 1). */
  active: { from: number; to: number } | null;
  vSpeeds: { v1: number | null; vr: number | null; v2: number | null; vapp: number | null } | null;
}

const icao = (v: unknown) => (typeof v === "string" && /^[A-Z0-9]{4}$/.test(v) ? v : null);
const txt = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

function turnOf(v: unknown): PlanLeg["turn"] {
  const t = v as Record<string, unknown> | null | undefined;
  const r = t ? num(t.radiusNm) : null;
  if (!t || r == null || r <= 0 || r > 10) return null;
  const lead = num(t.leadNm);
  return { style: t.style === "flyover" ? "flyover" : "flyby", radiusNm: r, leadNm: lead != null && lead >= 0 && lead < 20 ? lead : null };
}

function activeOf(v: unknown, n: number): FlightPlan["active"] {
  const a = v as Record<string, unknown> | null | undefined;
  const from = a ? num(a.from) : null;
  const to = a ? num(a.to) : null;
  return from != null && to != null && Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to > from && to < n ? { from, to } : null;
}

function vSpeedsOf(v: unknown): FlightPlan["vSpeeds"] {
  const a = v as Record<string, unknown> | null | undefined;
  if (!a) return null;
  const k = (x: unknown) => {
    const n = num(x);
    return n != null && n > 60 && n < 250 ? Math.round(n) : null;
  };
  const out = { v1: k(a.v1), vr: k(a.vr), v2: k(a.v2), vapp: k(a.vapp) };
  return Object.values(out).some((x) => x != null) ? out : null;
}

/** A "plan" message from OFP Tower, checked field by field; null when it has no origin or destination. */
export function toPlan(m: Record<string, unknown>): FlightPlan | null {
  const origin = icao(m.origin);
  const destination = icao(m.destination);
  if (!origin || !destination) return null;
  // before take-off the Airbus F-PLN TIME column is time since take-off ("00:00" … "01:28"), not a
  // clock time; it turns UTC at the Takeoff phase
  const elapsed = /^pre.?flight$/i.test(txt(m.phase, 24) ?? "");
  const legs: PlanLeg[] = [];
  const rawLegs = (Array.isArray(m.legs) ? m.legs.slice(0, 200) : []) as Record<string, unknown>[];
  // each sent leg's index here (legs left out map to the next one kept), for `active`
  const at: number[] = [];
  for (const [i, l] of rawLegs.entries()) {
    const lat = num(l.lat);
    const lon = num(l.lon);
    at[i] = legs.length;
    if (lat == null || lon == null || !realPos(lat, lon)) continue;
    // 1.16.6: after a DIR TO the Fenix's FROM leg can be "IN-BND" (kind Inbound), placed on the new course
    // extended back hundreds of miles (EZY889, 22 Nov: in the Pyrenees, 500 nm before TNR). Not a place
    // the route goes: left out when it is over 50 nm from the next leg. 1.16.7: OFP Tower now moves it to where
    // the aircraft was (positionFrom set, the FMS's point in fmsLat/fmsLon); that one is drawn wherever it is.
    const nx = rawLegs[i + 1];
    if (/inbound/i.test(String(l.kind ?? "")) && typeof l.positionFrom !== "string" && nx && num(nx.lat) != null && num(nx.lon) != null && distNm({ lat, lon }, { lat: num(nx.lat)!, lon: num(nx.lon)! }) > 50) continue;
    const a = l.altConstraint as Record<string, unknown> | undefined;
    const ft = a ? num(a.alt) : null;
    const type = a?.type === "atOrAbove" || a?.type === "atOrBelow" ? a.type : "at";
    legs.push({
      id: txt(l.id, 12) ?? "",
      lat,
      lon,
      via: txt(l.via, 12),
      kind: txt(l.kind, 24),
      flags: Array.isArray(l.flags) ? l.flags.filter((x): x is string => x === "overfly" || x === "turnLeft" || x === "turnRight") : [],
      alt: ft != null ? { ft, type, text: txt(a?.text, 10) ?? String(ft) } : null,
      pseudo: l.pseudo === true,
      missed: l.missed === true,
      turn: turnOf(l.turn),
      eta: !elapsed && typeof l.eta === "string" && /^\d{2}:\d{2}$/.test(l.eta) ? l.eta : null,
      wind: windOf(l.wind),
      passed: l.passed === true,
    });
  }
  return {
    source: txt(m.source, 24) ?? "fms",
    origin,
    destination,
    alternate: icao(m.alternate),
    flightNumber: txt(m.flightNumber, 10)?.toUpperCase() ?? null,
    cruiseFt: num(m.cruiseLevel),
    phase: txt(m.phase, 24),
    legs,
    active: ((a) => {
      if (!a || legs.length === rawLegs.length) return a;
      const to = at[a.to];
      return to == null || to >= legs.length ? null : { from: Math.min(at[a.from] ?? 0, Math.max(0, to - 1)), to };
    })(activeOf(m.active, rawLegs.length)),
    vSpeeds: vSpeedsOf(m.vSpeeds),
    runways: (Array.isArray(m.runways) ? m.runways.slice(0, 4) : []).flatMap((raw) => {
      const r = raw as Record<string, Record<string, unknown> | unknown>;
      const a = r.start as Record<string, unknown> | undefined;
      const b = r.end as Record<string, unknown> | undefined;
      const pt = (p?: Record<string, unknown>): [number, number] | null => {
        const lat = p ? num(p.lat) : null;
        const lon = p ? num(p.lon) : null;
        return lat != null && lon != null && realPos(lat, lon) ? [lon, lat] : null;
      };
      const s0 = pt(a);
      const e0 = pt(b);
      if (!s0 || !e0) return [];
      return [{ role: r.role === "departure" ? ("departure" as const) : ("arrival" as const), airport: icao(r.airport) ?? "", runway: txt(r.runway, 4) ?? "", start: s0, end: e0 }];
    }),
  };
}

/**
 * A recording as text, one JSON object per line: a header ({"v":1|2,"kind":"ofp-recording",
 * "started":ms,…}), then one reading per second. Times come from the sim clock (zulu, seconds of
 * the UTC day), not the wall clock, so a flight flown at 4x replays in sim time.
 *
 * Version 1 files have two known faults, corrected here: every value lags its line by one reading
 * (shifted back one line), and the parking brake isn't trustworthy (read as unknown). Their "td" is
 * the sim's latched touchdown velocity (positive), kept as tdSim.
 */
export function parseRecording(text: string): Recording {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = JSON.parse(lines[0] ?? "{}");
  if (head.kind !== "ofp-recording") throw new Error("Not an OFP Planner recording");
  const version = num(head.v) ?? 1;
  const started = num(head.started) ?? 0;
  const day = started - (started % 86_400_000);
  // samples only: OFP Tower also writes other lines ({"type":"plan",…}, the MCDU's plan as it changes)
  const rows = lines.slice(1).map((l) => JSON.parse(l)).filter((r) => r.type == null);
  const raw = version === 1 ? rows.slice(1).map((r, i) => ({ ...r, t: rows[i].t, zulu: rows[i].zulu })) : rows;
  let lastZ = -1;
  let wraps = 0;
  const samples: FeedSample[] = [];
  for (const r of raw) {
    const z = num(r.zulu);
    if (z != null && lastZ >= 0 && z < lastZ - 43_200) wraps++;
    if (z != null) lastZ = z;
    // 1.16.1: OFP Tower marks the sim's replay (watching a landing again); it isn't flying
    if (r.replay === true) continue;
    const s = toSample(r, z != null ? day + wraps * 86_400_000 + Math.round(z * 1000) : (num(r.t) ?? 0), version);
    if (s) samples.push(s);
  }
  // the probe and MCDU lines, on the same clock (they carry the sim zulu of the next sample)
  const probes: Recording["probes"] = [];
  const mcdu: Recording["mcdu"] = [];
  const plans: Recording["plans"] = [];
  let z0 = -1;
  let w0 = 0;
  let inReplay = false;
  for (const l of lines.slice(1)) {
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(l);
    } catch {
      continue;
    }
    const z = num(r.zulu);
    if (z != null && z0 >= 0 && z < z0 - 43_200) w0++;
    if (z != null) z0 = z;
    if (r.type == null) inReplay = r.replay === true;
    if (r.type !== "probe" && r.type !== "mcdu" && r.type !== "plan") continue;
    const t = z != null ? day + w0 * 86_400_000 + Math.round(z * 1000) : (num(r.t) ?? 0);
    if (r.type === "probe" && r.v && typeof r.v === "object") probes.push({ t, v: r.v as Record<string, unknown>, ...(inReplay ? { quiet: true } : {}) });
    if (r.type === "mcdu") mcdu.push({ t, unit: num(r.unit) ?? 1, rows: r.text });
    if (r.type === "plan") {
      const plan = toPlan(r);
      if (plan) plans.push({ t, plan });
    }
  }
  return { version, title: typeof head.title === "string" ? head.title : null, atcId: typeof head.atcId === "string" ? head.atcId : null, profile: typeof head.profile === "string" ? head.profile.slice(0, 40) : head.profile === null ? null : undefined, samples, probes, mcdu, plans };
}

/* ---------- the phase detector ---------- */

export type FlightPhase = "boarding" | "doorsClosed" | "pushback" | "taxi" | "takeoff" | "climb" | "cruise" | "descent" | "approach" | "landed" | "taxiIn" | "gate";
/** What view=auto follows: getting ready → push-back and taxi → flying → arrived. */
export type FlightStage = "ready" | "taxi" | "flying" | "arrived";

/**
 * What the Stream grid has a row for (1.11): the detector's stages, with "approaching" cut out of
 * flying: on approach, descending below FL100, the FMS in its approach phase, and the landing roll
 * and taxi in until the gate. 1.14: flying is cut in two, the climb and the cruise (the descent
 * above FL100 with it); "arrived" comes with the engines off and the seatbelt sign off, or 2 min
 * after the sign goes off.
 */
export type ViewStage = "ready" | "taxi" | "climb" | "cruise" | "approaching" | "arrived";
/** At the gate this long after the seatbelt sign goes off, engines or not (ms). */
export const BELTS_OFF_GATE_MS = 2 * 60_000;
/** Cruising: level within this of the planned cruise level (ft), else the detector's cruise at any level. */
export const CRUISE_WITHIN_FT = 1_000;

export function viewStage(st: FlightState, plan: FlightPlan | null = null): ViewStage {
  if (st.stage !== "flying") return st.stage;
  const s = st.last;
  // landed: at the gate with the engines off and the sign off, or 2 min after the sign went off
  if (st.stamps.on != null && s && st.beltsOffAt != null) {
    const enginesOff = !!s.engines?.length && s.engines.every((e) => !e);
    if (enginesOff || s.t - st.beltsOffAt >= BELTS_OFF_GATE_MS) return "arrived";
  }
  if (st.phase === "approach" || st.phase === "landed" || st.phase === "taxiIn") return "approaching";
  // on the way down: below FL100 with the seatbelt sign on (both; unknown sign counts as on), or the FMS in its approach phase
  const belts = s?.seatbelts !== false;
  // a go-around and the vectors after it stay approaching while low (the look doesn't swap mid-approach)
  if (wentAround(st) && s && levelFt(s) < 10_000 && belts) return "approaching";
  if (st.phase === "descent" && s && levelFt(s) < 10_000 && belts) return "approaching";
  if (plan && /approach/i.test(plan.phase ?? "") && (st.phase === "descent" || st.phase === "cruise") && belts) return "approaching";
  // the climb until the cruise: the FMS says so, or the detector saw it level at the planned level
  // (a step climb later stays in the cruise; so does the descent above FL100)
  return st.cruised || (plan && /cruise|descent|approach/i.test(plan.phase ?? "")) ? "cruise" : "climb";
}

export const STAGE_OF: Record<FlightPhase, FlightStage> = {
  boarding: "ready",
  doorsClosed: "ready",
  pushback: "taxi",
  taxi: "taxi",
  takeoff: "taxi",
  climb: "flying",
  cruise: "flying",
  descent: "flying",
  approach: "flying",
  landed: "flying",
  taxiIn: "flying",
  gate: "arrived",
};

/**
 * After a go-around: it has been on approach, isn't now, and hasn't landed. The detector climbs out
 * of approach (approach needs the aircraft not climbing) and comes back to it on the next approach.
 */
export function wentAround(st: FlightState): boolean {
  return st.stage === "flying" && st.phase !== "approach" && st.entered.approach != null && st.stamps.on == null;
}

/** The phase's name for the screen: "Go-around" while climbing out of one. */
export function phaseLabel(st: FlightState): string {
  return st.phase === "climb" && wentAround(st) ? "Go-around" : PHASE_LABEL[st.phase];
}

export const PHASE_LABEL: Record<FlightPhase, string> = {
  boarding: "Boarding",
  doorsClosed: "Doors closed",
  pushback: "Pushback",
  taxi: "Taxiing",
  takeoff: "Take-off",
  climb: "Climbing",
  cruise: "Cruising",
  descent: "Descending",
  approach: "On approach",
  landed: "Landed",
  taxiIn: "Taxiing in",
  gate: "At the gate",
};

export interface Place {
  lat: number;
  lon: number;
  /** Field elevation (ft), when known. */
  elev?: number | null;
  icao?: string;
}

export interface FlightContext {
  from?: Place | null;
  to?: Place | null;
  /** The cruise level (ft): the FMS's when OFP Tower sends the plan, else the flight's. */
  cruiseFt?: number | null;
}

/** The level for flight levels and the cruise: pressure altitude when the source has it, else the altitude. */
export const levelFt = (s: FeedSample) => s.pressAlt ?? s.alt;

export interface Stamps {
  out: number | null;
  off: number | null;
  on: number | null;
  in: number | null;
  /** Touchdown rate (ft/min, negative), the one to show. */
  landingRate: number | null;
  /** The sim's latched touchdown velocity, for the record. */
  tdSim: number | null;
  /** Contacts after the landing within RULE.bounceFor (a bounce or two); null before the landing. */
  bounces?: number | null;
  /** 1.17.19: skips after the landing, too small to be bounces (OFP Tower); null before the landing. */
  skips?: number | null;
  /** The landing's peak G (OFP Tower). */
  peakG?: number | null;
}

export interface FlightState {
  phase: FlightPhase;
  stage: FlightStage;
  stamps: Stamps;
  /** The latest reading. */
  last: FeedSample | null;
  /** Doors were seen open while parked (so "doors closed" means something). */
  doorsSeenOpen: boolean;
  /** Going up, down or level (beyond ±300 ft/min), and since when (ms): a change only counts once it has lasted. */
  trend: "up" | "down" | "level" | null;
  trendSince: number | null;
  /** The cruise level: within RULE.leaveCruise ft of it the aircraft is cruising, bumps and all. */
  cruiseAlt: number | null;
  /** Ever airborne in this feed (a recording can start in the air). */
  airborne: boolean;
  /** When each phase was first entered (ms), for the times under the steps. */
  entered: Partial<Record<FlightPhase, number>>;
  /** Seconds parked with engines off after landing (feeds without engine state need a wait). */
  parkedSince: number | null;
  /** 1.13.3: the vertical speed smoothed over about VS_SMOOTH_MS (ft/min), and the reading it is from; null on the ground. */
  vsAvg: number | null;
  vsAt: number | null;
  /** 1.14: reached the cruise (level near the planned level, or descending): the climb is over. */
  cruised: boolean;
  /** 1.16: since when the smoothed vertical speed reads Level (ms); null while climbing or descending. */
  levelSince: number | null;
  /** 1.14: after landing, when the seatbelt sign went off (ms); null while it's on. */
  beltsOffAt: number | null;
  /** 1.22.6: go-arounds so far, and when the latest one was (ms): a missed approach, or a touch-and-go (the landing is cleared). */
  goArounds?: number;
  goAroundAt?: number | null;
  /** 1.22.6: the altitude at the landing's first contact (ft), to tell a touch-and-go from a bounce. */
  tdAlt?: number | null;
  /** 1.22.10: fuel on board at take-off (kg), when the feed saw it. */
  fobOff?: number | null;
  /** 1.22.16: how many flights this feed has finished and left behind; the flight's two ends when it landed; the first move after the stand. */
  flights?: number;
  endCtx?: { from: Place | null; to: Place | null } | null;
  leftAt?: number | null;
}

/** The vertical speed shown: averaged over ~10 s so turbulence doesn't twitch it. */
export const VS_SMOOTH_MS = 10_000;
/** Within this (ft/min) it reads "Level". */
export const VS_LEVEL = 200;
/** 1.16: level this long, the strip drops its V/S tile (back when it climbs or descends). */
export const VS_HIDE_MS = 60_000;

/** One reading into the smoothed vertical speed (an exponential average, time constant VS_SMOOTH_MS). */
export function smoothVs(avg: number | null, at: number | null, vs: number | null, t: number): number | null {
  if (vs == null) return avg;
  const dt = at == null ? Infinity : t - at;
  if (avg == null || dt <= 0 || dt > 60_000) return vs;
  return avg + (1 - Math.exp(-dt / VS_SMOOTH_MS)) * (vs - avg);
}

/** "↑ 2,400", "↓ 1,800" or "Level" (rounded to 100 ft/min); null without one. */
export function vsText(vs: number | null): { dir: "up" | "down" | "level"; text: string } | null {
  if (vs == null || !Number.isFinite(vs)) return null;
  if (Math.abs(vs) < VS_LEVEL) return { dir: "level", text: "Level" };
  const n = (Math.round(Math.abs(vs) / 100) * 100).toLocaleString("en-GB");
  return vs > 0 ? { dir: "up", text: `↑ ${n}` } : { dir: "down", text: `↓ ${n}` };
}

/** "-776 fpm · 1 bounce", "-267 fpm · skipped": the landing as the screens show it; null before one. */
export function landingText(st: Stamps): string | null {
  if (st.landingRate == null) return null;
  return `${Math.round(st.landingRate)} fpm${afterContact(st.bounces, st.skips)}`;
}

/** " · 2 bounces", " · skipped" (a skip too small to be a bounce, said only without one), else "". */
export function afterContact(bounces: number | null | undefined, skips: number | null | undefined): string {
  if (bounces) return ` · ${bounces} bounce${bounces > 1 ? "s" : ""}`;
  return skips ? " · skipped" : "";
}

export const EMPTY_STAMPS: Stamps = { out: null, off: null, on: null, in: null, landingRate: null, tdSim: null };

export const startState = (): FlightState => ({
  phase: "boarding",
  stage: "ready",
  stamps: { ...EMPTY_STAMPS },
  last: null,
  doorsSeenOpen: false,
  trend: null,
  trendSince: null,
  cruiseAlt: null,
  airborne: false,
  entered: {},
  parkedSince: null,
  vsAvg: null,
  vsAt: null,
  cruised: false,
  beltsOffAt: null,
  levelSince: null,
});

const R_NM = 3440.065;
const rad = (d: number) => (d * Math.PI) / 180;
export function distNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/* ---------- rehearsing another route: lay the recording along this flight's line ---------- */

/** The point a fraction f of the way along the great circle from a to b. */
export function alongRoute(a: Place, b: Place, f: number): { lat: number; lon: number } {
  const p1 = rad(a.lat), l1 = rad(a.lon), p2 = rad(b.lat), l2 = rad(b.lon);
  const d = distNm(a, b) / R_NM;
  if (d < 1e-9) return { lat: a.lat, lon: a.lon };
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return { lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, lon: (Math.atan2(y, x) * 180) / Math.PI };
}

/**
 * A recording from another route, laid along this flight's line so a rehearsal makes sense on its
 * map: each reading moves to the share of the way it had covered (by distance flown), heading along
 * the line; altitude, speed, times and everything else stay as recorded. A recording that started
 * in the air covers the last part of the route (as much of it as the recording flew). A recording
 * that already ends at this flight's destination is returned as it is.
 */
export function fitToRoute(samples: FeedSample[], from: Place, to: Place): FeedSample[] {
  if (samples.length < 2 || distNm(samples[samples.length - 1], to) < 30) return samples;
  const cum = [0];
  for (let i = 1; i < samples.length; i++) cum.push(cum[i - 1] + distNm(samples[i - 1], samples[i]));
  const flown = cum[cum.length - 1] || 1;
  const route = Math.max(1, distNm(from, to));
  const f0 = samples[0].onGround ? 0 : Math.max(0, Math.min(0.9, 1 - flown / route));
  return samples.map((s, i) => {
    const f = Math.min(1, f0 + ((1 - f0) * cum[i]) / flown);
    const p = alongRoute(from, to, f);
    const ahead = alongRoute(from, to, Math.min(1, f + 0.001));
    const moving = s.gs >= 1 && f < 0.999;
    return { ...s, lat: p.lat, lon: p.lon, hdg: moving ? bearing(p, ahead) : s.hdg };
  });
}

/** Thresholds from the rules table. */
export const RULE = {
  /** Moving on the ground (kt). */
  moving: 1,
  /** Taxiing under its own power, nose first, faster than a pushback (kt). */
  taxiOut: 5,
  /** Take-off roll (kt). */
  takeoffGs: 40,
  /** Climbing / descending (ft/min). */
  vertical: 300,
  /** 1.22.6: this far above the first contact (ft), climbing: a touch-and-go, not a bounce. */
  touchAndGoFt: 300,
  /** Level this long above FL100 = cruising (ms). */
  levelFor: 120_000,
  /** A climb or descent counts once it has lasted this long (ms of sim time): turbulence doesn't. */
  holdFor: 20_000,
  /** Ft from the cruise level before a climb or descent counts: a step climb (2,000 ft) does, a bump in turbulence doesn't. */
  leaveCruise: 1500,
  /** Ft from the planned cruise level that counts as at it. */
  atCruise: 500,
  cruiseAbove: 10_000,
  /** On approach: below this height above the destination (ft) and within this distance (nm). */
  approachFt: 3000,
  approachNm: 25,
  /** On approach no sooner than this after take-off (ms), unless it has cruised or descended. */
  approachAfter: 180_000,
  /** Contacts this soon after the landing are bounces (ms). */
  bounceFor: 30_000,
  /** Without engine state (VATSIM), parked this long after landing = at the gate (ms). */
  parkedFor: 60_000,
  /** 1.22.16: on stand this long, moving again is the next flight, not a last nudge (ms). */
  turnaround: 600_000,
  /** 1.22.16: "arrived" shows at least this long before a newly loaded flight takes over (ms). */
  arrivedFor: 10_000,
} as const;

/**
 * On the ground? The feed's own flag, else (VATSIM) slow and near a field we know: under 40 kt
 * within 5 nm of the origin or destination, and below 300 ft above it when its elevation is known.
 */
function grounded(s: FeedSample, ctx: FlightContext): boolean {
  if (s.onGround != null) return s.onGround;
  if (s.gs >= RULE.takeoffGs) return false;
  for (const p of [ctx.from, ctx.to]) {
    if (!p || distNm(s, p) > 5) continue;
    return p.elev == null || s.alt - p.elev < 300;
  }
  return s.gs < RULE.takeoffGs && (s.vs == null || Math.abs(s.vs) < 100) && s.alt < 15_000;
}

/** Moving nose first: the track over the ground within 60° of the heading (unknown counts as no). */
function forwards(prev: FeedSample | null, s: FeedSample) {
  if (!prev || s.hdg == null || distNm(prev, s) < 0.0005) return false;
  const d = Math.abs(((bearing(prev, s) - s.hdg + 540) % 360) - 180);
  return d < 60;
}

/**
 * One step of the detector: the state after this reading. Pure, so a recorded flight run through
 * it gives the same phases and stamps every time.
 */
/** Within this of the destination, a first reading on the ground means the flight is over (nm). */
const ARRIVED_NM = 5;

/**
 * 1.22.16: at the gate after a flight, does this reading belong to the next one? Yes when another flight
 * from here is loaded, when the aircraft leaves the stand after a turnaround, or when it takes off (a short
 * turnaround). A flight back at its own departure airport stays arrived until one of the last two.
 */
function nextFlight(prev: FlightState, s: FeedSample, ctx: FlightContext): boolean {
  if (prev.phase !== "gate" || !prev.last) return false;
  if (!grounded(s, ctx)) return s.gs >= RULE.takeoffGs;
  const since = s.t - (prev.stamps.in ?? prev.entered.gate ?? s.t);
  if (s.gs >= RULE.moving && since >= RULE.turnaround) return true;
  const near = (p: Place | null | undefined) => !!p && distNm(s, p) < ARRIVED_NM;
  const same = (a: Place | null | undefined, b: Place | null | undefined) => (a && b ? distNm(a, b) < ARRIVED_NM : !a === !b);
  const end = prev.endCtx;
  return since >= RULE.arrivedFor && near(ctx.from) && !!ctx.to && !near(ctx.to) && !(same(end?.from, ctx.from) && same(end?.to, ctx.to));
}

export function step(before: FlightState, s: FeedSample, ctx: FlightContext = {}): FlightState {
  // the next flight: nothing of the last one stays but the latest reading (and, already taking off, when it left the stand)
  const prev: FlightState = nextFlight(before, s, ctx)
    ? { ...startState(), last: before.last, stamps: { ...EMPTY_STAMPS, out: grounded(s, ctx) ? null : (before.leftAt ?? null) }, flights: (before.flights ?? 0) + 1 }
    : before;
  const st: FlightState = { ...prev, stamps: { ...prev.stamps }, last: s };
  // 1.17.18: before take-off, leaving the ground below take-off speed isn't flying: the aircraft
  // settling after it appears at the gate (MSFS loading) flickers off the ground at 0 kt, and that
  // made a take-off, then a landing at the gate
  const ground = grounded(s, ctx) || (!prev.airborne && prev.last != null && s.gs < RULE.takeoffGs);
  const enginesKnown = s.engines != null && s.engines.length > 0;
  const enginesOff = enginesKnown && s.engines!.every((e) => !e);
  const moving = s.gs >= RULE.moving;
  let phase = prev.phase;
  // 1.17.2: the first reading already on the ground at the destination (OFP Tower started at the gate
  // after the flight, a page opened then): the flight is over, not about to board. No times are made
  // up for it (out, off, on and in stay unknown).
  if (!prev.last && ground && ctx.to && distNm(s, ctx.to) < ARRIVED_NM && !(ctx.from && distNm(s, ctx.from) < ARRIVED_NM)) {
    st.airborne = true;
    phase = moving ? "taxiIn" : "gate";
  }

  // The landing is the FIRST contact: a bounce can put the aircraft back in the air on the reading
  // that has the touchdown rate, so the change to on-ground may only come with the second contact.
  // Contacts within RULE.bounceFor after it are bounces.
  const contact = s.landingRate != null || (s.touchdowns != null && s.touchdowns.length > 0);
  if (prev.airborne && contact) {
    if (st.stamps.on == null) {
      // after a touch-and-go, OFP Tower may number the next landing on from the first contact
      const first = s.touchdowns?.find((x) => x.n === 1) ?? s.touchdowns?.[0];
      st.stamps.on = s.t;
      st.tdAlt = s.alt;
      st.stamps.landingRate = first?.landingRate ?? s.landingRate ?? s.tdSim;
      st.stamps.tdSim = s.tdSim;
      st.stamps.bounces = s.touchdowns?.length ? Math.max(...s.touchdowns.map((x) => x.n)) - Math.min(...s.touchdowns.map((x) => x.n)) : 0;
    } else if (s.t - st.stamps.on <= RULE.bounceFor) {
      st.stamps.bounces = s.touchdowns?.length ? Math.max(st.stamps.bounces ?? 0, ...s.touchdowns.map((x) => x.n - 1)) : (st.stamps.bounces ?? 0) + 1;
    }
  }
  // skips: OFP Tower's contacts too small to be bounces, on a line of their own after the landing
  if (s.skips && st.stamps.on != null && s.t - st.stamps.on <= RULE.bounceFor) st.stamps.skips = (st.stamps.skips ?? 0) + s.skips;
  if (s.tdPeakG && st.stamps.on != null && s.tdPeakG.n === 1) st.stamps.peakG = s.tdPeakG.peakG;

  // 1.22.6: a touch-and-go: airborne after the landing, climbing, and 300 ft above where it touched (no bounce gets
  // that high). The landing is cleared: the next touchdown is the landing, and the flight is flying again.
  if (!ground && st.stamps.on != null && st.tdAlt != null && s.alt - st.tdAlt > RULE.touchAndGoFt && (s.vs ?? 0) > RULE.vertical) {
    st.stamps = { ...st.stamps, on: null, landingRate: null, tdSim: null, bounces: null, skips: null, peakG: null, in: null };
    st.tdAlt = null;
    st.beltsOffAt = null;
    st.goArounds = (prev.goArounds ?? 0) + 1;
    st.goAroundAt = s.t;
    st.entered = { ...prev.entered, approach: prev.entered.approach ?? prev.entered.landed ?? s.t };
    phase = "climb";
  }
  if (!ground) {
    // airborne
    if (!prev.airborne && prev.last && prev.stamps.out != null && st.stamps.off == null) {
      st.stamps.off = s.t;
      // 1.22.10: the fuel at take-off (the last reading on the ground), for "burned"
      st.fobOff = prev.last.fobKg ?? s.fobKg ?? null;
    }
    st.airborne = true;
    st.parkedSince = null;
    const trend = s.vs == null ? prev.trend ?? "level" : s.vs > RULE.vertical ? "up" : s.vs < -RULE.vertical ? "down" : "level";
    if (!prev.last) {
      // joining a flight already in the air (a page opened in cruise, VATSIM without a vertical
      // speed yet): no history, so the first reading counts as held, cruise straight away when level
      st.trend = trend;
      st.trendSince = s.t - RULE.levelFor;
    } else if (trend !== prev.trend || st.trendSince == null) {
      st.trend = trend;
      st.trendSince = s.t;
    }
    const held = (ms: number) => s.t - st.trendSince! >= ms;
    const to = ctx.to;
    const toGo = to ? distNm(s, to) : null;
    const total = ctx.from && to ? distNm(ctx.from, to) : null;
    const height = to ? s.alt - (to.elev ?? 0) : s.alt;
    const lv = levelFt(s);
    // level at the planned cruise level: cruising after a short hold, not the full two minutes
    const atCruise = ctx.cruiseFt != null && Math.abs(lv - ctx.cruiseFt) <= RULE.atCruise;
    // on approach: near and low, but not while still climbing out, and only after some flying
    // (a short hop, London City to Heathrow, starts 20 nm from its destination)
    const settled = ["cruise", "descent", "approach"].includes(prev.phase) || (st.stamps.off != null && s.t - st.stamps.off > RULE.approachAfter);
    // after a go-around, levelling off near the field isn't an approach: only heading for it on the way down
    const course = s.trk ?? s.hdg;
    const inbound =
      !to || !wentAround(prev) || ((st.trend === "down" || prev.phase === "descent") && (course == null || Math.abs(((bearing(s, to) - course + 540) % 360) - 180) < 90));
    if (toGo != null && toGo < RULE.approachNm && height < RULE.approachFt && st.trend !== "up" && (settled || prev.last == null) && inbound) phase = "approach";
    else if (prev.phase === "cruise" && st.cruiseAlt != null && Math.abs(lv - st.cruiseAlt) <= RULE.leaveCruise) phase = "cruise";
    else if (st.trend === "up" && held(RULE.holdFor)) phase = "climb";
    else if (st.trend === "down" && held(RULE.holdFor) && (toGo == null || total == null || toGo < total / 2)) phase = "descent";
    else if (st.trend === "level" && lv > RULE.cruiseAbove && (held(RULE.levelFor) || (atCruise && held(RULE.holdFor)))) phase = "cruise";
    else if (["boarding", "doorsClosed", "pushback", "taxi", "takeoff", "landed", "taxiIn", "gate"].includes(phase))
      // just airborne, or joined in the air before any rule above applies: by the trend
      phase = st.trend === "down" && prev.last == null ? "descent" : st.trend === "level" && lv > RULE.cruiseAbove ? "cruise" : "climb";
  } else if (st.airborne && prev.last && !grounded(prev.last, ctx)) {
    // wheels down
    // (a bounce touches more than once: the first contact is ON and its rate is the landing rate)
    phase = "landed";
    if (st.stamps.on == null) {
      st.stamps.on = s.t;
      st.tdAlt = s.alt;
      // without a measured rate, the last airborne reading's vertical speed (the one after contact
      // has already stopped sinking)
      const before = prev.last.vs;
      st.stamps.landingRate = s.landingRate ?? s.tdSim ?? (before != null && before < 0 ? Math.round(before) : null);
      st.stamps.tdSim = s.tdSim;
    }
    st.parkedSince = null;
  } else if (st.airborne) {
    // after landing: taxi in, then at the gate
    if (st.stamps.on == null && s.tdSim != null) st.stamps.tdSim = s.tdSim;
    if (prev.phase === "gate") phase = "gate";
    else if (moving) {
      phase = phase === "landed" && s.gs > 30 ? "landed" : "taxiIn";
      st.parkedSince = null;
    } else {
      const braked = s.parkBrake !== false; // unknown counts: the rule can't be checked
      if (enginesKnown) phase = enginesOff && braked ? "gate" : phase === "landed" ? "taxiIn" : phase;
      else {
        st.parkedSince ??= s.t;
        phase = s.t - st.parkedSince >= RULE.parkedFor ? "gate" : "taxiIn";
      }
    }
    // (a feed that joined at the gate after the flight saw no arrival: no IN time)
    if (phase === "gate" && st.stamps.in == null && (st.stamps.on != null || st.stamps.off != null)) st.stamps.in = s.t;
  } else {
    // before take-off
    if (s.doors?.some((d) => d > 5) && !moving) st.doorsSeenOpen = true;
    if (st.stamps.out == null) {
      if (moving) {
        // OUT at the first movement from the stand; most stands push out, so it's a pushback
        // unless the aircraft clearly drives off nose first (a power-out stand)
        st.stamps.out = s.t;
        phase = forwards(prev.last, s) && s.gs > RULE.taxiOut ? "taxi" : "pushback";
      } else {
        const shut = s.doors != null && s.doors.every((d) => d <= 5);
        phase = s.beacon || (shut && st.doorsSeenOpen) ? "doorsClosed" : "boarding";
      }
    } else if (s.gs >= RULE.takeoffGs) phase = "takeoff";
    else if (phase === "pushback") {
      // the push ends when the aircraft moves off nose first under its own power (a stop while
      // the tug disconnects is still the pushback)
      if (moving && forwards(prev.last, s) && s.gs > RULE.taxiOut) phase = "taxi";
    } else if (phase !== "takeoff" || s.gs < 5) phase = "taxi";
  }

  // the cruise level, kept until the aircraft settles at another (a step climb) or lands
  if (phase === "cruise" && st.trend === "level" && (st.cruiseAlt == null || Math.abs(levelFt(s) - st.cruiseAlt) > RULE.leaveCruise)) st.cruiseAlt = levelFt(s);
  if (ground) st.cruiseAlt = null;
  // 1.14: the climb is over once level near the planned cruise level (any level without a plan), or on the way down
  const lvl = levelFt(s);
  st.cruised =
    !ground &&
    (prev.cruised ||
      (phase === "cruise" && (ctx.cruiseFt == null || lvl >= ctx.cruiseFt - CRUISE_WITHIN_FT)) ||
      phase === "descent" ||
      phase === "approach");
  if (ground) st.cruised = st.stamps.on != null && prev.cruised;
  // after landing: when the seatbelt sign went off (unknown keeps what was seen)
  st.beltsOffAt = st.stamps.on == null || !ground ? null : s.seatbelts === false ? (prev.beltsOffAt ?? s.t) : s.seatbelts === true ? null : prev.beltsOffAt;
  // the vertical speed as shown: smoothed in the air, none on the ground
  st.vsAvg = ground ? null : smoothVs(prev.vsAvg, prev.vsAt, s.vs, s.t);
  st.vsAt = ground ? null : s.vs != null ? s.t : prev.vsAt;
  st.levelSince = st.vsAvg != null && Math.abs(st.vsAvg) < VS_LEVEL ? (prev.levelSince ?? s.t) : null;
  if (phase !== prev.phase || prev.last == null) st.entered = { ...st.entered, [phase]: st.entered[phase] ?? s.t };
  // 1.22.6: a missed approach (no contact): from the approach back to the climb
  if (prev.phase === "approach" && phase === "climb" && st.stamps.on == null && prev.last != null) {
    st.goArounds = (prev.goArounds ?? 0) + 1;
    st.goAroundAt = s.t;
  }
  // 1.22.16: which flight landed (another one loaded later is the next), and the first move after the stand
  if (st.airborne && ground && prev.endCtx == null) st.endCtx = { from: ctx.from ?? null, to: ctx.to ?? null };
  else if (!ground) st.endCtx = null;
  if (phase !== "gate") st.leftAt = null;
  else if (moving && prev.phase === "gate") st.leftAt = prev.leftAt ?? s.t;
  st.phase = phase;
  st.stage = STAGE_OF[phase];
  return st;
}

/** Run a whole list of readings through the detector, every state along the way. */
export function detectAll(samples: FeedSample[], ctx: FlightContext = {}): FlightState[] {
  const out: FlightState[] = [];
  let st = startState();
  for (const s of samples) out.push((st = step(st, s, ctx)));
  return out;
}

/** "hh:mm" UTC as a time (ms) near `t` (the next day when it reads more than 12 hours earlier). */
export function utcAt(hhmm: string, t: number): number {
  const [h, m] = hhmm.split(":").map(Number);
  const day = t - (t % 86_400_000);
  const at = day + (h * 60 + m) * 60_000;
  return at < t - 43_200_000 ? at + 86_400_000 : at;
}

/** How near the destination (nm) the plan's last leg must be for its time to be the landing time. */
const ARRIVAL_LEG_NM = 30;
/** An FMS landing time this far in the past is stale (the MCDU shows whole minutes). */
const STALE_ARRIVAL_MS = 60_000;

/**
 * The FMS's landing time (ms): the time over the plan's last leg before the missed approach (the
 * runway, else the airport), as the MCDU's F-PLN shows it on the DEST line. It knows the descent
 * and the approach, where the distance at the ground speed takes the cruise speed all the way down.
 * Null without a time there, when the plan doesn't end at the destination (a route not finished),
 * or when that time has gone by (after a go-around).
 */
export function fmsArrival(plan: FlightPlan | null | undefined, to: { lat: number; lon: number }, t: number): number | null {
  const legs = plan?.legs.filter((l) => !l.missed) ?? [];
  const end = legs[legs.length - 1];
  if (!end?.eta || distNm(end, to) > ARRIVAL_LEG_NM) return null;
  // a time already gone (a go-around: the runway was passed and the FMS hasn't a new one) isn't one
  const at = utcAt(end.eta, t);
  return at < t - STALE_ARRIVAL_MS ? null : at;
}

/** A shown time moves by one minute only once the new one has held this long (the Fenix rounds to and fro). */
const HOLD_MS = 30_000;
const held = new Map<string, { shown: number; next: number | null; since: number; t: number }>();

/**
 * A time for the screen that doesn't twitch: a change of one minute shows once it has stood for
 * 30 s; two minutes or more shows at once. Per key (one flight's arrival); null clears it. Starts
 * again when the clock goes back (a replay scrubbed).
 */
export function steadyTime(key: string, at: number | null, t: number): number | null {
  const h = held.get(key);
  if (at == null) {
    held.delete(key);
    return null;
  }
  if (!h || t < h.t || Math.abs(at - h.shown) >= 120_000) {
    held.set(key, { shown: at, next: null, since: t, t });
    return at;
  }
  h.t = t;
  if (Math.abs(at - h.shown) < 60_000) h.next = null;
  else if (h.next !== at) {
    h.next = at;
    h.since = t;
  } else if (t - h.since >= HOLD_MS) {
    h.shown = at;
    h.next = null;
  }
  return h.shown;
}

/**
 * The route's fixes already behind a point on it (where the trail starts): every fix before the one
 * nearest that point, and that one too once the point is past it. Empty without a route, or when the
 * point is still at the departure.
 */
export function routeBefore(route: { lat: number; lon: number }[] | null, at: [number, number]): [number, number][] {
  if (!route || route.length < 2) return [];
  const p = { lon: at[0], lat: at[1] };
  let near = 0;
  route.forEach((x, i) => {
    if (distNm(p, x) < distNm(p, route[near])) near = i;
  });
  const past = near < route.length - 1 && distNm(p, route[near + 1]) < distNm(route[near], route[near + 1]);
  return route.slice(0, past ? near + 1 : near).map((x): [number, number] => [x.lon, x.lat]);
}

/* ---------- 1.13: OFP Tower's flight summary and track backlog ---------- */

/**
 * The flight's numbers as OFP Tower worked them out ({"type":"summary","v":1,…}), sent on connect
 * and when they change, kept for its session: the ending screen's figures. Every field may be null.
 */
export interface FlightSummary {
  origin: string | null;
  destination: string | null;
  flightNumber: string | null;
  callsign: string | null;
  reg: string | null;
  aircraft: string | null;
  /** Off-block, take-off, touchdown, on-blocks (UTC ms). */
  out: number | null;
  off: number | null;
  on: number | null;
  in: number | null;
  depRunway: string | null;
  arrRunway: string | null;
  /** Touchdown rate (ft/min, negative), the sim's latched one, the landing's peak G, bounces. */
  fpm: number | null;
  tdSim: number | null;
  peakG: number | null;
  bounces: number | null;
  /** 1.17.19: skips after the landing too small to be bounces. */
  skips: number | null;
  maxAltFt: number | null;
  maxGsKt: number | null;
  /** Along the track flown (nm). */
  distanceNm: number | null;
  fuelOutKg: number | null;
  fuelOffKg: number | null;
  fuelOnKg: number | null;
  fuelInKg: number | null;
  /** Take-off to touchdown. */
  tripKg: number | null;
  cruiseFfKgH: number | null;
  /** On blocks: the numbers are final. */
  complete: boolean;
}

/** A number within [lo, hi], else null. */
const within = (v: unknown, lo: number, hi: number) => {
  const n = num(v);
  return n != null && n >= lo && n <= hi ? n : null;
};
/** A time as UTC ms within two days of now, else null. */
const stamp = (v: unknown, now: number) => {
  const n = num(v);
  return n != null && Math.abs(n - now) < 2 * 86_400_000 ? Math.round(n) : null;
};
const rwy = (v: unknown) => {
  const m = typeof v === "string" ? /^(\d{1,2})([LCR]?)$/i.exec(v.trim()) : null;
  return m && Number(m[1]) >= 1 && Number(m[1]) <= 36 ? `${m[1].padStart(2, "0")}${m[2].toUpperCase()}` : null;
};

/**
 * 1.18.2: a page opened (or reloaded) after take-off didn't see the off-blocks or the take-off: OFP
 * Tower's summary has them. Its OUT and OFF fill the ones this page doesn't have (never replace
 * one it saw), when they're from the last day and not ahead of the latest reading, and only while
 * the summary has no landing (a landed one may be the previous flight's: see arrivedBySummary).
 */
export function withSummaryTimes(st: FlightState, sum: FlightSummary | null, now: number, ctx: FlightContext = {}): FlightState {
  // 1.22.3: an OUT or OFF at or after this page's landing can't be this flight's (OFP Tower started mid-flight
  // takes the landing's contact for off-blocks and its bounce for a take-off); one taken before the page saw
  // the landing is dropped once it does (this page's own never comes after its landing)
  const on = st.stamps.on;
  if (on != null && ((st.stamps.out != null && st.stamps.out >= on - 2_000) || (st.stamps.off != null && st.stamps.off >= on - 2_000))) {
    st = { ...st, stamps: { ...st.stamps, out: st.stamps.out != null && st.stamps.out >= on - 2_000 ? null : st.stamps.out, off: st.stamps.off != null && st.stamps.off >= on - 2_000 ? null : st.stamps.off } };
  }
  // a landed or finished summary may be the last flight's, while this page is at the gate for the next
  if (sum?.on != null) return arrivedBySummary(st, sum, ctx);
  if (!sum || sum.complete) return st;
  // 1.22.2: nor a time after the landing this page saw (OFP Tower started mid-flight took a bounce for a take-off)
  const ok = (t: number | null): t is number => t != null && t <= now + 60_000 && now - t < 86_400_000 && (on == null || t < on - 2_000);
  const out = st.stamps.out ?? (ok(sum.out) ? sum.out : null);
  const off = st.stamps.off ?? (ok(sum.off) && (out == null || sum.off >= out) ? sum.off : null);
  if (out === st.stamps.out && off === st.stamps.off) return st;
  return { ...st, stamps: { ...st.stamps, out, off } };
}

/**
 * 1.24.9: a page opened (or reloaded) after the landing saw none of the flight: the aircraft is on the ground at
 * the destination, and OFP Tower's summary has this route's landing. It is that flight, landed, with the summary's
 * times and touchdown. Never at the departure airport (the last flight's summary, at the gate for the next one), nor
 * once this page saw a flight off or a next one begin.
 */
function arrivedBySummary(st: FlightState, sum: FlightSummary, ctx: FlightContext): FlightState {
  const s = st.last;
  if (!s || sum.on == null || st.stamps.on != null || st.stamps.off != null || st.flights || !grounded(s, ctx)) return st;
  if (st.stamps.out != null && st.stamps.out <= sum.on) return st;
  if (sum.on > s.t + 60_000 || s.t - sum.on > 86_400_000) return st;
  const { from, to } = ctx;
  if (!to || distNm(s, to) >= ARRIVED_NM || (from && distNm(s, from) < ARRIVED_NM)) return st;
  const other = (a: string | null, b: Place | null | undefined) => a != null && b?.icao != null && a !== b.icao;
  if (other(sum.origin, from) || other(sum.destination, to)) return st;
  const moving = s.gs >= RULE.moving;
  // rolling again long after it parked: the next flight
  if (moving && sum.in != null && s.t - sum.in >= RULE.turnaround) return st;
  const parked = sum.in != null || (!moving && !!s.engines?.length && s.engines.every((e) => !e) && s.parkBrake !== false);
  const phase: FlightPhase = parked ? "gate" : "taxiIn";
  return {
    ...st,
    phase,
    stage: STAGE_OF[phase],
    airborne: true,
    stamps: { ...st.stamps, out: sum.out, off: sum.off, on: sum.on, in: sum.in, landingRate: sum.fpm, tdSim: sum.tdSim, bounces: sum.bounces, skips: sum.skips, peakG: sum.peakG },
    entered: { landed: sum.on, [phase]: sum.in ?? s.t },
    endCtx: { from: from ?? null, to },
  };
}

/** A "summary" message, checked field by field; null when it isn't one. */
export function toSummary(m: Record<string, unknown>, now: number): FlightSummary | null {
  if (m.type !== "summary" || (m.v != null && m.v !== 1)) return null;
  const o = (k: string) => (m[k] && typeof m[k] === "object" ? (m[k] as Record<string, unknown>) : {});
  const fl = o("flight");
  const tm = o("times");
  const rw = o("runways");
  const ld = o("landing");
  const fu = o("fuel");
  const kg = (v: unknown) => within(v, 0, 400_000);
  const out = stamp(tm.out, now);
  const off = stamp(tm.off, now);
  const on = stamp(tm.on, now);
  const inn = stamp(tm.in, now);
  // 1.17.18: a landing before off-blocks or take-off is the aircraft settling at the gate after the sim
  // loaded (an OFP Tower before 1.17.17): no landing, and none of its figures
  const onOk = on != null && (off == null || on > off) && (out == null || on > out);
  return {
    origin: icao(fl.origin),
    destination: icao(fl.destination),
    flightNumber: txt(fl.flightNumber, 10),
    callsign: txt(fl.callsign, 10),
    reg: txt(fl.reg, 10),
    aircraft: txt(fl.aircraft, 24),
    out,
    off: off != null && (out == null || off >= out) ? off : null,
    on: onOk ? on : null,
    in: inn != null && (!onOk || inn >= on!) ? inn : null,
    depRunway: rwy(rw.departure),
    arrRunway: rwy(rw.arrival),
    fpm: onOk || on == null ? within(ld.fpm, -5000, 500) : null,
    tdSim: onOk || on == null ? within(ld.tdSim, -5000, 500) : null,
    peakG: onOk || on == null ? within(ld.peakG, 0, 6) : null,
    bounces: onOk || on == null ? within(ld.bounces, 0, 20) : null,
    skips: onOk || on == null ? within(ld.skips, 0, 20) : null,
    maxAltFt: within(m.maxAltFt, -1500, 60_000),
    maxGsKt: within(m.maxGsKt, 0, 800),
    distanceNm: within(m.distanceNm, 0, 12_000),
    fuelOutKg: kg(fu.outKg),
    fuelOffKg: kg(fu.offKg),
    fuelOnKg: kg(fu.onKg),
    fuelInKg: kg(fu.inKg),
    tripKg: kg(fu.tripKg),
    cruiseFfKgH: within(fu.cruiseFfKgH, 0, 50_000),
    complete: m.complete === true,
  };
}

/** Sim time of day (s) as UTC ms: today's date, or yesterday's when that would be over 12 h ahead. */
export function zuluMs(z: number, now: number): number {
  const day = now - (now % 86_400_000);
  const t = day + z * 1000;
  return Math.round(t > now + 43_200_000 ? t - 86_400_000 : t);
}

/** A "track" message (OFP Tower's backlog: [[zuluSec, lat, lon, altFt], …]) as points, oldest first. */
export function toTrack(m: Record<string, unknown>, now: number): { t: number; lat: number; lon: number; alt: number | null }[] {
  if (m.type !== "track" || !Array.isArray(m.points)) return [];
  const out: { t: number; lat: number; lon: number; alt: number | null }[] = [];
  for (const p of m.points.slice(0, 20_000)) {
    if (!Array.isArray(p)) continue;
    const [z, lat, lon, alt] = p.map(num);
    if (z == null || lat == null || lon == null || z < 0 || z >= 86_400 || !realPos(lat, lon)) continue;
    out.push({ t: zuluMs(z, now), lat, lon, alt });
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * The flown line with a backlog put in: points from both, by time, one at a time (a second apart
 * at least), thinned as the feed thins its own (30 s or 2 nm apart).
 */
export function mergeTrail(a: { t: number; lon: number; lat: number }[], b: { t: number; lon: number; lat: number }[]): { t: number; lon: number; lat: number }[] {
  const all = [...a, ...b].sort((x, y) => x.t - y.t);
  const out: { t: number; lon: number; lat: number }[] = [];
  for (const p of all) {
    const last = out[out.length - 1];
    if (!last || (p.t - last.t >= 1000 && (p.t - last.t >= 30_000 || Math.hypot(p.lon - last.lon, p.lat - last.lat) > 0.033))) out.push(p);
  }
  return out;
}
