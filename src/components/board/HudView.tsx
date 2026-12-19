/**
 * 1.22.0: the HUD (spec: the owner's sketches 14D + 14G, mode styles 14H–14K). Drawn over the
 * sim: a top bar (NEXT · DIS · ETA · T/D … the transponder) and a ticker along the bottom (the
 * flight, a scrolling line of context, the lights and signs that are on, the time).
 *
 * Real data only: anything not known is left out, never guessed. The radio end (TX / RX, COM1 /
 * COM2) and the transponder's mode come with OFP Tower's radio data (a later release); until then
 * they aren't drawn.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ViewProps } from "./GateViews";
import { aircraftStatus, type TopOfDescent } from "@/lib/feed/deck";
import { plannedFobAt } from "@/lib/board/gate";
import type { Look } from "@/lib/board/looks";
import { SegText, type SegKind } from "./Segments";
import { XpdrBlock } from "./Xpdr";
import { FlapStrip, InsetMap, type FlapGroup } from "./HudExtras";
import { hudOn, hudPrefsFrom, type HudPrefs, type HudSwitch } from "@/lib/board/hudPrefs";
import type { DeckEvent } from "@/lib/feed/deck";
import { viewStage, type Radio } from "@/lib/feed/core";
import { useNetworkTraffic } from "@/lib/feed/useTraffic";
import { vatsimStation } from "@/lib/feed/vatsimStations";

const MIN = 60_000;
const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const nm = (x: number) => `${Math.round(x).toLocaleString("en-GB")}`;

/** The ticker's context: what's known now, in a fixed order; never what the top bar says. */
function tickerItems(p: ViewProps, toGo: number | null, pr: HudPrefs): string[] {
  const on = (k: HudSwitch) => hudOn(pr, k);
  const s = p.live?.last ?? null, f = p.flight, out: string[] = [];
  const air = !!p.live && p.live.stage === "flying" && s != null && s.onGround !== true;
  const kg = (x: number) => `${(Math.round(x / 100) * 100).toLocaleString("en-GB")} kg`;
  if (on("wind") && s?.wind && air) out.push(`Wind ${String(Math.round(s.wind[0]) % 360 || 360).padStart(3, "0")}°/${Math.round(s.wind[1])} kt`);
  if (on("fuel") && s?.fobKg != null) {
    // endurance and the plan only in flight (on the ground the idle flow gives hours)
    const flying = air && p.live?.stamps.on == null;
    // the time left at a steady flow: not at take-off and climb thrust ("0 h 51 left" just after lift-off)
    const steady = flying && !!p.live && !["takeoff", "climb"].includes(p.live.phase);
    const left = on("endurance") && steady && s.ffKgH && s.ffKgH > 100 ? (s.fobKg / s.ffKgH) * 60 : null;
    const planned = on("vsplan") && flying && toGo != null ? plannedFobAt(f, toGo) : null;
    // against the plan only when it differs by 50 kg or more (no "−0 kg")
    const d = planned != null && Math.abs(s.fobKg - planned) >= 50 ? s.fobKg - planned : null;
    out.push(
      [`Fuel ${kg(s.fobKg)}`, left != null ? `${Math.floor(left / 60)} h ${String(Math.round(left % 60)).padStart(2, "0")} left` : null, d != null ? `${d >= 0 ? "+" : "−"}${kg(Math.abs(d))} vs plan` : null].filter(Boolean).join(" · "),
    );
  }
  if (on("wx") && p.wx && (p.wx.temp != null || p.wx.text)) out.push([f.to.icao, p.wx.temp != null ? `${Math.round(p.wx.temp)}°C` : null, p.wx.text ?? null].filter(Boolean).join(" · "));
  // what's happened, newest first
  const st = p.live?.stamps, en = p.live?.entered ?? {};
  const dep = p.plan?.runways.find((r) => r.role === "departure")?.runway ?? f.runway ?? null;
  const log: [number, string][] = [];
  if (st?.out != null) log.push([st.out, "off blocks"]);
  if (st?.off != null) log.push([st.off, `airborne${dep ? ` RWY ${dep.replace(/^RW/, "")}` : ""}`]);
  // only a change the feed saw happen: a feed that starts in the cruise has no top of climb
  if (en.cruise != null && en.climb != null && en.climb < en.cruise) log.push([en.cruise, "top of climb"]);
  if (en.descent != null && en.cruise != null && en.cruise < en.descent) log.push([en.descent, "top of descent"]);
  if (p.live?.goAroundAt != null) log.push([p.live.goAroundAt, `go-around${(p.live.goArounds ?? 0) > 1 ? ` (${p.live.goArounds})` : ""}`]);
  if (st?.on != null) log.push([st.on, `landed${st.landingRate != null ? ` ${Math.round(st.landingRate)} fpm` : ""}${st.bounces ? ` · ${st.bounces} bounce${st.bounces > 1 ? "s" : ""}` : ""}`]);
  if (st?.in != null) log.push([st.in, "on blocks"]);
  if (on("log")) for (const [t, what] of log.sort((a, b) => b[0] - a[0]).slice(0, 3)) out.push(`${zClock(t)} ${what}`);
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

/* ---------- 14G: the radio end, TX | RX and COM1 over COM2 (OFP Tower's radio data; none, nothing) ---------- */
function RadioEnd({ r: r0, near, txrx = true, coms = true, stations = true }: { r: Radio; near: string[]; txrx?: boolean; coms?: boolean; stations?: boolean }) {
  // 1.22.8: SayIntentions' station names first; without them, who's on the frequency on VATSIM
  const want = stations && coms && ((!!r0.com1?.freq && !r0.com1.station) || (!!r0.com2?.freq && !r0.com2.station));
  const net = useNetworkTraffic(want);
  const named = (c: Radio["com1"]) => (c && !c.station ? { ...c, station: vatsimStation(net.vatsim, c.freq, near) } : c);
  const r: Radio = want ? { ...r0, com1: named(r0.com1), com2: named(r0.com2) } : r0;
  const rxCom = r.rx ? (r.com1?.rx ? "com1" : r.com2?.rx ? "com2" : null) : null;
  const line = (k: "com1" | "com2") => {
    const c = r[k];
    if (!c) return null;
    return (
      <span className={`hud-com${k === "com2" ? " is-2" : ""}`}>
        <b>
          {k.toUpperCase()}
          {c.tx ? " ▸" : ""}
        </b>{" "}
        {c.freq}
        {stations && c.station && <b className={`hud-station${rxCom === k ? " is-rx" : ""}`}> {c.station}</b>}
      </span>
    );
  };
  return (
    <>
      {txrx && <span className={`hud-tx${r.ptt ? " is-on lit" : ""}`}>TX</span>}
      {txrx && <span className={`hud-rx${r.rx ? " is-on lit" : ""}`}>RX</span>}
      {coms && (
        <div className="hud-coms">
          {line("com1")}
          {line("com2")}
        </div>
      )}
    </>
  );
}

/**
 * 1.22.3: when the "DESCEND IN" sign was first due, per flight: it fires once, the first time the top of
 * descent is between 10 and 2 min away (a jump in the FMS's T/D, a dropped link or a page joining late
 * can't skip it). Kept for this page only: a reload in that stretch shows it again (rare, harmless).
 */
const descendAt = new Map<string, number>();
/** 1.22.5: when the APPROACH sign was first due, per flight (the first reading in the Stream grid's "approaching" stage). */
const approachAt = new Map<string, number>();
/** 1.22.5: when the DESCENT sign (passing T/D) was first due, per flight. */
const tdAt = new Map<string, number>();
/** Flights this page has seen flying before the approach (so a page opened on the approach shows no APPROACH sign). */
const beforeApproach = new Set<string>();

/* ---------- moments: the owner's Sk05 sign (a black tag, a yellow slab with its arrow, a caption) under the top bar for about 10 s ---------- */
const SIGN_MS = 10_000;
type Moment = { kind: HudSwitch; tag: string; msg: string; arrow: string | null; caption: string | null };
function momentOf(p: ViewProps & { td: TopOfDescent | null; ahead?: string[]; toGo?: number | null; arrives?: number | null }): Moment | null {
  const live = p.live, s = live?.last;
  if (!live || !s) return null;
  const t = s.t, st = live.stamps, en = live.entered, f = p.flight;
  const recent = (x: number | null | undefined) => x != null && t - x >= 0 && t - x < SIGN_MS;
  const hm = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")}`;
  const rwy = (r: string | null | undefined) => (r ? `RWY ${r.replace(/^RW/, "")}` : null);
  const dep = p.plan?.runways.find((r) => r.role === "departure")?.runway ?? f.runway ?? null;
  const arr = p.plan?.runways.find((r) => r.role === "arrival")?.runway ?? null;
  if (recent(st.in) && st.out != null) return { kind: "m_onblocks", tag: f.to.icao, msg: "ON BLOCKS", arrow: null, caption: `${hm((st.in! - st.out) / MIN)} block time` };
  // the touchdown's sign stays 15 s, so a bounce a few seconds in still shows on it
  if (st.on != null && t - st.on >= 0 && t - st.on < 15_000) {
    const bits = [st.landingRate != null ? `${Math.round(st.landingRate)} FPM` : null, st.peakG != null ? `${st.peakG.toFixed(2)} G` : null, st.bounces ? `${st.bounces} BOUNCE${st.bounces > 1 ? "S" : ""}` : null].filter(Boolean);
    if (bits.length) return { kind: "m_touchdown", tag: rwy(arr) ?? f.to.icao, msg: bits.join(" · "), arrow: "↓", caption: `${f.to.icao} ${zClock(st.on!)}` };
  }
  // 1.22.6: a go-around (a missed approach or a touch-and-go), 15 s
  if (live.goAroundAt != null && t - live.goAroundAt >= 0 && t - live.goAroundAt < 15_000)
    return { kind: "m_goaround", tag: rwy(arr) ?? f.to.icao, msg: "GO-AROUND", arrow: "↗", caption: `${f.to.icao} ${zClock(live.goAroundAt)}` };
  if (recent(st.off)) return { kind: "m_airborne", tag: rwy(dep) ?? f.from.icao, msg: "AIRBORNE", arrow: "↗", caption: `${f.from.icao} ${zClock(st.off!)}` };
  if (recent(en.cruise) && en.climb != null && en.climb < en.cruise!) {
    const fl = `FL${String(Math.round(s.alt / 100)).padStart(3, "0")}`;
    return { kind: "m_cruise", tag: fl, msg: "CRUISE", arrow: "→", caption: p.td ? `T/D in ${hm(p.td.min)} · ${zClock(t + p.td.min * MIN)}` : null };
  }
  // 1.22.5: passing the top of descent and starting the approach, each once per flight (the phase's first entry), 15 s
  const toGoEta = [p.toGo != null ? `${Math.round(p.toGo)} NM to go` : null, p.arrives != null ? `ETA ${zClock(p.arrives)}` : null].filter(Boolean).join(" · ") || null;
  const flightKey = `${f.flightNo}|${f.from.icao}|${f.to.icao}|${st.off ?? ""}`;
  const fresh = (x: number | null | undefined) => x != null && t - x >= 0 && t - x < 15_000;
  // initial approach: the first reading in the "approaching" stage (the FMS in its approach phase, or below FL100 descending with the belts on)
  // 1.22.6: after a go-around, the next approach signs again: once the detector has it on the approach (near and low, inbound)
  const ga = live.goArounds ?? 0;
  const apKey = `${flightKey}|${ga}`;
  const approaching = !s.onGround && st.on == null && (ga > 0 ? live.phase === "approach" : viewStage(live, p.plan ?? null) === "approaching");
  if (!s.onGround && !approaching) beforeApproach.add(apKey);
  if (approaching && beforeApproach.has(apKey) && !approachAt.has(apKey)) approachAt.set(apKey, t);
  if (st.on == null && fresh(approachAt.get(apKey))) return { kind: "m_approach", tag: rwy(arr) ?? f.to.icao, msg: "APPROACH", arrow: "↘", caption: toGoEta };
  // passing T/D: the first reading after the detector's descent began (its time is when the drop started, already past)
  if (!s.onGround && st.on == null && !tdAt.has(flightKey) && en.descent != null && en.cruise != null && en.cruise < en.descent && t - en.descent < 90_000) tdAt.set(flightKey, t);
  if (st.on == null && fresh(tdAt.get(flightKey))) {
    const lvl = p.plan?.cruiseFt ?? f.cruiseFt ?? null;
    const fl = lvl ? `FL${String(Math.round(lvl / 100)).padStart(3, "0")}` : null;
    return { kind: "m_descent", tag: "T/D", msg: "DESCENT", arrow: "↘", caption: [fl ? `${fl} → ${f.to.icao}` : f.to.icao, p.arrives != null ? `ETA ${zClock(p.arrives)}` : null].filter(Boolean).join(" · ") };
  }
  // about 10 min before the top of descent: once per flight, from the first reading 10 to 2 min out, for 15 s
  const key = `${f.flightNo}|${f.from.icao}|${f.to.icao}|${st.off ?? ""}`;
  if (p.td && p.td.min <= 10 && p.td.min > 2 && !descendAt.has(key)) descendAt.set(key, t);
  const due = descendAt.get(key);
  if (p.td && due != null && t - due >= 0 && t - due < 15_000) {
    const then = (p.ahead ?? []).slice(0, 3);
    return { kind: "m_tdwarn", tag: "T/D", msg: `DESCEND IN ${Math.round(p.td.nm)} NM`, arrow: "↘", caption: `${zClock(t + p.td.min * MIN)}${then.length ? ` · then ${then.join(", ")}` : ""}` };
  }
  return null;
}

/** Sk05: the tag, the slab with its arrow, the caption under it (right-aligned). */
export function MomentSign({ m }: { m: Moment }) {
  return (
    <div className="hud-sign" role="status">
      <div className="hud-sign-row">
        <span className="hud-sign-tag">{m.tag}</span>
        <span className="hud-sign-slab">
          {m.msg}
          {m.arrow && <span aria-hidden="true">{m.arrow}</span>}
        </span>
      </div>
      {m.caption && <span className="hud-sign-cap">{m.caption}</span>}
    </div>
  );
}

/* ---------- cockpit-event toasts (spec 3.1): right side above the ticker, 4 s, three at most ---------- */
const TOAST_MS = 4_000;
function toastTone(e: DeckEvent): "armed" | "on" | "caution" | "off" {
  if (/ARMED/.test(e.text)) return "armed";
  if (/^(AP1|AP2|A\/P|A\/THR|A\/T) OFF/.test(e.text) || /Speedbrake OUT/.test(e.text)) return "caution";
  return e.tone === "on" ? "on" : "off";
}
/** "Spoilers ARMED" → "SPOILERS · ARMED". */
const toastText = (x: string) => x.toUpperCase().replace(/ (?=[^ ]+$)/, " · ");
function Toasts({ events, now }: { events: DeckEvent[] | null | undefined; now: number }) {
  const latest = new Map<string, DeckEvent>();
  for (const e of events ?? []) if (now - e.t >= 0 && now - e.t < TOAST_MS && (!latest.has(e.key) || latest.get(e.key)!.t < e.t)) latest.set(e.key, e);
  const list = [...latest.values()].sort((a, b) => b.t - a.t).slice(0, 3);
  if (!list.length) return null;
  return (
    <ul className="hud-toasts" aria-label="Changes in the cockpit">
      {list.map((e) => (
        <li key={`${e.key}${e.t}`} className={`hud-toast is-${toastTone(e)}`}>
          {toastText(e.text)}
        </li>
      ))}
    </ul>
  );
}

function Cell({ k, children }: { k: string; children: ReactNode }) {
  return (
    <span className="hud-cell">
      <b>{k}</b> {children}
    </span>
  );
}

export function HudView(p: ViewProps & { look: Look; toGo: number | null; arrives: number | null; next: { id: string; nm: number; at?: number | null } | null; td: TopOfDescent | null; aheadIds?: { id: string; nm: number }[]; route?: { lat: number; lon: number }[] }) {
  // 1.22.13: the gate screen's HUD settings over the source's own look options (those still apply where these are at their defaults)
  const pr = hudPrefsFrom(p.state.hud);
  const on = (k: HudSwitch) => hudOn(pr, k);
  const lk: Look = { ...p.look, seg: pr.seg ?? p.look.seg, lamps: pr.lamps ?? p.look.lamps, still: on("still") || p.look.still, flap: on("flap") || p.look.flap, map: on("map") ? (pr.map ?? p.look.map ?? "tl") : p.look.map };
  const f = p.flight, s = p.live?.last ?? null;
  const live = !!p.live && p.live.stage === "flying";
  const air = live && s != null && s.onGround !== true;
  // after the touchdown there's no next fix, distance or landing time to give
  const landed = p.live?.stamps.on != null;
  const next = live && !landed ? p.next : null;
  // the top of descent only from the flight computer (Fenix MCDU, 777 FMC): the board's estimate is
  // nonsense in the climb and minutes out in the cruise, and the HUD shows real data only
  const td = air && p.td?.fms ? p.td : null;
  const a = aircraftStatus(p.probe ?? null);
  // the probe's squawk, else OFP Tower's "xpdr" block's
  const squawk = a.xpdrCode ?? s?.xpdrCode ?? null;
  const { lights, signs } = lampsOn(p);
  const items = tickerItems(p, p.toGo, pr);
  // 1.22.7: each copy of the scrolling line is at least as wide as the strip, so a short line never shows twice at once
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollW, setScrollW] = useState<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setScrollW(Math.round(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // the ticker stands still on the final and after landing, and when asked to (OBS: no reduce-motion)
  // the fixes after the top of descent, for its sign's caption
  const ahead = td ? (p.aheadIds ?? []).filter((x) => x.nm > td.nm).map((x) => x.id) : [];
  const m0 = momentOf({ ...p, td, ahead });
  const moment = m0 && on("moments") && on(m0.kind) ? m0 : null;
  // the ticker waits while a moment is up
  const quiet = lk.still || !!moment || (p.live != null && ["approach", "landed"].includes(p.live.phase));
  const secs = Math.max(30, Math.min(90, items.join("").length * 0.6));
  const clock = zClock(s?.t ?? p.now);
  const hhmm = (ms: number) => zClock(ms).slice(0, 5).replace(":", "");
  const arrRwy = p.plan?.runways.find((r) => r.role === "arrival")?.runway?.replace(/^RW/, "") ?? null;
  const flapGroups: FlapGroup[] = !lk.flap
    ? []
    : ([
        ["FLIGHT", (f.callsign ?? f.flightNo).slice(0, 8)],
        ["TO", f.to.icao],
        ["NEXT", next?.id.slice(0, 5) ?? null],
        ["AT", next?.at != null ? hhmm(next.at) : null],
        ["T/D", td && s ? hhmm(s.t + td.min * MIN) : null],
        ["LAND", p.arrives != null ? hhmm(p.arrives) : null],
        ["RWY", arrRwy],
      ] as [string, string | null][])
        .filter((g): g is [string, string] => !!g[1])
        .map(([k, v]) => ({ k, v }));
  return (
    <div className={`gv gv-over hud${lk.still ? " is-still" : ""}${lk.flap && live && !landed ? " is-flap" : ""}`} role="region" aria-label={`HUD: ${f.flightNo}`} style={{ "--hud-secs": `${secs}s` } as CSSProperties}>
      {((!lk.flap && ((on("next") && next) || (on("dis") && next) || (on("eta") && p.arrives != null && live && !landed) || (on("td") && td))) || (on("xpdr") && squawk) || (s?.radio && (on("txrx") || on("coms")))) && (
      <div className="hud-top">
        <div className="hud-nav">
          {!lk.flap && on("next") && next && <Cell k="NEXT">{next.id}</Cell>}
          {!lk.flap && on("dis") && next && <Cell k="DIS">{nm(next.nm)} NM</Cell>}
          {!lk.flap && on("eta") && p.arrives != null && live && !landed && <Cell k="ETA">{zClock(p.arrives)}</Cell>}
          {!lk.flap && on("td") && td && s && (
            <Cell k="T/D">
              {nm(td.nm)} NM · {zClock(s.t + td.min * MIN)}
            </Cell>
          )}
        </div>
        <div className="hud-radio">
          {on("xpdr") && squawk && <XpdrBlock mode={s?.xpdrMode ?? null} code={squawk} style={lk.seg ?? "h"} off={a.xpdrOn === false} ident={s?.xpdrIdent === true} />}
          {s?.radio && (on("txrx") || on("coms")) && <RadioEnd r={s.radio} near={[f.from.icao, f.to.icao]} txrx={on("txrx")} coms={on("coms")} stations={on("stations")} />}
        </div>
      </div>
      )}

      {/* 1.22.11: the split-flap strip (in place of the bar's cells) and the inset map */}
      {lk.flap && live && !landed && <FlapStrip groups={flapGroups} />}
      {lk.map && live && s && !landed && <InsetMap route={p.route ?? []} at={s} pos={lk.map} />}
      {moment && <MomentSign m={moment} />}
      {on("toasts") && <Toasts events={p.events} now={s?.t ?? p.now} />}
      <div className="hud-ticker">
        {on("flight") && (
          <div className="hud-id">
            {/* 14G: the ATC callsign with ICAO airports (EZY3214 · ENBR → EGPH); the flight number without one */}
            {f.callsign ?? f.flightNo} · {f.from.icao} → {f.to.icao}
            {p.toGo != null && live && <span>{nm(p.toGo)} NM</span>}
          </div>
        )}
        <div ref={scrollRef} className={`hud-scroll${quiet ? " is-quiet" : ""}`} aria-live="off" style={scrollW ? ({ "--hud-w": `${scrollW}px` } as CSSProperties) : undefined}>
          {items.length > 0 && (
            <div className="hud-roll">
              {(quiet ? [0] : [0, 1]).map((k) => (
                <span className="hud-items" key={k} aria-hidden={k ? "true" : undefined}>
                  {items.map((x, i) => (
                    <span key={i}>
                      {i > 0 && <i className="hud-dot">●</i>}
                      {x}
                    </span>
                  ))}
                </span>
              ))}
            </div>
          )}
        </div>
        {on("lamps") && (lights.length > 0 || signs.length > 0) && (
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
        {on("clock") && <div className="hud-clock">{clock}</div>}
      </div>
    </div>
  );
}
