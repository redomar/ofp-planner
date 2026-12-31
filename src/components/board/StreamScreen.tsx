"use client";

/**
 * 1.22.17: one scene of the stream in the design chosen on the Gate page. The drawings (lib/stream)
 * are HTML text; a new reading changes only the parts of the page that differ, so pictures and maps
 * aren't loaded or drawn again. Everything outside the drawing, and each window for the sim, is
 * see-through on the stream; a preview (`sample`) shows example pictures there.
 */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "@/app/stream.css";
import "@/app/stream-air.css";
import { fmsTd, type DeckEvent } from "@/lib/feed/deck";
import { useStationAt } from "@/lib/feed/useStations";
import type { TrafficRow } from "@/lib/feed/traffic";
import { FLIP_DEFAULT_S, look, sideAt } from "@/lib/board/looks";
import { cityName } from "@/lib/data/flight";
import { designFrom, drawScreen, type StreamScene } from "@/lib/stream/designs";
import { POLE } from "@/lib/stream/finnair";
import { EUROPE, type BoardLine, type PopUp, type RadioNow, type Sign, type StreamFacts } from "@/lib/stream/parts";
import { nextPops, onScreen, type Shown } from "@/lib/stream/pops";
import { projectionOf, worldPaths } from "@/lib/stream/world";
import { useOutlines } from "@/lib/outlines";
import { localClock } from "./GateScreen";
import { liveFacts, useKeptEnding, type ViewProps } from "./GateViews";
import { momentOf, SIGN_MS } from "./moments";
import { radioNow, streamFacts, type FactsInput } from "./streamFacts";
import { streamFonts } from "./streamFonts";
import { TrafficPlaces, useBoard } from "./TrafficViews";
import { useCityLights } from "./useCityLights";
import { usePaperMap } from "./usePaperMap";

type Props = Omit<ViewProps, "scene"> & { scene: StreamScene; design: string; sample?: boolean; pops?: PopUp[]; sign?: Sign | null };

/* ---------- drawing ---------- */

/** Makes `a` (on the page) the same as `b`, keeping every element that is still the same kind. */
function morph(a: Element, b: Element) {
  for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
  for (const at of b.attributes) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  const an = [...a.childNodes],
    bn = [...b.childNodes];
  bn.forEach((n, i) => {
    const o = an[i];
    if (!o) a.appendChild(n);
    else if (o.nodeName !== n.nodeName) a.replaceChild(n, o);
    else if (n instanceof Element) morph(o as Element, n);
    else if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue;
  });
  an.slice(bn.length).forEach((n) => n.remove());
}

/** Text marked "fit" is made smaller until it fits its box (Rio de Janeiro where Larnaca was drawn). */
function fit(root: Element) {
  for (const e of root.querySelectorAll<HTMLElement>(".fit")) {
    for (let i = 0; i < 4 && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0; i++) e.style.fontSize = `${((parseFloat(getComputedStyle(e).fontSize) * e.clientWidth) / e.scrollWidth) * 0.995}px`;
  }
}

