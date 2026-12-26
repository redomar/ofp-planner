/**
 * Where the gate screen's live readings come from, best first: OFP Tower on the sim PC (a WebSocket
 * on localhost), a recorded flight (replayed in sim time, for testing and rehearsing), and the
 * public VATSIM data feed (read only: it lists who is online, nothing is ever sent to VATSIM).
 * Each source calls onSample with the shared FeedSample shape and onStatus with how it's going,
 * and returns a function that stops it.
 */
import { parseRecording, toPlan, toSample, toSummary, toTrack, zuluMs, type FeedSample, type FlightPlan, type FlightSummary } from "./core";

export type FeedStatus = { state: "connecting" | "live" | "waiting" | "ended" | "error"; text: string };
export interface SourceHandlers {
  onSample: (s: FeedSample) => void;
  onStatus: (s: FeedStatus) => void;
  /** OFP Tower with a Fenix: the route programmed in the FMS. */
  onPlan?: (p: FlightPlan) => void;
  /** 1.13, OFP Tower: the flight's numbers, and the track flown before this page connected. */
  onSummary?: (s: FlightSummary) => void;
  onTrack?: (points: { t: number; lat: number; lon: number; alt: number | null }[]) => void;
  /** 1.16, OFP Tower (Fenix): cockpit values (changed ones, or all with `full`), and an MCDU page as shown. */
  /** `quiet`: during the sim's replay (1.16.1): keep the values, pop nothing up. */
  onProbe?: (v: Record<string, unknown>, full: boolean, quiet?: boolean) => void;
  /**
   * 1.16.3, OFP Tower: a connection began (its hello). Everything it holds follows at once, so what
   * an earlier connection sent (another aircraft's cockpit and MCDU, its FMS plan) is dropped.
   */
  onHello?: (profile: string | null | undefined) => void;
  onMcdu?: (unit: number, rows: unknown, t: number) => void;
  /** 1.17, OFP Tower: the aircraft in the sim around an airport, and that airport's stands (raw; read in traffic.ts). */
  onTraffic?: (m: Record<string, unknown>) => void;
  onStands?: (m: Record<string, unknown>) => void;
}

/* ---------- a recorded flight ---------- */

/**
 * Plays a recording from this site (a same-origin path only) at `rate` times sim speed, the first
 * reading at once. `hold` (ms of sim time from the start) starts the replay part-way through.
 */
export function replaySource(path: string, rate: number, h: SourceHandlers, hold = 0, fit?: (s: FeedSample[]) => FeedSample[]): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const ctl = new AbortController();
  h.onStatus({ state: "connecting", text: "Loading the recorded flight" });
  const url = new URL(path, window.location.href);
  if (url.origin !== window.location.origin) {
    h.onStatus({ state: "error", text: "A recording has to come from this site" });
    return () => {};
  }
  fetch(url, { signal: ctl.signal })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`Recording not found (${r.status})`))))
    .then((text) => {
      const rec = parseRecording(text);
      h.onHello?.(rec.profile);
      const parsed = rec.samples;
      const samples = fit ? fit(parsed) : parsed;
      if (!samples.length) throw new Error("The recording has no readings");
      const t0 = samples[0].t + hold;
      let i = Math.max(0, samples.findIndex((s) => s.t >= t0));
      // the cockpit and the MCDU pages up to each reading go with it (a fitted recording keeps its times)
      let pi = 0;
      let mi = 0;
      let li = 0;
      const upTo = (t: number) => {
        for (; pi < rec.probes.length && rec.probes[pi].t <= t; pi++) h.onProbe?.(rec.probes[pi].v, false, rec.probes[pi].quiet);
        for (; mi < rec.mcdu.length && rec.mcdu[mi].t <= t; mi++) h.onMcdu?.(rec.mcdu[mi].unit, rec.mcdu[mi].rows, rec.mcdu[mi].t);
        // 1.17.3: the FMS plan as it was then (only the latest of a run of them matters)
        let plan: FlightPlan | null = null;
        for (; li < rec.plans.length && rec.plans[li].t <= t; li++) plan = rec.plans[li].plan;
        // (not for a recording laid along another flight's route: its plan is for the route it flew)
        if (plan && samples === parsed) h.onPlan?.(plan);
      };
      // readings before the starting point still go through, at once, so the stamps are right
      for (let k = 0; k < i; k++) {
        upTo(parsed[k]?.t ?? samples[k].t);
        h.onSample(samples[k]);
      }
      h.onStatus({ state: "live", text: `Recorded flight, ${rate}× speed` });
      const next = () => {
        if (stopped) return;
        upTo(parsed[i]?.t ?? samples[i].t);
        h.onSample(samples[i]);
        i++;
        if (i >= samples.length) return h.onStatus({ state: "ended", text: "End of the recorded flight" });
        timer = setTimeout(next, Math.max(0, (samples[i].t - samples[i - 1].t) / rate));
      };
      next();
    })
    .catch((e: Error) => !stopped && h.onStatus({ state: "error", text: e.message }));
  return () => {
    stopped = true;
    ctl.abort();
    if (timer) clearTimeout(timer);
  };
}

