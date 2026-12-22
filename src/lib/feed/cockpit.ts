/**
 * 1.23.2: every cockpit change, for the stream designs' pop-ups (lib/stream/pops.ts). The older views
 * keep their own, shorter list (`statusEvents` in deck.ts).
 *
 * The cockpit is read as a list of parts, each with its state now. A part whose state isn't known, or
 * is on its way (the gear in transit, a door half open), keeps the last one it had, so the change is
 * told when it arrives. Types only from the other files, so the tests load it as it is.
 */
import type { FeedSample } from "./core";
import type { AircraftStatus, DeckEvent, Light, ProbeValues } from "./deck";

export interface Part {
  key: string;
  /** Where it was read. The same part from another place is a new reading, not a change. */
  src: "sample" | "probe";
  name: string;
  /** "On", "Armed", "2", … */
  state: string;
  tone: DeckEvent["tone"];
  /** A press counter: only going up is news. */
  count?: number;
  /** Another state it reads now, and since when: not told until it holds (SETTLES). */
  next?: { state: string; since: number };
}

const LIGHT: Record<Light, string> = { off: "Off", on: "On", auto: "Auto", taxi: "Taxi", to: "Take-off", retracted: "Retracted" };
const OFF = ["Off", "Retracted", "Up", "Released", "Closed", "Removed"];

/**
 * Switches read straight from the Fenix's probe: what each value means, checked by the PC against 69
 * of the owner's recordings (22 Dec 2026). A value that isn't listed, or not sent, says nothing. External
 * power's switch only counts presses (docs/OFP-LINK.md): its lights are read instead, below.
 */
const ON_OFF = { 0: "Off", 1: "On" };
export const SWITCHES: { k: string; key: string; name: string; states: Record<number, string> }[] = [
  { k: "L:S_OH_EXT_LT_WING", key: "light:wing", name: "Wing lights", states: ON_OFF },
  { k: "L:S_OH_INT_LT_DOME", key: "dome", name: "Dome light", states: { 0: "Off", 1: "On", 2: "On" } }, // 1 and 2: dim and bright, not checked
  { k: "L:S_ENG_MODE", key: "engMode", name: "Engine mode", states: { 0: "Crank", 1: "Normal", 2: "Ignition" } },
  { k: "L:S_OH_PNEUMATIC_APU_BLEED", key: "apuBleed", name: "APU bleed", states: ON_OFF },
  { k: "L:S_OH_PNEUMATIC_PACK_1", key: "pack1", name: "Pack 1", states: ON_OFF },
  { k: "L:S_OH_PNEUMATIC_PACK_2", key: "pack2", name: "Pack 2", states: ON_OFF },
  { k: "L:S_OH_ELEC_BAT1", key: "bat1", name: "Battery 1", states: ON_OFF },
  { k: "L:S_OH_ELEC_BAT2", key: "bat2", name: "Battery 2", states: ON_OFF },
  { k: "L:S_OH_NAV_IR1_MODE", key: "ir1", name: "IR 1", states: { 0: "Off", 1: "Nav" } },
  // proven live by the owner, 22 Dec 2026 (ENG ANTI ICE:1 and :2 don't follow the switches with the engines off)
  { k: "L:S_OH_PNEUMATIC_ENG1_ANTI_ICE", key: "engIce1", name: "Engine 1 anti-ice", states: ON_OFF },
  { k: "L:S_OH_PNEUMATIC_ENG2_ANTI_ICE", key: "engIce2", name: "Engine 2 anti-ice", states: ON_OFF },
  { k: "L:S_OH_PNEUMATIC_WING_ANTI_ICE", key: "wingIce", name: "Wing anti-ice", states: ON_OFF },
  { k: "L:S_OH_PROBE_HEAT", key: "probeHeat", name: "Probe heat", states: ON_OFF },
];
/** Counts presses (up by 2 each, odd while held), so it is never on or off. */
const APU_START = "L:S_OH_ELEC_APU_START";
const LAND: Record<number, string> = { 0: "Retracted", 1: "Off", 2: "On" };