/** The windows for the sim cut out of everything drawn: a clip path in the 1920 x 1080 picture. */
function cutOut(s: HTMLElement) {
  const holes = [...s.querySelectorAll<HTMLElement>(".win")].map((w) => {
    let m = new DOMMatrix().translate(w.clientLeft, w.clientTop);
    for (let e: HTMLElement | null = w; e && e !== s; e = e.offsetParent as HTMLElement | null) {
      const c = getComputedStyle(e),
        p = e.offsetParent as HTMLElement | null;
      if (c.transform !== "none") {
        const [ox, oy] = c.transformOrigin.split(" ").map(parseFloat);
        m = new DOMMatrix().translate(ox, oy).multiply(new DOMMatrix(c.transform)).translate(-ox, -oy).multiply(m);
      }
      m = new DOMMatrix().translate(e.offsetLeft + (p && p !== s ? p.clientLeft : 0), e.offsetTop + (p && p !== s ? p.clientTop : 0)).multiply(m);
    }
    const c = getComputedStyle(w),
      W = w.clientWidth,
      H = w.clientHeight;
    const r = [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomRightRadius, c.borderBottomLeftRadius].map((v) => Math.max(0, parseFloat(v) - w.clientLeft));
    const at = (x: number, y: number) => {
      const q = m.transformPoint({ x, y });
      return `${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
    };
    const arc = (k: number, x: number, y: number) => `A${r[k]} ${r[k]} ${((Math.atan2(m.b, m.a) * 180) / Math.PI).toFixed(2)} 0 1 ${at(x, y)}`;
    return `M${at(r[0], 0)}L${at(W - r[1], 0)}${arc(1, W, r[1])}L${at(W, H - r[2])}${arc(2, W - r[2], H)}L${at(r[3], H)}${arc(3, 0, H - r[3])}L${at(0, r[0])}${arc(0, r[0], 0)}Z`;
  });
  s.style.clipPath = holes.length ? `path(evenodd, "M0 0H1920V1080H0Z${holes.join("")}")` : "";
}

/* ---------- the map's outline ---------- */

interface DrawnMap {
  land: string;
  borders: string;
}
let drawn: Promise<DrawnMap | null> | null = null;
function useEurope(on: boolean): DrawnMap | null {
  const [m, setM] = useState<DrawnMap | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    drawn ??= fetch("/stream/map.json")
      .then((r) => (r.ok ? (r.json() as Promise<DrawnMap>) : null))
      .catch(() => null);
    void drawn.then((v) => {
      if (v) {
        if (live) setM(v);
      } else drawn = null;
    });
    return () => {
      live = false;
    };
  }, [on]);
  return m;
}

/* ---------- pop-ups ---------- */

/** What changed in the cockpit, for 5 s each. What had already happened when the page opened isn't shown. */
function usePops(events: DeckEvent[] | null | undefined, on: boolean): PopUp[] {
  const [shown, setShown] = useState<Shown[]>([]);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const list = events ?? [];
    if (!seen.current) {
      seen.current = new Set();
      nextPops([], list, seen.current, 0);
      return;
    }
    setShown((s) => nextPops(s, list, seen.current!, Date.now()));
  }, [events]);
  const until = shown.length ? Math.min(...onScreen(shown).map((s) => s.until!)) : null;
  useEffect(() => {
    if (until == null) return;
    const id = setTimeout(() => setShown((s) => nextPops(s, [], seen.current ?? new Set(), Date.now())), Math.max(0, until - Date.now()) + 20);
    return () => clearTimeout(id);
  }, [until]);
  return useMemo(() => (on ? onScreen(shown).map((s) => s.pop) : []), [shown, on]);
}

/* ---------- the steps of the flight ---------- */

/** The HUD's signs, in the words of the stream designs. The touchdown has its card already. */
function signOf(p: Props, x: StreamFacts): Sign | null {
  const live = p.live,
    s = live?.last;
  if (!live || !s) return null;
  const plan = p.plan ?? null;
  // the top of descent ahead: only the flight computer's, as in the HUD
  const fms = fmsTd(s, live.phase, p.mcdu ?? null, p.probe ?? null);
  const td = fms?.fms ? fms : null;
  const lf = liveFacts(p.flight, p.state, live, p.now, plan, p.mcdu ?? null, p.probe ?? null);
  const m = momentOf({ ...p, td, toGo: lf.toGo, arrives: lf.arrives });
  const runway = m && /^RWY /.test(m.tag) ? m.tag.slice(4) : null;
  switch (m?.kind) {
    case "m_airborne":
      return { title: "Taken off", detail: `from ${x.from}`, runway, way: -1 };
    case "m_cruise":
      return { title: "Cruising", detail: `at ${x.big}`, way: 0 };
    case "m_tdwarn":
      return td && { title: "Top of descent", detail: `in ${Math.round(td.nm)} nm`, way: 0 };
    case "m_descent":
      return { title: "Top of descent", detail: `now down to ${x.to}`, way: 1 };
    case "m_approach":
      return { title: "On approach", detail: `to ${x.to}`, runway, way: 1 };
    case "m_goaround":
      return { title: "Going around", detail: `at ${x.to}`, runway, way: -1 };
    case "m_onblocks":
      return { title: "On stand", detail: `in ${x.to}`, way: 0 };
  }
  const out = live.stamps.out;
  return !m && out != null && live.stamps.off == null && s.t - out >= 0 && s.t - out < SIGN_MS ? { title: "Off blocks", detail: `on the way to ${x.to}`, way: 0 } : null;
}

/** The previews' example radio: no real station. */
const EXAMPLE_RADIO: RadioNow = { com: "COM 1", freq: "118.950", station: "Example Radar", tx: false, rx: true, also: null };

/** No new reading for this long (the link gone, the sim in its replay): nobody is talking, and no step is news. */
const QUIET_MS = 8_000;
function useQuiet(last: unknown): boolean {
  const [old, setOld] = useState<unknown>(null);
  useEffect(() => {
    if (!last) return;
    const id = setTimeout(() => setOld(last), QUIET_MS);
    return () => clearTimeout(id);
  }, [last]);
  return !!last && old === last;
}

/* ---------- the screen ---------- */

export function StreamScreen(p: Props) {
  const sd = designFrom(p.design);
  // the connections and arrivals read VATSIM, IVAO and the sim's traffic: only where they are shown
  return p.scene === "ending" && sd.list !== "none" ? <WithList {...p} /> : <Drawn {...p} />;
}

const WORDS: Partial<Record<TrafficRow["status"], string>> = { "ON BLOCKS": "On stand", "AT GATE": "At gate" };
const LISTS = { dep: { ...look("ending"), side: "dep" as const }, arr: { ...look("ending"), side: "arr" as const } };
/** The connections and the arrivals at the destination, read from the same feeds; the design's setting says which show. */
function WithList(p: Props) {
  const { airports } = useContext(TrafficPlaces);
  const at = { f: p.flight, live: p.live, now: p.now, arrives: null, towerTraffic: p.towerTraffic, stands: p.stands, preview: p.preview };
  const dep = useBoard({ ...at, look: LISTS.dep }, 9, true);
  const arr = useBoard({ ...at, look: LISTS.arr }, 9, true);
  const lines = (board: typeof dep): BoardLine[] =>
    board.rows
      .filter((r) => !r.me && r.t != null)
      .slice(0, 8)
      .map((r) => {
        const o = r.other ? airports?.get(r.other) : null;
        const st = WORDS[r.status] ?? r.status.charAt(0) + r.status.slice(1).toLowerCase();
        return { time: localClock(r.t!, p.flight.to.tz), where: (o && (cityName(o) ?? o.name)) || r.other || "", flight: r.callsign, note: board.side === "dep" && r.gate ? `Gate ${r.gate}` : st };
      });
  return <Drawn {...p} lists={{ connections: lines(dep), arrivals: lines(arr) }} />;
}

function Drawn({ lists, ...p }: Props & { lists?: FactsInput["lists"] }) {
  const sd = designFrom(p.design);
  const kept = useKeptEnding(p.flight);
  const popped = usePops(p.events, p.scene === "flying" && !p.sample);
  const pops = p.pops ?? popped;
  const flying = p.scene === "flying";
  const quiet = useQuiet(p.live?.last);
  const heard = flying && sd.radio !== "off" ? (p.sample ? EXAMPLE_RADIO : radioNow(p.live?.last?.radio)) : null;
  const named = useStationAt(heard && !heard.station ? heard.freq : null, [p.flight.from.icao, p.flight.to.icao], p.live?.last ?? null);
  const radio = heard && { ...heard, station: heard.station ?? named, tx: heard.tx && !quiet, rx: heard.rx && (!quiet || !!p.sample) };
  const x = streamFacts(p.scene, { radio, flight: p.flight, state: p.state, now: p.now, wx: p.wx, live: p.live, plan: p.plan ?? null, summary: p.summary ?? null, probe: p.probe ?? null, mcdu: p.mcdu ?? null, kept, lists });
  const sign = p.sample ? (p.sign ?? null) : flying && sd.signs && !quiet ? signOf(p, x) : null;
  const landing = p.scene === "flying" && x.landed && (p.live?.phase === "landed" || p.live?.phase === "taxiIn");

  const proj = sd.design === "livery" && x.air === "ay" ? POLE : projectionOf(JSON.stringify(x.route), p.scene === "brb" || (p.scene === "preview" && (sd.design === "chart" || sd.design === "poster" || sd.design === "classic")));
  const mapped = p.scene === "start" || p.scene === "preview" || p.scene === "brb" || p.scene === "ending";
  const europe = useEurope(mapped && proj === EUROPE);
  const lights = useCityLights(p.scene === "preview" && sd.design === "livery" && x.air === "wz", x.route ?? [x.p, x.q], proj, x.utc);
  const [land, setLand] = useState("");
  const paper = usePaperMap(p.scene === "preview" && sd.design === "livery" && x.air === "hv", x.route ?? [x.p, x.q], proj, land);
  return (
    <>
      {mapped && proj !== EUROPE ? <WorldMap proj={proj} onLand={setLand} /> : mapped && europe && <Outline w={EUROPE.w} h={EUROPE.h} {...europe} onLand={setLand} />}
      <Canvas html={drawScreen(p.scene, sd, x, { pops, sign, sample: !!p.sample, proj, lights, paper, landing, turn: sideAt({ side: "flip", flipS: FLIP_DEFAULT_S }, p.now) })} cut={!p.sample} label={`${p.scene}: ${x.flight}, ${x.from} to ${x.to}`} />
    </>
  );
}

function WorldMap({ proj, onLand }: { proj: ReturnType<typeof projectionOf>; onLand: (land: string) => void }) {
  const o = useOutlines();
  const d = useMemo(() => (o ? worldPaths(o, proj) : { land: "", borders: "" }), [o, proj]);
  return <Outline w={proj.w} h={proj.h} {...d} onLand={onLand} />;
}

/** The outline once, for every map on the screen. */
function Outline({ w, h, land, borders, onLand }: DrawnMap & { w: number; h: number; onLand: (land: string) => void }) {
  useEffect(() => onLand(land), [land, onLand]);
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        <symbol id="sd-geo" viewBox={`0 0 ${w} ${h}`} overflow="visible">
          <rect x={-w} y={-h} width={w * 3} height={h * 3} fill="var(--sea)" />
          <path d={land} fill="var(--land)" fillRule="evenodd" stroke="var(--coast, none)" strokeWidth="var(--cw, 6px)" strokeDasharray="var(--stitch, none)" vectorEffect="non-scaling-stroke" />
          <path d={borders} fill="none" stroke="var(--bor)" />
        </symbol>
      </defs>
    </svg>
  );
}

function Canvas({ html, cut, label }: { html: string; cut: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const t = document.createElement("template");
    t.innerHTML = `<div>${html}</div>`;
    const next = t.content.firstElementChild!;
    // another design or airline starts from an empty page
    if (el.firstElementChild?.className !== next.firstElementChild?.className) el.replaceChildren();
    [...el.childNodes].slice(1).forEach((n) => n.remove());
    if (!el.firstElementChild) el.append(...next.childNodes);
    else if (next.firstElementChild) morph(el.firstElementChild, next.firstElementChild);
    const s = el.firstElementChild as HTMLElement | null;
    if (!s) return;
    const finish = () => {
      fit(s);
      if (cut) cutOut(s);
    };
    finish();
    // the faces come in after the first draw: the fitting again with them
    let live = true;
    if (document.fonts.status !== "loaded") void document.fonts.ready.then(() => live && finish());
    return () => {
      live = false;
    };
  }, [html, cut]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => page.current && (page.current.style.transform = `scale(${el.clientWidth / 1920})`);
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className={`sd-frame ${streamFonts}`} role="img" aria-label={label}>
      <div ref={page} className="sd" />
    </div>
  );
}
