/**
 * 1.22.9: two HUD sources for OBS, each drawn over the sim on its own page:
 * - the waypoint tower (the owner's sketch 1, view=tower): top left under the HUD's bar, the flight
 *   and the distance to go, the next ten fixes (the first by distance, the rest by minutes from now)
 *   with the top of descent inverted in its place, and the destination's runway and landing time;
 * - Airbus colours (sketch 7, view=ecam): top right under the bar, a black box in B612 Mono, the
 *   cockpit's colours by meaning: white labels, green values, cyan selected values and units,
 *   magenta constraints, amber only for attention (fuel below the plan).
 * Real data only: a row without its data isn't drawn; with nothing to show, nothing is.
 */
"use client";

import type { ViewProps, AheadFix } from "./GateViews";
import type { TopOfDescent } from "@/lib/feed/deck";
import { plannedFobAt } from "@/lib/board/gate";

const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16).replace(":", "");
const nmTxt = (x: number) => `${Math.round(x).toLocaleString("en-GB")}`;

type PanelProps = ViewProps & { toGo: number | null; arrives: number | null; ahead: AheadFix[]; td: TopOfDescent | null };

function flying(p: ViewProps) {
  const live = p.live, s = live?.last;
  return !!live && !!s && live.stage === "flying" && s.onGround !== true && live.stamps.on == null;
}
const arrRwy = (p: ViewProps) => {
  const r = p.plan?.runways.find((x) => x.role === "arrival")?.runway ?? null;
  return r ? r.replace(/^RW/, "") : null;
};

/* ---------- sketch 1: the waypoint tower ---------- */
export function WaypointTower(p: PanelProps) {
  if (!flying(p)) return <div className="gv gv-over hudp" aria-hidden="true" />;
  const f = p.flight, t = p.live!.last!.t;
  type Row = { k: string; mark: string; id: string; val: string; td?: boolean };
  const rows: Row[] = [];
  const td = p.td?.fms && !["descent", "approach"].includes(p.live!.phase) ? p.td : null;
  let tdDone = !td;
  for (const x of p.ahead) {
    if (rows.length >= 10) break;
    if (!tdDone && td!.nm <= x.nm) {
      rows.push({ k: "td", mark: "▼", id: "T/D", val: zClock(t + td!.min * 60_000), td: true });
      tdDone = true;
      if (rows.length >= 10) break;
    }
    const first = rows.filter((r) => !r.td).length === 0;
    const val = first ? `${nmTxt(x.nm)} nm` : x.at != null ? `+${Math.max(0, Math.round((x.at - t) / 60_000))} min` : `${nmTxt(x.nm)} nm`;
    rows.push({ k: `${x.id}|${rows.length}`, mark: String(rows.length + 1), id: x.id, val });
  }
  if (!tdDone && rows.length < 10) rows.push({ k: "td", mark: "▼", id: "T/D", val: zClock(t + td!.min * 60_000), td: true });
  const rwy = arrRwy(p);
  return (
    <div className="gv gv-over hudp" role="region" aria-label={`Waypoints ahead: ${f.flightNo}`}>
      <div className="wpt">
        <div className="wpt-head">
          <span>{f.callsign ?? f.flightNo}</span>
          {p.toGo != null && <span className="wpt-dim">{nmTxt(p.toGo)} nm to go</span>}
        </div>
        {rows.map((r, i) => (
          <div key={r.k} className={`wpt-row${r.td ? " is-td" : ""}${i === 0 ? " is-next" : ""}`}>
            <span>{r.mark}</span>
            <span>{r.id}</span>
            <span>{r.val}</span>
          </div>
        ))}
        <div className="wpt-row wpt-dest">
          <span>⚑</span>
          <span>
            {f.to.icao}
            {rwy ? ` ${rwy}` : ""}
          </span>
          <span>{p.arrives != null ? zClock(p.arrives) : ""}</span>
        </div>
      </div>
    </div>
  );
}

/* ---------- sketch 7: Airbus colours ---------- */
type Tone = "w" | "g" | "c" | "m" | "a" | null;
export function AirbusBox(p: PanelProps) {
  if (!flying(p)) return <div className="gv gv-over hudp" aria-hidden="true" />;
  const f = p.flight, s = p.live!.last!, t = s.t;
  const rows: { k: string; cells: [string, Tone][] }[] = [];
  const nx = p.ahead[0];
  if (nx) rows.push({ k: "NEXT", cells: [[`${nx.id} ${Math.round(nx.nm)}NM`, "g"], [nx.at != null ? hhmm(nx.at) : "", "g"]] });
  // the next fix's constraint, in the cockpit's magenta
  if (nx?.alt) rows.push({ k: "CSTR", cells: [[nx.alt.replace(/\s+/g, ""), "m"], [nx.id, "g"]] });
  const td = p.td?.fms && !["descent", "approach"].includes(p.live!.phase) ? p.td : null;
  if (td) rows.push({ k: "T/D", cells: [[`${Math.round(td.nm)}NM`, "g"], [hhmm(t + td.min * 60_000), "g"]] });
  const rwy = arrRwy(p);
  rows.push({ k: "DEST", cells: [[`${f.to.icao}${rwy ? ` ${rwy}` : ""}`, "g"], [p.arrives != null ? hhmm(p.arrives) : "", "g"]] });
  const crz = p.plan?.cruiseFt ?? f.cruiseFt ?? null;
  if (crz || s.mach) rows.push({ k: "CRZ", cells: [[crz ? `FL${String(Math.round(crz / 100)).padStart(3, "0")}` : "", "c"], [s.mach ? `M.${String(Math.round(s.mach * 100)).padStart(2, "0")}` : "", "g"]] });
  if (s.fobKg != null) {
    const plan = p.toGo != null ? plannedFobAt(f, p.toGo) : null;
    const low = plan != null && s.fobKg < plan - 100;
    rows.push({ k: "FOB", cells: [[`${Math.round(s.fobKg / 10) * 10}`, low ? "a" : "g"], ["KG", "c"]] });
  }
  if (s.ffKgH != null && s.ffKgH > 0) rows.push({ k: "FF", cells: [[`${Math.round(s.ffKgH / 10) * 10}`, "g"], ["KG/H", "c"]] });
  if (s.wind) rows.push({ k: "WIND", cells: [[`${String(Math.round(s.wind[0]) % 360 || 360).padStart(3, "0")}/${Math.round(s.wind[1])}`, "g"], ["", null]] });
  return (
    <div className="gv gv-over hudp" role="region" aria-label={`Flight data, Airbus colours: ${f.flightNo}`}>
      <div className="abx">
        {rows.map((r) => (
          <div key={r.k} className="abx-row">
            <span className="abx-w">{r.k}</span>
            {r.cells.map(([v, tone], i) => (
              <span key={i} className={tone ? `abx-${tone}` : undefined}>
                {v}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
