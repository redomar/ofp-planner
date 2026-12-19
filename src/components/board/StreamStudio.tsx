"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { allStages, PRESETS, STAGES, type GateFlight, type GateState, type SceneRule, type StageTurns } from "@/lib/board/gate";
import {
  BACKS,
  look,
  shownBacks,
  layersTo,
  MAX_ALTS,
  MAX_LAYERS,
  MAX_STEPS,
  SHOWS_VS,
  HUD_LAMPS,
  CINE_DARKS,
  CINE_DARK,
  HUD_SEGS,
  TRAFFIC_STYLES,
  FLIP_EVERY,
  lookFrom,
  lookTo,
  TRAFFIC_VIEWS,
  SIZES,
  STEP_DEFAULT_S,
  STEP_MAX_S,
  STEP_MIN_S,
  turnsFrom,
  turnsTo,
  turning,
  VIEW_GROUPS,
  VIEW_INFO,
  type Layers,
  type Look,
  type LookPos,
  type ShownView,
  type Turns,
} from "@/lib/board/looks";
import { viewStage, type FlightState, type ViewStage } from "@/lib/feed/core";
import type { FlightFeed } from "@/lib/feed/useFlightFeed";
import { GateViewScreen, MiniScreen, sampleDeck, sampleLive } from "./GateViews";
import { useShownStep } from "./useShownStep";
import { cx, radioKeys, roving } from "../ui";
import type { GateWx } from "./GateScreen";

/**
 * The Stream studio (1.12): what each OBS scene shows at each stage of the flight. Scenes on the
 * left (like OBS's own Scenes dock), the chosen scene's flight as a timeline in the middle, what
 * OBS shows on the right. A stage opens the look editor: every view, its size and corner, the flip
 * card's back sides, up to three layers.
 */

export const STAGE_INFO: Record<ViewStage, { name: string; when: string }> = {
  ready: { name: "At the gate", when: "until the aircraft moves" },
  taxi: { name: "Taxi", when: "push-back to wheels off" },
  climb: { name: "Climb", when: "wheels off to the cruise level" },
  cruise: { name: "Cruise", when: "at the cruise level, and the descent above FL100" },
  approaching: { name: "Approaching", when: "below FL100 with the seatbelt sign on, to the stand" },
  arrived: { name: "Arrived", when: "engines and seatbelt sign off, or 2 min after the sign goes off" },
};

/** -1: "any other scene" (the stage table); 0…: a named OBS scene. */
type SceneIx = number;
const OTHER = -1;

const MY_LOOKS = "ofp:my-looks";
type MyLook = { name: string; token: string };
function readMyLooks(): MyLook[] {
  try {
    const v = JSON.parse(localStorage.getItem(MY_LOOKS) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x?.name === "string" && typeof x?.token === "string" && turnsFrom(x.token)).slice(0, 24) : [];
  } catch {
    return [];
  }
}
function writeMyLooks(v: MyLook[]) {
  try {
    localStorage.setItem(MY_LOOKS, JSON.stringify(v));
  } catch {
    /* private window: they last for this page */
  }
}

const lookName = (l: Look) => VIEW_INFO[l.v].name;
const sizeName = (l: Look) => (VIEW_INFO[l.v].kind === "screen" ? "Full screen" : SIZES.find((s) => s.k === l.size)!.name);
const layersName = (ls: Layers) => ls.map(lookName).join(" + ");
const codes = (ls: Layers) => ls.map((l) => VIEW_INFO[l.v].code).join("+");
/** 1.14: a stage's first look (its rotation's first step). */
const first = (t: Turns) => t[0].alts[0];
/** The picker's group a view is in. */
const groupOf = (v: ShownView) => VIEW_GROUPS.find((g) => g.views.includes(v))?.k ?? "screens";
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const turnsName = (t: Turns) => (turning(t) ? `Rotation: ${t.map((st) => `${st.alts.map(layersName).join(" / ")} ${mmss(st.secs)}`).join(" → ")}` : layersName(first(t)));
const turnsCodes = (t: Turns) => (turning(t) ? t.map((st) => st.alts.map(codes).join("/")).join(" → ") : codes(first(t)));

