/**
 * 1.22.17: the stream designs' pop-ups: only what changed in the cockpit, each for 5 seconds. Types
 * only from the other files, so the tests load it as it is.
 */
import type { DeckEvent } from "../feed/deck";
import type { PopUp } from "./parts";

export const POP_MS = 5_000;
/** The icons' order in parts.ts (ICON): spoilers, gear, flaps, the autobrake's three, the plain aircraft. */
const PLAIN = 6;

/** The pop-up for a cockpit change; null for the ones that have none (lights, autopilot, RTO). */
export function popOf(e: Pick<DeckEvent, "key" | "text">): PopUp | null {
  const v = e.text.replace(/^\S+\s+/, "");
  const word = v.charAt(0) + v.slice(1).toLowerCase();
  switch (e.key) {
    case "flaps":
      return { key: e.key, icon: v === "UP" ? PLAIN : 2, name: "Flaps", text: /^\d+$/.test(v) ? v : word };
    case "gear":
      return { key: e.key, icon: v === "DOWN" ? 1 : PLAIN, name: "Landing gear", text: word };
    case "speedbrake":
      return { key: e.key, icon: v === "RETRACTED" ? PLAIN : 0, name: "Spoilers", text: word };
    case "autobrake": {
      if (v === "RTO") return null;
      const [icon, text] = ({ LO: [3, "Low"], "1": [3, "1"], MED: [4, "Medium"], "2": [4, "2"], "3": [4, "3"], MAX: [5, "Max"], "4": [5, "4"], "MAX AUTO": [5, "Max auto"], ARMED: [3, "Armed"], OFF: [PLAIN, "Off"], DISARM: [PLAIN, "Disarmed"] } as Record<string, [number, string]>)[v] ?? [PLAIN, word];
      return { key: e.key, icon, name: "Autobrake", text };
    }
    default:
      return null;
  }
}

export interface Shown {
  pop: PopUp;
  /** The change it is for, so the same one isn't shown again. */
  id: string;
  until: number;
}

/**
 * The pop-ups on screen after these events, oldest first. `seen` holds every change met so far; a new
 * change of the same part takes its card's place and starts its 5 s again.
 */
export function nextPops(shown: Shown[], events: DeckEvent[], seen: Set<string>, now: number): Shown[] {
  let out = shown.filter((s) => s.until > now);
  for (const e of events) {
    const id = `${e.key}@${e.t}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const pop = popOf(e);
    if (!pop) continue;
    const s = { pop, id, until: now + POP_MS };
    out = out.some((x) => x.pop.key === pop.key) ? out.map((x) => (x.pop.key === pop.key ? s : x)) : [...out, s];
  }
  return out.length === shown.length && out.every((x, i) => x === shown[i]) ? shown : out;
}
