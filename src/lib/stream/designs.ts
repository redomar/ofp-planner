/**
 * 1.22.17: the seven stream designs and what each stream scene draws in them. A design is chosen
 * once for the whole stream (the gate settings); each source's link says which scene it is.
 */
import { chart, livery, poster, swiss } from "./poster";
import { classic, light, pass } from "./classic";
import { british } from "./british";
import { easyjet } from "./easyjet";
import { finnair } from "./finnair";
import { jordan } from "./jordan";
import { sas } from "./sas";
import { transavia } from "./transavia";
import { wizz } from "./wizz";
import { kit, type AirKey, type DrawOptions, type Kit, type Screens, type StreamFacts } from "./parts";

/** Livery has pages of their own for these; the others share one layout (poster.ts). */
const OWN: Partial<Record<AirKey, (p: Kit) => Screens>> = { ba: british, u2: easyjet, sk: sas, ay: finnair, rj: jordan, wz: wizz, hv: transavia };

export const DESIGNS = [
  { k: "livery", name: "Livery", css: "v", airs: ["ba", "u2", "lh", "sk", "sv", "ay", "rj", "wz", "hv"], note: "A look of its own for each airline.", draw: (p) => ((p.x.air && OWN[p.x.air]) || livery)(p) },
  { k: "pass", name: "Boarding pass", css: "t", airs: null, note: "Real ticket stock; your landing is stamped on it.", draw: pass },
  { k: "poster", name: "Jet-age poster", css: "j", airs: null, note: "A six-ink travel poster.", draw: poster },
  { k: "chart", name: "Approach chart", css: "c", airs: null, note: "The plate from your flight bag, on folded paper.", draw: chart },
  { k: "light", name: "Classic, light touch", css: "k l", airs: ["ba", "u2", "lh", "sk", "sv", "ay", "rj", "wz", "hv"], note: "The sim fills the screen, with one thin strip.", draw: light },
  { k: "classic", name: "Classic", css: "k", airs: ["ba", "u2", "lh", "sk", "sv", "ay", "rj", "wz", "hv"], note: "Your look from before 1.22, redrawn.", draw: classic },
  { k: "swiss", name: "Swiss", css: "h", airs: ["lx", "ba", "u2", "lh", "sk", "sv", "ay", "rj", "wz", "hv"], note: "A strict grid: black, white and one colour.", draw: swiss },
] as const satisfies readonly { k: string; name: string; css: string; airs: readonly AirKey[] | null; note: string; draw: (p: Kit) => Screens }[];
export type DesignKey = (typeof DESIGNS)[number]["k"];
export const isDesign = (v: string | null | undefined): v is DesignKey => DESIGNS.some((d) => d.k === v);

/** The stream's scenes. Screen Share is there so its source can have a link too: it draws nothing. */
export const STREAM_SCENES = [
  { k: "start", name: "Start" },
  { k: "preview", name: "Flight Preview" },
  { k: "share", name: "Screen Share" },
  { k: "flying", name: "Flying" },
  { k: "cinematic", name: "Cinematic" },
  { k: "brb", name: "BRB" },
  { k: "ending", name: "Ending" },
] as const;
export type StreamScene = (typeof STREAM_SCENES)[number]["k"];
export const isScene = (v: string | null | undefined): v is StreamScene => STREAM_SCENES.some((s) => s.k === v);