/** Every part whose state is known now. `status`: the cockpit read from `probe`; `fenix`: its L:vars mean something. */
export function cockpitParts(s: FeedSample | null, status: AircraftStatus | null, probe: ProbeValues | null, fenix: boolean): Part[] {
  const out: Part[] = [];
  const put = (src: Part["src"], key: string, name: string, state: string | null | undefined, tone?: Part["tone"]) => {
    if (state != null) out.push({ key, src, name, state, tone: tone ?? (OFF.includes(state) ? "off" : "on") });
  };
  const flag = (v: boolean | null | undefined, yes = "On", no = "Off") => (v == null ? null : v ? yes : no);

  // the sample's own (each second, any aircraft): signs, brake, doors, beacon, transponder
  if (s) {
    put("sample", "parkBrake", "Parking brake", flag(s.parkBrake, "Set", "Released"));
    put("sample", "seatbelts", "Seat belts", flag(s.seatbelts));
    put("sample", "noSmoking", "No smoking", s.noSmoking && LIGHT[s.noSmoking]);
    put("sample", "emerExitLt", "Exit lights", s.emerExitLt && { off: "Off", arm: "Armed", on: "On" }[s.emerExitLt]);
    put("sample", "light:beacon", "Beacon", flag(s.beacon));
    s.doors?.forEach((d, i) => put("sample", `door:${i}`, "Door", d <= 2 ? "Closed" : d >= 50 ? "Open" : null));
    put("sample", "xpdr", "Transponder", s.xpdrMode === "STBY" ? "Standby" : s.xpdrMode, s.xpdrMode === "STBY" ? "off" : "on");
    put("sample", "com1", "COM 1", s.radio?.com1?.freq, "info");
    put("sample", "com2", "COM 2", s.radio?.com2?.freq, "info");
    put("sample", "squawk", "Squawk", s.xpdrCode, "info");
  }
  if (!status) return out;
  const a = status,
    has = (key: string) => out.some((p) => p.key === key);
  if (!has("seatbelts")) put("probe", "seatbelts", "Seat belts", flag(a.seatbelts));
  if (!has("light:beacon")) put("probe", "light:beacon", "Beacon", flag(a.lights.beacon));
  put("probe", "light:strobe", "Strobe", a.lights.strobe && LIGHT[a.lights.strobe]);
  put("probe", "light:nav", "Nav lights", flag(a.lights.nav));
  const l = fenix ? probe?.["L:S_OH_EXT_LT_LANDING_L"] : null,
    r = fenix ? probe?.["L:S_OH_EXT_LT_LANDING_R"] : null;
  if (typeof l === "number" && typeof r === "number") {
    put("probe", "light:landingL", "Left landing light", LAND[Math.round(l)]);
    put("probe", "light:landingR", "Right landing light", LAND[Math.round(r)]);
  } else put("probe", "light:landing", "Landing lights", a.lights.landing && LIGHT[a.lights.landing]);
  put("probe", "light:nose", "Nose light", a.lights.nose && LIGHT[a.lights.nose]);
  put("probe", "light:turnoff", "Turn-off lights", flag(a.lights.turnoff));
  put("probe", "flaps", "Flaps", a.flaps && (/^\d+$/.test(a.flaps) ? a.flaps : a.flaps === "UP" ? "Up" : "Full"));
  put("probe", "gear", "Landing gear", a.gear === "down" ? "Down" : a.gear === "up" ? "Up" : null);
  put("probe", "speedbrake", "Spoilers", a.speedbrake == null ? null : a.speedbrake === "armed" ? "Armed" : a.speedbrake === "retracted" ? "Retracted" : "Out");
  const ab = a.autobrake;
  put("probe", "autobrake", "Autobrake", ab && ({ LO: "Low", MED: "Medium", MAX: "Max", "MAX AUTO": "Max auto", ARMED: "Armed", off: "Off", DISARM: "Disarmed" }[ab as string] ?? ab), ab === "off" || ab === "DISARM" ? "off" : "on");
  // parked with the engines off, AP1, AP2 and A/THR light up for the light test: not the autopilot
  const running = [...(s?.engines ?? []), ...a.engines].some((e) => e === true);
  if (running || s?.onGround === false) {
    put("probe", "ap1", a.boeing ? "Autopilot" : "Autopilot 1", flag(a.ap1));
    put("probe", "ap2", "Autopilot 2", flag(a.ap2));
    put("probe", "athr", a.boeing ? "Autothrottle" : "Autothrust", flag(a.athr));
  }
  put("probe", "lnav", "LNAV", flag(a.lnav));
  put("probe", "vnav", "VNAV", flag(a.vnav));
  put("probe", "eng1", "Engine 1", flag(a.engines[0]));
  put("probe", "eng2", "Engine 2", flag(a.engines[1]));
  put("probe", "apu", a.boeing ? "APU" : "APU master", flag(a.apu));
  put("probe", "chocks", "Chocks", flag(a.chocks, "In", "Removed"));
  put("probe", "baro", "Altimeter", a.baro == null ? null : a.baro === "STD" ? "Standard" : `QNH ${a.baro}`, "info");
  if (!has("squawk")) put("probe", "squawk", "Squawk", a.xpdrCode, "info");
  if (fenix && probe) {
    for (const w of SWITCHES) {
      const v = probe[w.k];
      if (typeof v === "number") put("probe", w.key, w.name, w.states[v]);
    }
    // the ON light; with AVAIL lit too it is the light test, as the two are never lit together otherwise
    const on = probe["L:I_OH_ELEC_EXT_PWR_L"];
    if (typeof on === "number" && !(on && probe["L:I_OH_ELEC_EXT_PWR_U"])) put("probe", "extPwr", "External power", on ? "On" : "Off");
    const n = probe[APU_START];
    if (typeof n === "number") out.push({ key: "apuStart", src: "probe", name: "APU", state: "Start", tone: "on", count: Math.ceil(n / 2) });
  }
  return out;
}

