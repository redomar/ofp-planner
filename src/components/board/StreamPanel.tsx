"use client";

import { useEffect, useId, useMemo, useState, type PointerEvent as RPointerEvent } from "react";
import type { GateState } from "@/lib/board/gate";
import { detectAll, fitToRoute, parseRecording, type FlightContext, type ViewStage, type FlightState, viewStage } from "@/lib/feed/core";
import type { FlightFeed } from "@/lib/feed/useFlightFeed";
import { dropWaiting, readLog, readWaiting, saveFlight, type LogFlight } from "@/lib/logbook";
import { useStorageVersion } from "@/lib/storage";
import Link from "next/link";
import { STAGE_INFO } from "./StreamStudio";

/** The recorded flight the rehearse strip plays (the only one so far: the owner's KCLT → KJFK). */
export const REHEARSE_REC = "/recordings/kclt-kjfk.jsonl";

/* ---------- rehearse: the recorded flight as a strip of stages (sheet 07, FL2) ---------- */

interface Block {
  stage: ViewStage;
  from: number;
  to: number;
}

const zt = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;

/**
 * 1.15: the recorded flight as a strip of stages, under the preview's "Rehearse in 60 s" (which
 * plays it); a block holds its stage, a drag along the strip too. Says how fast to play it.
 */
