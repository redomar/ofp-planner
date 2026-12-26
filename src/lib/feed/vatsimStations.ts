/**
 * 1.22.8: who is on a frequency on VATSIM (data.vatsim.net v3, its "controllers" and "atis"), for the radio when
 * SayIntentions isn't the ATC. A callsign ("EGPH_APP") reads "EGPH APP". 1.24.8: the same frequency is used all over
 * the world, so a station is named when it is at the flight's departure or destination, else by its transmitters
 * (transceivers-data.json): the nearest one the aircraft can hear. None, or no position: null, never a guess.
 */
type Station = { callsign?: unknown; frequency?: unknown };
export interface At {
  lat: number;
  lon: number;
  /** Feet. */
  alt: number;
}
interface Site {
  /** MHz */
  f: number;
  lat: number;
  lon: number;
  /** Feet. */
  h: number;
}
/** Each station's transmitters, by callsign. */
export type Sites = Map<string, Site[]>;

const rad = (d: number) => (d * Math.PI) / 180;
/** In nm (as distNm() in core.ts; this file stands alone, so the tests can load it). */
const nmBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2)));

const freqKey = (v: unknown): string | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 108 && n < 137 ? n.toFixed(3) : null;
};
const callsign = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : "");

/** Everyone's transmitters from VATSIM's list. */
export function sitesFrom(raw: unknown): Sites {
  const out: Sites = new Map();
  for (const s of Array.isArray(raw) ? raw : []) {
    const cs = callsign(s?.callsign);
    if (!cs || !Array.isArray(s.transceivers)) continue;
    const sites: Site[] = [];
    for (const t of s.transceivers) {
      const [f, lat, lon, m] = [t?.frequency, t?.latDeg, t?.lonDeg, t?.heightMslM].map((v) => (typeof v === "number" ? v : NaN));
      if (f > 0 && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) sites.push({ f: f / 1e6, lat, lon, h: Math.max(0, m || 0) * 3.2808 });
    }
    if (sites.length) out.set(cs, sites);
  }
  return out;
}

/** The callsigns on a frequency; none on the ones everybody shares. */
function onFrequency(data: unknown, freq: string | null | undefined): string[] {
  const f = freqKey(freq);
  if (!f || f === "122.800" || f === "121.500" || !data || typeof data !== "object") return [];
  const d = data as { controllers?: unknown; atis?: unknown };
  const all = [...(Array.isArray(d.controllers) ? d.controllers : []), ...(Array.isArray(d.atis) ? d.atis : [])] as Station[];
  return all.filter((x) => freqKey(x?.frequency) === f).map((x) => callsign(x.callsign)).filter((cs) => cs && !/_OBS$/.test(cs));
}
const atHome = (cs: string, near: string[]) => near.some((a) => a && cs.startsWith(`${a}_`));

/** How far a kind of station is worked from, in nm; the en-route ones as far as they are heard. */
const REACH: [RegExp, number][] = [
  [/_(DEL|GND|RMP)$/, 25],
  [/_TWR$/, 60],
  [/_ATIS$/, 120],
  [/_(APP|DEP)$/, 150],
];
/** How far a transmitter is heard: the line of sight, a little over. */
const heardNm = (alt: number, h: number) => Math.max(40, 1.23 * (Math.sqrt(Math.max(0, alt)) + Math.sqrt(h)) * 1.1);

/** The nearest transmitter of a station on the frequency that the aircraft can hear, in nm; null for none. */
function heardAt(cs: string, freq: string, at: At, sites: Sites): number | null {
  const reach = REACH.find(([re]) => re.test(cs))?.[1] ?? Infinity;
  let best: number | null = null;
  for (const s of sites.get(cs) ?? []) {
    if (Math.abs(s.f - Number(freq)) > 0.003) continue;
    const d = nmBetween(at, s);
    if (d <= Math.min(reach, heardNm(at.alt, s.h)) && (best === null || d < best)) best = d;
  }
  return best;
}

/** Who is on a frequency: at one of these airports first, else the nearest that can be heard from `at`. */
export function vatsimStation(data: unknown, freq: string | null | undefined, near: string[] = [], at: At | null = null, sites: Sites | null = null): string | null {
  const on = onFrequency(data, freq);
  let pick = on.find((cs) => atHome(cs, near)) ?? null;
  if (!pick && at && sites) {
    let best = Infinity;
    for (const cs of on) {
      const d = heardAt(cs, freq!, at, sites);
      if (d !== null && d < best) [pick, best] = [cs, d];
    }
  }
  return pick && pick.replace(/_/g, " ").slice(0, 40);
}

/** The stations on a frequency whose transmitters are needed to name it, and aren't known yet. */
export function sitesWanted(data: unknown, freq: string | null | undefined, near: string[], sites: Sites | null): string[] {
  const on = onFrequency(data, freq);
  return on.some((cs) => atHome(cs, near)) ? [] : on.filter((cs) => !sites?.get(cs)?.some((s) => Math.abs(s.f - Number(freq)) <= 0.003));
}
