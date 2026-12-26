"use client";

import { useEffect, useRef, useState } from "react";
import { standsFrom, type Stand } from "./traffic";
import { aircraftStatus, isA350Probe, isPmdgProbe, keepEvents, keepPages, mcduPage, mergeProbe, pmdgProbe, statusEvents, type DeckEvent, type McduPage, type ProbeValues } from "./deck";
import { cockpitChanges, cockpitParts, loading, type Held } from "./cockpit";
import { fitToRoute, mergeTrail, startState, step, withSummaryTimes, type FeedSample, type FeedSource, type FlightContext, type FlightPlan, type FlightState, type FlightSummary } from "./core";
import { LINK_PORT, linkSource, replaySource, vatsimSource, type FeedStatus } from "./sources";

/** Which feed the gate screen follows, from its URL: &feed=link|replay|vatsim (none = the clock, as before 1.9). */
export interface FeedConfig {
  /** auto: OFP Tower when it's live, else VATSIM (with a callsign), else the clock. */
  source: FeedSource | "auto";
  /** replay: the recording's path on this site. */
  rec: string | null;
  /** replay: times sim speed. */
  rate: number;
  /** vatsim: callsign or CID. */
  who: string | null;
  /** link: OFP Tower's port. */
  port: number;
  /** replay: start this many minutes of sim time into the recording. */
  at: number;
  /** replay: lay a recording from another route along this flight's line (on its own route it plays as recorded). */
  fit?: boolean;
}

export const CLOCK_FEED: FeedConfig = { source: "clock", rec: null, rate: 1, who: null, port: LINK_PORT, at: 0 };

/** ?feed=replay&rec=/recordings/x.jsonl&rate=60 · ?feed=vatsim&who=RYR7FE · ?feed=link&port=47800 */
export function feedFromParams(q: URLSearchParams): FeedConfig {
  const f = q.get("feed");
  const rate = Number(q.get("rate"));
  const port = Number(q.get("port"));
  const rec = q.get("rec");
  const who = q.get("who");
  const at = Number(q.get("at"));
  const cfg: FeedConfig = {
    source: f === "link" || f === "replay" || f === "vatsim" || f === "auto" ? f : "clock",
    rec: rec && /^\/[\w./-]{1,200}\.jsonl$/.test(rec) && !rec.includes("..") ? rec : null,
    rate: Number.isFinite(rate) && rate >= 1 ? Math.min(240, Math.round(rate)) : 1,
    who: who && /^[A-Za-z0-9_-]{2,12}$/.test(who) ? who.toUpperCase() : null,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : LINK_PORT,
    at: Number.isFinite(at) && at > 0 ? Math.min(1440, at) : 0,
    // a recording from another route is laid along this flight's line (it plays as recorded on its own route)
    fit: true,
  };
  if ((cfg.source === "replay" && !cfg.rec) || (cfg.source === "vatsim" && !cfg.who)) return CLOCK_FEED;
  return cfg;
}

export interface FlightFeed {
  state: FlightState | null;
  status: FeedStatus | null;
  /** The source the readings are coming from now ("clock" before any arrive). */
  using: FeedSource;
  /** Each source's own status (auto runs OFP Tower and VATSIM side by side). */
  link: FeedStatus | null;
  vatsim: FeedStatus | null;
  /** Where the aircraft has been, [lon, lat], a point every 30 s or 2 nm (for the flown line on the map). */
  trail: [number, number][];
  /** The route programmed in the aircraft's FMS (OFP Tower with a Fenix), and when it first came. */
  plan: FlightPlan | null;
  planAt: number | null;
  /** 1.13, OFP Tower: its summary of the flight (times, landing, fuel, …). */
  summary: FlightSummary | null;
  /** 1.16, OFP Tower (Fenix): the cockpit's values so far, and the MCDU pages seen (newest of each). */
  probe: ProbeValues | null;
  mcdu: McduPage[];
  /** 1.16: cockpit changes, for the strip's and pills' pop-ups (on the readings' clock). */
  events: DeckEvent[];
  /** 1.23.2: every cockpit change, for the stream designs (cockpit.ts). */
  changes: DeckEvent[];
  /** 1.17, OFP Tower: its latest `traffic` message (the sim's aircraft near an airport) and the stands it sent. */
  traffic: Record<string, unknown> | null;
  stands: { airport: string; stands: Stand[] } | null;
}

/**
 * Runs the chosen source and the phase detector. With the clock (no feed) it does nothing and
 * returns nulls, so the screen behaves exactly as before.
 */