export function ScenesPreview({
  gate,
  flight,
  now,
  wx,
  feed,
  rehearsing,
  canRehearse,
  onRehearse,
  rehearseStrip,
  arrived,
  onPatch,
  onLook,
}: {
  gate: GateState;
  flight: GateFlight;
  now: number;
  wx: GateWx | null;
  feed: FlightFeed;
  /** The preview plays the recorded flight (this page only). */
  rehearsing: boolean;
  canRehearse: boolean;
  onRehearse: (play: boolean) => void;
  /** The timed rehearse strip (OUT · OFF · ON · IN), in its fold-out. */
  rehearseStrip: ReactNode;
  /** "Write to my Logbook", beside the preview once arrived. */
  arrived: ReactNode;
  onPatch: (p: Partial<GateState>) => void;
  /** The look the preview shows (for Send to OBS's "This look only"). */
  onLook?: (token: string) => void;
}) {
  const [sel, setSel] = useState<SceneIx>(OTHER);
  const [pv, setPv] = useState<ViewStage | null>(null);
  const [pvBack, setPvBack] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ scene: SceneIx; stage: ViewStage } | null>(null);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState(false);
  // 1.17.7: the ending screen (its own OBS source), previewed with its board's settings
  const [endTab, setEndTab] = useState(false);
  // 1.17.11: the boards in the preview show the real traffic at every stage; this swaps in example traffic
  const [demo, setDemo] = useState(false);
  const endLook = useMemo(() => lookFrom(`ending.${gate.endBoard}`) ?? look("ending"), [gate.endBoard]);
  const setEnd = (p: Partial<Look>) => onPatch({ endBoard: lookTo({ ...endLook, ...p }).replace(/^ending\.?/, "") });
  const scene = sel >= 0 && sel < gate.scenes.length ? sel : OTHER;
  const stagesOf = (i: SceneIx) => (i === OTHER ? gate.stages : gate.scenes[i][1]);
  const nameOf = (i: SceneIx) => (i === OTHER ? "Any other scene" : gate.scenes[i][0]);
  const cur = stagesOf(scene);
  const liveStage: ViewStage | null = gate.hold ?? (feed.state ? viewStage(feed.state, feed.plan) : null);
  const samples = useMemo(() => Object.fromEntries(STAGES.map((k) => [k, sampleLive(flight, k, now)])) as Record<ViewStage, FlightState>, [flight, now]);

  const setStages = (i: SceneIx, st: StageTurns) => {
    if (i === OTHER) onPatch({ stages: st });
    else onPatch({ scenes: gate.scenes.map((sc, j): SceneRule => (j === i ? [sc[0], st] : sc)) });
  };
  const addScene = () => {
    const n = gate.scenes.length + 1;
    onPatch({ scenes: [...gate.scenes, [`Scene ${n}`, allStages("frame")]] });
    setSel(gate.scenes.length);
  };
  const rename = (i: SceneIx, name: string) => onPatch({ scenes: gate.scenes.map((sc, j): SceneRule => (j === i ? [name.replace(/[;:,]/g, "").slice(0, 40), sc[1]] : sc)) });
  const remove = (i: SceneIx) => {
    if (!window.confirm(`Remove the scene “${gate.scenes[i][0]}”? Its OBS source then shows “Any other scene”.`)) return;
    onPatch({ scenes: gate.scenes.filter((_, j) => j !== i) });
    setSel(OTHER);
  };

  // what the chosen scene shows at the chosen stage: the aircraft's own state at the live stage,
  // an example of this flight at another; one rule with the screens (and their rotation clock)
  const pvStage: ViewStage = pv ?? liveStage ?? "ready";
  // now: the aircraft's own state, or with no feed the screen's clock (the boarding steps); another stage: an example
  const isNow = pv == null;
  const isLive = isNow && !!feed.state;
  const pvLive = isNow ? feed.state : samples[pvStage];
  // 1.16: the cockpit at another stage: an example (the live one comes from OFP Tower)
  const pvDeck = useMemo(() => sampleDeck(pvStage, flight), [pvStage, flight]);
  const sceneName = scene === OTHER ? null : gate.scenes[scene][0];
  const step = useShownStep({ view: "auto", stages: gate.stages, scenes: gate.scenes, hold: pvStage }, pvLive, sceneName, feed.plan, now);
  const pvTurns = cur[pvStage];
  const pvFlip = step.ls.find((l) => VIEW_INFO[l.v].flip);
  const token = layersTo(step.ls);
  useEffect(() => {
    onLook?.(token);
  }, [token, onLook]);
  const pick = (k: ViewStage) => {
    // a second click on the stage shown opens its look
    if (k === pvStage) setEdit({ scene, stage: k });
    else {
      setPv(k === liveStage ? null : k);
      setPvBack(null);
    }
  };

  return (
    <section className="dk-pv" aria-label="What OBS shows">
      <div className="dk-pv-top">
        <div className="tabs dk-scenes" role="tablist" aria-label="OBS scenes">
          {[OTHER, ...gate.scenes.map((_, i) => i)].map((i) => (
            <button
              type="button"
              role="tab"
              key={i}
              aria-selected={!endTab && i === scene}
              className="tab"
              onClick={() => {
                setSel(i);
                setEndTab(false);
              }}
            >
              {nameOf(i)}
            </button>
          ))}
          <button type="button" role="tab" aria-selected={endTab} className="tab dk-end-tab" onClick={() => setEndTab(true)} title="The ending screen, its own OBS source (Send to OBS → Ending)">
            Ending
          </button>
          <button type="button" className="tab dk-add" onClick={addScene} disabled={gate.scenes.length >= 8}>
            + Scene
          </button>
        </div>
        <span className="dk-hint ctl-label">{endTab ? "The ending screen · its own OBS source" : "What OBS shows · click a stage to change its look"}</span>
      </div>
      {endTab ? (
        <div className="dk-scene-bar dk-end-bar">
          <div className="st-field">
            <BoardControls l={endLook} onChange={setEnd} id="dk-end-" ending />
          </div>
          <small className="muted">The board under the game: the destination’s connections (its departures), its arrivals, or both in turn. Reaches the open Ending source live with OFP Tower.</small>
        </div>
      ) : (
      <div className="dk-scene-bar">
        {scene === OTHER ? (
          <span className="muted small">Every OBS scene not named in a tab. Name the others exactly as in OBS.</span>
        ) : (
          <label className="dk-name">
            <span className="ctl-label">OBS scene name</span>
            <input className="ctl-input" value={gate.scenes[scene][0]} aria-label="OBS scene name" maxLength={40} onChange={(e) => rename(scene, e.target.value)} />
          </label>
        )}
        <span className="st-grow" />
        <button type="button" className="btn btn-sm" aria-expanded={menu} aria-controls="dk-scene-menu" onClick={() => setMenu((m) => !m)}>
          Scene ▾
        </button>
      </div>
      )}
      {menu && !endTab && (
        <div id="dk-scene-menu" className="dk-menu" role="group" aria-label={`${nameOf(scene)}: quick changes`}>
          <button type="button" className="btn btn-sm" onClick={() => setStages(scene, allStages(cur[pvStage]))}>
            {STAGE_INFO[pvStage].name}’s look all flight
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setStages(scene, { ...cur, arrived: cur.ready })}>
            Arrived = At the gate
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setStages(scene, { ...cur, climb: cur.cruise })}>
            Climb = Cruise
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setStages(scene, { ...cur, approaching: cur.cruise })}>
            Approaching = Cruise
          </button>
          {scene !== OTHER && (
            <button type="button" className="btn btn-sm" onClick={() => remove(scene)}>
              Remove this scene
            </button>
          )}
        </div>
      )}

      <div className="gs-frame dk-screen" id="gs-preview">
        {endTab ? (
          <GateViewScreen flight={flight} state={{ ...gate, hold: null }} now={now} wx={wx} live={feed.state ?? samples.arrived} source={feed.state ? feed.using : "link"} trail={feed.state ? feed.trail : []} plan={feed.plan} summary={feed.summary} probe={null} mcdu={[]} events={[]} towerTraffic={feed.traffic} stands={feed.stands} preview={demo} step={{ ls: [endLook], key: "ending", from: 0 }} />
        ) : (
        <GateViewScreen flight={flight} state={{ ...gate, hold: null }} now={now} wx={wx} live={pvLive} source={isLive ? feed.using : "link"} trail={isLive ? feed.trail : []} plan={feed.plan} summary={feed.summary} probe={isNow ? feed.probe : pvDeck.probe} mcdu={isNow ? feed.mcdu : pvDeck.mcdu} events={isNow ? feed.events : pvDeck.events} towerTraffic={feed.traffic} stands={feed.stands} preview={demo} step={step} back={pvFlip && pvBack != null ? pvBack : undefined} />
        )}
      </div>
      <div className="dk-under">
        {endTab ? (
          <p className="muted small dk-caption">Ending · {feed.state ? "this flight now" : "an example of this flight, arrived"}. Its own OBS source: Send to OBS → Ending.</p>
        ) : (
        <p className="muted small dk-caption">
          {nameOf(scene)} · {STAGE_INFO[pvStage].name}
          {isLive ? " (now)" : liveStage ? "" : " (an example of this flight)"}: {turnsName(pvTurns)}
          {pvFlip && !pvFlip.only ? `, turning over every ${mmss(pvFlip.every)} for ${mmss(pvFlip.hold)}` : ""}. The see-through parts show your game.
        </p>
        )}
        <div className="dk-under-acts">
          <label className="dk-demo" title="The boards in this preview: example traffic instead of the real VATSIM, IVAO and sim traffic. OBS always shows the real traffic.">
            <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
            Demo traffic
          </label>
          <button type="button" className="btn btn-sm" onClick={() => void document.getElementById("gs-preview")?.requestFullscreen?.()}>
            Full screen
          </button>
        </div>
      </div>
      {!endTab && pvFlip && shownBacks(pvFlip.backs).length > 0 && (
        <div className="seg st-pv-seg" role="radiogroup" aria-label="Which side of the flip card">
          <button type="button" role="radio" aria-checked={pvBack == null} className="seg-btn" onClick={() => setPvBack(null)}>
            As it turns
          </button>
          {shownBacks(pvFlip.backs).map((b, i) => (
            <button type="button" role="radio" key={b} aria-checked={pvBack === i} className="seg-btn" onClick={() => setPvBack(i)}>
              {BACKS.find((x) => x.k === b)?.name}
            </button>
          ))}
        </div>
      )}

      {!endTab && (
      <ol className="dk-stages" aria-label={`${nameOf(scene)}: what it shows at each stage`}>
        {STAGES.map((k) => {
          const t = cur[k];
          const ls = first(t);
          const on = k === pvStage;
          return (
            <li key={k} className={cx("dk-stage", on && "is-on", k === liveStage && "is-now")}>
              <button type="button" className="dk-stage-b" aria-pressed={on} onClick={() => pick(k)} aria-label={`${STAGE_INFO[k].name}${k === liveStage ? " (now)" : ""}: ${turnsName(t)}${on ? ". Click again to change" : ""}`}>
                <span className="dk-stage-name">
                  {STAGE_INFO[k].name}
                  {k === liveStage && <small> · now</small>}
                </span>
                <span className="dk-stage-look">
                  <Glyph ls={ls} />
                  <span className="mono">
                    {codes(ls)}
                    {turning(t) ? ` ⟳${t.length}` : VIEW_INFO[ls[0].v].kind !== "screen" ? ` ${ls[0].size.toUpperCase()}` : ""}
                  </span>
                </span>
              </button>
              <button type="button" className="linkish small dk-stage-x" onClick={() => setEdit({ scene, stage: k })} aria-label={`Change ${STAGE_INFO[k].name}`}>
                Change
              </button>
            </li>
          );
        })}
      </ol>
      )}

      <div className="dk-row">
        <button type="button" className="btn" disabled={!canRehearse} onClick={() => onRehearse(!rehearsing)}>
          {rehearsing ? "■ Stop rehearsing" : "▶ Rehearse in 60 s"}
        </button>
        <div className="seg" role="radiogroup" aria-label="Follow the aircraft or hold a stage" onKeyDown={radioKeys}>
          <button type="button" role="radio" aria-checked={!gate.hold} tabIndex={roving(!gate.hold, 0)} className="seg-btn" onClick={() => onPatch({ hold: null })}>
            Follow the aircraft
          </button>
          <button type="button" role="radio" aria-checked={!!gate.hold} tabIndex={roving(!!gate.hold, 1)} className="seg-btn" onClick={() => onPatch({ hold: pvStage })} title={`Hold ${STAGE_INFO[pvStage].name}, on the stream too`}>
            Hold this stage
          </button>
        </div>
        <label className="st-from">
          <span className="sr-only">Start this scene from a preset</span>
          <select
            className="ctl-input"
            value=""
            onChange={(e) => {
              const p = PRESETS.find((x) => x.name === e.target.value);
              if (p) setStages(scene, p.stages);
            }}
          >
            <option value="">Start from…</option>
            {PRESETS.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}: {p.note}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" aria-expanded={all} aria-controls="dk-all" onClick={() => setAll((a) => !a)}>
          All scenes {all ? "▴" : "▾"}
        </button>
      </div>
      <p className="muted small" aria-live="polite">
        {gate.hold ? `Holding: ${STAGE_INFO[gate.hold].name}, on the stream too.` : rehearsing ? "Playing the recorded flight on this page." : "Following the aircraft."}
      </p>

      {all && (
        <section id="dk-all" className="st-ov" aria-label="All scenes at a glance">
          <div className="st-ov-grid" role="table">
            <div role="row" className="st-ov-row is-head">
              <span role="columnheader" />
              {STAGES.map((k) => (
                <span role="columnheader" key={k}>
                  {STAGE_INFO[k].name}
                </span>
              ))}
            </div>
            {[OTHER, ...gate.scenes.map((_, i) => i)].map((i) => (
              <div role="row" className={`st-ov-row${i === scene ? " is-on" : ""}`} key={i}>
                <span role="rowheader">
                  <button type="button" className="linkish" onClick={() => setSel(i)}>
                    {nameOf(i)}
                  </button>
                </span>
                {STAGES.map((k) => {
                  const t = stagesOf(i)[k];
                  const ls = first(t);
                  return (
                    <span role="cell" key={k}>
                      <button
                        type="button"
                        className="st-ov-cell"
                        onClick={() => {
                          setSel(i);
                          setEdit({ scene: i, stage: k });
                        }}
                        title={`${nameOf(i)} · ${STAGE_INFO[k].name}: ${turnsName(t)}`}
                      >
                        <Glyph ls={ls} />
                        <span className="mono">
                          {turning(t) ? `${codes(ls)} ⟳${t.length}` : codes(ls)}
                          {!turning(t) && VIEW_INFO[ls[0].v].kind !== "screen" && ` ${ls[0].size.toUpperCase()}`}
                        </span>
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      )}

      <details className="dk-rs">
        <summary>The recorded flight, stage by stage (OUT · OFF · ON · IN)</summary>
        {rehearseStrip}
      </details>

      {arrived}

      {edit && (
        <LookEditor
          key={`${edit.scene}:${edit.stage}`}
          gate={gate}
          flight={flight}
          now={now}
          wx={wx}
          plan={feed.plan}
          samples={samples}
          sceneName={nameOf(edit.scene)}
          stage={edit.stage}
          stages={stagesOf(edit.scene)}
          onSave={(st) => setStages(edit.scene, st)}
          onStage={(k) => setEdit({ scene: edit.scene, stage: k })}
          onClose={() => setEdit(null)}
        />
      )}
    </section>
  );
}



/** A tiny picture of where the look sits on the screen (the scenes list and the overview). */
function Glyph({ ls }: { ls: Layers }) {
  return (
    <span className="st-glyph">
      {ls.map((l, i) => {
        const k = VIEW_INFO[l.v].kind;
        if (k === "screen") return <i key={i} className={`is-screen${l.v === "frame" || l.v === "mapwin" ? " is-win" : ""}`} />;
        const sz = l.size === "s" ? 0.75 : l.size === "l" ? 1.3 : 1;
        const w = (k === "bar" ? 84 : k === "pill" ? 34 : 34) * (k === "bar" ? 1 : sz);
        const h = (k === "box" ? 34 : 14) * sz;
        const left = k === "bar" ? 8 : l.pos.endsWith("l") ? 6 : l.pos.endsWith("r") ? 94 - w : (100 - w) / 2;
        const top = l.pos.startsWith("t") ? 8 : l.pos.startsWith("b") ? 92 - h : (100 - h) / 2;
        return <i key={i} className={`is-${k}`} style={{ left: `${left}%`, top: `${top}%`, width: `${w}%`, height: `${h}%` } as CSSProperties} />;
      })}
    </span>
  );
}

/* ---------- the look editor: a stage of a scene, every view, its settings, layers ---------- */

const GRID: (LookPos | null)[] = ["tl", "tc", "tr", "ml", null, "mr", "bl", "bc", "br"];
const POS_NAME: Record<LookPos, string> = { tl: "top left", tc: "top centre", tr: "top right", ml: "middle left", mr: "middle right", bl: "bottom left", bc: "bottom centre", br: "bottom right" };

function LookEditor({
  gate,
  flight,
  now,
  wx,
  plan,
  samples,
  sceneName,
  stage,
  stages,
  onSave,
  onStage,
  onClose,
}: {
  gate: GateState;
  flight: GateFlight;
  now: number;
  wx: GateWx | null;
  plan: FlightFeed["plan"];
  samples: Record<ViewStage, FlightState>;
  sceneName: string;
  stage: ViewStage;
  stages: StageTurns;
  onSave: (st: StageTurns) => void;
  onStage: (k: ViewStage) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 1.14: the stage's rotation; the look being edited is one step's look (one of its alternatives)
  const [turns, setTurns] = useState<Turns>(() => turnsFrom(turnsTo(stages[stage]))!);
  const [at, setAt] = useState({ i: 0, a: 0 });
  const draft = turns[at.i].alts[at.a];
  const setDraft = (v: Layers | ((d: Layers) => Layers)) =>
    setTurns((t) => t.map((st, i) => (i !== at.i ? st : { ...st, alts: st.alts.map((ls, a) => (a !== at.a ? ls : typeof v === "function" ? v(ls) : v)) })));
  const [layer, setLayer] = useState(0);
  const [also, setAlso] = useState<ViewStage[]>([]);
  const [group, setGroup] = useState(() => groupOf(first(stages[stage])[0].v));
  const [back, setBack] = useState<number | null>(null);
  const [mine, setMine] = useState<MyLook[]>(readMyLooks);
  // the editor's previews: an example cockpit at this stage
  const deck = useMemo(() => sampleDeck(stage, flight), [stage, flight]);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const cur = draft[Math.min(layer, draft.length - 1)];
  const info = VIEW_INFO[cur.v];
  const setCur = (p: Partial<Look>) => setDraft((d) => d.map((l, i) => (i === layer ? { ...l, ...p } : l)));
  const pick = (v: ShownView) => {
    const i = VIEW_INFO[v];
    // keep the size and corner when they still apply
    const keep = i.kind !== "screen" && VIEW_INFO[cur.v].kind === i.kind;
    setCur({ ...look(v), size: i.kind === "screen" ? "m" : cur.size, pos: keep ? cur.pos : i.pos });
    setBack(null);
  };
  const save = (next?: ViewStage) => {
    const st = { ...stages, [stage]: turns };
    for (const k of also) st[k] = turns;
    onSave(st);
    if (next) onStage(next);
    else onClose();
  };
  const myGroup = group === "mine";
  const shown = myGroup ? [] : (VIEW_GROUPS.find((g) => g.k === group)?.views ?? []);

  return (
    <dialog ref={ref} className="st-dlg" aria-labelledby="st-dlg-h" onClose={onClose} onCancel={onClose}>
      <header className="st-dlg-h">
        <h3 id="st-dlg-h">
          {sceneName} <span>· {STAGE_INFO[stage].name}</span>
        </h3>
        <span className="st-grow" />
        <div className="seg" role="radiogroup" aria-label="Stage (keeps this change)">
          {STAGES.map((k) => (
            <button type="button" role="radio" key={k} aria-checked={k === stage} className="seg-btn" onClick={() => k !== stage && save(k)}>
              {STAGE_INFO[k].name}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-icon" aria-label="Close without saving" onClick={onClose}>
          ×
        </button>
      </header>

      <TurnsBar
        turns={turns}
        at={at}
        onPick={(i, a) => {
          setAt({ i, a });
          setLayer(0);
          setGroup(groupOf(turns[i].alts[a][0].v));
        }}
        onChange={(t, next) => {
          setTurns(t);
          if (next) {
            setAt(next);
            const ls = t[next.i]?.alts[next.a];
            if (ls) setGroup(groupOf(ls[0].v));
          }
          setLayer(0);
        }}
      />

      <div className="st-layers" role="tablist" aria-label="Layers">
        {draft.map((l, i) => (
          <button type="button" role="tab" key={i} aria-selected={i === layer} className={`st-layer${i === layer ? " is-on" : ""}`} onClick={() => setLayer(i)}>
            <span className="ctl-label">Layer {i + 1}</span>
            {lookName(l)}
            {draft.length > 1 && (
              <span
                className="st-layer-x"
                role="button"
                tabIndex={0}
                aria-label={`Remove layer ${i + 1}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setDraft((d) => d.filter((_, j) => j !== i));
                  setLayer(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setDraft((d) => d.filter((_, j) => j !== i));
                    setLayer(0);
                  }
                }}
              >
                ×
              </span>
            )}
          </button>
        ))}
        {draft.length < MAX_LAYERS && (
          <button
            type="button"
            className="st-layer is-add"
            onClick={() => {
              setDraft((d) => [...d, look("pill")]);
              setLayer(draft.length);
              setGroup("bars");
            }}
          >
            + Add a layer
          </button>
        )}
        <span className="muted small st-layers-note">Layers stack on one screen, e.g. a strip with a map corner above it.</span>
      </div>

      <div className="st-dlg-body">
        <nav className="st-groups" aria-label="Kinds of view">
          {VIEW_GROUPS.map((g) => (
            <button type="button" key={g.k} className={`st-group${group === g.k ? " is-on" : ""}`} aria-pressed={group === g.k} onClick={() => setGroup(g.k)}>
              {g.name}
              <small>{g.views.length}</small>
            </button>
          ))}
          <hr />
          <button type="button" className={`st-group${myGroup ? " is-on" : ""}`} aria-pressed={myGroup} onClick={() => setGroup("mine")}>
            My looks
            <small>{mine.length}</small>
          </button>
        </nav>

        <div className="st-gallery">
          {shown.map((v) => {
            const l = cur.v === v ? cur : { ...look(v), size: VIEW_INFO[v].kind === "screen" ? "m" : cur.size, pos: VIEW_INFO[v].kind === VIEW_INFO[cur.v].kind ? cur.pos : VIEW_INFO[v].pos };
            const others = draft.filter((_, i) => i !== layer);
            return (
              <button type="button" key={v} className={`st-opt${cur.v === v ? " is-on" : ""}`} aria-pressed={cur.v === v} onClick={() => pick(v)}>
                <MiniScreen view={layer === 0 ? [l as Look, ...others] : [...others.slice(0, layer), l as Look, ...others.slice(layer)]} flight={flight} state={{ ...gate, hold: null }} now={now} wx={wx} live={samples[stage]} source="link" trail={[]} plan={plan} probe={deck.probe} mcdu={deck.mcdu} events={deck.events} />
                <span className="st-look-name">
                  <b>{VIEW_INFO[v].name}</b>
                  <span className="mono">{VIEW_INFO[v].code}</span>
                </span>
                <small>{VIEW_INFO[v].note}</small>
              </button>
            );
          })}
          {myGroup &&
            (mine.length ? (
              mine.map((m, i) => {
                const mt = turnsFrom(m.token)!;
                const ls = first(mt);
                return (
                  <div key={`${m.token}${i}`} className="st-opt is-mine">
                    <button
                      type="button"
                      className="st-opt-pick"
                      onClick={() => {
                        // a saved rotation takes the stage's whole rotation; a look this step's look
                        if (turning(mt)) {
                          setTurns(mt);
                          setAt({ i: 0, a: 0 });
                        } else setDraft(ls);
                        setLayer(0);
                      }}
                    >
                      <MiniScreen view={ls} flight={flight} state={{ ...gate, hold: null }} now={now} wx={wx} live={samples[stage]} source="link" trail={[]} plan={plan} probe={deck.probe} mcdu={deck.mcdu} events={deck.events} />
                      <span className="st-look-name">
                        <b>{m.name}</b>
                        <span className="mono">{turnsCodes(mt)}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="linkish small"
                      onClick={() => {
                        const v = mine.filter((_, j) => j !== i);
                        setMine(v);
                        writeMyLooks(v);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                );
              })
            ) : (
              <p className="muted small st-empty">Nothing saved yet. Set up a look, then “Save to My looks” to use it again in any scene. They’re kept in this browser.</p>
            ))}
        </div>

        <div className="st-side">
          <MiniScreen view={draft} back={info.flip ? (back ?? -1) : -1} flight={flight} state={{ ...gate, hold: null }} now={now} wx={wx} live={samples[stage]} source="link" trail={[]} plan={plan} probe={deck.probe} mcdu={deck.mcdu} events={deck.events} />
          <p className="st-side-name">
            <b>{lookName(cur)}</b> <span className="mono">{info.code}</span>
            <br />
            <span className="muted small">{info.note}</span>
          </p>

          {info.kind !== "screen" && (
            <>
              <div className="st-field">
                <span className="ctl-label">Size</span>
                <div className="seg" role="radiogroup" aria-label="Size">
                  {SIZES.map((s) => (
                    <button type="button" role="radio" key={s.k} aria-checked={cur.size === s.k} className="seg-btn" onClick={() => setCur({ size: s.k })}>
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="st-field">
                <span className="ctl-label">Position</span>
                <div className="st-pos" role="radiogroup" aria-label="Position on the screen">
                  {GRID.map((p, i) =>
                    p ? (
                      <button type="button" role="radio" key={p} aria-checked={cur.pos === p} aria-label={POS_NAME[p]} title={POS_NAME[p]} disabled={info.kind === "bar" && !p.endsWith("c")} onClick={() => setCur({ pos: p })} />
                    ) : (
                      <span key={i} aria-hidden="true" />
                    ),
                  )}
                </div>
                {info.kind === "bar" && <small className="muted">The strip runs the width: top, middle or bottom.</small>}
              </div>
            </>
          )}

          {info.flip && (
            <fieldset className="st-field st-flip">
              <legend className="ctl-label">Back sides, in turn</legend>
              {BACKS.filter((b) => b.ready).map((b) => (
                <label key={b.k} className="st-check">
                  <input
                    type="checkbox"
                    disabled={!b.ready}
                    checked={cur.backs.includes(b.k)}
                    onChange={(e) => setCur({ backs: e.target.checked ? [...cur.backs, b.k] : cur.backs.filter((x) => x !== b.k) })}
                  />
                  <span>
                    {b.name}
                    <small>{b.note}</small>
                  </span>
                </label>
              ))}
              <label className="st-range">
                <span>Front for</span>
                <input type="range" min={60} max={600} step={30} value={cur.every} onChange={(e) => setCur({ every: Number(e.target.value) })} />
                <b className="mono">{mmss(cur.every)}</b>
              </label>
              <label className="st-range">
                <span>Back for</span>
                <input type="range" min={20} max={120} step={5} value={cur.hold} onChange={(e) => setCur({ hold: Number(e.target.value) })} />
                <b className="mono">{mmss(cur.hold)}</b>
              </label>
              <label className="st-check">
                <input type="checkbox" checked={cur.only} onChange={(e) => setCur({ only: e.target.checked })} />
                <span>
                  Back sides only
                  <small>For a rotation’s step: straight to the back sides, each for the “Back for” time, from when the step begins.</small>
                </span>
              </label>
              <small className="muted">{cur.only ? "Back sides only: it doesn’t wait on the front." : "It stays on the front on the ground, at take-off, on approach and landing."}</small>
              <div className="seg" role="radiogroup" aria-label="Preview side">
                <button type="button" role="radio" aria-checked={back == null} className="seg-btn" onClick={() => setBack(null)}>
                  Front
                </button>
                {shownBacks(cur.backs).map((b, i) => (
                  <button type="button" role="radio" key={b} aria-checked={back === i} className="seg-btn" onClick={() => setBack(i)}>
                    {BACKS.find((x) => x.k === b)?.name}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {!info.noBelt && (
            <label className="st-check">
              <input type="checkbox" checked={cur.belt} onChange={(e) => setCur({ belt: e.target.checked })} />
              <span>
                Seatbelt sign
                <small>A small lit sign while it’s on in the aircraft.</small>
              </span>
            </label>
          )}
          {TRAFFIC_VIEWS.includes(cur.v) && (
            <div className="st-field">
              <BoardControls l={cur} onChange={setCur} id="st-t" />
              <small className="muted">The airport you’re at: the origin until take-off, then the destination (departures there are your connections). From VATSIM and IVAO, and the sim’s traffic with OFP Tower.</small>
            </div>
          )}
          {SHOWS_VS.includes(cur.v) && (
            <div className="st-field">
              <span className="ctl-label" id="st-notify">Cockpit changes pop up</span>
              <div className="seg" role="radiogroup" aria-labelledby="st-notify">
                {(
                  [
                    ["r", "Right"],
                    ["l", "Left"],
                    ["off", "Off"],
                  ] as const
                ).map(([k, n]) => (
                  <button type="button" role="radio" key={k} aria-checked={cur.notify === k} className="seg-btn" onClick={() => setCur({ notify: k })}>
                    {n}
                  </button>
                ))}
              </div>
              <small className="muted">Flaps, gear, lights, spoilers, autobrake, AP and A/THR, engines, APU, baro, squawk: a change shows for 30 s, then the look is as it was. From OFP Tower (Fenix, A350).</small>
            </div>
          )}
          {cur.v === "hud" && (
            <>
              <div className="st-field">
                <span className="ctl-label" id="st-hud-lamps">Lights and signs</span>
                <div className="seg" role="radiogroup" aria-labelledby="st-hud-lamps">
                  {HUD_LAMPS.map(({ k, name }) => (
                    <button type="button" role="radio" key={k} aria-checked={(cur.lamps ?? "g") === k} className="seg-btn" onClick={() => setCur({ lamps: k })}>
                      {name}
                    </button>
                  ))}
                </div>
                <small className="muted">Only what&apos;s on: the outside lights over the cabin signs.</small>
              </div>
              <div className="st-field">
                <span className="ctl-label" id="st-hud-seg">Transponder mode</span>
                <div className="seg" role="radiogroup" aria-labelledby="st-hud-seg">
                  {HUD_SEGS.map(({ k, name }) => (
                    <button type="button" role="radio" key={k} aria-checked={(cur.seg ?? "h") === k} className="seg-btn" onClick={() => setCur({ seg: k })}>
                      {name}
                    </button>
                  ))}
                </div>
                <small className="muted">Over the squawk (TA/RA, ALT, ON, STBY), once OFP Tower sends the mode; until then only the squawk shows.</small>
              </div>
              <label className="st-check">
                <input type="checkbox" checked={!!cur.flap} onChange={(e) => setCur({ flap: e.target.checked })} />
                <span>
                  Split-flap
                  <small>The flight, destination, next fix and its time, top of descent, landing time and runway as split-flap tiles under the bar; a tile flips only when its character changes.</small>
                </span>
              </label>
              <div className="st-field">
                <span className="ctl-label" id="st-hud-map">Inset map</span>
                <div className="seg" role="radiogroup" aria-labelledby="st-hud-map">
                  {([[undefined, "None"], ["tl", "Top left"], ["tr", "Top right"], ["br", "Bottom right"]] as const).map(([k, name]) => (
                    <button type="button" role="radio" key={name} aria-checked={cur.map === k} className="seg-btn" onClick={() => setCur({ map: k })}>
                      {name}
                    </button>
                  ))}
                </div>
                <small className="muted">The route and where you are, 220 × 150. Not bottom left: that&apos;s where the webcam goes.</small>
              </div>
              <label className="st-check">
                <input type="checkbox" checked={!!cur.still} onChange={(e) => setCur({ still: e.target.checked })} />
                <span>
                  Nothing moves
                  <small>The ticker stands still. For OBS, which doesn&apos;t pass on Windows&apos; reduce-motion setting.</small>
                </span>
              </label>
            </>
          )}
          {cur.v === "inset" && (
            <div className="st-field">
              <span className="ctl-label" id="st-inset-pos">Where</span>
              <div className="seg" role="radiogroup" aria-labelledby="st-inset-pos">
                {([["tl", "Top left"], ["tr", "Top right"], ["br", "Bottom right"]] as const).map(([k, name]) => (
                  <button type="button" role="radio" key={k} aria-checked={(cur.map ?? "tl") === k} className="seg-btn" onClick={() => setCur({ map: k })}>
                    {name}
                  </button>
                ))}
              </div>
              <small className="muted">Under the HUD&apos;s bar at the top. Not bottom left: that&apos;s where the webcam goes.</small>
            </div>
          )}
          {cur.v === "showcase" && (
            <label className="st-check">
              <input type="checkbox" checked={!!cur.top} onChange={(e) => setCur({ top: e.target.checked })} />
              <span>
                At the top of the frame
                <small>Off: under the HUD&apos;s bar, for a scene that shows both.</small>
              </span>
            </label>
          )}
          {cur.v === "cinematic" && (
            <div className="st-field">
              <span className="ctl-label" id="st-cine-dark">Gradient</span>
              <div className="seg" role="radiogroup" aria-labelledby="st-cine-dark">
                {CINE_DARKS.map((k) => (
                  <button type="button" role="radio" key={k} aria-checked={(cur.dark ?? CINE_DARK) === k} className="seg-btn" onClick={() => setCur({ dark: k })}>
                    {k ? `${k} %` : "None"}
                  </button>
                ))}
              </div>
              <small className="muted">How dark the bottom of the frame gets behind the type, fading out by halfway up.</small>
            </div>
          )}
          {cur.v === "strip" && (
            <label className="st-check">
              <input type="checkbox" checked={!!cur.td} onChange={(e) => setCur({ td: e.target.checked })} />
              <span>
                Top of descent
                <small>In the climb and cruise: when (UTC) and where on the route, from the FMC (PMDG 777) or the board&apos;s estimate.</small>
              </span>
            </label>
          )}
          {SHOWS_VS.includes(cur.v) && (
            <label className="st-check">
              <input type="checkbox" checked={cur.vs} onChange={(e) => setCur({ vs: e.target.checked })} />
              <span>
                Vertical speed
                <small>{cur.v === "strip" ? "Climbing ↑, descending ↓ or level, in ft/min." : "The level and ↑ or ↓ ft/min while climbing or descending."}</small>
              </span>
            </label>
          )}
        </div>
      </div>

      <footer className="st-dlg-f">
        <span className="ctl-label">Also use for</span>
        <div className="st-also" role="group" aria-label="Also use this look for">
          {STAGES.filter((k) => k !== stage).map((k) => (
            <button type="button" key={k} className="btn btn-sm" aria-pressed={also.includes(k)} onClick={() => setAlso((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]))}>
              {STAGE_INFO[k].name}
            </button>
          ))}
        </div>
        <span className="st-grow" />
        <button
          type="button"
          className="linkish"
          onClick={() => {
            // a rotation is saved whole; else the look
            const token = turning(turns) ? turnsTo(turns) : layersTo(draft);
            const name = turning(turns) ? turnsName(turns) : `${layersName(draft)} · ${sizeName(draft[0])}`;
            const v = [{ name, token }, ...mine.filter((m) => m.token !== token)].slice(0, 24);
            setMine(v);
            writeMyLooks(v);
          }}
        >
          Save to My looks
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => save()}>
          {turning(turns) ? "Use this rotation" : "Use this look"}
        </button>
      </footer>
    </dialog>
  );
}

/**
 * 1.14: a stage's rotation: its steps in order, each with its seconds and its looks (more than one:
 * one per time round). One step is the stage's only look.
 */
function TurnsBar({
  turns,
  at,
  onPick,
  onChange,
}: {
  turns: Turns;
  at: { i: number; a: number };
  onPick: (i: number, a: number) => void;
  onChange: (t: Turns, at?: { i: number; a: number }) => void;
}) {
  const many = turns.length > 1;
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= turns.length) return;
    const t = [...turns];
    [t[i], t[j]] = [t[j], t[i]];
    onChange(t, { i: j, a: 0 });
  };
  const copy = (ls: Layers) => ls.map((l) => ({ ...l, backs: [...l.backs] }));
  return (
    <div className="st-turns" role="group" aria-label="Rotation">
      <span className="ctl-label">{many || turning(turns) ? "Rotation" : "Look"}</span>
      <ol className="st-turn-list">
        {turns.map((st, i) => (
          <li key={i} className={`st-turn${i === at.i ? " is-on" : ""}`}>
            <span className="st-turn-n" aria-hidden="true">
              {i + 1}
            </span>
            <span className="st-turn-alts">
              {st.alts.map((ls, a) => (
                <button type="button" key={a} className="st-turn-alt" aria-pressed={i === at.i && a === at.a} onClick={() => onPick(i, a)} title={st.alts.length > 1 ? `Time round ${a + 1}` : undefined}>
                  {layersName(ls)}
                </button>
              ))}
              {st.alts.length < MAX_ALTS && many && (
                <button
                  type="button"
                  className="linkish small"
                  title="Each time round this step shows the next of its looks"
                  onClick={() => onChange(turns.map((x, j) => (j === i ? { ...x, alts: [...x.alts, copy(x.alts[x.alts.length - 1])] } : x)), { i, a: st.alts.length })}
                >
                  + another look, next time round
                </button>
              )}
            </span>
            {many && (
              <label className="st-turn-secs">
                <span className="sr-only">Step {i + 1} for</span>
                <input
                  type="number"
                  className="ctl-input mono"
                  min={STEP_MIN_S}
                  max={STEP_MAX_S}
                  step={5}
                  value={st.secs}
                  onChange={(e) => onChange(turns.map((x, j) => (j === i ? { ...x, secs: Math.max(STEP_MIN_S, Math.min(STEP_MAX_S, Number(e.target.value) || STEP_DEFAULT_S)) } : x)))}
                />
                <span>s</span>
              </label>
            )}
            {many && (
              <span className="st-turn-act">
                <button type="button" className="btn btn-icon btn-sm" aria-label={`Move step ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>
                  ←
                </button>
                <button type="button" className="btn btn-icon btn-sm" aria-label={`Move step ${i + 1} later`} disabled={i === turns.length - 1} onClick={() => move(i, 1)}>
                  →
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-sm"
                  aria-label={i === at.i && st.alts.length > 1 ? `Remove this look from step ${i + 1}` : `Remove step ${i + 1}`}
                  onClick={() =>
                    i === at.i && st.alts.length > 1
                      ? onChange(turns.map((x, j) => (j === i ? { ...x, alts: x.alts.filter((_, a) => a !== at.a) } : x)), { i, a: 0 })
                      : onChange(turns.filter((_, j) => j !== i), { i: Math.max(0, Math.min(i, turns.length - 2)), a: 0 })
                  }
                >
                  ×
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {turns.length < MAX_STEPS && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange([...turns.map((x) => (turns.length === 1 ? { ...x, secs: 240 } : x)), { alts: [[look("strip")]], secs: STEP_DEFAULT_S }], { i: turns.length, a: 0 })}
        >
          {many ? "+ Add a step" : "+ Rotate: add a second look"}
        </button>
      )}
      <small className="muted st-turns-note">
        {many ? "The steps take turns, round and round, from the first each time the stage starts. A step with several looks shows the next one each time round." : "One look the whole stage. Add a second to make them take turns."}
      </small>
    </div>
  );
}

/** 1.17.7: a board's side (departures, arrivals, or both in turn on a timer) and style. */
function BoardControls({ l, onChange, id, ending = false }: { l: Look; onChange: (p: Partial<Look>) => void; id: string; ending?: boolean }) {
  const sides = [
    ["dep", ending ? "Connections" : "Departures"],
    ["arr", "Arrivals"],
    ["flip", "Both, flipping"],
  ] as const;
  return (
    <>
      <span className="ctl-label" id={`${id}side`}>
        Shows
      </span>
      <div className="seg" role="radiogroup" aria-labelledby={`${id}side`}>
        {sides.map(([k, n]) => (
          <button type="button" role="radio" key={k} aria-checked={l.side === k} className="seg-btn" onClick={() => onChange({ side: k })}>
            {n}
          </button>
        ))}
      </div>
      {l.side === "flip" && (
        <>
          <span className="ctl-label" id={`${id}every`}>
            Flips every
          </span>
          <div className="seg" role="radiogroup" aria-labelledby={`${id}every`}>
            {FLIP_EVERY.map((sec) => (
              <button type="button" role="radio" key={sec} aria-checked={l.flipS === sec} className="seg-btn" onClick={() => onChange({ flipS: sec })}>
                {sec} s
              </button>
            ))}
          </div>
        </>
      )}
      <span className="ctl-label" id={`${id}style`}>
        Style
      </span>
      <div className="seg" role="radiogroup" aria-labelledby={`${id}style`}>
        {TRAFFIC_STYLES.map(({ k, name }) => (
          <button type="button" role="radio" key={k} aria-checked={l.style === k} className="seg-btn" onClick={() => onChange({ style: k })}>
            {name}
          </button>
        ))}
      </div>
    </>
  );
}
