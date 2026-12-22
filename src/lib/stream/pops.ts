/**
 * The stream designs' pop-ups: only what changed in the cockpit, each for 5 seconds. 1.23.2: every
 * change (lib/feed/cockpit.ts), at most four at once with the rest waiting their turn, and parts that
 * go together on one card. Types only from the other files, so the tests load it as it is.
 */
import type { DeckEvent } from "../feed/deck";
import type { PopUp } from "./parts";

export const POP_MS = 5_000;
export const POP_MAX = 4;
/** The icons' order in parts.ts (ICON): spoilers, gear, flaps, the autobrake's three, the plain aircraft, then the plain marks. */
const PLAIN = 6,
  MARK = { on: 7, off: 8, info: 9 } as const;

type Change = Pick<DeckEvent, "key" | "text"> & Partial<Pick<DeckEvent, "name" | "state" | "tone">>;

/** The pop-up for a cockpit change. The owner's icons where there is one, else a plain on or off mark. */
export function popOf(e: Change): PopUp {
  // an event without its own name and state: its text, the last word being the state
  const [, first, last] = /^(.*\S)\s+(\S+)$/.exec(e.text) ?? [null, "Cockpit", e.text];
  const name = e.name ?? first,
    text = e.state ?? last;
  const mark = MARK[e.tone ?? "info"];
  const icon =
    e.key === "flaps" ? (text === "Up" ? PLAIN : 2)
    : e.key === "gear" ? (text === "Down" ? 1 : PLAIN)
    : e.key === "speedbrake" ? (text === "Retracted" ? PLAIN : 0)
    : e.key === "autobrake" ? (({ Low: 3, "1": 3, Armed: 3, Medium: 4, "2": 4, "3": 4, Max: 5, "4": 5, "Max auto": 5, Off: PLAIN, Disarmed: PLAIN } as Record<string, number>)[text] ?? mark)
    : mark;
  return { key: e.key, icon, name, text };
}

/** Parts that go together: one card when they come to the same state. */
const GROUPS: [RegExp, string][] = [
  [/^eng[12]$/, "Engines 1 and 2"],
  [/^ap[12]$/, "Autopilots 1 and 2"],
  [/^light:landing[LR]$/, "Landing lights"],
  [/^bat[12]$/, "Batteries 1 and 2"],
  [/^pack[12]$/, "Packs 1 and 2"],
  [/^engIce[12]$/, "Engine anti-ice"],
  [/^door:/, "Doors"],
];
const groupOf = (key: string) => GROUPS.find(([re]) => re.test(key)) ?? null;

export interface Shown {
  pop: PopUp;
  /** The parts on the card. */
  keys: string[];
  /** When it leaves; null while it waits for a place. */
  until: number | null;
}

/** The cards on screen, oldest first. */
export const onScreen = (l: Shown[]) => l.filter((s) => s.until != null);

/**
 * The cards after these events, oldest first, the waiting ones last. `seen` holds every change met so
 * far; a new change of a part takes its card's place and starts its 5 s again.
 */
export function nextPops(list: Shown[], events: (Change & { t: number })[], seen: Set<string>, now: number): Shown[] {
  let out = list.filter((s) => s.until == null || s.until > now);
  for (const e of events) {
    const id = `${e.key}@${e.t}@${e.text}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const pop = popOf(e);
    const fresh = (s: Shown): number | null => (s.until == null ? null : now + POP_MS);
    const group = groupOf(e.key);
    const mate = group && out.find((s) => groupOf(s.keys[0]) === group && !s.keys.includes(e.key) && s.pop.text === pop.text);
    const own = out.find((s) => s.keys.includes(e.key));
    if (mate) {
      const both: Shown = { pop: { ...pop, key: mate.pop.key, name: group[1] }, keys: [...mate.keys, e.key], until: fresh(mate) };
      out = out.filter((s) => s !== own).map((s) => (s === mate ? both : s));
    } else if (own) out = out.map((s) => (s === own ? { pop, keys: [e.key], until: fresh(own) } : s));
    else out = [...out, { pop, keys: [e.key], until: null }];
  }
  let free = POP_MAX - onScreen(out).length;
  out = out.map((s) => (s.until == null && free-- > 0 ? { ...s, until: now + POP_MS } : s));
  return out.length === list.length && out.every((x, i) => x === list[i]) ? list : out;
}
