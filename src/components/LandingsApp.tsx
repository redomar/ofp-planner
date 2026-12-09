"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadRunways, loadWorldAirports, type Airport } from "@/lib/data/load";
import { useDisplay, writeDisplay } from "@/lib/display";
import { useStorageVersion } from "@/lib/storage";
import {
  buildLanding,
  devOf,
  fileLines,
  matchRunway,
  nearestAirport,
  pathFt,
  scanLines,
  summaryText,
  windowLines,
  zClock,
  type LandingData,
  type LandingRef,
  type RunwayRow,
  type TrackPoint,
} from "@/lib/landings";
import { StatusLine, TopBar } from "./chrome";
import { CollapseProvider } from "./collapse";
import { LandingScene, onFinal, type ViewName } from "./landings/scene";

/* ---------- the folder, remembered (Chrome / Edge) ---------- */

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: "read" }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
};
const DB = "ofp-planner-landings";
const idb = <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> =>
  new Promise((ok, no) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const r = f(open.result.transaction("kv", mode).objectStore("kv"));
      r.onsuccess = () => ok(r.result as T);
      r.onerror = () => no(r.error);
    };
  });
const saveHandle = (h: DirHandle) => idb("readwrite", (s) => s.put(h, "dir")).catch(() => undefined);
const loadHandle = () => idb<DirHandle>("readonly", (s) => s.get("dir")).catch(() => undefined);

/** Recordings in the folder and one level of folders under it. */
async function filesIn(dir: DirHandle, depth = 0): Promise<File[]> {
  const out: File[] = [];
  for await (const h of dir.values?.() ?? []) {
    if (h.kind === "file" && h.name.endsWith(".jsonl")) out.push(await (h as FileSystemFileHandle).getFile());
    else if (h.kind === "directory" && depth < 1) out.push(...(await filesIn(h as DirHandle, depth + 1)));
  }
  return out;
}

/* ---------- the scan, cached per file ---------- */

const CACHE = "ofp-planner:landings-scan:v3";
const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
const readCache = (): Record<string, LandingRef[]> => {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? "{}");
  } catch {
    return {};
  }
};

type Status = { kind: "idle" } | { kind: "need-permission" } | { kind: "scanning"; done: number; of: number } | { kind: "ready"; files: number } | { kind: "error"; text: string };

const pickerOk = () => typeof window !== "undefined" && "showDirectoryPicker" in window;
const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The page while Landings is switched off in Settings (the default). */
export function LandingsApp() {
  const v = useStorageVersion();
  const d = useDisplay();
  if (v >= 0 && d.landings) return <LandingsTool />;
  return (
    <CollapseProvider>
      <TopBar />
      <StatusLine>
        <span className="muted">{v < 0 ? "" : "Landings is off"}</span>
      </StatusLine>
      <main className="landings">
        <h1 className="sr-only">Landings</h1>
        {v >= 0 && (
          <section className="ld-off">
            <p>
              Landings replays the landings in your OFP Tower recordings in 3D, read in this browser only. It&apos;s off until you turn it on; it then has its own tab in the menu. You can switch it off again in Settings → Display → Logbook.
            </p>
            <button className="btn btn-primary" onClick={() => writeDisplay({ landings: true })}>
              Turn on Landings
            </button>
          </section>
        )}
      </main>
    </CollapseProvider>
  );
}

