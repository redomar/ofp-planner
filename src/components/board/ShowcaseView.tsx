/**
 * 1.22.10: Showcase (the owner's sketch 13): three cards across the top, FUEL, ARRIVAL and FLIGHT.
 * Each turns to its next face every 8 s (page dots under it), the faces chosen by the phase; an
 * event (the top of descent, the gear down, the touchdown) jumps to the front of its card for 30 s.
 * Under the HUD's bar by default (top 52p); `top` puts it at the top of the frame instead.
 * Real data only: a face without its data is left out, a card without faces isn't drawn.
 */
"use client";

import type { ViewProps } from "./GateViews";
import type { Look } from "@/lib/board/looks";
import type { TopOfDescent } from "@/lib/feed/deck";
import { aircraftStatus } from "@/lib/feed/deck";
import { plannedFobAt } from "@/lib/board/gate";
import { snapStand } from "@/lib/feed/traffic";
import { useNetworkTraffic } from "@/lib/feed/useTraffic";

const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const kg = (x: number) => `${(Math.round(x / 10) * 10).toLocaleString("en-GB")} kg`;
const hm = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")} min`;
export const FACE_MS = 8_000;
const EVENT_MS = 30_000;

/** When the gear first came down in the air, per flight (this page). */
const gearAt = new Map<string, number>();

/** VATSIM pilots filed to an airport. */
function inbound(data: unknown, icao: string): number {
  const ps = data && typeof data === "object" && Array.isArray((data as { pilots?: unknown }).pilots) ? (data as { pilots: { flight_plan?: { arrival?: unknown } | null }[] }).pilots : [];
  return ps.filter((p) => p?.flight_plan?.arrival === icao).length;
}

type Card = { label: string; faces: string[]; event: string | null };

export function ShowcaseView(p: ViewProps & { look: Look; toGo: number | null; arrives: number | null; td: TopOfDescent | null }) {
  const f = p.flight, live = p.live, s = live?.last ?? null, st = live?.stamps;
  const net = useNetworkTraffic(true);
  const t = s?.t ?? p.now;
  const air = !!live && !!s && live.stage === "flying" && s.onGround !== true && st?.on == null;
  const landed = st?.on != null;
  const phase = live?.phase ?? null;
  const late = phase === "descent" || phase === "approach" || landed;
  const key = `${f.flightNo}|${f.from.icao}|${f.to.icao}|${st?.off ?? ""}`;
  const recent = (x: number | null | undefined) => x != null && t - x >= 0 && t - x < EVENT_MS;
  const rwyOf = (role: "departure" | "arrival") => p.plan?.runways.find((r) => r.role === role)?.runway?.replace(/^RW/, "") ?? null;
  const arr = rwyOf("arrival");
  const dep = rwyOf("departure") ?? f.runway?.replace(/^RW/, "") ?? null;

  // FUEL
  const fuel: string[] = [];
  if (s?.fobKg != null) {
    fuel.push(`${kg(s.fobKg)} on board`);
    const steady = air && phase != null && !["takeoff", "climb"].includes(phase);
    if (steady && s.ffKgH && s.ffKgH > 100) fuel.push(`${hm((s.fobKg / s.ffKgH) * 60)} endurance`);
    if (live?.fobOff != null && st?.off != null && live.fobOff > s.fobKg) fuel.push(`${kg(live.fobOff - s.fobKg)} burned`);
    const plan = air && p.toGo != null ? plannedFobAt(f, p.toGo) : null;
    if (plan != null) {
      const d = s.fobKg - plan;
      fuel.push(Math.abs(d) < 50 ? "on the SimBrief plan" : `${d > 0 ? "+" : "−"}${kg(Math.abs(d))} vs SimBrief plan`);
    }
  }

  // ARRIVAL
  const arrival: string[] = [];
  const rwyEta = [arr ? `${f.to.icao} ${arr}` : f.to.icao, landed && st?.on != null ? zClock(st.on) : p.arrives != null ? zClock(p.arrives) : null].filter(Boolean).join(" · ");
  arrival.push(rwyEta);
  if (p.wx && (p.wx.temp != null || p.wx.text)) arrival.push([p.wx.temp != null ? `${Math.round(p.wx.temp)}°C` : null, p.wx.text].filter(Boolean).join(" · "));
  const stand = landed && s && p.stands?.airport === f.to.icao ? snapStand(s, p.stands.stands) : null;
  if (stand) arrival.push(`Stand ${stand}`);
  const n = inbound(net.vatsim, f.to.icao);
  if (n > 0) arrival.push(`${n} inbound on VATSIM`);

  // FLIGHT
  const flight: string[] = [`${f.callsign ?? f.flightNo} · ${f.from.icao} → ${f.to.icao}`];
  const crz = p.plan?.cruiseFt ?? f.cruiseFt ?? null;
  const ac = [f.types[0] ?? null, f.reg, crz ? `FL${String(Math.round(crz / 100)).padStart(3, "0")}` : null].filter(Boolean).join(" · ");
  if (ac) flight.push(ac);
  if (st?.off != null) flight.push(`Airborne ${zClock(st.off)}${dep ? `, RWY ${dep}` : ""}`);

  // events: to the front of their card
  const gear = aircraftStatus(p.probe ?? null).gear;
  if (air && gear === "down" && !gearAt.has(key)) gearAt.set(key, t);
  if (gear === "up") gearAt.delete(key);
  const tdEvent = recent(live?.entered.descent) && live?.entered.cruise != null ? `Top of descent ${zClock(live!.entered.descent!)}` : null;
  const gearEvent = air && recent(gearAt.get(key)) ? `Gear down${p.toGo != null ? ` · ${Math.round(p.toGo)} nm to go` : ""}` : null;
  const tdown =
    landed && recent(st!.on) ? [st!.landingRate != null ? `${Math.round(st!.landingRate)} fpm` : null, st!.peakG != null ? `${st!.peakG.toFixed(2)} g` : null].filter(Boolean).join(", ") || null : null;

  const cards: Card[] = [
    { label: "FUEL", faces: fuel, event: null },
    // on the way down the arrival leads (its order), else the flight's card
    { label: "ARRIVAL", faces: arrival, event: tdown ? `Touchdown ${tdown}` : gearEvent },
    { label: "FLIGHT", faces: flight, event: tdEvent },
  ];
  // before the descent the route's facts come first; from it, the arrival's (the cards stay in place)
  const shown = cards.filter((c) => c.faces.length || c.event);
  if (!shown.length || (!live && !p.preview)) return <div className="gv gv-over hudp" aria-hidden="true" />;
  const tick = Math.floor(p.now / FACE_MS);
  return (
    <div className={`gv gv-over hudp show${p.look.top ? " is-top" : ""}${late ? " is-late" : ""}`} role="region" aria-label={`Showcase: ${f.flightNo}`}>
      <div className="show-row">
        {shown.map((c, ci) => {
          const i = c.event ? -1 : (tick + ci) % c.faces.length;
          const text = c.event ?? c.faces[i];
          return (
            <div className="show-panel" key={c.label}>
              <div className="show-stack">
                <i className="show-back b2" aria-hidden="true" />
                <i className="show-back b1" aria-hidden="true" />
                <div className="show-card" key={text}>
                  <span className="show-label">{c.label}</span>
                  <span className="show-value">{text}</span>
                </div>
              </div>
              {c.faces.length > 1 && (
                <div className="show-dots" aria-hidden="true">
                  {c.faces.map((_, k) => (
                    <i key={k} className={k === i ? "is-on" : undefined} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
