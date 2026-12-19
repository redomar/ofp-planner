/**
 * 1.22.13: what the HUD and its sources show, as one setting of the gate screen ("hud=" in links,
 * relayed to the OBS sources through OFP Tower with the other settings, so a change reaches OBS live).
 * Written short: only what differs from the defaults, e.g. "-next,-wind,+flap,map=tr,l=k".
 * Everything is on by default except the split-flap strip, the map and "nothing moves".
 * Look options in a source's own link (hud.flap, hud.mk…) still apply where this leaves the default.
 */
import type { HudLamps, HudSeg } from "./looks";

/** The switches, in the order the settings list them. */
export const HUD_SWITCHES = [
  // the top bar
  "next",
  "dis",
  "eta",
  "td",
  "xpdr",
  "txrx",
  "coms",
  "stations",
  // the ticker
  "flight",
  "wind",
  "fuel",
  "endurance",
  "vsplan",
  "wx",
  "log",
  "clock",
  // the rest
  "lamps",
  "moments",
  "m_airborne",
  "m_cruise",
  "m_tdwarn",
  "m_descent",
  "m_approach",
  "m_goaround",
  "m_touchdown",
  "m_onblocks",
  "toasts",
  "flap",
  "map",
  "still",
] as const;
export type HudSwitch = (typeof HUD_SWITCHES)[number];
/** Off unless switched on. */
const OFF_BY_DEFAULT: HudSwitch[] = ["flap", "map", "still"];

export type MapPos = "tl" | "tr" | "br";
export interface HudPrefs {
  /** Switches that differ from their default (true = on). */
  set: Partial<Record<HudSwitch, boolean>>;
  /** The lights and signs' style, the transponder mode's style, the map's corner, the Cinematic gradient (%). */
  lamps: HudLamps | null;
  seg: HudSeg | null;
  map: MapPos | null;
  dark: number | null;
}

export const NO_HUD_PREFS: HudPrefs = { set: {}, lamps: null, seg: null, map: null, dark: null };

/** Whether a switch is on. */
export const hudOn = (p: HudPrefs, k: HudSwitch): boolean => p.set[k] ?? !OFF_BY_DEFAULT.includes(k);

export function hudPrefsFrom(v: string | null | undefined): HudPrefs {
  const out: HudPrefs = { set: {}, lamps: null, seg: null, map: null, dark: null };
  for (const t of (v ?? "").split(",").slice(0, 60)) {
    const m = /^([+-])([a-z_]{2,12})$/.exec(t);
    if (m && (HUD_SWITCHES as readonly string[]).includes(m[2])) {
      const k = m[2] as HudSwitch;
      const on = m[1] === "+";
      if (on !== !OFF_BY_DEFAULT.includes(k)) out.set[k] = on;
      else delete out.set[k];
      continue;
    }
    const [a, b] = t.split("=");
    if (a === "l" && /^[ghijk]$/.test(b ?? "")) out.lamps = b as HudLamps;
    else if (a === "m" && /^[hijk]$/.test(b ?? "")) out.seg = b as HudSeg;
    else if (a === "map" && /^(tl|tr|br)$/.test(b ?? "")) out.map = b as MapPos;
    else if (a === "d" && /^\d{1,2}$/.test(b ?? "")) out.dark = Math.max(0, Math.min(80, Number(b)));
  }
  return out;
}

export function hudPrefsTo(p: HudPrefs): string {
  const out: string[] = [];
  for (const k of HUD_SWITCHES) {
    const v = p.set[k];
    if (v != null && v !== !OFF_BY_DEFAULT.includes(k)) out.push(`${v ? "+" : "-"}${k}`);
  }
  if (p.lamps && p.lamps !== "g") out.push(`l=${p.lamps}`);
  if (p.seg && p.seg !== "h") out.push(`m=${p.seg}`);
  if (p.map && p.map !== "tl") out.push(`map=${p.map}`);
  if (p.dark != null && p.dark !== 40) out.push(`d=${p.dark}`);
  return out.join(",");
}