/* ---------- VATSIM: the public data feed (read only) ---------- */

export const VATSIM_URL = "https://data.vatsim.net/v3/vatsim-data.json";
/** Where everyone's radio transmitters are. */
export const VATSIM_SITES_URL = "https://data.vatsim.net/v3/transceivers-data.json";

interface VatsimPilot {
  cid: number;
  callsign: string;
  latitude: number;
  longitude: number;
  altitude: number;
  groundspeed: number;
  heading: number;
  last_updated: string;
  /** What the pilot filed (absent for a flight without a plan). */
  flight_plan?: { departure?: string; arrival?: string; alternate?: string; altitude?: string; aircraft_short?: string } | null;
}

/**
 * A pilot's filed VATSIM flight plan as a FlightPlan: its ends, cruise level and callsign. No legs:
 * VATSIM gives the route as text, so the feed puts in the two airports' positions.
 */
export function vatsimPlan(p: VatsimPilot): FlightPlan | null {
  const fp = p.flight_plan;
  const dep = fp?.departure?.trim().toUpperCase();
  const arr = fp?.arrival?.trim().toUpperCase();
  if (!dep || !arr || !/^[A-Z0-9]{4}$/.test(dep) || !/^[A-Z0-9]{4}$/.test(arr)) return null;
  const alt = (fp?.altitude ?? "").trim().toUpperCase();
  const n = Number(alt.replace(/^F(L)?/, ""));
  const cruiseFt = Number.isFinite(n) && n > 0 ? (alt.startsWith("F") || n < 1000 ? n * 100 : n) : null;
  const alternate = fp?.alternate?.trim().toUpperCase();
  return {
    source: "vatsim",
    origin: dep,
    destination: arr,
    alternate: alternate && /^[A-Z0-9]{4}$/.test(alternate) ? alternate : null,
    flightNumber: p.callsign.toUpperCase().slice(0, 10),
    cruiseFt: cruiseFt && cruiseFt <= 60_000 ? cruiseFt : null,
    phase: null,
    legs: [],
    runways: [],
    active: null,
    vSpeeds: null,
  };
}

/**
 * Polls the VATSIM data feed every 15 s (it refreshes about that often) and follows one pilot by
 * callsign or CID. Position, altitude, speed and heading only: no ground, engine or door state, so
 * the detector falls back to speed and position for those.
 */