export function RehearseStrip({
  gate,
  ctx,
  rehearsing,
  feed,
  onRate,
  onHold,
}: {
  gate: GateState;
  ctx: FlightContext;
  rehearsing: boolean;
  feed: FlightFeed;
  /** The sim speed that plays the recording in a minute, once it's read. */
  onRate: (rate: number) => void;
  onHold: (s: ViewStage | null) => void;
}) {
  const [rec, setRec] = useState<{ blocks: Block[]; end: FlightState; t0: number; t1: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ctxKey = JSON.stringify(ctx);
  useEffect(() => {
    let live = true;
    fetch(REHEARSE_REC)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error("The recorded flight isn't on this site"))))
      .then((text) => {
        const c: FlightContext = JSON.parse(ctxKey);
        const raw = parseRecording(text).samples;
        // as the preview plays it: along this flight's line when the recording flew another route
        const samples = c.from && c.to ? fitToRoute(raw, c.from, c.to) : raw;
        const states = detectAll(samples, c);
        const blocks: Block[] = [];
        states.forEach((s, i) => {
          const t = samples[i].t;
          const last = blocks.at(-1);
          const vs = viewStage(s);
          if (last && last.stage === vs) last.to = t;
          else blocks.push({ stage: vs, from: t, to: t });
        });
        if (live) setRec({ blocks, end: states.at(-1)!, t0: samples[0].t, t1: samples.at(-1)!.t });
      })
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [ctxKey]);
  const span = rec ? Math.max(1, rec.t1 - rec.t0) : 1;
  useEffect(() => {
    if (rec) onRate(Math.max(1, Math.round((rec.t1 - rec.t0) / 60_000)));
  }, [rec, onRate]);
  const at = rehearsing && feed.state?.last && rec ? Math.min(1, Math.max(0, (feed.state.last.t - rec.t0) / span)) : null;
  const holdAt = (e: RPointerEvent<HTMLDivElement>) => {
    const s = (e.target as HTMLElement).closest<HTMLElement>("[data-stage]")?.dataset.stage as ViewStage | undefined;
    if (s && s !== gate.hold) onHold(s);
  };
  const stamps = rec?.end.stamps;
  const marks = useMemo(
    () =>
      stamps
        ? ([
            ["out", stamps.out],
            ["off", stamps.off],
            ["on", stamps.on],
            ["in", stamps.in],
          ] as const).filter((x): x is readonly ["out" | "off" | "on" | "in", number] => x[1] != null)
        : [],
    [stamps],
  );
  // OUT · OFF · ON · IN under the strip; ones too close to read apart share a label
  const labels: { at: number; text: string }[] = [];
  for (const [k, t] of marks) {
    const at = rec ? (t - rec.t0) / span : 0;
    const prev = labels.at(-1);
    if (prev && at - prev.at < 0.15) prev.text += ` · ${zt(t)} ${k}`;
    else labels.push({ at, text: `${zt(t)} ${k}` });
  }
  return (
    <section className="rs" aria-label="The recorded flight, stage by stage">
      <p className="muted small">
        The recorded flight as a strip: each block is a stage. “Rehearse in 60 s” plays it on the preview; click or drag along the strip to hold a stage, on the stream too, when the detection gets it wrong.
      </p>
      {err && <p className="muted small">{err}</p>}
      {rec && (
        <>
          <div className="rs-strip" onPointerDown={(e) => (e.currentTarget.setPointerCapture?.(e.pointerId), holdAt(e))} onPointerMove={(e) => e.buttons && holdAt(e)}>
            {rec.blocks.map((b, i) => (
              <button
                key={i}
                type="button"
                data-stage={b.stage}
                className={`rs-b is-${b.stage}${gate.hold === b.stage ? " is-held" : ""}`}
                style={{ flexGrow: Math.max(1, b.to - b.from) }}
                aria-pressed={gate.hold === b.stage}
                onClick={() => onHold(gate.hold === b.stage ? null : b.stage)}
              >
                {i + 1} · {STAGE_INFO[b.stage].name}
              </button>
            ))}
            {at != null && <i className="rs-at" style={{ left: `${at * 100}%` }} aria-hidden="true" />}
          </div>
          <div className="rs-times mono small">
            <span>{zt(rec.t0)}</span>
            {labels.map((l) => (
              <span key={l.text} style={{ left: `${l.at * 100}%` }}>
                {l.text}
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  );
}


/* ---------- arrived: one click writes the flight to the Logbook ---------- */

/**
 * Once the aircraft is at the gate, the times the screen stamped (OUT, OFF, ON, IN) and the landing
 * rate go to the Logbook in one click. Writing it again replaces the same entry.
 */
/** 1.22.15: earlier flights that reached the gate and were never written, each with its own button. */
export function LogWaiting({ except }: { except: string | null }) {
  const v = useStorageVersion();
  // one written here stays in view (with its link to the Logbook) until the page is left
  const [here, setHere] = useState<LogFlight[]>([]);
  const waiting = useMemo(() => (v < 0 ? [] : readWaiting()), [v]);
  const list = [...waiting, ...here.filter((h) => !waiting.some((w) => w.id === h.id))].filter((x) => x.id !== except);
  return list.map((e) => (
    <LogArrival
      key={e.id}
      entry={e}
      waiting
      onSaved={() => setHere((l) => [...l.filter((x) => x.id !== e.id), e])}
      onDrop={() => {
        setHere((l) => l.filter((x) => x.id !== e.id));
        dropWaiting(e.id);
      }}
    />
  ));
}

export function LogArrival({ entry, waiting = false, onSaved, onDrop }: { entry: LogFlight; waiting?: boolean; onSaved?: () => void; onDrop?: () => void }) {
  const [done, setDone] = useState<"saved" | "failed" | null>(null);
  const hid = useId();
  const had = useMemo(() => readLog().some((x) => x.id === entry.id), [entry.id, done]); // eslint-disable-line react-hooks/exhaustive-deps
  const times = (
    [
      ["OUT", entry.out],
      ["OFF", entry.off],
      ["ON", entry.on],
      ["IN", entry.in],
    ] as const
  ).filter(([, v]) => v);
  return (
    <section className="la" aria-labelledby={hid}>
      <div>
        <h3 id={hid} className="sp-h">
          {waiting ? `${done === "saved" ? "Written" : "Not in your Logbook yet"}: ${entry.callsign ?? entry.flight ?? ""} ` : "Arrived: "}
          {entry.from} → {entry.to}
          {waiting ? `, ${entry.date}` : ""}
        </h3>
        <p className="la-times mono">
          {times.map(([k, v]) => (
            <span key={k}>
              <small>{k}</small> {v}Z
            </span>
          ))}
          {entry.landingFpm != null && (
            <span>
              <small>Landing</small> {entry.landingFpm} fpm
            </span>
          )}
        </p>
        {times.length < 4 && <p className="muted small">Only the times the feed saw: it joined the flight part-way.</p>}
      </div>
      <div className="la-act">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            const ok = saveFlight(entry);
            setDone(ok ? "saved" : "failed");
            if (ok) onSaved?.();
          }}
        >
          {done === "saved" ? "Written to your Logbook" : had ? "Update it in your Logbook" : "Write to my Logbook"}
        </button>
        {done === "saved" && (
          <Link className="linkish small" href="/logbook">
            Open the Logbook
          </Link>
        )}
        {waiting && done !== "saved" && (
          <button type="button" className="linkish small" onClick={onDrop}>
            Don’t keep it
          </button>
        )}
        {done === "failed" && <span className="small">The browser refused to save it (storage full or blocked).</span>}
      </div>
    </section>
  );
}

/* ---------- 1.17.3: show a traffic look on the stream by hand ---------- */

const SHOW_FOR: [number | null, string][] = [
  [2, "2 min"],
  [5, "5 min"],
  [10, "10 min"],
  [null, "Until hidden"],
];
const SHOW_LOOKS: [string, string][] = [
  ["conn", "Departures card"],
  ["conn.arr", "Arrivals card"],
  ["conn.flip", "Both, flipping"],
  ["fidsw", "Board with window"],
  ["fids", "Departures board"],
];

/**
 * "Show on stream": the departures or arrivals for a while, at the moment you choose (starting the
 * approach, about to leave the gate). Over a card or strip the stage shows, or instead of a screen;
 * relayed to OBS with the other settings. The style is the look's own (Airline, Dot matrix, Split-flap).
 */
export function ShowNow({ gate, now, onShow }: { gate: GateState; now: number; onShow: (show: string | null, until: number | null) => void }) {
  const [mins, setMins] = useState<number | null>(5);
  const [style, setStyle] = useState<"" | "dot" | "flap" | "brand">("");
  const on = gate.show && (gate.showUntil == null || now < gate.showUntil) ? gate.show : null;
  const left = on && gate.showUntil != null ? Math.max(0, Math.round((gate.showUntil - now) / 1000)) : null;
  const tok = (base: string) => {
    if (!style) return base;
    // the look's own default style needs no token: "fids" is dot matrix, the others the airline's
    const def = base.startsWith("fids") && !base.startsWith("fidsw") ? "dot" : "brand";
    return style === def ? base : `${base}.${style === "brand" ? "air" : style}`;
  };
  return (
    <section className="sn" aria-label="Show on stream">
      <div className="sn-head">
        <b>Show on stream</b>
        {on ? (
          <span className="sn-on">
            {SHOW_LOOKS.find(([k]) => on.replace(/\.(dot|flap|air)$/, "") === k)?.[1] ?? on}
            {left != null ? ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left` : " · until hidden"}
            <button type="button" className="linkish" onClick={() => onShow(null, null)}>
              Hide
            </button>
          </span>
        ) : (
          <span className="muted small">Departures or arrivals now, at your moment: starting the approach, leaving the gate.</span>
        )}
      </div>
      <div className="sn-row">
        {SHOW_LOOKS.map(([k, name]) => (
          <button key={k} type="button" className="btn" aria-pressed={on != null && on.replace(/\.(dot|flap|air)$/, "") === k} onClick={() => onShow(tok(k), mins != null ? Date.now() + mins * 60_000 : null)}>
            {name}
          </button>
        ))}
      </div>
      <div className="sn-row">
        <div className="seg" role="radiogroup" aria-label="For how long">
          {SHOW_FOR.map(([m, name]) => (
            <button key={name} type="button" role="radio" aria-checked={mins === m} className="seg-btn" onClick={() => setMins(m)}>
              {name}
            </button>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="Style">
          {(
            [
              ["", "Look's own"],
              ["brand", "Airline"],
              ["dot", "Dot matrix"],
              ["flap", "Split-flap"],
            ] as const
          ).map(([k, name]) => (
            <button key={k || "own"} type="button" role="radio" aria-checked={style === k} className="seg-btn" onClick={() => setStyle(k)}>
              {name}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
