/**
 * 1.22.17: one flight as the stream designs' words and numbers (lib/stream). Everything comes from
 * the flight, OFP Tower or the page's own readings; what isn't known is left out.
 */
import { aircraft } from "@/lib/aircraft";
import { type McduPage, type ProbeValues } from "@/lib/feed/deck";
import { distNm, type FlightPlan, type FlightState, type FlightSummary, type Radio } from "@/lib/feed/core";
import { MIN, phaseAt, phases, type PhaseKey } from "@/lib/board/board";
import { goTarget } from "@/lib/board/countdown";
import { endStats, finished, landingFeel, type EndingRecord } from "@/lib/board/ending";
import type { GateFlight, GateState } from "@/lib/board/gate";
import { cityName } from "@/lib/data/flight";
import type { StreamScene } from "@/lib/stream/designs";
import { greatCircle, type AirKey, type BoardLine, type Field, type LatLon, type RadioNow, type StreamFacts } from "@/lib/stream/parts";
import { countText, localClock, screenNow, shortName, type GateWx } from "./GateScreen";
import { altText, liveFacts, planOf } from "./GateViews";

const AIR: Record<string, AirKey> = { BAW: "ba", CFE: "ba", EFW: "ba", SHT: "ba", EZY: "u2", EJU: "u2", EZS: "u2", DLH: "lh", CLH: "lh", SAS: "sk", SZS: "sk", SVA: "sv", SWR: "lx", FIN: "ay", RJA: "rj", WZZ: "wz", WMT: "wz", WUK: "wz", TRA: "hv", TVF: "hv" };
/** The flight number with the code of the airline that flies it (Wizz Air Malta W4, Wizz Air UK W9, Transavia France TO): the data has the group's. A code typed on the board stays. */
const OWN_CODE: Record<string, [string, string]> = { WMT: ["W6", "W4"], WUK: ["W6", "W9"], TVF: ["HV", "TO"] };
export function flightCode(no: string, callsign: string | null | undefined, typed: string) {
  const own = OWN_CODE[callsign?.slice(0, 3) ?? ""];
  return own && !typed && no.startsWith(`${own[0]} `) ? own[1] + no.slice(2) : no;
}
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
const n = (v: number) => Math.round(v).toLocaleString("en-GB");
const level = (ft: number) => (ft >= 10_000 ? `FL${String(Math.round(ft / 100)).padStart(3, "0")}` : `${n(ft)} ft`);
const some = (k: string, v: string | null | undefined, u?: string): Field[] => (v ? [[k, v, u]] : []);
const STEPS: [PhaseKey, string][] = [["gate", "Gate open"], ["boarding", "Boarding"], ["final", "Final call"], ["closed", "Gate closed"], ["pushback", "Pushback"]];

export interface FactsInput {
  flight: GateFlight;
  state: GateState;
  now: number;
  wx: GateWx | null;
  live: FlightState | null;
  plan: FlightPlan | null;
  summary: FlightSummary | null;
  probe: ProbeValues | null;
  mcdu: McduPage[] | null;
  kept: EndingRecord | null;
  radio?: RadioNow | null;
  lists?: { connections: BoardLine[]; arrivals: BoardLine[] };
}

/** The line to draw: the OFP's route (it keeps the fixes behind the aircraft), else the FMS's. */
function wayOf(f: GateFlight, plan: FlightPlan | null): LatLon[] {
  const legs: LatLon[] = f.route?.length ? f.route.map((r) => [r.lat, r.lon]) : (planOf(f, plan)?.legs ?? []).filter((l) => !l.missed && !l.pseudo).map((l) => [l.lat, l.lon]);
  const from: LatLon = [f.from.lat, f.from.lon],
    to: LatLon = [f.to.lat, f.to.lon];
  const pts = [from, ...legs.filter(([a, o]) => Math.abs(a) > 1e-3 || Math.abs(o) > 1e-3), to];
  // a long leg follows the globe, as it is flown
  return pts.flatMap((p, i) => {
    if (!i) return [p];
    const nm = distNm({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: p[0], lon: p[1] });
    return nm > 250 ? greatCircle(pts[i - 1], p, Math.ceil(nm / 100)).slice(1) : [p];
  });
}