/** A switch changed, written back. */
export const withSwitch = (p: HudPrefs, k: HudSwitch, on: boolean): HudPrefs => ({ ...p, set: { ...p.set, [k]: on } });

/** The groups the settings show, each switch with its one-line note. */
export const HUD_GROUPS: { k: string; name: string; items: [HudSwitch, string, string][] }[] = [
  {
    k: "top",
    name: "Top bar",
    items: [
      ["next", "NEXT", "The next fix on the route."],
      ["dis", "DIS", "How far it is."],
      ["eta", "ETA", "When you land."],
      ["td", "T/D", "Distance and time to the top of descent (from the flight computer)."],
      ["xpdr", "Transponder", "The squawk, and its mode over it (TA/RA, ALT, STBY)."],
      ["txrx", "TX / RX", "Lit while you transmit and while you hear someone."],
      ["coms", "COM1 / COM2", "The two radio frequencies."],
      ["stations", "Station names", "Who is on each frequency (SayIntentions, else VATSIM)."],
    ],
  },
  {
    k: "ticker",
    name: "Ticker",
    items: [
      ["flight", "Flight", "The callsign, the route and the distance to go, on the left."],
      ["wind", "Wind", "The wind where you are."],
      ["fuel", "Fuel", "Fuel on board."],
      ["endurance", "Endurance", "How long the fuel lasts at this flow, after it."],
      ["vsplan", "Against the plan", "Over or under the SimBrief plan here, from 50 kg."],
      ["wx", "Destination weather", "The temperature and the weather where you land."],
      ["log", "What's happened", "Off blocks, airborne, top of climb, and on."],
      ["clock", "Clock", "UTC, on the right."],
    ],
  },
  {
    k: "moments",
    name: "Moment signs",
    items: [
      ["moments", "All moment signs", "The yellow signs under the bar, at each step of the flight."],
      ["m_airborne", "Airborne", "Lift-off, with the runway."],
      ["m_cruise", "Cruise", "Reaching the cruise level."],
      ["m_tdwarn", "Descend in …", "About ten minutes before the top of descent."],
      ["m_descent", "Descent", "Passing the top of descent."],
      ["m_approach", "Approach", "Starting the approach."],
      ["m_goaround", "Go-around", "A missed approach or a touch-and-go."],
      ["m_touchdown", "Touchdown", "The landing rate, g and bounces."],
      ["m_onblocks", "On blocks", "At the gate, with the block time."],
    ],
  },
  {
    k: "more",
    name: "Lights, pop-ups and extras",
    items: [
      ["lamps", "Lights and signs", "The outside lights and cabin signs that are on, by the clock."],
      ["toasts", "Cockpit pop-ups", "A short note when flaps, gear, autopilot and so on change."],
      ["flap", "Split-flap strip", "The bar's facts as split-flap tiles under it."],
      ["map", "Map in the HUD", "The route and where you are (the Map source does the same on its own)."],
      ["still", "Nothing moves", "The ticker stands still; for OBS, which ignores reduce-motion."],
    ],
  },
];

/** "top bar 7/8 · ticker 6/8 · signs 9/9 · lights on · pop-ups on · flap off · map off". */
export function hudSummary(p: HudPrefs): string {
  const count = (g: string) => {
    const it = HUD_GROUPS.find((x) => x.k === g)!.items;
    return `${it.filter(([k]) => hudOn(p, k)).length}/${it.length}`;
  };
  const onOff = (k: HudSwitch) => (hudOn(p, k) ? "on" : "off");
  return [`top bar ${count("top")}`, `ticker ${count("ticker")}`, `signs ${hudOn(p, "moments") ? count("moments") : "off"}`, `lights ${onOff("lamps")}`, `pop-ups ${onOff("toasts")}`, `flap ${onOff("flap")}`, `map ${onOff("map")}`].join(" · ");
}