/** What the owner picks for the stream. Short in the link and the relay: "livery.top.tapes.arr.nocr". */
export interface StreamDesign {
  design: DesignKey;
  flying: "bottom" | "top" | "iconic";
  tapes: boolean;
  /** "both": the connections, then the arrivals, in turn. */
  list: "both" | "none" | "connections" | "arrivals";
  /** A window for the game on the Ending. */
  window: boolean;
  credits: boolean;
  /** The radio in the Flying scene: in the strip, on a line of its own at the other edge, or not. */
  radio: "strip" | "own" | "right" | "off";
  /** The steps of the flight (taken off, top of descent, …) as they come. */
  signs: boolean;
  /** Flying at the size it had before 1.24.5. */
  big: boolean;
}
export const DEFAULT_DESIGN: StreamDesign = { design: "livery", flying: "bottom", tapes: false, list: "both", window: false, credits: true, radio: "strip", signs: true, big: false };
export function designFrom(v: string | null | undefined): StreamDesign {
  const [k, ...t] = (v ?? "").split(".");
  if (!isDesign(k)) return DEFAULT_DESIGN;
  return { design: k, flying: t.includes("top") ? "top" : t.includes("icon") ? "iconic" : "bottom", tapes: t.includes("tapes"), list: t.includes("conn") ? "connections" : t.includes("arr") ? "arrivals" : t.includes("nolist") ? "none" : "both", window: t.includes("win"), credits: !t.includes("nocr"), radio: t.includes("rown") ? "own" : t.includes("rtr") ? "right" : t.includes("norad") ? "off" : "strip", signs: !t.includes("nosign"), big: t.includes("big") };
}
/** "" for the default, so nothing is written for a stream that hasn't chosen. */
export function designTo(d: StreamDesign): string {
  const s = [d.design, d.flying === "top" && "top", d.flying === "iconic" && "icon", d.tapes && "tapes", d.list === "connections" && "conn", d.list === "arrivals" && "arr", d.list === "none" && "nolist", d.window && "win", !d.credits && "nocr", d.radio === "own" && "rown", d.radio === "right" && "rtr", d.radio === "off" && "norad", !d.signs && "nosign", d.big && "big"].filter(Boolean).join(".");
  return s === DEFAULT_DESIGN.design ? "" : s;
}

/** The airline's version of a design; Livery without one is drawn as Classic (it would wear another airline's shapes). */
export function designFor(k: DesignKey, air: AirKey | null) {
  const d = DESIGNS.find((x) => x.k === k)!;
  return k === "livery" && !(air && (d.airs as readonly string[]).includes(air)) ? DESIGNS.find((x) => x.k === "classic")! : d;
}

/** The list the Ending shows now: with both in turn, the one whose turn it is, or the only one with flights. */
export function listNow(list: StreamDesign["list"], turn: "dep" | "arr", x: Pick<StreamFacts, "connections" | "arrivals">): DrawOptions["list"] {
  if (list !== "both") return list;
  if (!x.connections.length || !x.arrivals.length) return x.arrivals.length ? "arrivals" : "connections";
  return turn === "arr" ? "arrivals" : "connections";
}

/** One screen as HTML, 1920 x 1080. `landing`: just touched down, so Flying shows the landing. `turn`: whose turn it is when the Ending shows both lists. */
export function drawScreen(scene: StreamScene, sd: StreamDesign, x: StreamFacts, o: Pick<DrawOptions, "pops" | "sample" | "proj" | "sign" | "lights" | "paper"> & { landing?: boolean; turn?: "dep" | "arr" }): string {
  if (scene === "share") return "";
  const d = designFor(sd.design, x.air);
  const p = kit(x, { ...o, strip: sd.flying === "top" ? "top" : "bottom", iconic: sd.flying === "iconic", list: listNow(sd.list, o.turn ?? "dep", x), turns: sd.list === "both", window: sd.window, credits: sd.credits, radio: sd.radio, small: scene === "flying" && !sd.big });
  const s = d.draw(p);
  /** Flying, with what every design has over it: the radio's own line, the pop-ups, the step of the flight. */
  const flying = () => {
    const main = o.landing ? s.L() : sd.flying === "iconic" ? s.I() : s.F();
    const up = /class="slim [^"]*\bup\b/.test(main);
    // no strip to go in (Iconic, and some landings): on its own line
    const own = sd.radio === "own" || sd.radio === "right" || (sd.radio === "strip" && !main.includes('class="s-rd"')) ? p.own(up ? "bottom" : "top") : "";
    // each in a place of its own, always there: a pop-up coming or going doesn't start the sign again
    const over = `<div class="${d.css === "v" ? `v-air a-${p.known}` : "over"}"><div>${own}</div><div>${p.signs((up ? 1 : 0) + (own && !up ? 1 : 0))}</div></div>`;
    return over + main + (o.pops.length ? s.O() : "");
  };
  const html =
    scene === "start" ? s.S()
    : scene === "preview" ? s.P()
    : scene === "brb" ? s.B()
    : scene === "ending" ? s.E()
    : scene === "cinematic" ? (sd.tapes ? (d.css === "v" ? `<div class="v-air a-${p.known}">${p.cock()}</div>` : p.cock()) : s.C())
    : flying();
  const air = d.airs ? (x.air && (d.airs as readonly string[]).includes(x.air) ? x.air : d.k === "swiss" ? "lx" : "ba") : "ba";
  return `<div class="s ${d.css} air-${air}${p.o.small ? " sz" : ""}">${html}</div>`;
}