/**
 * 1.23.4: read from a light or a moving lever, so they pass through states nobody chose: MED went dark for
 * a second in flight, and the lever crosses "retracted" on its way from armed to out. They change once the
 * new state has held this long, which at a reading a second is two seconds.
 */
const SETTLES = ["autobrake", "speedbrake", "extPwr"];
export const SETTLE_MS = 1_500;

/** What each part last was. */
export type Held = Map<string, Part>;

/** The parts that changed since `held`, which is brought up to date. A part met for the first time is no change. `settle`: 0 takes every state at once. */
export function cockpitChanges(held: Held, parts: Part[], t: number, settle = SETTLE_MS): DeckEvent[] {
  const out: DeckEvent[] = [];
  for (const p of parts) {
    const was = held.get(p.key);
    if (settle && was && was.src === p.src && was.state !== p.state && SETTLES.includes(p.key)) {
      const since = was.next?.state === p.state ? was.next.since : t;
      if (t - since < settle) {
        held.set(p.key, { ...was, next: { state: p.state, since } });
        continue;
      }
    }
    held.set(p.key, p);
    if (!was || was.src !== p.src) continue;
    if (p.count != null ? p.count > (was.count ?? p.count) : was.state !== p.state) out.push({ key: p.key, text: `${p.name} ${p.state}`, name: p.name, state: p.state, tone: p.tone, t });
  }
  return out;
}

/**
 * The aircraft being unloaded or loaded, not a hand on the switches: everything moves in one reading.
 * In the air: both batteries off, or three signs and lights at once. On the ground: both batteries
 * with four more.
 */
export function loading(add: DeckEvent[], onGround: boolean | null): boolean {
  const bats = add.filter((e) => /^bat[12]$/.test(e.key));
  if (onGround !== false) return bats.length === 2 && add.length >= 6;
  return (bats.length === 2 && bats.every((e) => e.state === "Off")) || add.filter((e) => /^(seatbelts|noSmoking|emerExitLt|light:beacon|parkBrake)$/.test(e.key)).length >= 3;
}