/** The radio being talked on: the one selected to transmit, else the first there is (it is named, COM 1). The other only while it is listened to. */
export function radioNow(r: Radio | null | undefined): RadioNow | null {
  const k = r?.com1?.tx ? "com1" : r?.com2?.tx ? "com2" : r?.com1 ? "com1" : "com2";
  const c = r?.[k];
  if (!r || !c) return null;
  const o = r[k === "com1" ? "com2" : "com1"],
    name = { com1: "COM 1", com2: "COM 2" };
  return { com: name[k], freq: c.freq, station: c.station, tx: r.ptt, rx: r.rx, also: o?.rx && o.freq !== c.freq ? { com: name[k === "com1" ? "com2" : "com1"], freq: o.freq } : null };
}

export function streamFacts(scene: StreamScene, i: FactsInput): StreamFacts {
  const { flight: f, state: g, live, plan, now } = i;
  const s = live?.last ?? null;
  const over = s ? null : finished(f, i.summary, i.kept);
  const lf = liveFacts(f, g, live, now, plan, i.mcdu, i.probe, over);
  const rw = (role: "departure" | "arrival") => plan?.runways.find((r) => r.role === role && r.airport === (role === "departure" ? f.from.icao : f.to.icao))?.runway ?? null;
  const depRw = rw("departure") ?? f.runway;
  const x = endStats(f, live, i.summary, i.kept, depRw, rw("arrival"));
  // the Ending tells of a landing this PC kept; the other scenes only of the one they follow
  const landed = scene === "ending" ? x.on != null : s ? live!.stamps.on != null : over != null;
  const air = !!s && live!.stage === "flying" && live!.stamps.on == null && live!.phase !== "landed" && live!.phase !== "taxiIn";
  const from = cityName(f.from) ?? shortName(f.from.name, null),
    to = cityName(f.to) ?? shortName(f.to.name, null);
  const strip = (r: string | null) => r?.replace(/^RWY?\s*/i, "") || null;

  // the departure: the schedule's steps on the screen's clock
  const t = screenNow(now, f, g);
  const timed = f.source !== "fms";
  const etd = f.stdMs + g.delay * MIN;
  const ps = phases(f.types, f.taxiOut);
  const at = (k: PhaseKey) => etd + ps.find((p) => p.key === k)!.at * MIN;
  const byClock = g.pin ? ps.find((p) => p.key === g.pin)! : phaseAt(ps, (etd - t) / MIN);
  const left = !!live && live.stage !== "ready";
  let step = -1;
  STEPS.forEach(([k], j) => {
    if (byClock.at >= ps.find((p) => p.key === k)!.at) step = j;
  });
  if (left || landed) step = 4;
  else if (live) step = Math.min(3, step);
  const stepPart = step < 0 || step > 3 || g.pin ? 0 : Math.max(0, Math.min(1, (t - at(STEPS[step][0])) / (at(STEPS[step + 1][0]) - at(STEPS[step][0]))));
  const status = g.cancelled ? "Cancelled" : s || over || !timed ? lf.status : t > etd ? "Departed" : g.delay >= 5 && byClock.key === "scheduled" ? "Delayed" : byClock.label;

  // the stream's start, as the Countdown look has it
  const go = goTarget(g.go, g.goFrom, timed ? (g.stdAt ?? f.stdMs) + g.delay * MIN : null, now);
  const wait = go == null ? null : go - now;

  const nm = f.nm ?? distNm(f.from, f.to);
  const cruiseFt = plan?.cruiseFt ?? f.cruiseFt;
  const done = landed ? 1 : air ? Math.round(lf.flown * 1000) / 1000 : 0;
  let climb = Math.min(0.4, Math.max(0.03, (((cruiseFt ?? 36_000) / 1000) * 3) / nm)),
    descent = 1 - climb;
  if (live?.phase === "cruise" && done > 0) {
    climb = Math.min(climb, done);
    descent = Math.max(descent, done);
  }

  const low = air && (live!.phase === "approach" || (live!.phase === "descent" && (s!.indAlt ?? s!.alt) < 10_000));
  const height = air ? (low ? `${n(Math.max(0, Math.round(((s!.indAlt ?? s!.alt) - (f.to.elevFt ?? 0)) / 50) * 50))}` : altText(s!)) : null;
  const lvl: Field[] = height == null ? [] : low ? [["Height", height, "ft"]] : / ft$/.test(height) ? [["Altitude", height.replace(/ ft$/, ""), "ft"]] : [["Level", height]];
  const speed: Field[] = s && (air || s.gs >= 1) ? [["Speed", String(Math.round(s.gs)), "kt"]] : [];
  const arrRw = strip(x.arrRunway ?? rw("arrival"));
  // 1.24.3: what matters now. The wind as it meets the aircraft: from ahead, behind or a side, and its arrow
  const wind = ((): Field[] => {
    if (!s?.wind || s.hdg == null) return [];
    const kt = Math.round(s.wind[1]);
    if (kt < 1) return [["Wind", "Calm"]];
    const off = (((s.wind[0] - s.hdg) % 360) + 360) % 360;
    const from = off <= 45 || off >= 315 ? "Headwind" : off >= 135 && off <= 225 ? "Tailwind" : off < 180 ? "Wind from right" : "Wind from left";
    return [[from, String(kt), "kt", (Math.round((off + 180) / 5) * 5) % 360]];
  })();
  const vs = air && live!.vsAvg != null ? Math.round(live!.vsAvg / 100) * 100 : 0;
  const rate: Field[] = Math.abs(vs) >= 300 ? [[vs > 0 ? "Climbing" : "Descending", n(Math.abs(vs)), "fpm"]] : [];
  const togo: Field[] = some("To go", air && lf.toGo != null ? n(lf.toGo) : null, "nm");
  const phase = live?.phase ?? null;
  const parked = landed && (phase == null || phase === "gate");
  const gate = (landed ? (parked ? (g.gateIn ?? (scene === "ending" || !s ? i.kept?.gate : null)) : null) : left ? null : g.gate)?.replace(/^gate\s*/i, "") || null;
  const touch: Field[] = landed && x.fpm != null ? [["Touchdown", `−${Math.abs(Math.round(x.fpm))}`, "fpm"]] : [];
  const depRwy = some("Runway", strip(depRw)),
    arrRwy = some("Runway", arrRw);
  const flying: Field[] = low ? [...lvl, ...speed, ...wind, ...arrRwy] : phase === "takeoff" ? [...speed, ...lvl, ...wind, ...depRwy] : [...lvl, ...speed, ...(phase === "cruise" || !rate.length ? wind : rate), ...togo];
  const ground: Field[] = landed
    ? parked
      ? [...some("Gate", gate), ...arrRwy, ...touch]
      : [...speed, ...arrRwy, ...touch]
    : left
      ? [...(speed.length || live!.stamps.out == null ? speed : some("Off blocks", localClock(live!.stamps.out, f.from.tz))), ...depRwy, ...wind]
      : [...some("Gate", gate), ...(timed ? some("Departs", localClock(etd, f.from.tz)) : some("Status", status)), ...depRwy];
  const eta = landed ? (x.on ?? over?.on ?? null) : air && lf.minLeft != null ? lf.arrives : null;
  const info = f.types[0] ? aircraft(f.types[0]) : null;
  const feel = landed ? landingFeel(x.fpm, x.peakG, x.bounces) : null;
  const op = f.brand?.icao ?? /^[A-Z]{3}/.exec(f.callsign ?? "")?.[0] ?? "";

  return {
    air: AIR[op] ?? null,
    airline: f.airline,
    flight: flightCode(f.flightNo, f.callsign, g.ac),
    callsign: f.callsign,
    type: info?.model ? [info.maker, info.model].filter(Boolean).join(" ") : (f.typeName ?? f.types[0] ?? null),
    reg: g.reg || f.reg || null,
    from,
    to,
    a: f.from.iata ?? f.from.icao,
    b: f.to.iata ?? f.to.icao,
    p: [f.from.lat, f.from.lon],
    q: [f.to.lat, f.to.lon],
    pos: air ? [Math.round(s!.lat * 20) / 20, Math.round(s!.lon * 20) / 20] : null,
    route: wayOf(f, plan),
    dep: timed ? localClock(etd, f.from.tz) : null,
    arr: timed && f.block != null ? localClock(etd + f.block * MIN, f.to.tz) : null,
    eta: eta != null ? localClock(eta, f.to.tz) : null,
    landed,
    stand: landed && x.in != null ? localClock(x.in, f.to.tz) : null,
    utc: Math.floor(now / (5 * MIN)) * 5 * MIN,
    clock: localClock(t, f.from.tz),
    status,
    gate,
    offBlocks: landed && x.on != null ? `Touchdown ${localClock(x.on, f.to.tz)}` : air && eta != null ? `Landing ${localClock(eta, f.to.tz)}` : live?.stamps.out != null ? `Off blocks ${localClock(live.stamps.out, f.from.tz)}` : timed ? `Off blocks ${localClock(etd, f.from.tz)}` : null,
    count: wait == null ? ["Stream", "Starting soon"] : wait >= 1000 ? ["Stream starts in", countText(wait).padStart(5, "0")] : ["Stream", "Starting now"],
    steps: timed ? STEPS.map(([k, name]) => [name, localClock(at(k), f.from.tz)]) : [],
    step,
    stepPart,
    done,
    climb,
    descent,
    toGo: air ? lf.toGo : null,
    // left out until the site can say it (the owner's call)
    over: null,
    strip: air ? flying : ground,
    // the flight's status in four numbers: the plan at the gate, the flying in the air, the result after it
    pre: (air
      ? flying
      : landed
        ? [...ground, ...some("Block", x.block != null ? hm(x.block) : null), ...some("Fuel used", x.tripKg != null ? n(x.tripKg) : null, "kg")]
        : [...(left ? ground : some("Gate", gate)), ...some("Distance", n(nm), "nm"), ...some("Flight time", f.block != null ? hm(f.block) : null), ...(gate || left ? [] : some("Cruise", cruiseFt ? level(cruiseFt) : null)), ...some("On board", f.pax ? n(f.pax) : null)]
    ).slice(0, 4),
    brb: air ? [...flying.filter((v) => v[0] !== "To go" && !(low && v[0] === "Runway")), ...togo].slice(0, 4) : landed ? ground : [...ground, ...(timed && f.block != null ? some("Arrives", localClock(etd + f.block * MIN, f.to.tz)) : [])],
    sum: [...some("Block", x.block != null ? hm(x.block) : null), ...some("In the air", x.air != null ? hm(x.air) : null), ...some("Top level", x.maxAltFt != null ? level(x.maxAltFt) : null), ...some("Fuel used", x.tripKg != null ? n(x.tripKg) : null, "kg")],
    big: air ? altText(s!) : landed ? to : from,
    fpm: landed ? x.fpm : null,
    feel: feel?.word ?? null,
    g: landed && x.peakG != null ? x.peakG.toFixed(2) : null,
    bounces: landed ? x.bounces : null,
    runway: landed ? arrRw : null,
    early: landed && x.late != null ? -x.late : null,
    wx: i.wx && (i.wx.temp != null || i.wx.text) ? { temp: i.wx.temp != null ? `${Math.round(i.wx.temp)}°` : null, text: i.wx.text?.toLowerCase() ?? null } : null,
    ias: s ? (s.ias ?? s.gs) : null,
    speedIs: s?.ias != null ? "Speed, kt" : "Ground speed, kt",
    alt: s ? (s.indAlt ?? s.alt) : null,
    hdg: s ? (s.hdgMag ?? s.hdg) : null,
    connections: i.lists?.connections ?? [],
    arrivals: i.lists?.arrivals ?? [],
    radio: i.radio ?? null,
  };
}