export function useFlightFeed(cfg: FeedConfig, ctx: FlightContext, places: Map<string, { lat: number; lon: number; elevFt: number | null }> | null = null): FlightFeed {
  // airports by ICAO, for a VATSIM flight plan's two ends (it has no positions of its own)
  const placesRef = useRef(places);
  useEffect(() => {
    placesRef.current = places;
  }, [places]);
  const { source, rec, rate, who, port, at, fit = false } = cfg;
  const ctxKey = JSON.stringify(ctx);
  // a replay starts over for another flight (it's laid along its route); a live source keeps
  // running and simply uses the newest flight (it may itself bring the flight: the FMS plan)
  const replayCtx = source === "replay" ? ctxKey : "";
  const key = `${source}|${rec}|${rate}|${who}|${port}|${at}|${fit}|${replayCtx}`;
  const ctxRef = useRef<FlightContext>(ctx);
  // the summary read again, for a flight that loads after the aircraft's last reading (a paused sim sends no more)
  const again = useRef<(() => void) | null>(null);
  useEffect(() => {
    ctxRef.current = JSON.parse(ctxKey);
    again.current?.();
  }, [ctxKey]);
  // what the running source has said, tagged with its key: a new source or flight starts over,
  // without an extra render (and nothing at all happens on the clock)
  const [feed, setFeed] = useState<FlightFeed & { key: string }>({ key: "", ...NO_FEED });
  useEffect(() => {
    if (source === "clock") return;
    const c0: FlightContext = replayCtx ? JSON.parse(replayCtx) : ctxRef.current;
    const k = `${source}|${rec}|${rate}|${who}|${port}|${at}|${fit}|${replayCtx}`;
    let planCtx: FlightContext = {};
    let planCruise: number | null = null;
    // the flight on screen, else the FMS plan's ends; the FMS's cruise level over the flight's
    const ctxNow = (): FlightContext => {
      const c = replayCtx ? c0 : ctxRef.current.to ? ctxRef.current : planCtx;
      return planCruise != null ? { ...c, cruiseFt: planCruise } : c;
    };
    let st = startState();
    let trail: [number, number][] = [];
    let trailAt = 0;
    // the trail's times, for putting OFP Tower's backlog in (a page opened mid-flight, a refresh)
    let trailT: number[] = [];
    const put = (p: Partial<FlightFeed>) => setFeed((f) => ({ ...(f.key === k ? f : NO_FEED), ...p, key: k }));
    // auto: OFP Tower wins while it's sending; VATSIM fills in when it isn't
    let linkAt = 0;
    // 1.17.14: an aircraft whose fuel flow reads 0 (the iniBuilds A350): the burn from the fuel on board
    // going down, over 5 min or more; unknown (null, "—") until then, not 0 (fuel at the destination = all of it)
    let fuelMark: { t: number; kg: number } | null = null;
    let burnKgH: number | null = null;
    const withBurn = (s: Parameters<typeof step>[1]): Parameters<typeof step>[1] => {
      if (s.onGround === true || s.fobKg == null) {
        if (s.onGround === true) {
          fuelMark = null;
          burnKgH = null;
        }
        return s;
      }
      if (!fuelMark || s.fobKg > fuelMark.kg + 50 || s.t < fuelMark.t) fuelMark = { t: s.t, kg: s.fobKg };
      else if (s.t - fuelMark.t >= 5 * MIN_MS) {
        const r = (fuelMark.kg - s.fobKg) / ((s.t - fuelMark.t) / 3_600_000);
        if (r > 100) burnKgH = Math.round(r);
        fuelMark = { t: s.t, kg: s.fobKg };
      }
      return s.ffKgH != null && s.ffKgH > 0 ? s : { ...s, ffKgH: burnKgH };
    };
    const take = (from: FeedSource) => (raw: Parameters<typeof step>[1]) => {
      if (from === "link") linkAt = Date.now();
      else if (source === "auto" && Date.now() - linkAt < 10_000) return;
      const s = withBurn(raw);
      const flights = st.flights ?? 0;
      st = withSummaryTimes(step(st, s, ctxNow()), lastSum, s.t, ctxNow());
      // 1.22.16: the next flight: its own flown line, not the last one's carried on
      if ((st.flights ?? 0) !== flights) {
        trail = [];
        trailT = [];
      }
      const now = st;
      const last = trail[trail.length - 1];
      if (!last || s.t - trailAt >= 30_000 || Math.hypot(s.lon - last[0], s.lat - last[1]) > 0.033) {
        trail = [...trail, [s.lon, s.lat]];
        trailT = [...trailT, s.t];
        trailAt = s.t;
      }
      const path = trail;
      put({ state: now, using: from, trail: path });
      // 1.18.1: the PMDG 777's own figures ride on each sample; they go into the cockpit as "PMDG:" values
      if (s.pmdg) {
        b777 = true;
        knownCockpit = true;
        onProbe(pmdgProbe(s.pmdg, s), false);
      }
      // 1.16.5: the A350 (and the 777) have no engine master value; the sample's running engines go into the cockpit
      if (probe && (isA350Probe(probe) || isPmdgProbe(probe)) && s.engines && s.engines.length >= 2) {
        const v = { "GENERAL ENG COMBUSTION:1": s.engines[0] ? 1 : 0, "GENERAL ENG COMBUSTION:2": s.engines[1] ? 1 : 0 };
        if (Object.entries(v).some(([k, x]) => probe![k] !== x)) onProbe(v, false);
      }
      watch(s, false);
    };
    const said = (from: "link" | "vatsim" | "replay") => (status: FeedStatus) => put(from === "replay" ? { status } : { [from]: status, status });
    const fitTo = fit && c0.from && c0.to ? (x: FeedSample[]) => fitToRoute(x, c0.from!, c0.to!) : undefined;
    // a VATSIM flight plan: the two airports as its legs; OFP Tower's FMS plan wins when it has sent one
    let linkPlan = false;
    let vatsimKey = "";
    const onVatsimPlan = (p: FlightPlan) => {
      if (linkPlan) return;
      const a = placesRef.current?.get(p.origin);
      const b = placesRef.current?.get(p.destination);
      const key = `${p.origin}-${p.destination}-${p.cruiseFt}-${!!(a && b)}`;
      if (key === vatsimKey) return;
      vatsimKey = key;
      const leg = (id: string, x: { lat: number; lon: number }) => ({ id, lat: x.lat, lon: x.lon, via: null, kind: null, flags: [], alt: null, pseudo: false, missed: false, turn: null, eta: null, wind: null, passed: false });
      setPlan({ ...p, legs: a && b ? [leg(p.origin, a), leg(p.destination, b)] : [] });
      if (a && b) planCtx = { from: { lat: a.lat, lon: a.lon, elev: a.elevFt, icao: p.origin }, to: { lat: b.lat, lon: b.lon, elev: b.elevFt, icao: p.destination }, cruiseFt: p.cruiseFt };
    };
    const setPlan = (p: FlightPlan) =>
      setFeed((f) => {
        const base = f.key === k ? f : { ...NO_FEED, key: k };
        return { ...base, key: k, plan: p, planAt: base.planAt ?? Date.now() };
      });
    // the route of OFP Tower's last plan: a different one is a new flight (new time seen)
    let planRoute = "";
    const onPlan = (p: FlightPlan) => {
      linkPlan = true;
      const route = `${p.origin}-${p.destination}`;
      const newRoute = planRoute !== "" && route !== planRoute;
      planRoute = route;
      const first = p.legs.find((l) => !l.missed);
      const last = [...p.legs].reverse().find((l) => !l.missed);
      planCruise = p.cruiseFt;
      planCtx = first && last ? { from: { lat: first.lat, lon: first.lon, icao: p.origin }, to: { lat: last.lat, lon: last.lon, icao: p.destination } } : {};
      setFeed((f) => {
        const base = f.key === k ? f : { ...NO_FEED, key: k };
        return { ...base, key: k, plan: p, planAt: newRoute ? Date.now() : (base.planAt ?? Date.now()) };
      });
      readAgain();
    };
    // 1.18.2: OFP Tower's out/off times fill the ones a page opened mid-flight missed
    let lastSum: FlightSummary | null = null;
    const readAgain = () => {
      const before = st;
      st = withSummaryTimes(st, lastSum, st.last?.t ?? Date.now(), ctxNow());
      if (st !== before) put({ state: st });
    };
    again.current = readAgain;
    const onSummary = (sum: FlightSummary) => {
      lastSum = sum;
      put({ summary: sum });
      readAgain();
    };
    let probe: ProbeValues | null = null;
    let pages: McduPage[] = [];
    let events: DeckEvent[] = [];
    // every part of the cockpit as last read; the changes since, for the stream designs
    let changes: DeckEvent[] = [];
    const held: Held = new Map();
    let cockpitKind = "";
    let muteTill = 0;
    const watch = (s: FeedSample | null, quiet: boolean) => {
      const kind = !probe ? "" : isPmdgProbe(probe) ? "777" : isA350Probe(probe) ? "a350" : "fenix";
      // which cockpit it is became known: what was read before was read the wrong way
      const other = kind !== cockpitKind;
      cockpitKind = kind;
      const add = cockpitChanges(held, cockpitParts(s, probe ? aircraftStatus(probe) : null, probe, kind === "fenix"), s?.t ?? Date.now(), quiet || other ? 0 : undefined);
      // the aircraft unloading: nothing from that reading, nor from the ones right behind it
      if (loading(add, s?.onGround ?? null)) muteTill = Date.now() + 10_000;
      if (!add.length || quiet || other || Date.now() < muteTill) return;
      changes = [...changes, ...add].slice(-80);
      put({ changes });
    };
    // the probe's cockpit fields are read for a Fenix (its L:vars) and the iniBuilds A350 (its L:INI_ ones,
    // 1.16.5); any other aircraft reads the Fenix's as 0, which would say beacon off and gear up
    let knownCockpit = true;
    // 1.18.1: a PMDG 777 (OFP Tower's profile, or its figures on a sample): its CDU pages are Boeing's
    let b777 = false;
    const onProbe = (v: Record<string, unknown>, full: boolean, quiet = false) => {
      if (!knownCockpit) return;
      const before = probe ? aircraftStatus(probe) : null;
      probe = mergeProbe(full ? null : probe, v);
      // a change pops up (not the state as found: a page opened mid-flight, OFP Tower's full set on connect)
      // nor during the sim's replay (the replayed cockpit's changes aren't news)
      if (before && !full && !quiet && probe) {
        const t = st.last?.t ?? Date.now();
        const add = statusEvents(before, aircraftStatus(probe), t);
        if (add.length) events = keepEvents(events, add, t);
      }
      put({ probe, events });
      watch(st.last, full || quiet);
    };
    const onMcdu = (unit: number, rows: unknown, t: number) => {
      const pg = mcduPage(unit, t, rows, b777);
      if (!pg) return;
      pages = keepPages(pages, pg);
      put({ mcdu: pages });
    };
    // OFP Tower (re)connected: it resends what it holds right after, so drop what an earlier run sent
    // (a Fenix's cockpit and pages on a screen left open into an A350 flight)
    const onHello = (profile: string | null | undefined) => {
      knownCockpit = profile === undefined || (profile != null && /fenix|a350|777/i.test(profile));
      b777 = profile != null && /777/.test(profile);
      probe = null;
      pages = [];
      events = [];
      changes = [];
      held.clear();
      linkPlan = false;
      vatsimKey = "";
      planCruise = null;
      planCtx = {};
      // planAt stays: it is the FMS flight's departure time, and the same plan comes straight back
      put({ probe: null, mcdu: [], events: [], changes: [], plan: null, traffic: null, stands: null });
    };
    const onTraffic = (m: Record<string, unknown>) => put({ traffic: m });
    const onStands = (m: Record<string, unknown>) => {
      const sd = standsFrom(m);
      if (sd) put({ stands: sd });
    };
    const onTrack = (pts: { t: number; lat: number; lon: number }[]) => {
      const merged = mergeTrail(
        trail.map(([lon, lat], i) => ({ t: trailT[i], lon, lat })),
        pts,
      );
      trail = merged.map((p) => [p.lon, p.lat] as [number, number]);
      trailT = merged.map((p) => p.t);
      trailAt = trailT[trailT.length - 1] ?? 0;
      put({ trail });
    };
    if (source === "replay" && rec) return replaySource(rec, rate, { onSample: take("replay"), onStatus: said("replay"), onPlan, onProbe, onMcdu, onHello }, at * 60_000, fitTo);
    if (source === "vatsim" && who) return vatsimSource(who, { onSample: take("vatsim"), onStatus: said("vatsim"), onPlan: onVatsimPlan });
    if (source === "link") return linkSource(port, { onSample: take("link"), onStatus: said("link"), onPlan, onSummary, onTrack, onProbe, onMcdu, onHello, onTraffic, onStands });
    if (source === "auto") {
      const stops = [linkSource(port, { onSample: take("link"), onStatus: said("link"), onPlan, onSummary, onTrack, onProbe, onMcdu, onHello, onTraffic, onStands })];
      if (who) stops.push(vatsimSource(who, { onSample: take("vatsim"), onStatus: said("vatsim"), onPlan: onVatsimPlan }));
      return () => stops.forEach((x) => x());
    }
  }, [source, rec, rate, who, port, at, fit, replayCtx]);
  return feed.key === key ? feed : NO_FEED;
}

const MIN_MS = 60_000;
const NO_FEED: FlightFeed = { state: null, status: null, using: "clock", link: null, vatsim: null, trail: [], plan: null, planAt: null, summary: null, probe: null, mcdu: [], events: [], changes: [], traffic: null, stands: null };