export function vatsimSource(who: string, h: SourceHandlers): () => void {
  const id = who.trim().toUpperCase();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastAlt: { t: number; alt: number } | null = null;
  let ctl: AbortController | null = null;
  h.onStatus({ state: "connecting", text: `Looking for ${id} on VATSIM` });
  const poll = async () => {
    ctl = new AbortController();
    try {
      const r = await fetch(VATSIM_URL, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) throw new Error(`VATSIM replied ${r.status}`);
      const j = (await r.json()) as { pilots?: VatsimPilot[] };
      const p = (j.pilots ?? []).find((x) => x.callsign?.toUpperCase() === id || String(x.cid) === id);
      if (stopped) return;
      if (!p) h.onStatus({ state: "waiting", text: `${id} isn't online on VATSIM` });
      else {
        const t = Date.parse(p.last_updated) || Date.now();
        // VATSIM gives no vertical speed: worked out from the last two altitudes
        const vs = lastAlt && t > lastAlt.t ? Math.round(((p.altitude - lastAlt.alt) / (t - lastAlt.t)) * 60_000) : null;
        if (!lastAlt || t > lastAlt.t) {
          lastAlt = { t, alt: p.altitude };
          const s = toSample({ lat: p.latitude, lon: p.longitude, alt: p.altitude, gs: p.groundspeed, hdg: p.heading, vs }, t);
          if (s) h.onSample(s);
        }
        const plan = vatsimPlan(p);
        if (plan) h.onPlan?.(plan);
        h.onStatus({ state: "live", text: `VATSIM · ${p.callsign}` });
      }
    } catch (e) {
      if (!stopped) h.onStatus({ state: "error", text: (e as Error).message || "VATSIM didn't answer" });
    }
    if (!stopped) timer = setTimeout(poll, 15_000);
  };
  poll();
  return () => {
    stopped = true;
    ctl?.abort();
    if (timer) clearTimeout(timer);
  };
}

/* ---------- OFP Tower on the sim PC ---------- */

export const LINK_PORT = 47800;

/**
 * Connects to OFP Tower on this PC (ws://localhost:port) and takes its readings: one JSON message per
 * reading, {"type":"sample", …FeedSample fields, "zulu": seconds}. Reconnects on its own (2 s,
 * growing to 15 s) so the screen can be opened before the sim. Spec: docs/OFP-LINK.md.
 */
export function linkSource(port: number, h: SourceHandlers): () => void {
  let stopped = false;
  let ws: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wait = 2000;
  let inReplay = false;
  const open = () => {
    if (stopped) return;
    h.onStatus({ state: "connecting", text: "Looking for OFP Tower on this PC" });
    try {
      ws = new WebSocket(`ws://localhost:${port}`);
    } catch {
      return retry();
    }
    ws.onopen = () => {
      wait = 2000;
      h.onStatus({ state: "live", text: "OFP Tower" });
    };
    ws.onmessage = (e) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === "hello") {
        inReplay = false;
        // profile: the aircraft's name; null = no profile matched; absent = an OFP Tower from before it sent one
        h.onHello?.(typeof m.profile === "string" ? m.profile.slice(0, 40) : m.profile === null ? null : undefined);
        return;
      }
      if (m.type === "plan") {
        const plan = toPlan(m);
        if (plan) h.onPlan?.(plan);
        return;
      }
      if (m.type === "summary") {
        const sum = toSummary(m, Date.now());
        if (sum) h.onSummary?.(sum);
        return;
      }
      if (m.type === "track") {
        const pts = toTrack(m, Date.now());
        if (pts.length) h.onTrack?.(pts);
        return;
      }
      if (m.type === "probe") {
        if (m.v && typeof m.v === "object") h.onProbe?.(m.v as Record<string, unknown>, m.full === true, inReplay);
        return;
      }
      if (m.type === "traffic") {
        h.onTraffic?.(m);
        return;
      }
      if (m.type === "stands") {
        h.onStands?.(m);
        return;
      }
      if (m.type === "mcdu") {
        const z = typeof m.zulu === "number" ? zuluMs(m.zulu, Date.now()) : Date.now();
        h.onMcdu?.(typeof m.unit === "number" ? m.unit : 1, m.text, z);
        return;
      }
      if (m.type !== "sample") return;
      // 1.16.1: the sim's replay (watching a landing again) isn't flying: the map, the stages and the pop-ups wait
      inReplay = m.replay === true;
      if (inReplay) return;
      const z = typeof m.zulu === "number" ? m.zulu : null;
      const now = Date.now();
      // sim time of day → today's date, or yesterday's just after midnight
      const t = z != null ? zuluMs(z, now) : typeof m.t === "number" ? m.t : now;
      const s = toSample(m, Math.round(t));
      if (s) h.onSample(s);
    };
    ws.onclose = () => retry();
  };
  const retry = () => {
    if (stopped) return;
    h.onStatus({ state: "waiting", text: "OFP Tower isn't running" });
    timer = setTimeout(open, wait);
    wait = Math.min(15_000, wait * 1.5);
  };
  open();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  };
}
