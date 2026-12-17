/**
 * 1.22.0: the HUD (spec: the owner's sketches 14D + 14G, mode styles 14H–14K). Drawn over the
 * sim: a top bar (NEXT · DIS · ETA · T/D … the transponder) and a ticker along the bottom (the
 * flight, a scrolling line of context, the lights and signs that are on, the time).
 *
 * Real data only: anything not known is left out, never guessed. The radio end (TX / RX, COM1 /
 * COM2) and the transponder's mode come with OFP Tower's radio data (a later release); until then
 * they aren't drawn.
 */
import type { CSSProperties, ReactNode } from "react";
import type { ViewProps } from "./GateViews";
import { aircraftStatus, type TopOfDescent } from "@/lib/feed/deck";
import { plannedFobAt } from "@/lib/board/gate";
import type { Look } from "@/lib/board/looks";
import { SegText, type SegKind } from "./Segments";

const MIN = 60_000;
const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const nm = (x: number) => `${Math.round(x).toLocaleString("en-GB")}`;

/** The ticker's context: what's known now, in a fixed order; never what the top bar says. */
function tickerItems(p: ViewProps, toGo: number | null): string[] {
  const s = p.live?.last ?? null, f = p.flight, out: string[] = [];
  const air = !!p.live && p.live.stage === "flying" && s != null && s.onGround !== true;
  if (s?.wind && air) out.push(`WIND ${String(Math.round(s.wind[0]) % 360 || 360).padStart(3, "0")}°/${Math.round(s.wind[1])} KT`);
  if (s?.fobKg != null) {
    const left = s.ffKgH && s.ffKgH > 100 && air ? (s.fobKg / s.ffKgH) * 60 : null;
    out.push(`FOB ${(s.fobKg / 1000).toFixed(1)} T${left != null ? ` · ${Math.floor(left / 60)} H ${String(Math.round(left % 60)).padStart(2, "0")} LEFT` : ""}`);
    const planned = air && toGo != null ? plannedFobAt(f, toGo) : null;
    if (planned != null) {
      const d = (s.fobKg - planned) / 1000;
      out.push(`FUEL ${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} T VS PLAN`);
    }
  }
  if (p.wx && (p.wx.temp != null || p.wx.text)) out.push([`${f.to.iata ?? f.to.icao}`, p.wx.temp != null ? `${Math.round(p.wx.temp)}°C` : null, p.wx.text?.toUpperCase() ?? null].filter(Boolean).join(" · "));
  // what's happened, newest first
  const st = p.live?.stamps, en = p.live?.entered ?? {};
  const dep = p.plan?.runways.find((r) => r.role === "departure")?.runway ?? f.runway ?? null;
  const log: [number, string][] = [];
  if (st?.out != null) log.push([st.out, "OFF BLOCKS"]);
  if (st?.off != null) log.push([st.off, `AIRBORNE${dep ? ` RWY ${dep.replace(/^RW/, "")}` : ""}`]);
  // only a change the feed saw happen: a feed that starts in the cruise has no top of climb
  if (en.cruise != null && en.climb != null && en.climb < en.cruise) log.push([en.cruise, "TOP OF CLIMB"]);
  if (en.descent != null && en.cruise != null && en.cruise < en.descent) log.push([en.descent, "TOP OF DESCENT"]);
  if (st?.on != null) log.push([st.on, `LANDED${st.landingRate != null ? ` ${Math.round(st.landingRate)} FPM` : ""}`]);
  if (st?.in != null) log.push([st.in, "ON BLOCKS"]);
  for (const [t, what] of log.sort((a, b) => b[0] - a[0]).slice(0, 3)) out.push(`${zClock(t)} ${what}`);
  return out;
}

/** The lights that are on (top line) and the cabin signs that are lit (bottom line). */
function lampsOn(p: ViewProps): { lights: string[]; signs: string[] } {
  const a = aircraftStatus(p.probe ?? null), s = p.live?.last ?? null, lt = a.lights;
  const lights: string[] = [];
  if (lt.beacon ?? s?.beacon) lights.push("BCN");
  if (lt.nav) lights.push("NAV");
  // AUTO strobes flash once airborne
  const airborne = !!p.live && p.live.stage === "flying" && s?.onGround === false;
  if (lt.strobe === "on" || (lt.strobe === "auto" && airborne)) lights.push("STRB");
  if (lt.landing === "on") lights.push("LAND");
  if (lt.nose === "taxi") lights.push("TAXI");
  if (lt.nose === "to") lights.push("T.O");
  if (lt.turnoff) lights.push("RWY");
  const signs: string[] = [];
  if ((a.seatbelts ?? s?.seatbelts) === true) signs.push("BELTS");
  if (s?.noSmoking === "on") signs.push("NO SMK");
  return { lights, signs };
}

