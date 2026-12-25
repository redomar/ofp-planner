"use client";

import { geoAzimuthalEquidistant, geoDistance, geoInterpolate, geoPath } from "d3-geo";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cityName, dur } from "@/lib/data/flight";
import { contrast, highlightFor, routeColor, textOn } from "@/lib/colors";
import { MIN } from "@/lib/board/board";
import { plannedFobAt, type GateFlight, type GateState } from "@/lib/board/gate";
import { goTarget } from "@/lib/board/countdown";
import { ENDING_KEY, endStats, finished, landingFeel, readEnding, routeKey, type EndingRecord, type EndStats } from "@/lib/board/ending";
import { BACKS, layers, layersTo, lookFrom, SHOWS_VS, shownBacks, stepAt, turnsFrom, turnsOf, turnsTo, VIEW_INFO, type Layers, type Look, type LookBack, type ShownView, type Turns } from "@/lib/board/looks";
import { activeLeg777, aircraftStatus, progressEta777, deckPage, deckRows, fmsFigures, fmsTd, type TopOfDescent, isPmdgProbe, mcduPage, mcduRuns, pmdgFigures, showEvents, type AircraftStatus, type DeckEstimates, type DeckEvent, type FmsFigures, type Light, type McduPage, type ProbeValues } from "@/lib/feed/deck";
import { afterContact, bearing, EMPTY_STAMPS, distNm, fmsArrival, routeBefore, steadyTime, landingText, levelFt, phaseLabel, utcAt, wentAround, viewStage, type ViewStage, startState, type FeedSample, type FeedSource, type FlightPlan, type FlightPhase, type FlightState, type FlightSummary, vsText, VS_HIDE_MS } from "@/lib/feed/core";
import { useOutlines } from "@/lib/outlines";
import { useTerrain } from "@/lib/terrain";
import { baseLayers, mapRadius } from "../RouteMap";
import { GateScreen, localClock, PLANE, screenNow, WxPicto, type GateWx } from "./GateScreen";
import { HudView } from "./HudView";
import { CinematicView } from "./CinematicView";
import { AirbusBox, WaypointTower } from "./HudPanels";
import { ShowcaseView } from "./ShowcaseView";
import { InsetMap } from "./HudExtras";
import { hudPrefsFrom } from "@/lib/board/hudPrefs";
import { BoardWindow, ConnectionsCard, DeparturesBoard, EndConnections } from "./TrafficViews";
import type { Stand } from "@/lib/feed/traffic";

/**
 * The view on screen. A fixed &view= is that view. view=auto: an OBS scene named in the rules
 * gives its view; otherwise the stage of the flight (or the held stage) picks from the stage table.
 */
export function shownTurns(g: Pick<GateState, "view" | "stages" | "scenes" | "hold">, live: FlightState | null, scene: string | null = null, plan: FlightPlan | null = null): { turns: Turns; key: string } {
  if (g.view !== "auto") return { turns: turnsFrom(g.view) ?? turnsOf(layers("full")), key: `view:${g.view}` };
  const stage: ViewStage = g.hold ?? (live ? viewStage(live, plan) : "ready");
  const rule = scene ? g.scenes.find(([n]) => n.trim().toLowerCase() === scene.trim().toLowerCase()) : null;
  const turns = rule ? rule[1][stage] : g.stages[stage];
  // a new stage, scene or rotation starts the rotation from its first step
  return { turns, key: `${rule?.[0] ?? ""}|${stage}|${turnsTo(turns)}` };
}
/** The looks on screen `elapsed` ms after the stage began (its rotation's step; the only look without one). */
export function shownLooks(g: Pick<GateState, "view" | "stages" | "scenes" | "hold">, live: FlightState | null, scene: string | null = null, plan: FlightPlan | null = null, elapsed = 0): Layers {
  return stepAt(shownTurns(g, live, scene, plan).turns, elapsed).ls;
}

/** An airport's own name, short: no "Airport", no city in front (London Heathrow Airport → Heathrow). */
export function shortName(name: string, city: string | null): string {
  const n = name.replace(/ (International )?Airport$/, "");
  return city && n.startsWith(`${city} `) ? n.slice(city.length + 1) : n;
}

/* ---------- what every view says, from the live feed (or the clock without one) ---------- */

type Tone = "go" | "warn" | "stop" | "plain" | "done";
const TONE: Record<FlightPhase, Tone> = {
  boarding: "go",
  doorsClosed: "stop",
  pushback: "done",
  taxi: "done",
  takeoff: "done",
  climb: "go",
  cruise: "go",
  descent: "warn",
  approach: "warn",
  landed: "done",
  taxiIn: "done",
  gate: "done",
};

export interface LiveFacts {
  status: string;
  tone: Tone;
  line: string | null;
  /** "FL360" or "3,200 ft". */
  alt: string | null;
  gs: number | null;
  toGo: number | null;
  /** Minutes to landing, from the distance left and the ground speed. */
  minLeft: number | null;
  arrives: number | null;
  /** 1.20.1: where the landing time comes from: the flight computer ("FMS" Fenix, "FMC" 777) or the board's calculation ("est"); null when landed or scheduled. */
  etaSrc: "FMS" | "FMC" | "est" | null;
  /** Share of the route flown (0–1). */
  flown: number;
  pos: { lat: number; lon: number } | null;
  hdg: number | null;
  /** 1.13.3: the vertical speed, smoothed ("↑ 2,400", "Level"); null on the ground or without a feed. */
  vs: { dir: "up" | "down" | "level"; text: string } | null;
}