function LandingsTool() {
  const [files, setFiles] = useState<Map<string, File>>(new Map());
  const [list, setList] = useState<LandingRef[]>([]);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [handle, setHandle] = useState<DirHandle | null>(null);
  const [airports, setAirports] = useState<Map<string, Airport> | null>(null);
  const [runways, setRunways] = useState<RunwayRow[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<{ ref: LandingRef; data: LandingData } | null>(null);
  const [loading, setLoading] = useState(false);
  // the folder picker is Chrome / Edge only; known after the first render (the page is prerendered)
  const [canPick, setCanPick] = useState(false);

  useEffect(() => {
    setCanPick(pickerOk());
    loadWorldAirports().then(setAirports, () => setAirports(new Map()));
    loadRunways().then(setRunways, () => setRunways([]));
    loadHandle().then(async (h) => {
      if (!h) return;
      setHandle(h);
      const p = (await h.queryPermission?.({ mode: "read" })) ?? "prompt";
      if (p === "granted") scanDir(h);
      else setStatus({ kind: "need-permission" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function scan(fs: File[]) {
    const cache = readCache(), next: Record<string, LandingRef[]> = {};
    const map = new Map<string, File>(), all: LandingRef[] = [];
    const recs = fs.filter((f) => f.name.endsWith(".jsonl"));
    setStatus({ kind: "scanning", done: 0, of: recs.length });
    for (const [i, f] of recs.entries()) {
      map.set(f.name, f);
      const k = fileKey(f);
      const found = cache[k] ?? (await scanLines(f.name, fileLines(f))).landings;
      next[k] = found;
      all.push(...found);
      setStatus({ kind: "scanning", done: i + 1, of: recs.length });
    }
    try {
      localStorage.setItem(CACHE, JSON.stringify(next));
    } catch {
      /* too big to keep: it scans again next time */
    }
    setFiles(map);
    setList(all.sort((a, b) => b.t - a.t));
    setStatus({ kind: "ready", files: recs.length });
  }

  async function scanDir(h: DirHandle) {
    try {
      await scan(await filesIn(h));
    } catch (e) {
      setStatus({ kind: "error", text: `Couldn't read the folder (${(e as Error).message})` });
    }
  }

  async function pick() {
    const h = (await (window as unknown as { showDirectoryPicker: (o?: object) => Promise<DirHandle> }).showDirectoryPicker({ id: "ofp-recordings", mode: "read" }).catch(() => null)) as DirHandle | null;
    if (!h) return;
    setHandle(h);
    saveHandle(h);
    scanDir(h);
  }

  async function reopen() {
    if (!handle) return;
    if ((await handle.requestPermission?.({ mode: "read" })) === "granted") scanDir(handle);
  }

  async function openLanding(ref: LandingRef) {
    setSel(ref.key);
    const f = files.get(ref.file);
    if (!f || !runways) return;
    setLoading(true);
    try {
      const w = await windowLines(fileLines(f), ref.t);
      const data = buildLanding(w, ref, runways);
      setOpen(data ? { ref, data } : null);
      if (!data) setStatus({ kind: "error", text: "That landing's samples couldn't be read" });
    } finally {
      setLoading(false);
    }
  }

  const name = (icao: string | null) => {
    if (!icao) return null;
    const a = airports?.get(icao);
    return a ? { code: a.iata ?? icao, city: a.city || a.name } : { code: icao, city: icao };
  };
  const ends = (r: LandingRef) => {
    const to = r.plan?.destination ?? (airports ? nearestAirport(airports.values(), r, 6)?.icao ?? null : null);
    const from = r.plan?.origin ?? (airports && r.start ? nearestAirport(airports.values(), r.start, 6)?.icao ?? null : null);
    return { from: name(from), to: name(to) };
  };

  // the runway for every row (not only those with an FMS plan): matched once the table is in
  const rwOf = useMemo(() => {
    const m = new Map<string, string>();
    if (runways) for (const r of list) {
      const rw = matchRunway(runways, { lat: r.lat, lon: r.lon, trk: r.trk }, r.plan?.runway ?? null);
      if (rw?.ident) m.set(r.key, rw.ident);
    }
    return m;
  }, [list, runways]);

  const statusText =
    status.kind === "scanning"
      ? `Reading recordings… ${status.done} of ${status.of}`
      : status.kind === "ready"
        ? `${list.length} landing${list.length === 1 ? "" : "s"} in ${status.files} recording${status.files === 1 ? "" : "s"}, read in this browser only`
        : status.kind === "error"
          ? status.text
          : status.kind === "need-permission"
            ? "Your recordings folder needs your OK again"
            : "Pick OFP Tower's recordings folder. Nothing is uploaded: it's read in this browser.";

  return (
    <CollapseProvider>
      <TopBar />
      <StatusLine progress={status.kind === "scanning" && status.of ? status.done / status.of : null}>
        <span className="muted">{statusText}</span>
      </StatusLine>
      <main className="landings">
        <h1 className="sr-only">Landings</h1>
        <section className="ld-pick" aria-label="Recordings">
          {canPick ? (
            <>
              {status.kind === "need-permission" && (
                <button className="btn btn-primary" onClick={reopen}>
                  Open {handle?.name ?? "the folder"} again
                </button>
              )}
              <button className={status.kind === "need-permission" ? "btn" : "btn btn-primary"} onClick={pick}>
                {handle ? "Choose another folder" : "Choose the recordings folder"}
              </button>
              {handle && status.kind === "ready" && (
                <button className="btn" onClick={() => scanDir(handle)}>
                  Look again
                </button>
              )}
            </>
          ) : null}
          {/* without the folder picker (Firefox, Safari): a folder input; with it, single files as well */}
          <label className={canPick ? "btn" : "btn btn-primary"}>
            {canPick ? "Or choose files" : "Choose the recordings folder"}
            <input
              type="file"
              accept=".jsonl"
              multiple
              className="sr-only"
              onChange={(e) => e.target.files && scan([...e.target.files])}
              {...(canPick ? {} : ({ webkitdirectory: "" } as object))}
            />
          </label>
          <span className="muted ld-hint">OFP Tower saves them as .jsonl files, one per run.</span>
        </section>

        {list.length > 0 && (
          <div className="ld-list" role="list" aria-label="Landings">
            {list.map((r) => {
              const e = ends(r);
              return (
                <button key={r.key} role="listitem" className="ld-row" aria-current={sel === r.key ? "true" : undefined} onClick={() => openLanding(r)} disabled={!runways}>
                  <span className="ld-day mono">
                    {dayFmt.format(r.t)}
                    <small>{whenText(r)}</small>
                  </span>
                  <span className="ld-route">
                    <b>{e.to?.city ?? "Unknown airport"}</b>
                    <small>
                      {e.from?.code ?? "?"} → {e.to?.code ?? "?"}
                      {rwOf.get(r.key) ? ` · ${rwOf.get(r.key)}` : ""}
                      {r.plan?.flight ? ` · ${r.plan.flight}` : ""}
                    </small>
                  </span>
                  <span className="ld-ac">{r.aircraft ?? "—"}</span>
                  <span className="ld-rate mono">
                    {r.rate != null ? `${Math.round(r.rate)} fpm` : "—"}
                    <small>{[r.peakG != null ? `${r.peakG.toFixed(2)} g` : null, r.bounces ? `${r.bounces} bounce${r.bounces > 1 ? "s" : ""}` : r.skips ? "skipped" : null].filter(Boolean).join(" · ")}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {status.kind === "ready" && list.length === 0 && <p className="muted">No landings in these recordings yet. A landing flown with OFP Tower off isn&apos;t recorded.</p>}
        {loading && <p className="muted">Loading the landing…</p>}
        {open && <LandingView key={open.ref.key} r={open.ref} d={open.data} ends={ends(open.ref)} />}
      </main>
    </CollapseProvider>
  );
}

/* ---------- one landing ---------- */

/** The sim's clock and the wall clock differ (the sim's time set by hand) by more than 2 min. */
const simOff = (r: LandingRef) => {
  if (r.zulu == null) return false;
  const real = Math.floor(r.t / 1000) % 86400, d = Math.abs(real - (Math.round(r.zulu) % 86400));
  return Math.min(d, 86400 - d) > 120;
};
const realClock = (t: number) => `${new Date(t).toISOString().slice(11, 16)}Z`;
/** The touchdown's time: the sim's, and the real one too when they differ. */
const whenText = (r: LandingRef) => (simOff(r) ? `${zClock({ zulu: r.zulu, t: r.t }).slice(0, 5)}Z sim · ${realClock(r.t)} real` : realClock(r.t));

const fmt = (n: number, d = 0) => n.toLocaleString("en-GB", { maximumFractionDigits: d, minimumFractionDigits: d });
const nm = (m: number) => (m / 1852).toFixed(1);

function LandingView({ r, d, ends }: { r: LandingRef; d: LandingData; ends: { from: { code: string; city: string } | null; to: { code: string; city: string } | null } }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<LandingScene | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<ViewName | null>("approach");
  const [ex, setEx] = useState(4);
  const [speed, setSpeed] = useState(25);
  const [err, setErr] = useState<string | null>(null);
  const [fast, setFast] = useState(false);
  const [full, setFull] = useState<{ on: boolean; locked: boolean }>({ on: false, locked: false });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      scene.current = new LandingScene(canvas.current, d, { onIndex: setIdx, onPlaying: setPlaying, onView: setView, onFast: setFast, onFullscreen: setFull });
    } catch (e) {
      setErr(`3D isn't available here (${(e as Error).message})`);
    }
    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
  }, [d]);

  const T = d.track, st = d.stats, p = T[idx] ?? T[0];
  const rw = d.runway;
  const summary = useMemo(() => summaryText(d, r), [d, r]);
  const exitI = st.exit ? T.indexOf(st.exit) : T.length;
  const phase = idx < d.td ? (onFinal(p) ? "Final" : "Approach") : idx <= exitI ? "Roll-out" : "Taxi";
  const dv = onFinal(p) ? Math.round(devOf(p)) : null;

  return (
    <article className="ld-view" aria-label="Landing">
      <header className="ld-head">
        <div>
          <div className="ld-eyebrow">
            Approach and landing{r.aircraft ? ` · ${r.aircraft}` : ""}
            {r.reg ? ` ${r.reg}` : ""}
          </div>
          <h2>
            {r.plan?.flight ? `${r.plan.flight} into ` : "Into "}
            {ends.to?.city ?? rw.airport ?? "an unknown airport"} {rw.ident && <span className="ld-rw">{rw.ident}</span>}
          </h2>
        </div>
        <div className="ld-meta mono">
          <span>
            {ends.from?.code ?? "?"} → {ends.to?.code ?? "?"}
          </span>
          <span>{dayFmt.format(r.t)}</span>
          <span>Touchdown {zClock(T[d.td])}{simOff(r) ? ` sim · ${realClock(r.t)} real` : ""}</span>
          <span>{d.known ? `${fmt(rw.lenM)} × ${rw.widthM} m` : "Runway not in the table: drawn along your track"}</span>
        </div>
      </header>
      <p className="ld-summary">{summary}</p>

      <div className="ld-scene" ref={box}>
        {err ? (
          <p className="ld-err">{err}</p>
        ) : (
          <canvas ref={canvas} tabIndex={0} aria-label={`3D view of the approach and runway ${rw.ident}. WASD or arrows walk, double-tap W or press F for fast, left-drag looks, right-drag orbits, Space and Shift go up and down, the wheel zooms.`} />
        )}
        <div className="ld-hud mono" aria-live="off">
          <span>Time</span>
          <b>{zClock(p)}</b>
          <span>Phase</span>
          <i>{phase}</i>
          <span>Position</span>
          <i>{p.a < 0 ? `${nm(-p.a)} nm to threshold` : `${fmt(p.a)} m down runway`}</i>
          <span>Height</span>
          <i>{p.g ? "on the ground" : `${fmt(p.h)} ft`}</i>
          <span>vs 3° path</span>
          <i>{dv == null ? "–" : `${dv > 0 ? "+" : ""}${dv} ft`}</i>
          <span>Centreline</span>
          <i>{Math.abs(p.c) > 2000 ? `${nm(Math.abs(p.c))} nm ${p.c > 0 ? "R" : "L"}` : `${fmt(Math.abs(p.c))} m ${p.c > 0 ? "R" : "L"}`}</i>
          <span>IAS / GS</span>
          <i>
            {p.ias != null ? Math.round(p.ias) : "–"} / {Math.round(p.gs)} kt
          </i>
          <span>V/S</span>
          <i>{p.g || p.vs == null ? "–" : `${Math.round(p.vs)} fpm`}</i>
          <span>Move</span>
          <i>{fast ? <b>fast ×4</b> : "normal"}</i>
        </div>
        {!err && (
          <button className="ld-full" onClick={() => box.current && scene.current?.fullscreen(box.current).catch(() => undefined)}>
            {full.on ? "Leave full screen" : "Fly full screen"}
          </button>
        )}
        {full.on && (
          <div className="ld-full-note" role="status">
            {full.locked ? "Hold Esc to leave full screen · Ctrl = faster" : "Esc leaves full screen · double-tap W or F = faster"}
          </div>
        )}
        <div className="ld-legend">
          <span><i style={{ background: "#ff8a5c" }} />above the path</span>
          <span><i style={{ background: "#3fd0a4" }} />on it (±75 ft)</span>
          <span><i style={{ background: "#6ea8ff" }} />below</span>
          <span><i style={{ background: "#8fa1b3" }} />off the final / taxi</span>
          <span><i style={{ background: "#ffad33", height: 2 }} />3° path</span>
          <span><i style={{ background: "#2f7dff", width: 6, height: 6 }} />touchdown</span>
        </div>
      </div>
      <p className="ld-keys muted">
        Click the view, then: <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> or arrows walk · double-tap and hold <kbd>W</kbd>, or <kbd>F</kbd>, for fast (in full screen on Chrome or Edge, hold <kbd>Ctrl</kbd>) · left-drag looks around · right-drag orbits · <kbd>Space</kbd> up · <kbd>Shift</kbd> down · wheel zooms
      </p>

      <div className="ld-controls">
        <div className="ld-seg" role="group" aria-label="Camera">
          {(["approach", "side", "top", "flare", "chase"] as ViewName[]).map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => scene.current?.setView(v)}>
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        <label className="ld-ctl">
          Height ×
          <input
            type="range"
            min={1}
            max={8}
            step={1}
            value={ex}
            onChange={(e) => {
              setEx(+e.target.value);
              scene.current?.setExaggeration(+e.target.value);
            }}
          />
          <output>{ex}×</output>
        </label>
        <label className="ld-ctl">
          Speed
          <select
            value={speed}
            onChange={(e) => {
              setSpeed(+e.target.value);
              scene.current?.setSpeed(+e.target.value);
            }}
          >
            <option value={10}>10×</option>
            <option value={25}>25×</option>
            <option value={60}>60×</option>
          </select>
        </label>
      </div>
      <div className="ld-controls">
        <button className="btn btn-primary" onClick={() => scene.current?.setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
        <div className="ld-scrub">
          <input type="range" min={0} max={T.length - 1} value={idx} aria-label="Position along the recording" onChange={(e) => scene.current?.setIndex(+e.target.value)} />
          <span className="mono">
            {zClock(p)} · {phase}
          </span>
        </div>
      </div>

      <Gates d={d} r={r} />
      <Profile d={d} idx={idx} />
      <p className="ld-notes muted">
        From OFP Tower&apos;s recording, once a second. The runway is from OurAirports&apos; threshold positions{d.known ? "" : " (this one isn't there, so it's drawn along your track)"}; the path is a nominal 3° with 50 ft over the threshold, so it&apos;s close to the ILS but not its beam. Heights are above the runway as the sim reported it on the roll-out.
      </p>
    </article>
  );
}

function Gates({ d, r }: { d: LandingData; r: LandingRef }) {
  const st = d.stats;
  const g = (p: TrackPoint | null, name: string) => {
    if (!p) return null;
    const dv = Math.round(devOf(p));
    return (
      <div className="ld-gate">
        <div className="ld-eyebrow">{name}</div>
        <div className="ld-v">
          {dv > 0 ? "+" : ""}
          {dv} ft <span className={Math.abs(dv) < 75 ? "ld-pill is-ok" : "ld-pill is-warn"}>{Math.abs(dv) < 75 ? "on path" : dv > 0 ? "high" : "low"}</span>
        </div>
        <div className="ld-s">
          <b>{p.ias != null ? Math.round(p.ias) : "–"} kt</b> IAS · <b>{p.vs != null ? Math.round(p.vs) : "–"} fpm</b> · {nm(-p.a)} nm out · {fmt(Math.abs(p.c))} m {p.c > 0 ? "right" : "left"}
        </div>
      </div>
    );
  };
  const td = d.track[d.td];
  return (
    <section className="ld-gates" aria-label="Gates and touchdown">
      {g(st.at1000, "1,000 ft gate")}
      {g(st.at500, "500 ft gate")}
      <div className="ld-gate">
        <div className="ld-eyebrow">Touchdown</div>
        <div className="ld-v">{st.landingRate != null ? `${fmt(st.landingRate)} fpm` : "—"}</div>
        <div className="ld-s">
          <b>{fmt(st.touchdownPastThrM)} m</b> past the threshold · <b>{fmt(Math.abs(st.touchdownOffC))} m</b> {st.touchdownOffC > 0 ? "right" : "left"} · {td.ias != null ? `${Math.round(td.ias)} kt IAS` : ""}
          {r.peakG != null ? ` · ${r.peakG.toFixed(2)} g` : ""}
          {st.contactRates.length > 1 ? ` · 2nd contact ${fmt(st.contactRates[1])} fpm` : r.skips ? " · a light skip" : ""}
        </div>
      </div>
      <div className="ld-gate">
        <div className="ld-eyebrow">Runway exit</div>
        <div className="ld-v">{st.exitPastThrM != null ? `${fmt(st.exitPastThrM)} m` : "—"}</div>
        <div className="ld-s">{st.exit ? <><b>{st.rollTimeS} s</b> after touchdown · <b>{Math.round(st.exit.gs)} kt</b> · to the {st.exit.c > 0 ? "right" : "left"}</> : "The recording ends on the runway"}</div>
      </div>
    </section>
  );
}

function Profile({ d, idx }: { d: LandingData; idx: number }) {
  const W = 900, H = 320, m = { l: 52, r: 16, t: 14, b: 34 };
  const T = d.track;
  const xMin = Math.max(-12, Math.floor(Math.min(...T.filter((p) => Math.abs(p.c) < 3000).map((p) => p.a)) / 1852)), xMax = 1.2;
  const top = Math.max(1000, ...T.filter((p) => p.a / 1852 >= xMin && Math.abs(p.c) < 3000).map((p) => p.h));
  const yMax = Math.ceil(top / 500) * 500;
  const X = (nmv: number) => m.l + ((nmv - xMin) / (xMax - xMin)) * (W - m.l - m.r);
  const Y = (h: number) => H - m.b - (Math.max(0, h) / yMax) * (H - m.t - m.b);
  const pts = T.filter((p) => p.a / 1852 >= xMin && Math.abs(p.c) < 3000)
    .map((p) => `${X(p.a / 1852).toFixed(1)},${Y(p.g ? 0 : p.h).toFixed(1)}`)
    .join(" ");
  const p = T[idx];
  const show = p && p.a / 1852 >= xMin && Math.abs(p.c) < 3000;
  const ticks: number[] = [];
  for (let x = Math.ceil(xMin); x <= 1; x++) ticks.push(x);
  const hs: number[] = [];
  for (let h = 0; h <= yMax; h += yMax > 4000 ? 1000 : 500) hs.push(h);
  return (
    <section className="ld-card" aria-label="Vertical profile">
      <div className="ld-card-h">
        <h3>Vertical profile</h3>
        <span className="ld-eyebrow">height above the runway vs distance to the threshold</span>
      </div>
      <div className="ld-chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Vertical profile against the 3 degree path">
          {hs.map((h) => (
            <g key={h}>
              <line x1={m.l} x2={W - m.r} y1={Y(h)} y2={Y(h)} className="ld-grid" />
              <text x={m.l - 8} y={Y(h) + 4} textAnchor="end">
                {h.toLocaleString("en-GB")}
              </text>
            </g>
          ))}
          {ticks.map((x) => (
            <text key={x} x={X(x)} y={H - m.b + 19} textAnchor="middle">
              {x < 0 ? -x : x === 0 ? "THR" : `+${x}`}
            </text>
          ))}
          <text x={W - m.r} y={H - 4} textAnchor="end">
            nm to threshold
          </text>
          <rect x={X(0)} y={Y(0) - 3} width={Math.max(0, X(d.runway.lenM / 1852) - X(0))} height={5} className="ld-rwy" />
          <line x1={X(0)} y1={Y(pathFt(0))} x2={X(xMin)} y2={Y(pathFt(xMin * 1852))} className="ld-gs" />
          <polyline points={pts} className="ld-trk" />
          {[d.stats.at1000, d.stats.at500].map((g, i) =>
            g ? (
              <g key={i}>
                <circle cx={X(g.a / 1852)} cy={Y(g.h)} r={4} className="ld-gate-dot" />
                <text x={X(g.a / 1852) + 8} y={Y(g.h) - 8}>
                  {i ? "500" : "1,000"} ft gate
                </text>
              </g>
            ) : null,
          )}
          <circle cx={X(d.stats.touchdownPastThrM / 1852)} cy={Y(0)} r={5} className="ld-td" />
          {show && (
            <g>
              <line x1={X(p.a / 1852)} x2={X(p.a / 1852)} y1={m.t} y2={H - m.b} className="ld-now" />
              <circle cx={X(p.a / 1852)} cy={Y(p.g ? 0 : p.h)} r={5} className="ld-now-dot" />
            </g>
          )}
        </svg>
      </div>
    </section>
  );
}