/** A word in the lights block, in its style: glowing text (14G) or a segment display. */
function Lamp({ text, style, tone }: { text: string; style: Look["lamps"]; tone: "light" | "sign" }) {
  if (!style || style === "g") return <span className={`hud-lamp is-${tone}`}>{text}</span>;
  const kind: SegKind = style === "j" ? "dot" : "14";
  return (
    <span className={`hud-lamp-seg is-${tone} st-${style}`}>
      <SegText text={text.replace(".", "")} kind={kind} label={text} />
    </span>
  );
}

function Cell({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="hud-cell">
      <small>{k}</small>
      <b className="mono">{children}</b>
    </div>
  );
}

export function HudView(p: ViewProps & { look: Look; toGo: number | null; arrives: number | null; next: { id: string; nm: number } | null; td: TopOfDescent | null }) {
  const lk = p.look, f = p.flight, s = p.live?.last ?? null;
  const live = !!p.live && p.live.stage === "flying";
  const air = live && s != null && s.onGround !== true;
  const next = live ? p.next : null;
  const td = air ? p.td : null;
  const a = aircraftStatus(p.probe ?? null);
  const squawk = a.xpdrCode;
  const { lights, signs } = lampsOn(p);
  const items = tickerItems(p, p.toGo);
  // the ticker stands still on the final and after landing, and when asked to (OBS: no reduce-motion)
  const quiet = lk.still || (p.live != null && ["approach", "landed"].includes(p.live.phase));
  const loop = items.join("   ·   ");
  const secs = Math.max(30, Math.min(90, loop.length * 0.45));
  const clock = zClock(s?.t ?? p.now);
  return (
    <div className={`gv gv-over hud${lk.still ? " is-still" : ""}`} role="region" aria-label={`HUD: ${f.flightNo}`} style={{ "--hud-secs": `${secs}s` } as CSSProperties}>
      <div className="hud-top">
        <div className="hud-nav">
          {next && <Cell k="NEXT">{next.id}</Cell>}
          {next && <Cell k="DIS">{nm(next.nm)} NM</Cell>}
          {p.arrives != null && live && <Cell k="ETA">{zClock(p.arrives)}</Cell>}
          {td && s && (
            <Cell k="T/D">
              {nm(td.nm)} NM · {zClock(s.t + td.min * MIN)}
            </Cell>
          )}
        </div>
        <div className="hud-radio">
          {squawk && (
            <div className={`hud-xpdr st-${lk.seg ?? "h"}`}>
              <span className={`hud-squawk${a.xpdrOn === false ? " is-off" : ""}`}>
                <SegText text={squawk} kind="7" cells={4} label={`Squawk ${squawk}`} />
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="hud-ticker">
        <div className="hud-id mono">
          <b>{f.flightNo}</b>
          <span>
            {f.from.icao} → {f.to.icao}
          </span>
          {p.toGo != null && live && <span>{nm(p.toGo)} NM</span>}
        </div>
        <div className={`hud-scroll${quiet ? " is-quiet" : ""}`} aria-live="off">
          {items.length > 0 && (
            <div className="hud-roll mono">
              <span>{loop}</span>
              {!quiet && <span aria-hidden="true">{loop}</span>}
            </div>
          )}
        </div>
        {(lights.length > 0 || signs.length > 0) && (
          <div className={`hud-lamps st-${lk.lamps ?? "g"}`} aria-label={`On: ${[...lights, ...signs].join(", ")}`}>
            {lights.length > 0 && (
              <div className="hud-lamps-row">
                {lights.map((x) => (
                  <Lamp key={x} text={x} style={lk.lamps} tone="light" />
                ))}
              </div>
            )}
            {signs.length > 0 && (
              <div className="hud-lamps-row">
                {signs.map((x) => (
                  <Lamp key={x} text={x} style={lk.lamps} tone="sign" />
                ))}
              </div>
            )}
          </div>
        )}
        <div className="hud-clock mono">{clock}</div>
      </div>
    </div>
  );
}