const fmsLine = (f: GateFlight) => [`${f.from.iata ?? f.from.icao} → ${f.to.iata ?? f.to.icao}`, f.cruiseFt ? `cruise ${fl(f.cruiseFt)}` : null].filter(Boolean).join(" · ");
const feet = (ft: number) => (ft < 1000 ? `${Math.max(0, Math.round(ft / 10) * 10)} ft` : `${(Math.round(ft / 100) * 100).toLocaleString("en-GB")} ft`);
export const fl = (ft: number) => (ft >= 10_000 ? `FL${String(Math.round(ft / 100)).padStart(3, "0")}` : feet(ft));
/** The aircraft's level as the crew reads it: a flight level from pressure altitude at FL100 and above, the altimeter's feet below. */
export const altText = (s: FeedSample) => (levelFt(s) >= 10_000 ? fl(levelFt(s)) : feet(s.indAlt ?? s.alt));
// 1.18.2: whole minutes first, so 179.6 reads "3h 00m", not "2h 60m"
const mins = (x: number) => {
  const m = Math.max(1, Math.round(x));
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m} min`;
};

/**
 * 1.17.13: the route to draw and measure. OFP Tower's FMS plan when it has sent one (the Fenix); else the
 * SimBrief OFP's navlog, airport to airport, over VATSIM's plan (just the two airports) or none at all
 * (the A350 sends no plan): without it the map drew a straight line and the landing time was straight-line.
 */
export function planOf(f: GateFlight, plan: FlightPlan | null | undefined): FlightPlan | null {
  if (plan && plan.source !== "vatsim") return plan;
  if (!f.route || f.route.length < 1) return plan ?? null;
  if (plan && (plan.origin !== f.from.icao || plan.destination !== f.to.icao)) return plan;
  const leg = (id: string, x: { lat: number; lon: number }, via: string | null = null) => ({ id, lat: x.lat, lon: x.lon, via, kind: null, flags: [], alt: null, pseudo: false, missed: false, turn: null, eta: null, wind: null, passed: false });
  return {
    source: "ofp",
    origin: f.from.icao,
    destination: f.to.icao,
    alternate: plan?.alternate ?? null,
    flightNumber: plan?.flightNumber ?? null,
    cruiseFt: plan?.cruiseFt ?? f.cruiseFt,
    phase: plan?.phase ?? null,
    runways: [],
    active: null,
    vSpeeds: null,
    legs: [leg(f.from.icao, f.from), ...f.route.map((x) => leg(x.id, x, x.via)), leg(f.to.icao, f.to)],
  };
}

/**
 * Distance left along the FMS route (OFP Tower, Fenix): to the fix flown to, then leg by leg to
 * the destination runway; null when there's no plan for this flight. The fix flown to is the FMS's
 * own (plan.active) when it says, else worked out from the position. `total` is what's been flown
 * (great circle from the departure airport) plus what's left: the Fenix drops fixes as they're
 * passed, so the plan alone can't say how long the trip was.
 */
export function routeToGo(f: GateFlight, given: FlightPlan | null | undefined, pos: { lat: number; lon: number }): { toGo: number; total: number } | null {
  const plan = planOf(f, given);
  if (!plan || plan.origin !== f.from.icao || plan.destination !== f.to.icao) return null;
  const all = plan.legs.filter((l) => !l.missed);
  if (all.length < 2) return null;
  let next: number;
  if (plan.active && plan.active.to < all.length && !plan.legs.slice(0, plan.active.to).some((l) => l.missed)) next = plan.active.to;
  else {
    // the fix after the nearest, unless the aircraft hasn't reached the nearest yet
    let near = 0;
    all.forEach((l, i) => {
      if (distNm(pos, l) < distNm(pos, all[near])) near = i;
    });
    next = near < all.length - 1 && distNm(pos, all[near + 1]) < distNm(all[near], all[near + 1]) ? near + 1 : near;
  }
  let toGo = distNm(pos, all[next]);
  for (let i = next + 1; i < all.length; i++) toGo += distNm(all[i - 1], all[i]);
  return { toGo, total: distNm(f.from, pos) + toGo };
}

/** The average ground speed of a descent and approach (kt), for the landing time without the FMS's. */
const DESCENT_KT = 300;
/** About the ground speed on the final approach (kt). */
const FINAL_KT = 150;

export function liveFacts(f: GateFlight, g: GateState, live: FlightState | null, now: number, plan: FlightPlan | null = null, mcdu: McduPage[] | null = null, probe: ProbeValues | null = null, done: EndStats | null = null): LiveFacts {
  const t = screenNow(now, f, g);
  const etd = f.stdMs + g.delay * MIN;
  const plannedEta = f.block != null ? etd + f.block * MIN : null;
  const total = f.nm ?? distNm(f.from, f.to);
  const s = live?.last ?? null;
  // 1.22.15: no aircraft to follow, but this flight is known to have landed: over, not "Departed" by the clock
  if ((!live || !s) && done && !g.cancelled) {
    const rate = landingText({ ...EMPTY_STAMPS, landingRate: done.fpm, bounces: done.bounces, skips: done.skips });
    const when = done.in != null ? `On stand ${localClock(done.in, f.to.tz)}` : `Landed ${localClock(done.on!, f.to.tz)}`;
    return {
      status: done.in != null ? "Flight complete" : "Landed",
      tone: "done",
      line: [when, rate].filter(Boolean).join(" · "),
      alt: null,
      gs: null,
      toGo: null,
      minLeft: null,
      arrives: done.on ?? done.in,
      etaSrc: null,
      flown: 1,
      pos: null,
      hdg: null,
      vs: null,
    };
  }
  if (!live || !s) {
    const gone = t > etd;
    return {
      status: g.cancelled ? "Cancelled" : g.delay >= 5 ? "Delayed" : gone ? "Departed" : "On time",
      tone: g.cancelled ? "stop" : g.delay >= 5 ? "warn" : gone ? "done" : "plain",
      line: gone ? (plannedEta ? `Arrives ${localClock(plannedEta, f.to.tz)}` : null) : `Departs ${localClock(etd, f.from.tz)}`,
      alt: null,
      gs: null,
      toGo: null,
      minLeft: null,
      arrives: plannedEta,
      etaSrc: null,
      flown: 0,
      pos: null,
      hdg: null,
      vs: null,
    };
  }
  const air = live.stage === "flying" && live.phase !== "landed" && live.phase !== "taxiIn";
  // along the programmed route when there is one (OFP Tower, Fenix), else straight to the airport
  const byRoute = routeToGo(f, plan, s);
  // 1.19.1: the PMDG 777's FMC distance to the destination (along its arrival, which the SimBrief route
  // doesn't have) over the route's or the straight line's
  const fmcDest = probe?.["PMDG:destNm"];
  const toGo = Math.round(air && typeof fmcDest === "number" && fmcDest > 0 ? fmcDest : (byRoute?.toGo ?? distNm(s, f.to)));
  // the FMS's time at the runway (OFP Tower, Fenix) knows the descent and the approach; else the
  // distance at the ground speed, which takes the cruise speed all the way down
  // after a go-around: no landing time until the next approach (vectors, a hold: nobody knows yet)
  const around = wentAround(live);
  // held against the Fenix's minute rounding (19:57 / 19:58 every 10 s)
  // 1.18.2: the PMDG 777's from its CDU's PROGRESS page (the newest one read), like the Fenix's from its plan
  // (the owner's call: the flight computer's time first, the calculation as the backup). Read in the
  // last 10 min, not gone, and within 30 min of the calculation (else it's the calculation)
  const eta777 = progressEta777(mcdu, f.to.icao);
  const at777 = eta777 != null && s.t - eta777.t < 10 * MIN ? utcAt(eta777.hhmm, s.t) : null;
  const fmsOn = steadyTime(`${f.from.icao}-${f.to.icao}`, air && !around ? (fmsArrival(plan, f.to, s.t) ?? (at777 != null && at777 > s.t - 10 * MIN ? at777 : null)) : null, s.t);
  // 1.17.13: in the climb the ground speed is far below the cruise's (262 kt at 5,000 ft read 16 h to New York):
  // the OFP's average speed (its distance over its air time) until the aircraft is faster
  const airMin = f.block != null && f.block - f.taxiOut > 30 ? f.block - f.taxiOut - 5 : null;
  const ofp = planOf(f, null);
  const planNm = ofp ? ofp.legs.reduce((sum, l, i) => (i ? sum + distNm(ofp.legs[i - 1], l) : 0), 0) : f.nm;
  const planGs = airMin != null && planNm ? (planNm / airMin) * 60 : null;
  const speed = (live.phase === "takeoff" || live.phase === "climb") && planGs != null ? Math.max(s.gs, planGs) : s.gs;
  // 1.18.2: in the climb and cruise, the descent and approach (3 nm per 1,000 ft to lose, as descentAhead
  // has it) at about 300 kt over the ground, not the cruise's speed all the way to the runway
  const descNm = live.phase === "cruise" || live.phase === "climb" ? Math.max(0, ((levelFt(s) - (f.to.elevFt ?? 0)) / 1000) * 3) : 0;
  const descKt = Math.min(speed, DESCENT_KT);
  // 1.19.1: on the way down the speed keeps falling, to about 150 kt on the final: the average of now's and that
  const down = live.phase === "descent" || live.phase === "approach";
  const downKt = Math.max(FINAL_KT, (Math.min(speed, DESCENT_KT * 1.5) + FINAL_KT) / 2);
  const calcMin = air && s.gs > 60 ? (down ? toGo / downKt : Math.max(0, toGo - descNm) / speed + Math.min(toGo, descNm) / descKt) * 60 : null;
  // a 777 CDU time more than 30 min off the calculation isn't trusted (a stale page, another route)
  const fmsMin = fmsOn != null ? Math.max(0, (fmsOn - s.t) / MIN) : null;
  const trust = fmsMin != null && (at777 == null || fmsArrival(plan, f.to, s.t) != null || calcMin == null || Math.abs(fmsMin - calcMin) <= 30);
  const minLeft = around ? null : trust ? fmsMin : calcMin;
  const etaSrc: LiveFacts["etaSrc"] = live.stamps.on != null || minLeft == null ? null : trust ? (fmsArrival(plan, f.to, s.t) != null ? "FMS" : "FMC") : "est";
  // no time while going round: the schedule's would read as a fresh estimate
  const arrives = live.stamps.on ?? (minLeft != null ? s.t + minLeft * MIN : around ? null : plannedEta);
  const flown = live.stage === "arrived" || !air ? (live.stamps.on != null ? 1 : 0) : Math.min(1, Math.max(0, 1 - toGo / Math.max(1, byRoute?.total ?? total)));
  const rate = landingText(live.stamps);
  const z = (ms: number | null) => (ms == null ? null : localClock(ms, f.to.tz));
  // the level programmed in the aircraft (OFP Tower, Fenix) over the planned one
  const cruiseFt = plan?.cruiseFt ?? f.cruiseFt;
  const line: Record<FlightPhase, string | null> = {
    // an FMS flight has no schedule: its plan instead
    boarding: f.source === "fms" ? fmsLine(f) : `Off-block ${localClock(etd, f.from.tz)}`,
    doorsClosed: f.source === "fms" ? fmsLine(f) : `Off-block ${localClock(etd, f.from.tz)}`,
    pushback: live.stamps.out != null ? `Off-block ${localClock(live.stamps.out, f.from.tz)}` : null,
    taxi: f.runway ? `Runway ${f.runway}` : live.stamps.out != null ? `Off-block ${localClock(live.stamps.out, f.from.tz)}` : null,
    takeoff: f.runway ? `Runway ${f.runway}` : null,
    climb: around ? (live.trend === "up" ? `Passing ${altText(s)}` : `${altText(s)} · for another approach`) : `Passing ${altText(s)}${cruiseFt ? ` for ${fl(cruiseFt)}` : ""}`,
    cruise: around ? `${altText(s)} · for another approach` : minLeft != null ? `Landing in ${mins(minLeft)}` : null,
    descent: around ? `${altText(s)} · for another approach` : minLeft != null ? `Landing in ${mins(minLeft)}` : null,
    approach: minLeft != null ? `${mins(minLeft)} to landing` : null,
    landed: [z(live.stamps.on), rate].filter(Boolean).join(" · ") || null,
    taxiIn: [z(live.stamps.on) && `Landed ${z(live.stamps.on)}`, rate].filter(Boolean).join(" · ") || null,
    gate: [z(live.stamps.in) && `On stand ${z(live.stamps.in)}`, rate].filter(Boolean).join(" · ") || null,
  };
  return {
    status: phaseLabel(live),
    tone: TONE[live.phase],
    line: line[live.phase],
    // on the ground: GND and the ground speed (0 kt parked), rather than dashes
    alt: air ? altText(s) : "GND",
    gs: Math.round(s.gs),
    // on the ground after landing there's nothing left to fly
    toGo: live.stage === "arrived" || live.stamps.on != null ? null : toGo,
    minLeft,
    arrives,
    etaSrc,
    flown,
    pos: { lat: s.lat, lon: s.lon },
    hdg: s.hdg,
    // 1.16: level for a minute, nothing to say (the strip drops the tile)
    vs: air && !(live.levelSince != null && s.t - live.levelSince >= VS_HIDE_MS) ? vsText(live.vsAvg ?? s.vs) : null,
  };
}

const SOURCE: Record<FeedSource, string | null> = { link: "MSFS", replay: "Replay", vatsim: "VATSIM", clock: null };

/* ---------- the moving map, in the airline's colours ---------- */

/** Near the end the map closes in on the destination: this far out (nm), and at least this wide. */
const NEAR_NM = 150;
const NEAR_MIN_ACROSS_NM = 60;
/** Within this distance of the destination (nm) the map closes in to FINAL_ACROSS_NM across. */
const FINAL_NM = 10;
const FINAL_ACROSS_NM = 40;
/** A short FMS route (London City → Heathrow) is still shown at least this wide (nm). */
const ROUTE_MIN_ACROSS_NM = 40;
/** Runways are drawn this long (m): longer than most, so they read on the map. */
const RUNWAY_M = 7000;

/**
 * A runway as on a chart: asphalt with white edges, a dashed centre line, the threshold markings
 * across it at the threshold end and the runway number just past them, small. a = threshold.
 */
function Runway({ a, b, number, width }: { a: [number, number]; b: [number, number]; number: string; width: number }) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  // across the runway
  const px = -uy;
  const py = ux;
  const at = (along: number, across = 0): [number, number] => [a[0] + ux * along + px * across, a[1] + uy * along + py * across];
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const keys = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((k) => k * width * 0.14);
  const keyLen = Math.min(width * 1.2, len * 0.12);
  const num = at(keyLen + width * 0.75);
  const c0 = at(keyLen + width * 1.5);
  const c1 = at(len - width * 0.6);
  return (
    <g className="gm-rwy">
      <line className="gm-rwy-edge" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={width} />
      <line className="gm-rwy-body" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={width * 0.82} />
      {c1 && len > keyLen + width * 3 && <line className="gm-rwy-mark" x1={c0[0]} y1={c0[1]} x2={c1[0]} y2={c1[1]} strokeWidth={width * 0.07} strokeDasharray={`${width * 0.5} ${width * 0.35}`} />}
      {keys.map((k) => {
        const s0 = at(width * 0.12, k);
        const s1 = at(keyLen, k);
        return <line key={k} className="gm-rwy-mark" x1={s0[0]} y1={s0[1]} x2={s1[0]} y2={s1[1]} strokeWidth={width * 0.08} />;
      })}
      {number && (
        <text className="gm-rwy-num" x={num[0]} y={num[1]} fontSize={width * 0.62} textAnchor="middle" dominantBaseline="central" transform={`rotate(${ang + 90} ${num[0]} ${num[1]})`}>
          {number}
        </text>
      )}
    </g>
  );
}

/**
 * The moving map in the airline's colours: sea, land, coastline, dashed borders and a 5° grid
 * (as the design sheet), the route, the line flown and the aircraft at its heading. With the
 * FMS plan (OFP Tower, Fenix) the route is the one programmed: waypoints as small dots (Δ for an
 * overfly), ← / → for a required turn, altitude constraints in Airbus magenta, the missed
 * approach faded. Within NEAR_NM of the destination it closes in on the destination, the
 * aircraft and the fixes still ahead, so the runway and the approach show.
 */
export function GateMap({
  f,
  facts,
  W,
  H: H0,
  label,
  trail = [],
  plan = null,
  near = false,
  final = false,
}: {
  f: GateFlight;
  facts: LiveFacts;
  W: number;
  H: number;
  label: string;
  trail?: [number, number][];
  plan?: FlightPlan | null;
  near?: boolean;
  /** Within FINAL_NM of the destination: closer still, on the runway and the last fixes. */
  final?: boolean;
}) {
  const outlines = useOutlines();
  const terrain = useTerrain();
  // 1.18.1: the map is fitted to the box it's shown in (its height for W across), so a card of
  // another shape doesn't crop the route's ends (the SVG covers its box: "slice")
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxH, setBoxH] = useState<number | null>(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      if (width > 0 && height > 0) setBoxH(Math.round((W * height) / width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W]);
  const H = boxH ?? H0;
  const from: [number, number] = [f.from.lon, f.from.lat];
  const to: [number, number] = [f.to.lon, f.to.lat];
  const lon = facts.pos?.lon;
  const lat = facts.pos?.lat;
  const pos = useMemo<[number, number] | null>(() => (lon != null && lat != null ? [lon, lat] : null), [lon, lat]);
  // the FMS route, when it is this flight's
  const fromIcao = f.from.icao;
  const toIcao = f.to.icao;
  const route = useMemo(() => planOf(f, plan), [f, plan]);
  const legs = useMemo(() => (route && route.origin === fromIcao && route.destination === toIcao && route.legs.length >= 2 ? route.legs : null), [route, fromIcao, toIcao]);
  const routeLegs = useMemo(() => legs?.filter((l) => !l.missed) ?? null, [legs]);
  // which leg the aircraft is nearest: the fixes after it are still ahead
  const nearest = useMemo(() => {
    if (!routeLegs || !pos) return -1;
    let best = -1;
    let d = Infinity;
    routeLegs.forEach((l, i) => {
      const x = geoDistance([l.lon, l.lat], pos);
      if (x < d) {
        d = x;
        best = i;
      }
    });
    return best;
  }, [routeLegs, pos]);
  // when near, the view follows the aircraft in steps of about 15 nm (so the chart isn't redrawn every second)
  const posKey = (near || (routeLegs && (f.nm ?? 999) < 400)) && pos ? `${Math.round(pos[0] * 4)},${Math.round(pos[1] * 4)}` : "";
  const geo = useMemo(() => {
    const view = (pts: [number, number][], centre: [number, number], minAcrossRad: number | null) => {
      const proj = geoAzimuthalEquidistant()
        .rotate([-centre[0], -centre[1]])
        .fitExtent(
          [
            [W * 0.12, H * 0.14],
            [W * 0.88, H * 0.86],
          ],
          { type: "Feature", properties: {}, geometry: { type: "MultiPoint", coordinates: pts } },
        );
      // everything at one point (the aircraft parked at its destination): no extent to fit
      if (!Number.isFinite(proj.scale()) || !proj.translate().every(Number.isFinite)) {
        proj.scale((W * 0.76) / (minAcrossRad ?? 0.03)).translate([W / 2, H / 2]);
        return proj;
      }
      if (minAcrossRad != null && proj.scale() > (W * 0.76) / minAcrossRad) {
        // zoomed out to the minimum width: keep what it frames in the middle (the fit's offset was for the tighter zoom)
        const [x0, y0] = proj([centre[0], centre[1]])!;
        const xs = pts.map((p) => proj(p)![0]);
        const ys = pts.map((p) => proj(p)![1]);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2 - x0;
        const cy = (Math.min(...ys) + Math.max(...ys)) / 2 - y0;
        const k2 = (W * 0.76) / minAcrossRad / proj.scale();
        proj.scale(proj.scale() * k2).translate([W / 2 - cx * k2, H / 2 - cy * k2]);
      }
      return proj;
    };
    let proj;
    let reach;
    // a short hop (London City → Heathrow) stays fitted to the whole route and the aircraft all the
    // way, as at the gate: it's smaller than the near view. Anything longer closes in near the end.
    const short = !!routeLegs && routeLegs.length <= 24 && (f.nm ?? 999) < NEAR_NM;
    const R = 3440.065;
    if (final) {
      // the last miles: the destination's runway, the aircraft and the fixes left, about 40 nm across
      const rw = (plan?.runways ?? []).filter((r) => r.airport === f.to.icao).flatMap((r) => [r.start, r.end]);
      const ahead = (routeLegs ?? []).slice(Math.max(0, nearest)).map((l): [number, number] => [l.lon, l.lat]);
      const pts: [number, number][] = [to, ...rw, ...ahead, ...(pos ? [pos] : [])].filter((p) => geoDistance(p, to) * R < 25);
      proj = view(pts, to, FINAL_ACROSS_NM / R);
      reach = 0.03;
    } else if (near && !short) {
      const ahead = (routeLegs ?? []).slice(Math.max(0, nearest)).map((l): [number, number] => [l.lon, l.lat]);
      const rw = (plan?.runways ?? []).filter((r) => r.airport === f.to.icao).flatMap((r) => [r.start, r.end]);
      const pts: [number, number][] = [to, ...rw, ...ahead, ...(pos ? [pos] : [])].filter((p) => geoDistance(p, to) * R < NEAR_NM * 1.4);
      proj = view(pts, to, NEAR_MIN_ACROSS_NM / R);
      reach = 0.06;
    } else {
      const span = geoDistance(from, to);
      const pts: [number, number][] = routeLegs ? [...routeLegs.map((l): [number, number] => [l.lon, l.lat]), ...(pos ? [pos] : [])] : [0, 0.25, 0.5, 0.75, 1].map((k) => geoInterpolate(from, to)(k));
      // a whole FMS route is fitted as it is (at least ROUTE_MIN_ACROSS_NM); a plain line at least ~260 nm across
      proj = view(pts, geoInterpolate(from, to)(0.5), routeLegs ? ROUTE_MIN_ACROSS_NM / 3440.065 : 0.075);
      reach = span / 2;
    }
    proj.clipAngle(mapRadius(reach)).clipExtent([
      [0, 0],
      [W, H],
    ]);
    return { proj, path: geoPath(proj) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on what moves the view, not array identity
  }, [from[0], from[1], to[0], to[1], W, H, near, final, posKey, routeLegs, nearest, plan, f.nm]);
  const base = useMemo(() => baseLayers(geo.proj, geo.path, W, H, outlines, terrain), [geo, W, H, outlines, terrain]);
  const line = (a: [number, number], b: [number, number]) => geo.path({ type: "LineString", coordinates: [0, 0.2, 0.4, 0.6, 0.8, 1].map((k) => geoInterpolate(a, b)(k)) }) ?? "";
  const lineThrough = (pts: [number, number][]) => (pts.length > 1 ? (geo.path({ type: "LineString", coordinates: pts }) ?? "") : "");
  // stroke widths as on the design sheet's 1120-wide map, scaled to this one
  const k = W / 1120;
  // the line flown: from the departure through where the aircraft has been to where it is. The
  // trail starts when the page opened; before that (a page reloaded in flight) along the route
  const flownPath = pos ? lineThrough([from, ...routeBefore(routeLegs ?? f.route ?? null, trail[0] ?? pos), ...trail, pos]) : "";
  const pf = geo.proj(from);
  const pt = geo.proj(to);
  const pp = pos ? geo.proj(pos) : null;
  const inView = (p: [number, number] | null): p is [number, number] => !!p && p[0] > 0 && p[0] < W && p[1] > 0 && p[1] < H;
  // the plane points along the screen's own north at that spot (azimuthal: close enough to the heading)
  const hdg = facts.hdg ?? 0;
  const dot = (p: [number, number] | null, code: string, right: boolean) =>
    p && (
      <g>
        <circle className="gm-ap" cx={p[0]} cy={p[1]} r={W * 0.009} />
        <text className="gm-code" x={p[0] + (right ? 1 : -1) * W * 0.02} y={p[1] + W * 0.008} textAnchor={right ? "start" : "end"} fontSize={W * 0.032}>
          {code}
        </text>
      </g>
    );
  const right = (pt?.[0] ?? 0) >= (pf?.[0] ?? 0);
  // runways drawn RUNWAY_M long from the threshold along the course OFP Tower gives (stylised, not true length)
  const rwys = legs
    ? (plan?.runways ?? []).flatMap((r) => {
        const a = geo.proj(r.start);
        const b0 = geo.proj(r.end);
        if (!a || !b0) return [];
        const d = Math.hypot(b0[0] - a[0], b0[1] - a[1]) || 1;
        const len = (RUNWAY_M / 6371000) * geo.proj.scale();
        const b: [number, number] = [a[0] + ((b0[0] - a[0]) / d) * len, a[1] + ((b0[1] - a[1]) / d) * len];
        return [{ ...r, a, b }];
      })
    : [];
  // an airport with its runway drawn: no dot, and its code set off to the side, never on the bar
  const codeBy = (icao: string, p: [number, number] | null, code: string, right: boolean) => {
    const r = rwys.find((x) => x.airport === icao);
    if (!r || !p) return dot(p, code, right);
    const ux = r.b[0] - r.a[0];
    const uy = r.b[1] - r.a[1];
    const d = Math.hypot(ux, uy) || 1;
    // perpendicular, on the upper side, clear of the bar's width
    const flip = ux / d > 0 ? -1 : 1;
    const nx = (-uy / d) * flip;
    const ny = (ux / d) * flip;
    const mx = (r.a[0] + r.b[0]) / 2 + nx * W * 0.035;
    const my = (r.a[1] + r.b[1]) / 2 + ny * W * 0.035;
    return (
      <text className="gm-code" x={mx} y={my} textAnchor="middle" fontSize={W * 0.032}>
        {code}
      </text>
    );
  };
  const routeFits = !!routeLegs && routeLegs.length <= 24 && (f.nm ?? 999) < 400;
  // the fixes to name: the next few ahead (all ahead when near), not the airports themselves
  const named =
    routeLegs?.filter((l, i) => {
      if (l.pseudo || l.id.startsWith(f.from.icao) || l.id.startsWith(f.to.icao)) return false;
      if (nearest < 0) return i > 0 && i < routeLegs.length - 1;
      // the whole route fits on screen (near the end, or a short FMS route): every fix ahead; else the next 5
      // 1.17.15: the SimBrief route (no FMS plan) is seen whole: every fix ahead, NAT points and all
      return i > nearest && i <= nearest + (near || routeFits || route?.source === "ofp" ? 400 : 5);
    }) ?? [];
  // a name only where it has room: close fixes (a departure's, seen across an ocean) keep their dots, one name
  const labelled = new Set<number>();
  {
    const at: [number, number][] = [];
    named.forEach((l, i) => {
      const p = geo.proj([l.lon, l.lat]);
      if (!p || at.some((q) => Math.abs(q[0] - p[0]) < W * 0.085 && Math.abs(q[1] - p[1]) < W * 0.03)) return;
      at.push(p as [number, number]);
      labelled.add(i);
    });
  }
  // the route with its turns (OFP Tower's turn geometry): fly-by fixes as rounded corners that start
  // leadNm early, fly-overs through the fix and then a swing outside it; straight lines otherwise
  const turnedRoute = useMemo(() => {
    if (!routeLegs) return "";
    const P = routeLegs.map((l) => geo.proj([l.lon, l.lat]));
    if (P.some((p) => !p)) return lineThrough(routeLegs.map((l) => [l.lon, l.lat]));
    const pts = P as [number, number][];
    const pxPerNm = geo.proj.scale() / 3440.065;
    const unit = (a: [number, number], b: [number, number]): [number, number] => {
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
    };
    const at = (p: [number, number], u: [number, number], k: number) => `${(p[0] + u[0] * k).toFixed(1)},${(p[1] + u[1] * k).toFixed(1)}`;
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      const t = routeLegs[i].turn;
      if (!t || i === pts.length - 1) {
        d += `L${p[0].toFixed(1)},${p[1].toFixed(1)}`;
        continue;
      }
      const uIn = unit(pts[i - 1], p);
      const uOut = unit(p, pts[i + 1]);
      const legIn = Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      const legOut = Math.hypot(pts[i + 1][0] - p[0], pts[i + 1][1] - p[1]);
      const r = t.radiusNm * pxPerNm;
      if (t.style === "flyby") {
        const lead = Math.min((t.leadNm ?? t.radiusNm) * pxPerNm, legIn * 0.45, legOut * 0.45);
        d += `L${at(p, uIn, -lead)}Q${p[0].toFixed(1)},${p[1].toFixed(1)} ${at(p, uOut, lead)}`;
      } else {
        // over the fix, carry on along the inbound course while turning, then join the outbound leg
        const out = Math.min(2 * r, legOut * 0.6);
        d += `L${p[0].toFixed(1)},${p[1].toFixed(1)}Q${at(p, uIn, Math.min(r * 1.5, legOut * 0.5))} ${at(p, uOut, out)}`;
      }
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the projection and the legs are what it draws
  }, [routeLegs, geo]);
  const missed = legs && routeLegs ? [routeLegs[routeLegs.length - 1], ...legs.filter((l) => l.missed)].map((l): [number, number] => [l.lon, l.lat]) : [];
  return (
    <svg ref={svgRef} className="gm" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="xMidYMid slice">
      <rect className="gm-sea" width={W} height={H} />
      <path className="gm-grid" d={base.minor} strokeWidth={1.5 * k} />
      <path className="gm-land" d={base.land} />
      <path className="gm-coast" d={base.coast} strokeWidth={3 * k} />
      <path className="gm-borders" d={base.borders} strokeWidth={3.4 * k} strokeDasharray={`${7 * k} ${6 * k}`} />
      {routeLegs ? (
        <>
          <path className="gm-togo" d={turnedRoute} strokeWidth={W * 0.004} strokeDasharray={`${W * 0.002} ${W * 0.012}`} />
          {missed.length > 1 && <path className="gm-missed" d={lineThrough(missed)} strokeWidth={W * 0.003} strokeDasharray={`${W * 0.01} ${W * 0.008}`} />}
          {pos && <path className="gm-flown" d={flownPath} strokeWidth={W * 0.006} />}
        </>
      ) : pos ? (
        <>
          <path className="gm-togo" d={line(pos, to)} strokeWidth={W * 0.004} strokeDasharray={`${W * 0.002} ${W * 0.012}`} />
          <path className="gm-flown" d={flownPath} strokeWidth={W * 0.006} />
        </>
      ) : (
        <path className="gm-togo" d={line(from, to)} strokeWidth={W * 0.004} strokeDasharray={`${W * 0.002} ${W * 0.012}`} />
      )}
      {/* runways above the map and the route, under the fixes, codes and aircraft: stylised 5 km bars from the threshold (OFP Tower), pure white, no text on them */}
      {rwys.map((r) => (
        <Runway key={`${r.role}-${r.runway}`} a={r.a} b={r.b} number={r.runway} width={W * 0.011} />
      ))}
      {named.map((l, i) => {
        const p = geo.proj([l.lon, l.lat]);
        if (!inView(p)) return null;
        const r = W * 0.0045;
        const overfly = l.flags.includes("overfly");
        const turn = l.flags.includes("turnLeft") ? " ←" : l.flags.includes("turnRight") ? " →" : "";
        const fs = W * 0.016;
        return (
          <g key={`${l.id}-${i}`} className="gm-wpt">
            {overfly ? <path d={`M${p[0]},${p[1] - r * 1.6}L${p[0] + r * 1.5},${p[1] + r}L${p[0] - r * 1.5},${p[1] + r}Z`} strokeWidth={k} /> : <circle cx={p[0]} cy={p[1]} r={r} strokeWidth={k} />}
            {labelled.has(i) && (
              <text x={p[0] + r * 2.2} y={p[1] + fs * 0.35} fontSize={fs}>
                {/* a runway fix (EGLL09R) as its runway */}
                {l.id.startsWith(f.to.icao) && l.id.length > 4 ? l.id.slice(4) : l.id}
                {turn}
              </text>
            )}
            {l.alt && labelled.has(i) && (
              <g className="gm-alt">
                <rect x={p[0] + r * 2} y={p[1] + fs * 0.6} width={fs * 0.62 * l.alt.text.length + fs * 0.6} height={fs * 1.15} rx={fs * 0.2} />
                <text x={p[0] + r * 2 + fs * 0.3} y={p[1] + fs * 1.48} fontSize={fs * 0.85}>
                  {l.alt.text}
                </text>
              </g>
            )}
          </g>
        );
      })}
      {inView(pf) || !near ? codeBy(f.from.icao, pf, f.from.iata ?? f.from.icao, !right) : null}
      {codeBy(f.to.icao, pt, f.to.iata ?? f.to.icao, right)}
      {pp && (
        <g transform={`translate(${pp[0]} ${pp[1]}) rotate(${hdg}) scale(${(W * 0.055) / 64}) translate(-32 -32)`}>
          <path className="gm-plane" d={PLANE} />
        </g>
      )}
    </svg>
  );
}

/* ---------- small parts shared by the views ---------- */

function Brand({ f }: { f: GateFlight }) {
  return (
    <span className="gv-brand">
      <svg className="gv-picto" viewBox="0 0 64 64" aria-hidden="true">
        <path d={PLANE} />
      </svg>
      <span>{f.airline}</span>
    </span>
  );
}

function Status({ facts, small }: { facts: LiveFacts; small?: boolean }) {
  return (
    <div className={`gv-status gs-${facts.tone}${small ? " is-small" : ""}`} aria-live="polite">
      <b>{facts.status}</b>
      {facts.line && <small>{facts.line}</small>}
    </div>
  );
}

function Tile({ k, v, unit }: { k: ReactNode; v: ReactNode; unit?: string }) {
  return (
    <div className="gv-tile">
      <small>{k}</small>
      <b className="mono">
        {v ?? "—"}
        {v != null && unit && <i> {unit}</i>}
      </b>
    </div>
  );
}

/** BRU ——✈······ DUB, with the distance to go over the plane. */
function Progress({ f, facts, showToGo = true }: { f: GateFlight; facts: LiveFacts; showToGo?: boolean }) {
  return (
    <div className="gv-prog" style={{ "--p": facts.flown } as CSSProperties}>
      <b className="mono">{f.from.iata ?? f.from.icao}</b>
      <span className="gv-prog-line" aria-hidden="true">
        <i />
        <svg viewBox="0 0 64 64">
          <path d={PLANE} />
        </svg>
        {showToGo && facts.toGo != null && <em className="mono">{facts.toGo.toLocaleString("en-GB")} nm to go</em>}
      </span>
      <b className="mono">{f.to.iata ?? f.to.icao}</b>
    </div>
  );
}

const ident = (f: GateFlight) => (
  <span className="gv-ident mono">
    {f.flightNo}
    {f.callsign && f.callsign.replace(/\s/g, "") !== f.flightNo.replace(/\s/g, "") && <span> · {f.callsign}</span>}
  </span>
);


/** "15:09Z" from a time (ms). */
const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;

export interface AheadFix {
  id: string;
  via: string | null;
  /** Along the route from the aircraft (nm). */
  nm: number;
  /** The FMS's time over the fix, else the aircraft's ground speed's ("15:09Z"). */
  eta: string | null;
  /** When (ms), for countdowns; null without a time. */
  at: number | null;
  /** The course into the fix (deg true), from the fix before it (from the aircraft for the next one). */
  crs: number;
  /** The FMS's altitude constraint, as the MCDU shows it ("+FL150"). */
  alt: string | null;
}

export interface RouteAhead {
  passed: { id: string; via: string | null } | null;
  next: AheadFix[];
  /** Every fix to name (no pseudo points), with whether it's behind the aircraft. */
  all: { id: string; lat: number; lon: number; passed: boolean }[];
}

/**
 * The route panel's fixes: the one just passed and the next ones, with the distance along the
 * route and the time over each. From the FMS (OFP Tower, Fenix: its "active" legs), else from the
 * aircraft's position on the FMS route or the SimBrief OFP's; null without a route.
 */
export function routeAhead(f: GateFlight, given: FlightPlan | null | undefined, s: FeedSample, count = 3, activeId: string | null = null): RouteAhead | null {
  const plan = planOf(f, given);
  type Fix = { id: string; lat: number; lon: number; via: string | null; eta?: string | null; hide?: boolean; alt?: string | null };
  let fixes: Fix[] = [];
  let to = -1;
  if (plan && plan.legs.length > 1) {
    fixes = plan.legs.filter((l) => !l.missed).map((l) => ({ id: l.id, lat: l.lat, lon: l.lon, via: l.via, eta: l.eta, hide: l.pseudo || !l.id, alt: l.alt?.text ?? null }));
    // the Fenix's own "flying to" (its plan keeps the last fix passed first)
    if (plan.active && plan.active.to < fixes.length && !plan.legs.slice(0, plan.active.to).some((l) => l.missed)) to = plan.active.to;
  } else if (f.route && f.route.length > 1) fixes = f.route;
  if (fixes.length < 2) return null;
  // 1.18.2: the 777's active waypoint (its CDU's LEGS page), like the Fenix's active leg: the first
  // fix of that name from the one nearest the aircraft on (a route can pass a fix twice)
  if (to < 0 && activeId) {
    let near = 0;
    fixes.forEach((x, i) => {
      if (distNm(s, x) < distNm(s, fixes[near])) near = i;
    });
    const i = fixes.findIndex((x, k) => k >= Math.max(1, near - 1) && x.id === activeId);
    if (i > 0) to = i;
  }
  if (to < 0) {
    // by position: the fix after the nearest, unless the aircraft hasn't reached the nearest yet
    let near = 0;
    fixes.forEach((x, i) => {
      if (distNm(s, x) < distNm(s, fixes[near])) near = i;
    });
    to = near < fixes.length - 1 && distNm(s, fixes[near + 1]) < distNm(fixes[near], fixes[near + 1]) ? near + 1 : near;
    if (to === 0) to = 1;
  }
  let prev = to - 1;
  while (prev >= 0 && fixes[prev].hide) prev--;
  const next: AheadFix[] = [];
  let nm = distNm(s, fixes[to]);
  // times: the FMS's where it has one; past it, on from its last one at the ground speed
  let fromT = s.t;
  let fromNm = 0;
  let last: { lat: number; lon: number } = s;
  for (let i = to; i < fixes.length && next.length < count; i++) {
    if (i > to) nm += distNm(fixes[i - 1], fixes[i]);
    const fms = fixes[i].eta ? utcAt(fixes[i].eta!, s.t) : null;
    if (fms != null) {
      fromT = fms;
      fromNm = nm;
    }
    if (fixes[i].hide) continue;
    const at = fms ?? (s.gs > 50 ? fromT + ((nm - fromNm) / s.gs) * 3_600_000 : null);
    next.push({ id: fixes[i].id, via: fixes[i].via, nm, eta: at != null ? zClock(at) : null, at, crs: bearing(last, fixes[i]), alt: fixes[i].alt ?? null });
    last = fixes[i];
  }
  const all = fixes.flatMap((x, i) => (x.hide ? [] : [{ id: x.id, lat: x.lat, lon: x.lon, passed: i < to }]));
  return { passed: prev >= 0 ? { id: fixes[prev].id, via: fixes[prev].via } : null, next, all };
}

/** "289°" from a course (deg). */
export const deg = (d: number) => `${String(Math.round(d) % 360 || 360).padStart(3, "0")}°`;

/** The top of descent, estimated (3 nm per 1,000 ft to lose): nm and minutes to it; null when not before it. */
export function descentAhead(f: GateFlight, live: FlightState | null, toGo: number | null): TopOfDescent | null {
  const s = live?.last;
  if (!s || toGo == null || s.gs < 100 || !(live.phase === "cruise" || live.phase === "climb")) return null;
  const nm = toGo - ((levelFt(s) - (f.to.elevFt ?? 0)) / 1000) * 3;
  return nm > 1 ? { nm, min: (nm / s.gs) * 60 } : null;
}

/**
 * Which side a flip card shows at this moment: -1 the front, else the back side's index. From the
 * clock, so every source on the PC turns at the same moment: `every` s on the front, then `hold` s
 * on a back side, the next back side each time round.
 */
export function flipSide(lk: Look, now: number, only = false): number {
  const t = Math.floor(now / 1000);
  if (only) return Math.floor(t / lk.hold) % Math.max(1, lk.backs.length);
  const cyc = lk.every + lk.hold;
  return t % cyc < lk.every ? -1 : Math.floor(t / cyc) % Math.max(1, lk.backs.length);
}

/** Minutes from the reading to a fix: its time over, else at the ground speed. */
const minsTo = (x: AheadFix, s: FeedSample) => (x.at != null ? (x.at - s.t) / MIN : s.gs > 50 ? (x.nm / s.gs) * 60 : null);
const nmText = (nm: number) => `${Math.round(nm).toLocaleString("en-GB")} nm`;

/** The fix passed (struck through), the one flown to (marked) and the ones after it. */
function LegRows({ ahead, rows = 3, passed = true, head = true, from = 0 }: { ahead: RouteAhead | null; rows?: number; passed?: boolean; head?: boolean; from?: number }) {
  if (!ahead || !ahead.next.length) return <div className="gv-legs-none">The route ahead shows once you’re on it</div>;
  return (
    <div className="gv-legs mono" role="table" aria-label="Route ahead">
      {head && (
        <div className="gv-leg is-head" role="row">
          <span>Fix</span>
          <span>Via</span>
          <span>Crs</span>
          <span>Dist</span>
          <span>ETA</span>
        </div>
      )}
      {passed && ahead.passed && from === 0 && (
        <div className="gv-leg is-past" role="row">
          <b>{ahead.passed.id}</b>
          <span>{ahead.passed.via ?? ""}</span>
          <span />
          <span />
          <span />
        </div>
      )}
      {ahead.next.slice(from, from + rows).map((x, i) => (
        <div className={`gv-leg${i + from === 0 ? " is-to" : ""}`} role="row" key={`${x.id}${i}`}>
          <b>{x.id}</b>
          <span>{x.via ?? ""}</span>
          <span>{deg(x.crs)}</span>
          <span>{nmText(x.nm)}</span>
          <span>{x.eta ?? ""}</span>
        </div>
      ))}
    </div>
  );
}

/** The route as a row of arrows: passed, the one flown to (lit), the next two. */
function Ribbon({ ahead, now }: { ahead: RouteAhead | null; now: number | null }) {
  if (!ahead || !ahead.next.length) return <div className="gv-legs-none">The route ahead shows once you’re on it</div>;
  const n0 = ahead.next[0];
  const m0 = now != null && n0.at != null ? Math.max(0, Math.round((n0.at - now) / MIN)) : null;
  return (
    <ol className="gv-ribbon mono" aria-label="Route ahead">
      {ahead.passed && (
        <li className="is-past">
          <b>{ahead.passed.id}</b>
          <small>passed</small>
        </li>
      )}
      {ahead.next.slice(0, 3).map((x, i) => (
        <li key={`${x.id}${i}`} className={i === 0 ? "is-to" : undefined}>
          <b>{x.id}</b>
          <small>{i === 0 ? [nmText(x.nm), m0 != null ? `${m0} min` : x.eta].filter(Boolean).join(" · ") : (x.eta ?? deg(x.crs))}</small>
        </li>
      ))}
    </ol>
  );
}

/** The next fix big, then the two after it. */
function NextBig({ ahead, now }: { ahead: RouteAhead | null; now: number | null }) {
  const n0 = ahead?.next[0];
  if (!ahead || !n0) return <div className="gv-legs-none">The route ahead shows once you’re on it</div>;
  const m0 = now != null && n0.at != null ? Math.max(0, Math.round((n0.at - now) / MIN)) : null;
  return (
    <div className="gv-nextbig">
      <small>Next{n0.via ? ` · ${n0.via}` : ""} · course {deg(n0.crs)}</small>
      <div className="gv-next-main mono">
        <b>{n0.id}</b>
        <span>{[nmText(n0.nm), m0 != null ? `${m0} min` : null, n0.eta].filter(Boolean).join(" · ")}</span>
      </div>
      <LegRows ahead={ahead} head={false} passed={false} rows={2} from={1} />
    </div>
  );
}

/** Passed, now, next, the top of descent (estimated) and the destination, as a line of stops. */
function Timeline({ f, ahead, td, facts, now }: { f: GateFlight; ahead: RouteAhead | null; td: TopOfDescent | null; facts: LiveFacts; now: number | null }) {
  type Row = { k: string; id: string; info: string; at: string; cls: string };
  const rows: Row[] = [];
  if (ahead?.passed) rows.push({ k: "p", id: ahead.passed.id, info: ahead.passed.via ?? "", at: "", cls: "is-past" });
  for (const [i, x] of (ahead?.next.slice(0, 2) ?? []).entries()) rows.push({ k: `n${i}`, id: x.id, info: `${nmText(x.nm)} · ${deg(x.crs)}`, at: x.eta ?? "", cls: i === 0 ? "is-to" : "" });
  if (td && now != null) {
    const r = { k: "td", id: td.fms ? "T/D" : "T/D (est)", info: `in ${Math.round(td.min)} min`, at: zClock(now + td.min * MIN), cls: "is-td" };
    const after = rows.findIndex((x) => x.k.startsWith("n") && (ahead?.next[+x.k.slice(1)]?.nm ?? 0) > td.nm);
    if (after >= 0) rows.splice(after, 0, r);
    else rows.push(r);
  }
  rows.push({ k: "d", id: f.to.iata ?? f.to.icao, info: facts.toGo != null ? nmText(facts.toGo) : "", at: facts.arrives != null ? zClock(facts.arrives) : "", cls: "is-dest" });
  return (
    <ol className="gv-timeline mono" aria-label="Journey">
      {rows.map((r) => (
        <li key={r.k} className={r.cls}>
          <i aria-hidden="true" />
          <b>{r.id}</b>
          <span>{r.info}</span>
          <span>{r.at}</span>
        </li>
      ))}
    </ol>
  );
}

/** The back side of a flip card. */
function BackSide({ back, f, facts, live, plan, ahead, td, dest, probe, mcdu }: { back: LookBack; f: GateFlight; facts: LiveFacts; live: FlightState | null; plan: FlightPlan | null; ahead: RouteAhead | null; td: TopOfDescent | null; dest: string; probe?: ProbeValues | null; mcdu?: McduPage[] | null }) {
  const s = live?.last ?? null;
  const n0 = ahead?.next[0];
  const top = (title: string) => (
    <div className="gv-card-top">
      <span className="mono">
        {f.flightNo} · {title}
      </span>
      <small>{facts.status}</small>
    </div>
  );
  if (back === "aircraft") return <AircraftSide a={aircraftStatus(probe ?? null)} top={top("aircraft status")} />;
  if (back === "deck") {
    const pages = mcdu ?? [];
    // 1.17.16: the board's estimates where the FMS isn't read (the A350)
    const now = s?.t ?? null;
    const efob = s && inAirOf(live) ? fuelAtDest(s, facts.toGo, f) : null;
    const crz = plan?.cruiseFt ?? f.cruiseFt;
    const est: DeckEstimates = {
      arrival: facts.arrives != null ? zClock(facts.arrives).replace(/Z$/, "") : null,
      efob: efob != null ? efob / 1000 : null,
      tdUtc: td && now != null ? zClock(now + td.min * MIN).replace(/Z$/, "") : null,
      tdNm: td?.nm ?? null,
      fob: s?.fobKg != null ? s.fobKg / 1000 : null,
      crzFl: crz ? `FL${String(Math.round(crz / 100)).padStart(3, "0")}` : null,
    };
    // 1.18.1: the PMDG 777's figures from its FMC (sent by OFP Tower), not from its CDU's text
    const fms = isPmdgProbe(probe ?? null) ? pmdgFigures(probe ?? null, deckPhase(live), now, s?.gs ?? null) : fmsFigures(pages);
    return <DeckSide a={aircraftStatus(probe ?? null)} fms={fms} est={est} pg={deckPage(pages)} top={top("flight deck")} />;
  }
  if (back === "plan") {
    const rows = ahead?.next.slice(0, 7) ?? [];
    const tdAt = td ? rows.findIndex((x) => x.nm > td.nm) : -1;
    const v = plan?.vSpeeds;
    const crz = plan?.cruiseFt ?? f.cruiseFt;
    return (
      <>
        {top(`${f.from.icao} → ${f.to.icao}`)}
        <div className="gv-mcdu mono" role="table" aria-label="Flight plan">
          <div className="gv-mcdu-t">F-PLN{plan?.flightNumber ? ` · ${plan.flightNumber}` : ""}</div>
          {ahead?.passed && (
            <div className="gv-mcdu-r is-past" role="row">
              <span>{ahead.passed.id}</span>
              <span>{ahead.passed.via ?? ""}</span>
              <span />
              <span />
            </div>
          )}
          {rows.map((x, i) => (
            <Fragment key={`${x.id}${i}`}>
              {i === tdAt && td && s && <McduTd td={td} t={s.t} crz={crz} />}
              <div className={`gv-mcdu-r${i === 0 ? " is-to" : ""}`} role="row">
                <span>{x.id}</span>
                <span>{i === 0 ? deg(x.crs) : (x.via ?? deg(x.crs))}</span>
                <span>{x.eta?.replace("Z", "") ?? ""}</span>
                <span className={x.alt ? "is-alt" : undefined}>{x.alt ?? (i === 0 ? `${Math.round(x.nm)}NM` : Math.round(x.nm))}</span>
              </div>
            </Fragment>
          ))}
          {tdAt === -1 && td && s && <McduTd td={td} t={s.t} crz={crz} />}
          {!rows.length && <div className="gv-mcdu-r is-past">No plan from the FMS yet</div>}
          <div className="gv-mcdu-r is-dest" role="row">
            <span>{f.to.icao}</span>
            <span />
            <span>{facts.arrives != null ? zClock(facts.arrives).replace("Z", "") : ""}</span>
            <span>{facts.toGo != null ? Math.round(facts.toGo) : ""}</span>
          </div>
        </div>
        <div className="gv-card-facts mono">
          <span>{v ? [v.v1 && `V1 ${v.v1}`, v.vr && `VR ${v.vr}`, v.v2 && `V2 ${v.v2}`].filter(Boolean).join(" · ") : ""}</span>
          <span>{crz ? `CRZ FL${Math.round(crz / 100)}` : ""}</span>
        </div>
      </>
    );
  }
  if (back === "route") {
    const all = ahead?.all ?? [];
    const pts = all.length >= 2 ? all : [];
    const along = pts.reduce<number[]>((acc, x, i) => [...acc, i ? acc[i - 1] + distNm(pts[i - 1], x) : 0], []);
    const total = along.at(-1) || 1;
    const W = 440;
    const xAt = (d: number) => 14 + (d / total) * (W - 28);
    const every = Math.max(1, Math.ceil(pts.length / 9));
    const lastX: number[] = [];
    const planeX = 14 + facts.flown * (W - 28);
    // the top of descent is td.nm ahead; what's left of the line (1 − flown) is facts.toGo
    const tdX = td && facts.toGo ? 14 + Math.min(1, facts.flown + (1 - facts.flown) * (td.nm / facts.toGo)) * (W - 28) : null;
    const flownMin = live?.stamps.off != null && s ? Math.round((s.t - live.stamps.off) / MIN) : null;
    const efob = s && inAirOf(live) ? fuelAtDest(s, facts.toGo, f) : null;
    return (
      <>
        {top(`${f.from.icao} → ${f.to.icao}`)}
        <svg className="gv-routeline" viewBox={`0 0 ${W} 74`} role="img" aria-label={`The route, ${Math.round(facts.flown * 100)}% flown`}>
          <line x1={14} y1={36} x2={W - 14} y2={36} className="is-ahead" />
          <line x1={14} y1={36} x2={planeX} y2={36} className="is-flown" />
          {pts.map((x, i) => {
            // 1.17.3: a name only where it has room (labels alternate above and below; close fixes overlapped)
            const lx = xAt(along[i]);
            const row = Math.round(i / every) % 2;
            const named = (i % every === 0 || i === pts.length - 1) && lx - (lastX[row] ?? -1e9) >= 58;
            if (named) lastX[row] = lx;
            return (
              <g key={`${x.id}${i}`} className={x.passed ? "is-past" : undefined}>
                <circle cx={lx} cy={36} r={i === 0 || i === pts.length - 1 ? 5 : 2.6} />
                {named && (
                  <text x={lx} y={row ? 60 : 22} textAnchor="middle">
                    {x.id}
                  </text>
                )}
              </g>
            );
          })}
          {tdX != null && <rect className="is-td" x={tdX - 4.5} y={31.5} width={9} height={9} />}
          <g transform={`translate(${planeX} 36) rotate(90) translate(-11 -11)`}>
            <svg width={22} height={22} viewBox="0 0 64 64" className="is-plane">
              <path d={PLANE} />
            </svg>
          </g>
        </svg>
        <div className="gv-counts is-4">
          <Tile k="Off" v={live?.stamps.off != null ? zClock(live.stamps.off) : null} />
          <Tile k="Flown" v={flownMin != null ? mins(flownMin) : null} />
          <Tile k={facts.etaSrc ? `Landing · ${facts.etaSrc}` : "Landing"} v={facts.arrives != null ? zClock(facts.arrives) : null} />
          <Tile k={`Fuel at ${f.to.iata ?? f.to.icao}`} v={efob != null ? (efob / 1000).toFixed(1) : null} unit="t" />
        </div>
        <div className="gv-card-facts mono">
          <span>{(plan?.cruiseFt ?? f.cruiseFt) ? `CRZ FL${Math.round((plan?.cruiseFt ?? f.cruiseFt)! / 100)}` : ""}</span>
          <span>{plan?.alternate ? `Alt ${plan.alternate}` : ""}</span>
          <span>{dest}</span>
        </div>
      </>
    );
  }
  // by the numbers
  const toNext = n0 && s ? minsTo(n0, s) : null;
  const hd = s?.wind && s.hdg != null ? Math.round(s.wind[1] * Math.cos(((s.wind[0] - s.hdg) * Math.PI) / 180)) : null;
  const drift = s?.trk != null && s.hdgMag != null ? Math.round(((s.trk - s.hdgMag + 540) % 360) - 180) : null;
  const efob = s && inAirOf(live) ? fuelAtDest(s, facts.toGo, f) : null;
  const flownNm = s ? Math.round(distNm(f.from, s)) : null;
  const inAirMin = live?.stamps.off != null && s ? Math.round((s.t - live.stamps.off) / MIN) : null;
  return (
    <>
      {top("by the numbers")}
      <div className="gv-counts">
        <Tile k={n0 ? `To ${n0.id}` : "Next fix"} v={n0 ? Math.round(n0.nm) : null} unit="nm" />
        <Tile
          k={
            <>
              To descent<span className="gv-xs-long"> · est</span>
            </>
          }
          v={td ? Math.round(td.nm) : null}
          unit="nm"
        />
        <Tile k={`To ${f.to.iata ?? f.to.icao}`} v={facts.toGo} unit="nm" />
      </div>
      <div className="gv-counts-sub mono">
        <span>{toNext != null ? `${Math.max(0, Math.round(toNext))} min · ${deg(n0!.crs)}` : ""}</span>
        <span>{td ? `${Math.round(td.min)} min` : ""}</span>
        <span>{facts.minLeft != null ? mins(facts.minLeft) : ""}</span>
      </div>
      <dl className="gv-kv mono">
        <div>
          <dt>Fuel at {f.to.iata ?? f.to.icao} ≈</dt>
          <dd>{efob != null ? `${efob.toLocaleString("en-GB")} kg` : "—"}</dd>
        </div>
        <div>
          <dt>Burning</dt>
          <dd>{s?.ffKgH != null ? `${(s.ffKgH / 1000).toFixed(1)} t/h` : "—"}</dd>
        </div>
        <div>
          <dt>{hd != null && hd < 0 ? "Tailwind" : "Headwind"}</dt>
          <dd>{hd != null ? `${Math.abs(hd)} kt` : "—"}</dd>
        </div>
        <div>
          <dt>Drift</dt>
          <dd>{drift != null ? `${drift > 0 ? "+" : ""}${drift}°` : "—"}</dd>
        </div>
        <div>
          <dt>Flown</dt>
          <dd>{flownNm != null ? nmText(flownNm) : "—"}</dd>
        </div>
        <div>
          <dt>In the air</dt>
          <dd>{inAirMin != null ? mins(inAirMin) : "—"}</dd>
        </div>
      </dl>
    </>
  );
}

/* ---------- 1.16: the aircraft and the flight deck (OFP Tower, Fenix) ---------- */

const LIGHT_WORD: Record<Light, string> = { off: "OFF", on: "ON", auto: "AUTO", taxi: "TAXI", to: "T.O", retracted: "RETR" };

function Lamp({ k, v }: { k: string; v: boolean | Light | null }) {
  const lit = v === true || (typeof v === "string" && v !== "off" && v !== "retracted");
  return (
    <span className={`gv-lamp${lit ? " is-on" : ""}${v == null ? " is-none" : ""}`}>
      <b>{k}</b>
      <small>{v == null ? "—" : typeof v === "string" ? LIGHT_WORD[v] : v ? "ON" : "OFF"}</small>
    </span>
  );
}

const sbText = (a: AircraftStatus) => (a.speedbrake == null ? null : a.speedbrake === "armed" ? "ARMED" : a.speedbrake === "retracted" ? "RET" : `${a.speedbrake}%`);
const flapsText = (a: AircraftStatus) => (a.flaps == null ? null : a.flaps === "UP" ? "UP" : a.boeing ? a.flaps : `CONF ${a.flaps}`);
const gearText = (a: AircraftStatus) => (a.gear == null ? null : a.gear === "moving" ? "IN TRANSIT" : a.gear.toUpperCase());

function Lamps({ a }: { a: AircraftStatus }) {
  return (
    <div className="gv-lamps" aria-label="Exterior lights">
      <Lamp k="BEACON" v={a.lights.beacon} />
      <Lamp k="STROBE" v={a.lights.strobe} />
      <Lamp k="NAV" v={a.lights.nav} />
      <Lamp k="LAND" v={a.lights.landing} />
      <Lamp k="NOSE" v={a.lights.nose} />
      <Lamp k="TURN OFF" v={a.lights.turnoff} />
    </div>
  );
}

const fmaBox = (k: string, v: boolean | null) => <span className={`gv-fma${v ? " is-on" : ""}${v == null ? " is-none" : ""}`}>{k}</span>;
/** The autoflight boxes: AP1, AP2, A/THR on an Airbus; A/P, A/T, LNAV, VNAV on the 777 (1.18.1). */
const fmaBoxes = (a: AircraftStatus) =>
  a.boeing ? (
    <>
      {fmaBox("A/P", a.ap1)}
      {fmaBox("A/T", a.athr)}
      {fmaBox("LNAV", a.lnav ?? null)}
      {fmaBox("VNAV", a.vnav ?? null)}
    </>
  ) : (
    <>
      {fmaBox("AP1", a.ap1)}
      {fmaBox("AP2", a.ap2)}
      {fmaBox("A/THR", a.athr)}
    </>
  );

function AircraftSide({ a, top }: { a: AircraftStatus; top: ReactNode }) {
  const sb = sbText(a);
  const eng = (i: 0 | 1) => (a.engines[i] == null ? "—" : a.engines[i] ? `ON${a.n1[i] != null ? ` · ${a.n1[i]}%` : ""}` : "OFF");
  return (
    <>
      {top}
      <Lamps a={a} />
      <dl className="gv-kv gv-acft mono">
        <div>
          <dt>Flaps</dt>
          <dd>{flapsText(a) ?? "—"}</dd>
        </div>
        <div>
          <dt>Gear</dt>
          <dd>{gearText(a) ?? "—"}</dd>
        </div>
        <div>
          <dt>Speedbrake</dt>
          <dd>{sb ?? "—"}</dd>
        </div>
        <div>
          <dt>Autobrake</dt>
          <dd>{a.autobrake == null ? "—" : a.autobrake === "off" ? "OFF" : a.autobrake}</dd>
        </div>
        <div>
          <dt>Engine 1</dt>
          <dd>{eng(0)}</dd>
        </div>
        <div>
          <dt>Engine 2</dt>
          <dd>{eng(1)}</dd>
        </div>
        <div>
          <dt>APU</dt>
          <dd>{a.apu == null ? "—" : a.apu ? `ON${a.apuBleed ? " · BLEED" : ""}` : "OFF"}</dd>
        </div>
        <div>
          <dt>Transponder</dt>
          <dd>{a.xpdrCode ?? "—"}{a.xpdrOn != null ? (a.xpdrOn ? "" : " · STBY") : ""}</dd>
        </div>
        <div>
          <dt>Baro</dt>
          <dd>{a.baro == null ? "—" : a.baro === "STD" ? "STD" : `${a.baro} hPa`}</dd>
        </div>
        {a.brakesC != null ? (
          <div>
            <dt>Brakes</dt>
            <dd>{a.brakesC} °C</dd>
          </div>
        ) : (
          <div>
            <dt>Cabin</dt>
            <dd>{a.cabinAltFt != null ? `${a.cabinAltFt.toLocaleString("en-GB")} ft` : "—"}</dd>
          </div>
        )}
      </dl>
    </>
  );
}

function Mcdu({ pg }: { pg: McduPage }) {
  return (
    <div className="gv-mcdu-scr mono" role="img" aria-label={`MCDU ${pg.unit}: ${pg.title}`}>
      {pg.rows.map((r, i) => (
        <div key={i} className="gv-mcdu-l">
          {mcduRuns(r).map((x, j) => (
            <span key={j} className={`mc-${x.colour}${x.small ? " mc-s" : ""}`}>
              {x.text}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The board's own phase in the FMS's words, for an aircraft whose FMS phase isn't read (the 777). */
function deckPhase(st: FlightState | null): string | null {
  if (!st) return null;
  const p = st.phase;
  if (!st.airborne) return p === "takeoff" ? "T/O" : "PRE";
  return p === "climb" ? "CLB" : p === "cruise" ? "CRZ" : p === "descent" ? "DES" : p === "approach" ? "APPR" : p === "landed" || p === "taxiIn" || p === "gate" ? "DONE" : p === "takeoff" ? "T/O" : null;
}

function DeckSide({ a, fms, est, pg, top }: { a: AircraftStatus; fms: FmsFigures; est?: DeckEstimates | null; pg: McduPage | null; top: ReactNode }) {
  // the 777's thrust limit next to the phase in flight ("CLB · CLB 1"; on the ground it's in the Take-off row)
  const thr = fms.thrust && fms.thrust !== fms.phase && fms.phase !== "PRE" && fms.phase !== "T/O" ? ` · ${fms.thrust}` : "";
  return (
    <>
      {top}
      <div className="gv-fmas" aria-label="Autoflight">
        {fmaBoxes(a)}
        <span className="gv-fma-x mono">{fms.phase ? `${fms.phase}${thr}${fms.costIndex != null ? ` · CI ${fms.costIndex}` : ""}` : fms.costIndex != null ? `CI ${fms.costIndex}` : ""}</span>
      </div>
      <div className="gv-deck">
        <dl className="gv-kv gv-fms mono">
          {deckRows(fms, est).map((r) => (
            <div key={r.k}>
              <dt>{r.k}</dt>
              <dd>{r.v ?? "—"}</dd>
            </div>
          ))}
        </dl>
        {pg && <Mcdu pg={pg} />}
      </div>
    </>
  );
}

/** Which of the cockpit's sides have something to show (a side without data is skipped, not shown empty). */
export function deckHas(probe: ProbeValues | null | undefined, mcdu: McduPage[] | null | undefined): Partial<Record<LookBack, boolean>> {
  const a = aircraftStatus(probe ?? null);
  return { aircraft: a.any, deck: !!mcdu?.length || a.ap1 != null || a.athr != null };
}

/**
 * An example cockpit for a stage, for the previews of stages the aircraft isn't at (and the look
 * editor): as the A319 was on EICK → EGBB, 13 Nov 2026.
 */
export function sampleDeck(stage: ViewStage, f: GateFlight): { probe: ProbeValues; mcdu: McduPage[]; events: DeckEvent[] } {
  const ground = stage === "ready" || stage === "arrived";
  const fly = stage === "climb" || stage === "cruise";
  const appr = stage === "approaching";
  const probe: ProbeValues = {
    "L:S_OH_EXT_LT_BEACON": stage === "arrived" ? 0 : 1,
    "L:S_OH_EXT_LT_STROBE": ground ? 0 : stage === "taxi" ? 1 : fly ? 1 : 2,
    "L:S_OH_EXT_LT_NAV_LOGO": 1,
    "L:S_OH_EXT_LT_LANDING_BOTH": stage === "cruise" || ground ? 0 : stage === "taxi" ? 1 : 2,
    "L:S_OH_EXT_LT_NOSE": ground ? 0 : stage === "cruise" ? 0 : stage === "taxi" ? 1 : 2,
    "L:S_OH_EXT_LT_RWY_TURNOFF": appr || stage === "taxi" ? 1 : 0,
    "L:S_FC_FLAPS": appr ? 3 : stage === "taxi" ? 1 : 0,
    "L:S_MIP_GEAR": fly ? 0 : 1,
    "L:A_FC_SPEEDBRAKE": appr || stage === "taxi" ? 0 : 1,
    "L:I_MIP_AUTOBRAKE_MED_L": appr ? 1 : 0,
    "L:I_MIP_AUTOBRAKE_MAX_L": stage === "taxi" ? 1 : 0,
    "L:I_FCU_AP1": fly ? 1 : 0,
    "L:I_FCU_AP2": appr ? 1 : 0,
    "L:I_FCU_ATHR": fly || appr ? 1 : 0,
    "L:S_ENG_MASTER_1": ground ? 0 : 1,
    "L:S_ENG_MASTER_2": ground ? 0 : 1,
    "TURB ENG N1:1": ground ? 0 : stage === "taxi" ? 20 : appr ? 46 : 82,
    "TURB ENG N1:2": ground ? 0 : stage === "taxi" ? 20 : appr ? 46 : 82,
    "L:S_OH_ELEC_APU_MASTER": ground ? 1 : 0,
    "L:S_OH_PNEUMATIC_APU_BLEED": ground ? 1 : 0,
    "TRANSPONDER CODE:1": 6205,
    "L:S_XPDR_OPERATION": ground ? 0 : 1,
    "KOHLSMAN SETTING MB:1": fly ? 1013.25 : 1019,
    "PRESSURIZATION CABIN ALTITUDE": stage === "cruise" ? 6000 : stage === "climb" ? 3500 : 460,
  };
  const t = Date.now();
  const id = f.callsign ?? f.flightNo.replace(/\s/g, "");
  const dest = f.to.icao;
  const rows = ground
    ? INIT_ROWS
    : ["gCRZ", "sACT MODE   UTC DEST wEFOBw", "gMANAGEDw   g2321w       g2.8w", "s CI", "c15w              sTOl g(T/D)w", "s MANAGED   UTC      DIST", "g s.76lw      g2255        25w", "s", "s          DES CABIN RATE", "sc-350wFT/MNl", "sc ACTIVATEw          NEXT", "c£APPR PHASEw       PHASE>"];
  const pg = mcduPage(1, t, rows)!;
  const fpl = mcduPage(1, t - 1000, [`sFROMl          s${id}l £¢`, "s DEST    UTC  DIST  EFOB", `${dest}    s2320l   s181   2.8l`]);
  // taxi: the take-off page; approaching: PROG in the descent and PERF APPR (as on EKCH → BIKF, 16 Nov)
  const takeoff = mcduPage(1, t, ["TAKE OFF RWY g27", "s V1  FLP RETR", "c142     wF=g142w", "s VR  SLT RETR  TO SHIFT", "c143     wS=g186w   [sMl]c[  ]*w", "s V2     CLEAN  FLAPS/THS", "c146     wO=g206w    c1/UP0.4w", "sTRANS ALT   FLEX TO TEMP", "c6000w                 c58°w", "sTHR RED/ACC  ENG OUT ACC", "c 1500/1500w          cs1640lw", "s                   NEXT", "PHASE>"]);
  const prog = mcduPage(1, t, [`gDESCENT   w${id}`, "s CRZ      OPT    REC MAX", "-----    -----    mFL390w", "s", "<REPORT    sVDEV= lg+ 190wsFTl", "s", "s  BRG /DIST", `ssg  83° wssg/10.5wsl    sTOl c${dest}27w`, "s PREDICTIVE", "<GPS         gGPS PRIMARYw", "sREQUIRED ACCUR ESTIMATED", "sc0.5wNMl   gHIGHs     0.08NMlw"]);
  const apprPg = mcduPage(1, t - 2000, ["sDESTl     APPR", "s QNH    FLP RETR  FINAL", "c1019     wwF=wg138w    gILS27w", "s TEMP   SLT RETR   BARO", "c 8°     wwS=wg181w       c[ ]w", "sMAG WIND   CLEAN  RADIO", "c250°/12  wO=g199w       c[ ]w", "sTRANS FL       LDG CONF", "csFL055lw             csCONF3l*w", "s VAPP      VLS", "sc131wl        g126w     cFULL w", "s PREV              NEXT", "<PHASE            PHASE>"]);
  // a change to show the pop-up in the previews
  const ev: Record<ViewStage, [string, string, DeckEvent["tone"]]> = { ready: ["light:beacon", "Beacon ON", "on"], taxi: ["flaps", "Flaps 1", "on"], climb: ["gear", "Gear UP", "off"], cruise: ["baro", "Baro STD", "info"], approaching: ["gear", "Gear DOWN", "on"], arrived: ["eng1", "Engine 1 OFF", "off"] };
  const [key, text, tone] = ev[stage];
  const mcdu = ground ? [pg] : stage === "taxi" ? [mcduPage(1, t - 1000, INIT_ROWS)!, takeoff!] : appr ? [fpl!, apprPg!, prog!] : [fpl!, pg];
  return { probe, mcdu, events: [{ key, text, tone, t }] };
}

const INIT_ROWS = ["INIT FUEL PREDICTION £¢", "sTAXI           ZFW/ZFWCG", "cs0.2lw          c 53.2/w c27.9w", "sTRIP/TIME          BLOCK", "gs  1.8l/s0047lw           c4.6w", "sRTE RSV/%", "c  0.6/s5.0lw", "sALTN/TIME      TOW/   LW", "cs0.9lw/gs0020lw    gs57.6lw/ gs55.8lw", "sFINAL/TIME     TRIP WIND", "c  c1.0csc/0028clw         csHDl000w", "sMIN DEST FOB  EXTRA/TIME", "sc1.9wl         gs  0.1/0002lw"];

function McduTd({ td, t, crz }: { td: TopOfDescent; t: number; crz: number | null }) {
  return (
    <div className="gv-mcdu-r is-td" role="row">
      <span>(T/D)</span>
      <span>{td.fms ? "" : "est"}</span>
      <span>{zClock(t + td.min * MIN).replace("Z", "")}</span>
      <span>{crz ? `FL${Math.round(crz / 100)}` : ""}</span>
    </div>
  );
}

const inAirOf = (live: FlightState | null) => !!live && live.stage === "flying" && live.phase !== "landed" && live.phase !== "taxiIn";

/**
 * Fuel at the destination (kg), estimated; null on the ground or without the figures. With a
 * SimBrief OFP (1.17.16): its planned landing fuel, moved by how far the fuel on board is from
 * the plan's at this point of the route (a long flight's burn falls as it gets lighter, which a
 * straight line from the flow now misses). Else: on board less the flow over the time left.
 */
export function fuelAtDest(s: FeedSample, toGoNm: number | null, f: GateFlight | null = null): number | null {
  const planned = f && s.fobKg != null && toGoNm != null && !s.onGround && s.gs >= 50 ? plannedFobAt(f, toGoNm) : null;
  if (planned != null && f?.fuelPlan) return Math.max(0, Math.round((f.fuelPlan.landingKg + (s.fobKg! - planned)) / 10) * 10);
  if (s.fobKg == null || s.ffKgH == null || toGoNm == null || s.gs < 50 || s.onGround) return null;
  return Math.max(0, Math.round((s.fobKg - s.ffKgH * (toGoNm / s.gs)) / 10) * 10);
}

/** The seatbelt sign while it's on (OFP Tower): a small lit sign in the view's corner. */
export function Belt({ live }: { live: FlightState | null }) {
  if (live?.last?.seatbelts !== true) return null;
  return (
    <svg className="gv-belt" viewBox="0 0 24 24" role="img" aria-label="Seatbelt sign on">
      <circle cx="12" cy="4.2" r="2.3" />
      <path d="M8.4 8.2h7.2a1.6 1.6 0 0 1 1.6 1.6v5.4h-2.4v6.6h-5.6v-6.6H6.8V9.8a1.6 1.6 0 0 1 1.6-1.6z" />
      <rect x="4" y="12" width="16" height="2.2" rx="1.1" className="gv-belt-strap" />
      <rect x="10.2" y="11.2" width="3.6" height="3.8" rx="0.6" className="gv-belt-buckle" />
    </svg>
  );
}

/* ---------- the views ---------- */

export interface ViewProps {
  flight: GateFlight;
  state: GateState;
  now: number;
  wx: GateWx | null;
  live: FlightState | null;
  source: FeedSource;
  /** The OBS scene this page is in (only inside an OBS browser source). */
  scene?: string | null;
  /** Where the aircraft has been, for the flown line. */
  trail?: [number, number][];
  /** The route programmed in the aircraft's FMS (OFP Tower, Fenix). */
  plan?: FlightPlan | null;
  /** 1.13, OFP Tower: its summary of the flight, for the ending screen. */
  summary?: FlightSummary | null;
  /** 1.16, OFP Tower (Fenix): the cockpit's values and the MCDU pages, for the Aircraft status and Flight deck sides. */
  probe?: ProbeValues | null;
  mcdu?: McduPage[] | null;
  /** 1.16: cockpit changes, popping up on the strip and the pills. */
  events?: DeckEvent[] | null;
  /** 1.17, OFP Tower: the sim's aircraft near an airport, and its stands (the traffic views). */
  towerTraffic?: Record<string, unknown> | null;
  stands?: { airport: string; stands: Stand[] } | null;
  /** A preview: the traffic views show example traffic and fetch nothing. */
  preview?: boolean;
}

/**
 * The gate screen in one of its views. Every view sits on the same 16:9 canvas (container units);
 * the views drawn over the sim leave everything outside their panels transparent.
 */
/** The look put on the stream by hand ("Show on stream"), while it lasts. */
export function shownNow(g: Pick<GateState, "show" | "showUntil">, now: number): Look | null {
  if (!g.show || (g.showUntil != null && now >= g.showUntil)) return null;
  return lookFrom(g.show);
}

export function GateViewScreen(p: ViewProps & { back?: number | null; step?: { ls: Layers; key: string; from: number } | null }) {
  const base = p.step?.ls ?? shownLooks(p.state, p.live, p.scene ?? null, p.plan ?? null);
  // 1.17.3: a look put on the stream by hand: over the stage's looks (a card, a strip), or instead of them (a screen)
  const sh = shownNow(p.state, p.now);
  const ls: Layers = sh ? (VIEW_INFO[sh.v].kind === "screen" ? [sh] : [...base, sh]) : base;
  const from = p.step?.from ?? null;
  // 1.14: a rotation's step fades in over the one before
  const inner =
    ls.length === 1 ? (
      <LookScreen {...p} look={ls[0]} stepFrom={from} />
    ) : (
      // layers: each on the same 16:9, the first at the bottom
      <div className="gv-stack">
        {ls.map((l, i) => (
          <div className="gv-layer" key={i}>
            <LookScreen {...p} look={l} stepFrom={from} />
          </div>
        ))}
      </div>
    );
  return p.step ? (
    <div className="gv-step" key={p.step.key}>
      {inner}
    </div>
  ) : (
    inner
  );
}

/** The ending a page on this PC kept for this flight (the last 24 h), and again when another page keeps one. */
export function useKeptEnding(f: GateFlight): EndingRecord | null {
  const [kept, setKept] = useState<EndingRecord | null>(null);
  const key = `${routeKey(f)}|${f.source === "simbrief" ? f.stdMs : ""}`;
  useEffect(() => {
    const read = () => {
      try {
        setKept(readEnding(window.localStorage.getItem(ENDING_KEY), f, Date.now()));
      } catch {
        setKept(null);
      }
    };
    read();
    // another OBS source on this PC kept it
    const on = (e: StorageEvent) => e.key === ENDING_KEY && read();
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the flight is its route (and its OFP's time)
  }, [key]);
  return kept;
}

/** One look: a view at its size and corner. `back` shows a flip card's back side (that index) instead of following its timer. */
function LookScreen(p: ViewProps & { look: Look; back?: number | null; stepFrom?: number | null }) {
  // 1.15: back sides without data yet aren't shown (their codes still read); 1.16: nor the cockpit's
  // sides while OFP Tower (Fenix) isn't sending them (a preview asked for a side shows it anyway)
  const lk = VIEW_INFO[p.look.v].flip ? { ...p.look, backs: shownBacks(p.look.backs, p.back != null ? {} : deckHas(p.probe, p.mcdu)) } : p.look;
  const kept = useKeptEnding(p.flight);
  const done = p.live?.last || p.preview ? null : finished(p.flight, p.summary ?? null, kept);
  const view = lk.v;
  if (view === "full") return <GateScreen flight={p.flight} state={p.state} now={p.now} wx={p.wx} live={p.live} source={SOURCE[p.source]} plan={p.plan ?? null} mcdu={p.mcdu ?? null} probe={p.probe ?? null} belt={lk.belt} done={done} />;
  if (view === "countdown") {
    // the stream's start: from the page loading, a clock time, or the flight's off-block (its delay too)
    const std = p.flight.source === "fms" ? null : (p.state.stdAt ?? p.flight.stdMs) + p.state.delay * MIN;
    const at = goTarget(p.state.go, p.state.goFrom, std, p.now);
    return <GateScreen flight={p.flight} state={p.state} now={p.now} wx={p.wx} live={null} plan={p.plan ?? null} belt={false} countdown={at} />;
  }
  if (view === "ending") return <EndingView {...p} look={lk} />;
  if (view === "fids" || view === "conn" || view === "fidsw") {
    const T = view === "fids" ? DeparturesBoard : view === "conn" ? ConnectionsCard : BoardWindow;
    return <T f={p.flight} live={p.live} now={p.now} arrives={liveFacts(p.flight, p.state, p.live, p.now, p.plan ?? null, p.mcdu ?? null, p.probe ?? null).arrives} look={lk} towerTraffic={p.towerTraffic} stands={p.stands} preview={p.preview} />;
  }
  const at = { "data-size": lk.size, "data-pos": lk.pos } as Record<string, string>;
  const f = p.flight;
  const bg = routeColor(f.brand);
  const ink = textOn(bg);
  const accent = f.brand?.colors.secondary && /^#[0-9a-f]{6}$/i.test(f.brand.colors.secondary) && f.brand.colors.secondary.toLowerCase() !== bg.toLowerCase() ? f.brand.colors.secondary : ink;
  const facts = liveFacts(f, p.state, p.live, p.now, p.plan ?? null, p.mcdu ?? null, p.probe ?? null, done);
  const t = screenNow(p.now, f, p.state);
  // two airports in one city (London City → Heathrow): their own names
  const sameCity = cityName(f.to) != null && cityName(f.to) === cityName(f.from);
  const dest = sameCity ? shortName(f.to.name, cityName(f.to)) : (cityName(f.to) ?? f.to.name);
  const style = { "--gs-bg": bg, "--gs-ink": ink, "--gs-accent": accent } as CSSProperties;
  const label = `Gate screen: ${f.flightNo} to ${dest}`;
  // with a feed, the aircraft's own time (a replay runs in the recording's sim time)
  const clock = <span className="gv-clock mono">{new Date(p.live?.last?.t ?? t).toISOString().slice(11, 16)}Z</span>;
  const mapLabel = `Map: ${f.from.iata ?? f.from.icao} to ${f.to.iata ?? f.to.icao}${facts.toGo != null ? `, ${facts.toGo} nm to go` : ""}`;
  const arrives = facts.arrives != null ? localClock(facts.arrives, f.to.tz) : null;
  // the end of the flight: the map closes in on the destination
  const down = p.live?.stamps.on != null; // landed: no distance to go, still at the destination
  const near = !!p.live && (p.live.stage === "arrived" || (p.live.stage === "flying" && (down || (facts.toGo != null && facts.toGo < NEAR_NM))));
  const final = !!p.live && p.live.stage === "flying" && (down || (facts.toGo != null && facts.toGo <= FINAL_NM));
  const sm = p.live?.last ?? null;
  const inAir = !!p.live && p.live.stage === "flying" && p.live.phase !== "landed" && p.live.phase !== "taxiIn";
  const act777 = activeLeg777(p.mcdu)?.id ?? null;
  const ahd = sm && p.live?.stage !== "arrived" ? routeAhead(f, p.plan, sm, 6, act777) : null;
  // 1.20.1: the flight computer's (Fenix, 777) first, the board's estimate as the backup
  const td = (p.live && fmsTd(p.live.last, p.live.phase, p.mcdu, p.probe)) || descentAhead(f, p.live, facts.toGo);
  const belt = lk.belt && <Belt live={p.live} />;
  // 1.22.0: the HUD, over the sim
  // 1.22.8: the Cinematic scene
  // 1.22.9: the waypoint tower and the Airbus-colours box (ten fixes ahead)
  if (view === "tower" || view === "ecam") {
    const ten = sm && p.live?.stage !== "arrived" ? routeAhead(f, p.plan, sm, 10, act777)?.next ?? [] : [];
    const P = view === "tower" ? WaypointTower : AirbusBox;
    return <P {...p} toGo={facts.toGo} arrives={facts.arrives} ahead={ten} td={td} />;
  }
  // 1.22.12: the inset map as a source of its own
  if (view === "inset")
    return (
      <div className="gv gv-over hudp" role="region" aria-label={`Map: ${f.flightNo}`}>
        {sm && p.live && p.live.stage !== "arrived" && <InsetMap route={ahd?.all ?? []} at={sm} pos={hudPrefsFrom(p.state.hud).map ?? lk.map ?? "tl"} />}
      </div>
    );
  // 1.22.10: Showcase
  if (view === "showcase") return <ShowcaseView {...p} look={lk} toGo={facts.toGo} arrives={facts.arrives} td={td} />;
  if (view === "cinematic") return <CinematicView {...p} look={lk} toGo={facts.toGo} arrives={facts.arrives} td={td} />;
  if (view === "hud") return <HudView {...p} look={lk} toGo={facts.toGo} arrives={facts.arrives} next={ahd?.next[0] ?? null} td={td} aheadIds={ahd?.next.map((x) => ({ id: x.id, nm: x.nm })) ?? []} route={ahd?.all ?? []} />;
  let v2: ShownView = view;

  // the cards that flip: the front most of the time, a back side now and then (never near the ground)
  if (VIEW_INFO[view].flip) {
    const steady = !p.live || p.live.stage !== "flying" || ["takeoff", "approach", "landed", "taxiIn"].includes(p.live.phase);
    // 1.14, backs only (a rotation's step): straight to the back sides, from when the step began
    const side = p.back != null ? p.back : !lk.backs.length ? -1 : lk.only ? flipSide(lk, p.now - (p.stepFrom ?? 0), true) : steady ? -1 : flipSide(lk, p.now);
    const back = side >= 0 ? lk.backs[side % lk.backs.length] : null;
    if (back) {
      return (
        <div className="gv gv-over" style={style} {...at} role="region" aria-label={`${label}: ${BACKS.find((b) => b.k === back)?.name}`}>
          <div className={`gv-back gv-turn is-${back}`} key={`b${side}`}>
            <BackSide back={back} f={f} facts={facts} live={p.live} plan={p.plan ?? null} ahead={ahd} td={td} dest={dest} probe={p.probe} mcdu={p.mcdu} />
          </div>
        </div>
      );
    }
    v2 = view === "g6b" ? "corner" : "card";
  }

  // G6a: the map corner with the route
  if (v2 === "g6a1" || v2 === "g6a2" || v2 === "g6a3") {
    return (
      <div className="gv gv-over" style={style} {...at} role="region" aria-label={label}>
        <div className={`gv-corner is-${v2}`}>
          <div className="gv-corner-top">
            <span className="mono">{f.flightNo}</span>
            <b>{dest}</b>
            {belt}
            <small>{facts.status}</small>
          </div>
          <div className="gv-corner-map">
            <GateMap f={f} facts={facts} W={800} H={v2 === "g6a2" ? 520 : 440} label={mapLabel} trail={p.trail} plan={p.plan} near={near} final={final} />
          </div>
          {v2 === "g6a1" && <LegRows ahead={ahd} />}
          {v2 === "g6a2" && <Ribbon ahead={ahd} now={sm?.t ?? null} />}
          {v2 === "g6a3" && <NextBig ahead={ahd} now={sm?.t ?? null} />}
          <div className="gv-corner-facts mono">
            <span>{facts.alt ?? "—"}</span>
            <span>{facts.gs != null ? `${facts.gs} kt` : "—"}</span>
            <span>{facts.minLeft != null ? <>{mins(facts.minLeft)}<span className="gv-xs-long"> to landing</span></> : (facts.line ?? "")}</span>
          </div>
        </div>
      </div>
    );
  }

  // G7a: the corner card with the route
  if (v2 === "g7a1" || v2 === "g7a2" || v2 === "g7a3") {
    const togo7 = facts.minLeft != null ? <>{mins(facts.minLeft)}<span className="gv-xs-long"> to go</span></> : facts.line;
    const toNext = ahd?.next[0] && sm ? minsTo(ahd.next[0], sm) : null;
    return (
      <div className="gv gv-over" style={style} {...at} role="region" aria-label={label}>
        <div className={`gv-card is-${v2}`}>
          <div className="gv-card-top">
            <span className="mono">{v2 === "g7a3" ? `${f.flightNo} · ${f.from.iata ?? f.from.icao} → ${f.to.iata ?? f.to.icao}` : f.flightNo}</span>
            {belt}
            <small>{facts.status}</small>
          </div>
          {v2 !== "g7a3" && <b className="gv-card-dest">{dest}</b>}
          {v2 === "g7a1" && <Progress f={f} facts={facts} showToGo={false} />}
          {v2 === "g7a1" && <LegRows ahead={ahd} passed={false} />}
          {v2 === "g7a2" && <Timeline f={f} ahead={ahd} td={td} facts={facts} now={sm?.t ?? null} />}
          {v2 === "g7a3" && (
            <>
              <div className="gv-counts">
                <Tile k={ahd?.next[0] ? `Next · ${ahd.next[0].id}` : "Next fix"} v={toNext != null ? Math.max(0, Math.round(toNext)) : null} unit="min" />
                <Tile k="Descent · est" v={td ? Math.round(td.min) : null} unit="min" />
                <Tile k="Landing" v={facts.minLeft != null ? Math.round(facts.minLeft) : null} unit="min" />
              </div>
              <LegRows ahead={ahd} passed={false} head={false} rows={2} />
            </>
          )}
          <div className="gv-card-facts mono">
            <span>{facts.alt ?? "—"}</span>
            {/* 1.17.3: parked, "0 kt" says nothing and the landing's line needs the room */}
            {!(facts.gs === 0 && p.live?.stage === "arrived") && <span>{facts.gs != null ? `${facts.gs} kt` : "—"}</span>}
            <span>{v2 === "g7a3" && sm && (sm.hdgMag ?? sm.hdg) != null && inAir ? `HDG ${deg((sm.hdgMag ?? sm.hdg)!)}` : (togo7 ?? "")}</span>
          </div>
        </div>
      </div>
    );
  }

  if (view === "route") {
    const s = p.live?.last ?? null;
    const air = !!p.live && p.live.stage === "flying" && p.live.phase !== "landed" && p.live.phase !== "taxiIn";
    const ahead = s && p.live?.stage !== "arrived" ? routeAhead(f, p.plan, s, 3, activeLeg777(p.mcdu)?.id ?? null) : null;
    const hdg = s ? (s.hdgMag ?? s.hdg) : null;
    const efob = s && air ? fuelAtDest(s, facts.toGo, f) : null;
    return (
      <div className="gv gv-map is-route" style={style} {...at} role="region" aria-label={label}>
        <div className="gv-map-pic">
          <GateMap f={f} facts={facts} W={1100} H={1080} label={mapLabel} trail={p.trail} plan={p.plan} near={near} final={final} />
        </div>
        <div className="gv-rail">
          <div className="gv-rail-top">
            <Brand f={f} />
            {clock}
          </div>
          {ident(f)}
          <div className="gv-dest is-small" style={{ "--fit": Math.min(1, 12 / dest.length) } as CSSProperties}>
            {dest}
          </div>
          <ol className="gv-route mono" aria-label="Route ahead">
            {ahead?.passed && (
              <li className="is-passed">
                <b>{ahead.passed.id}</b>
                <span>{ahead.passed.via ?? ""}</span>
                <span />
                <span />
              </li>
            )}
            {ahead?.next.map((x, i) => (
              <li key={`${x.id}${i}`} className={i === 0 ? "is-next" : undefined}>
                <b>{x.id}</b>
                <span>{x.via ?? ""}</span>
                <span>{Math.round(x.nm).toLocaleString("en-GB")} nm</span>
                <span>{x.eta ?? ""}</span>
              </li>
            ))}
            {!ahead && <li className="is-none">{f.source === "simbrief" || p.plan ? "Route ahead after take-off" : "No route: a SimBrief OFP or the FMS plan gives one"}</li>}
          </ol>
          <div className="gv-tiles">
            <Tile k="Level" v={facts.alt} />
            <Tile k="Speed" v={facts.gs} unit="kt" />
            <Tile k="Heading" v={hdg != null && air ? `${String(Math.round(hdg) % 360 || 360).padStart(3, "0")}°` : null} />
            <Tile k="Fuel at dest · est" v={efob != null ? efob.toLocaleString("en-GB") : null} unit="kg" />
          </div>
          <Status facts={facts} />
        </div>
      </div>
    );
  }

  if (view === "map" || view === "mapwin") {
    return (
      <div className={`gv gv-map${view === "mapwin" ? " is-win" : ""}`} style={style} {...at} role="region" aria-label={label}>
        <div className="gv-map-pic">
          <GateMap f={f} facts={facts} W={1100} H={1080} label={mapLabel} trail={p.trail} plan={p.plan} near={near} final={final} />
        </div>
        <div className="gv-rail">
          <div className="gv-rail-top">
            <Brand f={f} />
            {clock}
          </div>
          {ident(f)}
          {sameCity && <div className="gv-dest-city">{cityName(f.to)}</div>}
          <div className="gv-dest" style={{ "--fit": Math.min(1, 10 / dest.length) } as CSSProperties}>
            {dest}
          </div>
          {view === "map" && <div className="gv-sub">from {sameCity ? f.from.name.replace(/ Airport$/, "") : (cityName(f.from) ?? f.from.name)}{f.typeName ? ` · ${f.typeName}` : ""}</div>}
          {/* 1.17.3: the progress line in the rail's free middle (it was empty) */}
          {view === "map" && (
            <div className="gv-map-prog">
              <Progress f={f} facts={facts} />
            </div>
          )}
          {view === "mapwin" && <div className="gv-window" aria-hidden="true" />}
          <div className="gv-tiles">
            <Tile k="Altitude" v={facts.alt} />
            <Tile k="Speed" v={facts.gs} unit="kt" />
            {view === "map" && <Tile k="To go" v={facts.toGo?.toLocaleString("en-GB") ?? null} unit="nm" />}
            {view === "map" && <Tile k={facts.etaSrc ? `Arrives · ${facts.etaSrc}` : "Arrives"} v={arrives} />}
          </div>
          <Status facts={facts} />
        </div>
      </div>
    );
  }

  if (view === "frame") {
    return (
      <div className="gv gv-frame" style={style} {...at} role="region" aria-label={label}>
        <div className="gv-window" aria-hidden="true" />
        <div className="gv-rail">
          <div className="gv-rail-top">
            <Brand f={f} />
            {lk.belt && <Belt live={p.live} />}
            {clock}
          </div>
          {ident(f)}
          {sameCity && <div className="gv-dest-city">{cityName(f.to)}</div>}
          <div className="gv-dest" style={{ "--fit": Math.min(1, 10 / dest.length) } as CSSProperties}>
            {dest}
          </div>
          <div className="gv-frame-map">
            <GateMap f={f} facts={facts} W={600} H={560} label={mapLabel} trail={p.trail} plan={p.plan} near={near} final={final} />
          </div>
          <div className="gv-tiles">
            <Tile k="Altitude" v={facts.alt} />
            <Tile k="Speed" v={facts.gs} unit="kt" />
          </div>
        </div>
        <div className="gv-under">
          <Status facts={facts} />
          <div className="gv-under-prog">
            <Progress f={f} facts={facts} />
            <div className="gv-under-times mono">
              <span>{p.live?.stamps.off != null ? `off ${localClock(p.live.stamps.off, f.from.tz)}` : f.source === "fms" ? "" : `std ${localClock(f.stdMs, f.from.tz)}`}</span>
              <span>{arrives ? `${p.live?.stamps.on != null ? "on" : "eta"} ${arrives}${facts.etaSrc ? ` · ${facts.etaSrc}` : ""}` : ""}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (v2 === "corner") {
    return (
      <div className="gv gv-over" style={style} {...at} role="region" aria-label={label}>
        <div className="gv-corner">
          <div className="gv-corner-top">
            <span className="mono">{f.flightNo}</span>
            <b>{dest}</b>
            {lk.belt && <Belt live={p.live} />}
            <small>{facts.status}</small>
          </div>
          <div className="gv-corner-map">
            <GateMap f={f} facts={facts} W={800} H={520} label={mapLabel} trail={p.trail} plan={p.plan} near={near} final={final} />
          </div>
          <div className="gv-corner-facts mono">
            <span>{facts.alt ?? "—"}</span>
            <span>{facts.gs != null ? `${facts.gs} kt` : "—"}</span>
            <span>{facts.minLeft != null ? <>{mins(facts.minLeft)}<span className="gv-xs-long"> to landing</span></> : (facts.line ?? "")}</span>
          </div>
        </div>
      </div>
    );
  }

  // 1.16: a cockpit change pops up beside the strip or the pill for 30 s (flaps, gear, lights, AP…)
  const pops = SHOWS_VS.includes(v2) && lk.notify !== "off" ? showEvents(p.events, p.live?.last?.t ?? p.now) : [];
  const toasts = pops.length ? (
    <ul className="gv-toasts" data-side={lk.notify} aria-label="Changes in the cockpit">
      {pops.map((e) => (
        <li key={`${e.key}${e.t}`} className={`gv-toast is-${e.tone}`}>
          <i aria-hidden="true" />
          {e.text}
        </li>
      ))}
    </ul>
  ) : null;

  // 1.16: the cockpit as a strip (OFP Tower, Fenix); nothing at all while it isn't sending
  if (v2 === "cockpit") {
    const a = aircraftStatus(p.probe ?? null);
    if (!a.any) return null;
    return (
      <div className="gv gv-over" style={style} {...at} role="region" aria-label={`${label}: the cockpit`}>
        <div className="gv-strip gv-cockpit">
          <div className="gv-strip-id">
            <b className="mono">{f.flightNo}</b>
            <small>Cockpit</small>
          </div>
          <Lamps a={a} />
          <Tile k="Flaps" v={flapsText(a)} />
          <Tile k="Gear" v={gearText(a)} />
          <Tile k="Speedbrake" v={sbText(a)} />
          <Tile k="Autobrake" v={a.autobrake == null ? null : a.autobrake === "off" ? "OFF" : a.autobrake} />
          <div className="gv-fmas">
            {fmaBoxes(a)}
          </div>
        </div>
      </div>
    );
  }

  if (v2 === "strip") {
    // 1.19.0, .td: the top of descent, when and where, in the climb and cruise. Its distance from the
    // flight computer (Fenix, 777; 1.20.1), else the board's estimate (3 nm per 1,000 ft); where: the route fix it comes after
    const tdNm = lk.td && sm && p.live && (p.live.phase === "climb" || p.live.phase === "cruise") ? (td?.nm ?? null) : null;
    const tdTile = (() => {
      if (tdNm == null || !sm || sm.gs < 100) return null;
      const when = zClock(sm.t + (tdNm / sm.gs) * 3_600_000);
      const fixes = (routeAhead(f, p.plan, sm, 60, act777)?.next ?? []).filter((x) => x.nm <= tdNm + 5);
      const at = fixes[fixes.length - 1];
      const where = at ? (Math.abs(tdNm - at.nm) <= 5 ? `at ${at.id}` : `after ${at.id}`) : null;
      return { k: where ? `T/D · ${where}` : "T/D", v: when };
    })();
    return (
      <div className="gv gv-over" style={style} {...at} role="region" aria-label={label}>
        <div className="gv-strip">
          <div className="gv-strip-id">
            <b className="mono">
              {f.flightNo}
              {lk.belt && <Belt live={p.live} />}
            </b>
            <small>{f.airline}</small>
          </div>
          <Progress f={f} facts={facts} showToGo={false} />
          <Tile k="Level" v={facts.alt} />
          <Tile k="Speed" v={facts.gs} unit="kt" />
          {tdTile ? <Tile k={tdTile.k} v={tdTile.v} /> : null}
          {lk.vs && facts.vs && !(tdTile && facts.vs.dir === "level") && <Tile k="V/S" v={facts.vs.text} unit={facts.vs.dir !== "level" ? "fpm" : undefined} />}
          <div className={`gv-strip-st gs-${facts.tone}`} aria-live="polite">
            <small>{facts.minLeft != null ? `${facts.status} · landing in` : facts.status}</small>
            <b className="mono">{facts.minLeft != null ? mins(facts.minLeft) : (facts.line ?? facts.status)}</b>
          </div>
        </div>
        {toasts}
      </div>
    );
  }

  // card and pill (G5)
  const togo = facts.minLeft != null ? `${mins(facts.minLeft)} to go` : facts.line;
  // 1.13.3: climbing or descending, the level and the vertical speed ("FL120 ↑2,400")
  const vsBit = lk.vs && facts.vs && facts.vs.dir !== "level" && facts.alt ? ` · ${facts.alt} ${facts.vs.text.replace(" ", "")}` : "";
  if (v2 === "line") {
    // G5b: one row, the phase in its own colour
    return (
      <div className="gv gv-over" style={style} {...at} role="region" aria-label={label}>
        <div className="gv-pill gv-line mono" aria-live="polite">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <path d={PLANE} />
          </svg>
          <span>
            {f.flightNo} · {f.from.iata ?? f.from.icao} → {f.to.iata ?? f.to.icao}
            {togo ? ` · ${togo}` : ""}
            {vsBit}
          </span>
          {lk.belt && <Belt live={p.live} />}
          <b className={`gv-line-phase gs-${facts.tone}`}>{facts.status}</b>
        </div>
        {toasts}
      </div>
    );
  }
  return (
    <div className="gv gv-over" style={style} {...at} role="region" aria-label={label}>
      {v2 === "pill" && toasts}
      {v2 === "pill" ? (
        <div className="gv-pill mono" aria-live="polite">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <path d={PLANE} />
          </svg>
          <span>
            {f.flightNo} · {f.from.iata ?? f.from.icao} → {f.to.iata ?? f.to.icao}
            {togo ? ` · ${togo}` : ` · ${facts.status}`}
            {vsBit}
          </span>
          {lk.belt && <Belt live={p.live} />}
        </div>
      ) : (
        <div className="gv-card" aria-live="polite">
          <div className="gv-card-top">
            <span className="mono">{f.flightNo}</span>
            {lk.belt && <Belt live={p.live} />}
            <small>{facts.status}</small>
          </div>
          <b className="gv-card-dest">{dest}</b>
          <Progress f={f} facts={facts} showToGo={false} />
          <div className="gv-card-facts mono">
            <span>{facts.alt ?? "—"}</span>
            {/* 1.17.3: parked, "0 kt" says nothing and the landing's line needs the room */}
            {!(facts.gs === 0 && p.live?.stage === "arrived") && <span>{facts.gs != null ? `${facts.gs} kt` : "—"}</span>}
            <span>{facts.minLeft != null ? <>{mins(facts.minLeft)}<span className="gv-xs-long"> to go</span></> : (togo ?? "")}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- examples for the Stream panel: the flight on screen at each stage ---------- */

/**
 * An example of the aircraft at a stage of this flight, for the Stream panel's thumbnails and its
 * phase preview: at the gate, taxiing out, half-way at the cruise level, at the arrival gate.
 * Illustrative only (the panel labels it so); the stream itself follows the live feed.
 */
/* ---------- 1.13: the ending screen ---------- */

/** The default sign-off under the game window. */
export const BYE = "That's the stream for today. Thanks for watching, catch me next time!";

/**
 * The ending screen: a window for the game top left, the sign-off under it, and on the right the
 * flight's numbers and the route as flown. The numbers come from OFP Tower's summary, else what this
 * page saw, else the ending a page on this PC kept (an OBS source refreshed after the flight).
 */
function EndingView(p: ViewProps & { look?: Look }) {
  const f = p.flight;
  // 1.17.7: the board's side (connections, arrivals or both in turn) and style: Stream settings',
  // else the link's own ("view=ending.flip.flap")
  const endLook = useMemo(() => (p.state.endBoard ? (lookFrom(`ending.${p.state.endBoard}`) ?? undefined) : p.look), [p.state.endBoard, p.look]);
  const kept = useKeptEnding(f);
  const plan = p.plan ?? null;
  const rw = (role: "departure" | "arrival") => plan?.runways.find((r) => r.role === role && r.airport === (role === "departure" ? f.from.icao : f.to.icao))?.runway ?? null;
  const x = endStats(f, p.live, p.summary ?? null, kept, rw("departure") ?? f.runway, rw("arrival"));
  const trail = p.trail && p.trail.length > 1 ? p.trail : (kept?.trail ?? []);
  const bg = routeColor(f.brand);
  const ink = textOn(bg);
  const accent = f.brand?.colors.secondary && /^#[0-9a-f]{6}$/i.test(f.brand.colors.secondary) && f.brand.colors.secondary.toLowerCase() !== bg.toLowerCase() ? f.brand.colors.secondary : ink;
  const style = { "--gs-bg": bg, "--gs-ink": ink, "--gs-accent": accent } as CSSProperties;
  const facts = liveFacts(f, p.state, p.live, p.now, plan, p.mcdu ?? null, p.probe ?? null);
  const fromName = cityName(f.from) ?? f.from.name;
  const toName = cityName(f.to) ?? f.to.name;
  const t = (ms: number | null, tz: string | null) => (ms == null ? null : localClock(ms, tz));
  const kg = (n: number | null) => (n == null ? null : `${Math.round(n).toLocaleString("en-GB")}`);
  // the flight as the passengers had it: the weather they stepped out into, on time or not, the landing
  const feel = landingFeel(x.fpm, x.peakG, x.bounces);
  const wx = p.wx && (p.wx.temp != null || p.wx.text) ? p.wx : null;
  const onTime = x.late == null ? null : Math.abs(x.late) < 3 ? { word: "On time", line: "Right on schedule", tone: "go" } : x.late > 0 ? { word: `${x.late < 60 ? `${x.late} min` : dur(x.late)} late`, line: x.late > 15 ? "A delay the passengers noticed" : "A little behind the schedule", tone: x.late > 15 ? "stop" : "warn" } : { word: `${-x.late < 60 ? `${-x.late} min` : dur(-x.late)} early`, line: "Ahead of the schedule", tone: "go" };
  const label = `Ending screen: ${f.flightNo}, ${fromName} to ${toName}`;
  // 1.17.4: the C2 layout (sheet docs/design/ending): the game and the connections on the left; the map,
  // the flight as a ticket (the next stream its stub, when on) and the landing on the right
  const code = (a: GateFlight["from"]) => a.iata ?? a.icao;
  const top = x.maxAltFt != null ? (x.maxAltFt >= 18_000 ? `FL${String(Math.round(x.maxAltFt / 100)).padStart(3, "0")}` : `${Math.round(x.maxAltFt).toLocaleString("en-GB")} ft`) : null;
  const cells: { k: string; v: string | null; unit?: string; tone?: string }[] = [
    { k: "Block", v: x.block != null ? dur(x.block) : null },
    { k: "Air", v: x.air != null ? dur(x.air) : null },
    { k: "Top", v: top },
    { k: "Fastest", v: x.maxGsKt != null ? `${Math.round(x.maxGsKt)}` : null, unit: "kt" },
    { k: "Trip fuel", v: kg(x.tripKg), unit: "kg" },
    { k: "Cruise burn", v: kg(x.cruiseFfKgH), unit: "kg/h" },
    { k: "On blocks", v: t(x.in, f.to.tz) },
    { k: "Arrival", v: onTime ? onTime.word : null, tone: onTime?.tone },
  ];
  const nx = p.state.nextOn ? p.state : null;
  // the stub in a colour that contrasts with the airline's (SAS blue → yellow, easyJet orange → cyan)
  const hi = highlightFor(bg, f.brand?.colors.secondary);
  // the ticket's airline line in the airline's colour, unless too light on the cream (SunExpress yellow)
  const stubStyle = { "--tk-stub": hi, "--tk-stub-ink": textOn(hi) } as CSSProperties;
  const tkBrand = contrast(bg, "#f6f3ea") >= 4.5 ? bg : "#12193a";
  const tkStyle = { "--tk-brand": tkBrand, "--tk-brand-ink": textOn(tkBrand) } as CSSProperties;
  const fmt = (o: Intl.DateTimeFormatOptions) => (nx?.nextAt != null ? new Intl.DateTimeFormat("en-GB", o).format(nx.nextAt) : null);
  const nextDay = fmt({ weekday: "short", day: "numeric" })?.toUpperCase() ?? null;
  const nextTime = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" });
  const nm = x.distanceNm != null ? Math.round(x.distanceNm).toLocaleString("en-GB") : null;
  return (
    <div className="gv gv-end2" style={style} data-size="m" data-pos="tl" role="region" aria-label={label}>
      <div className="gv-window" aria-hidden="true" />
      <EndConnections f={f} live={p.live} now={p.now} arrives={facts.arrives} towerTraffic={p.towerTraffic} stands={p.stands} preview={p.preview} look={endLook} />
      <div className="gv-end2-side">
        <div className="gv-end2-map">
          <GateMap f={f} facts={facts} W={1150} H={502} label={`Map: the route flown, ${code(f.from)} to ${code(f.to)}`} trail={trail} plan={plan} />
          <span className="gv-end2-tag">
            {code(f.from)} → {code(f.to)}
            {nm ? ` · ${nm} nm flown` : ""}
          </span>
        </div>
        <div className={`gv-ticket${nx ? " has-stub" : ""}`} style={tkStyle}>
          <div className="gv-tk-main">
            <div className="gv-tk-top">
              <span>
                {f.airline} · {f.flightNo}
              </span>
              <em>{x.in != null ? "Complete" : x.on != null ? "Landed" : "Flight"}</em>
            </div>
            <div className="gv-tk-route">
              <div>
                <b>{code(f.from)}</b>
                <span>
                  {fromName}
                  {x.off != null ? ` · off ${t(x.off, f.from.tz)}` : ""}
                </span>
              </div>
              <i aria-hidden="true" />
              <div>
                <b>{code(f.to)}</b>
                <span>
                  {toName}
                  {x.on != null ? ` · on ${t(x.on, f.to.tz)}` : ""}
                </span>
              </div>
            </div>
            <dl className="gv-tk-grid">
              {cells.map((c) => (
                <div key={c.k}>
                  <dt>{c.k}</dt>
                  <dd className={`mono${c.tone ? ` is-${c.tone}` : ""}`}>
                    {c.v ?? "—"}
                    {c.v != null && c.unit && <i> {c.unit}</i>}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          {nx && (
            <div className="gv-tk-stub" style={stubStyle}>
              <small>Next stream</small>
              {nextDay && <b className="gv-tk-day">{nextDay}</b>}
              {nextTime && <b>{nextTime}</b>}
              {(nx.nextAirline || nx.nextRoute) && <small>Flying</small>}
              {nx.nextAirline && <b>{nx.nextAirline}</b>}
              {nx.nextRoute && <b>{nx.nextRoute}</b>}
              {nx.nextTitle && <span>{nx.nextTitle}</span>}
            </div>
          )}
        </div>
        <div className="gv-end2-landing">
          <span className="gv-end2-lab">
            The landing{x.arrRunway ? ` · runway ${x.arrRunway}` : ""}
            {feel && <em className={`is-${feel.tone}`}>{feel.word}</em>}
          </span>
          <div>
            <b className="mono">{x.fpm != null ? Math.round(x.fpm) : "—"}</b>
            <small>fpm</small>
          </div>
          <div>
            <b className="mono">{x.peakG != null ? x.peakG.toFixed(2) : "—"}</b>
            <small>G{afterContact(x.bounces, x.skips)}</small>
          </div>
          <div>
            <b className="mono">{x.arrRunway ?? "—"}</b>
            <small>{x.depRunway ? `runway, ${x.depRunway} out` : "runway"}</small>
          </div>
          <div>
            <b className="mono gv-end2-wx">
              {wx && <WxPicto code={wx.code} night={wx.night} />}
              {wx?.temp != null ? `${Math.round(wx.temp)}°C` : "—"}
            </b>
            <small>{wx?.text ?? `weather in ${toName}`}</small>
          </div>
          <div className="gv-end-bye">
            <b>Flight complete</b>
            <span>{p.state.bye || BYE}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function sampleLive(f: GateFlight, stage: ViewStage, now: number): FlightState {
  const air = stage === "climb" || stage === "cruise" || stage === "approaching";
  // approaching: about 20 nm out on the way in (half-way on a hop shorter than 40 nm)
  const total = distNm(f.from, f.to);
  const k = stage === "cruise" ? 0.5 : stage === "climb" ? 0.15 : stage === "approaching" ? Math.max(0.5, 1 - 20 / Math.max(1, total)) : 0;
  const at = air ? { lat: f.from.lat + (f.to.lat - f.from.lat) * k, lon: f.from.lon + (f.to.lon - f.from.lon) * k } : stage === "arrived" ? f.to : f.from;
  const cruise = f.cruiseFt ?? 36_000;
  const brg = (Math.atan2(f.to.lon - f.from.lon, f.to.lat - f.from.lat) * 180) / Math.PI;
  const base = startState();
  const t = now;
  const block = (f.block ?? 90) * MIN;
  const alt = stage === "cruise" ? cruise : stage === "climb" ? Math.round(cruise / 2000) * 1000 : stage === "approaching" ? (f.to.elevFt ?? 0) + 4000 : ((stage === "arrived" ? f.to.elevFt : f.from.elevFt) ?? 0);
  const last: FeedSample = {
    t,
    lat: at.lat,
    lon: at.lon,
    alt,
    pressAlt: null,
    indAlt: null,
    gs: stage === "cruise" ? 450 : stage === "climb" ? 330 : stage === "approaching" ? 190 : stage === "taxi" ? 15 : 0,
    hdg: (brg + 360) % 360,
    vs: stage === "approaching" ? -800 : stage === "climb" ? 2200 : 0,
    onGround: !air,
    parkBrake: stage === "ready" || stage === "arrived",
    engines: stage === "ready" ? [false, false] : [stage !== "arrived", stage !== "arrived"],
    beacon: stage !== "arrived",
    doors: [0, 0, 0, 0],
    seatbelts: stage !== "arrived" && stage !== "cruise",
    noSmoking: "auto",
    landingRate: null,
    tdSim: null,
    hdgMag: (brg + 360) % 360,
    wind: air ? [(brg + 360 + 32) % 360, stage === "approaching" ? 12 : 38] : null,
    fobKg: stage === "cruise" || stage === "climb" ? 5200 : stage === "approaching" ? 3100 : null,
    ffKgH: stage === "cruise" ? 2100 : stage === "climb" ? 3300 : stage === "approaching" ? 900 : null,
  };
  const phase: FlightPhase = stage === "ready" ? "doorsClosed" : stage === "taxi" ? "taxi" : stage === "cruise" ? "cruise" : stage === "climb" ? "climb" : stage === "approaching" ? "approach" : "gate";
  const out = stage === "ready" ? null : t - (stage === "taxi" ? 5 * MIN : stage === "cruise" ? block / 2 : stage === "climb" ? 25 * MIN : stage === "approaching" ? block - 12 * MIN : block);
  return {
    ...base,
    phase,
    stage: air ? "flying" : stage === "ready" || stage === "taxi" || stage === "arrived" ? stage : "flying",
    last,
    cruised: stage === "cruise" || stage === "approaching",
    vsAvg: air ? last.vs : null,
    vsAt: air ? t : null,
    // in the cruise the strip has been level a while: no V/S tile
    levelSince: stage === "cruise" ? t - 5 * MIN : null,
    airborne: stage !== "ready" && stage !== "taxi",
    stamps: {
      out,
      off: air || stage === "arrived" ? (out ?? t) + 15 * MIN : null,
      on: stage === "arrived" ? t - 8 * MIN : null,
      in: stage === "arrived" ? t - 2 * MIN : null,
      landingRate: stage === "arrived" ? -180 : null,
      tdSim: null,
    },
  };
}

/**
 * A small 16:9 example of one view over a sample sky (the see-through parts show it). Drawn at
 * 960 px and scaled down as a picture, so it looks exactly like the screen (browsers won't shrink
 * text below a minimum size, which would break the layout at thumbnail width). A flip card shows
 * its front unless `back` names a side (null: it turns with the clock, as on the stream).
 */
export function MiniScreen({ view, back = -1, ...p }: Omit<ViewProps, "state"> & { state: GateState; view: string | Layers; back?: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.15);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setK(e.contentRect.width / 960));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="sp-mini" aria-hidden="true">
      <div className="gs-frame sp-mini-in" style={{ transform: `scale(${k})` }}>
        <GateViewScreen {...p} preview back={back} state={{ ...p.state, view: typeof view === "string" ? view : layersTo(view) }} />
      </div>
    </div>
  );
}
