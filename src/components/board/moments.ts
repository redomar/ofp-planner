/**
 * The signs at each step of the flight (airborne, cruise, top of descent, approach, …): which one is due
 * now. The HUD draws them as the owner's yellow sign; since 1.24.5 the stream designs draw them too.
 */
import type { TopOfDescent } from "@/lib/feed/deck";
import { viewStage } from "@/lib/feed/core";
import type { HudSwitch } from "@/lib/board/hudPrefs";
import type { ViewProps } from "./GateViews";

const MIN = 60_000;
const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;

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
export const SIGN_MS = 10_000;
export type Moment = { kind: HudSwitch; tag: string; msg: string; arrow: string | null; caption: string | null };
export function momentOf(p: ViewProps & { td: TopOfDescent | null; ahead?: string[]; toGo?: number | null; arrives?: number | null }): Moment | null {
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
