/**
 * 1.22.17: "Stream design" on the gate screen: one design for the whole stream, its few choices, a
 * preview of any scene, and a link for each OBS scene. The choice is the gate screen's own ("sd="),
 * so with OFP Tower running it reaches the open sources live. Links from before don't change.
 */
import { useMemo, useState, type ReactNode } from "react";
import type { GateFlight, GateState } from "@/lib/board/gate";
import { designFor, designFrom, DESIGNS, designTo, STREAM_SCENES, type StreamDesign, type StreamScene } from "@/lib/stream/designs";
import { END_WINDOW, type PopUp, type Sign } from "@/lib/stream/parts";
import type { GateWx } from "./GateScreen";
import { sampleLive } from "./GateViews";
import { StreamScreen } from "./StreamScreen";
import { radioKeys, roving } from "../ui";

const STAGE = { start: "ready", preview: "ready", share: "cruise", flying: "cruise", cinematic: "cruise", brb: "cruise", ending: "arrived" } as const;
const EXAMPLE_POP: PopUp[] = [{ key: "flaps", icon: 2, name: "Flaps", text: "2" }];

const EXAMPLE_SIGN: Sign = { title: "Top of descent", detail: "in 45 nm", way: 0 };

function Pick<T extends string>({ id, label, value, options, onChange, note }: { id: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; note?: ReactNode }) {
  return (
    <div className="st-field">
      <span className="ctl-label" id={id}>{label}</span>
      <div className="seg" role="radiogroup" aria-labelledby={id} onKeyDown={radioKeys}>
        {options.map(([k, name], i) => (
          <button type="button" role="radio" key={k} aria-checked={value === k} tabIndex={roving(value === k, i)} className="seg-btn" onClick={() => onChange(k)}>
            {name}
          </button>
        ))}
      </div>
      {note && <small className="muted">{note}</small>}
    </div>
  );
}

export function StreamDesignCard({ gate, shown, flight, now, wx, relayOpen, sceneUrl, onPatch }: { gate: GateState; shown: GateState; flight: GateFlight; now: number; wx: GateWx | null; relayOpen: boolean; sceneUrl: (s: StreamScene) => string; onPatch: (p: Partial<GateState>) => void }) {
  const [open, setOpen] = useState(false);
  const [scene, setScene] = useState<StreamScene>("flying");
  const [pop, setPop] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [copiedAt, setCopiedAt] = useState<Record<string, string>>({});
  const sd = designFrom(gate.sd);
  const d = DESIGNS.find((x) => x.k === sd.design)!;
  const set = (p: Partial<StreamDesign>) => onPatch({ sd: designTo({ ...sd, ...p }) });
  // an example of this flight at the scene's stage, still until the flight or the scene changes
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` only dates the example
  const live = useMemo(() => sampleLive(flight, STAGE[scene], now), [flight, scene]);
  const copy = (key: StreamScene) => {
    const url = sceneUrl(key);
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(key);
      setCopiedAt((c) => ({ ...c, [key]: url }));
      setTimeout(() => setCopied(null), 1800);
    });
  };
  const stale = relayOpen ? [] : STREAM_SCENES.filter((s) => copiedAt[s.k] && copiedAt[s.k] !== sceneUrl(s.k));
  const own = flight.brand && designFor("livery", ({ BAW: "ba", EZY: "u2", DLH: "lh", SAS: "sk", SVA: "sv", FIN: "ay", RJA: "rj", WZZ: "wz", TRA: "hv" } as const)[flight.brand.icao] ?? null).k === "livery";

  return (
    <section className="ho" id="stream-design" aria-labelledby="sdc-h">
      <div className="ho-bar">
        <button type="button" className="btn btn-primary dk-send" aria-expanded={open} aria-controls="sdc-b" onClick={() => setOpen((o) => !o)}>
          <span id="sdc-h">Stream design</span> <span aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
        <span className={`st-chip${relayOpen ? " is-on" : ""}`} title={relayOpen ? "Changes here reach the OBS sources live through OFP Tower" : "Without OFP Tower, copy a scene's link again after a change"}>
          {relayOpen ? "Changes go live to OBS" : "OBS: copy after changes"}
        </span>
      </div>
      <p className="ho-sum small">{d.name}, for every scene that uses a link from here</p>
      {stale.length > 0 && (
        <p className="ho-stale" role="alert">
          Changed since you copied {stale.map((s) => s.name).join(", ")}: copy {stale.length > 1 ? "them" : "it"} again and paste into OBS (or run OFP Tower, and changes reach OBS by themselves).
        </p>
      )}
      <div id="sdc-b" hidden={!open} className="dk-card ho-b">
        <fieldset className="ho-group">
          <legend className="ctl-label">Design</legend>
          <div className="sdc-list">
            {DESIGNS.map((x) => (
              <label key={x.k} className="st-check sdc-item">
                <input type="radio" name="stream-design" checked={x.k === sd.design} onChange={() => set({ design: x.k })} />
                <span>
                  {x.name}
                  <small>{x.note}</small>
                </span>
              </label>
            ))}
          </div>
          {sd.design === "livery" && !own && <p className="muted small">Livery is drawn for British Airways, easyJet, Finnair, Lufthansa, Royal Jordanian, SAS and Saudia. This flight shows Classic instead.</p>}
        </fieldset>
        {open && (
          <>
            <div className="seg sdc-scenes" role="radiogroup" aria-label="Scene to preview" onKeyDown={radioKeys}>
              {STREAM_SCENES.filter((s) => s.k !== "share").map((s, i) => (
                <button type="button" role="radio" key={s.k} aria-checked={scene === s.k} tabIndex={roving(scene === s.k, i)} className="seg-btn" onClick={() => setScene(s.k)}>
                  {s.name}
                </button>
              ))}
            </div>
            <div className="gs-frame">
              <StreamScreen scene={scene} design={gate.sd} sample preview pops={pop && scene === "flying" ? EXAMPLE_POP : []} sign={pop && scene === "flying" && sd.signs ? EXAMPLE_SIGN : null} flight={flight} state={shown} now={now} wx={wx} live={live} source="link" />
            </div>
            <p className="muted small">An example of this flight. The sim pictures are examples too: OBS shows your game there.</p>
            {scene === "flying" && (
              <label className="st-check">
                <input type="checkbox" checked={pop} onChange={(e) => setPop(e.target.checked)} />
                <span>
                  Show the pop-ups in this preview
                  <small>On the stream a change in the cockpit shows for 5 seconds, and a step of the flight for 10 to 15.</small>
                </span>
              </label>
            )}
          </>
        )}
        <Pick id="sdc-fly" label="Flying" value={sd.flying} options={[["bottom", "Strip, bottom"], ["top", "Strip, top"], ["iconic", "Iconic"]] as const} onChange={(flying) => set({ flying })} />
        <Pick id="sdc-size" label="Flying, size" value={sd.big ? "big" : "small"} options={[["small", "Smaller"], ["big", "Full size"]] as const} onChange={(v) => set({ big: v === "big" })} note="Smaller is nine tenths of full size: the strip, the pop-ups and the landing card." />
        <Pick id="sdc-rad" label="Radio" value={sd.radio} options={[["strip", "In the strip"], ["own", "Its own line"], ["right", "Top right"], ["off", "Off"]] as const} onChange={(radio) => set({ radio })} note="The frequency you talk on, who is there, and TX or RX lit while someone talks. Its own line is in the middle, at the other edge from the strip. Top right is the corner, or the bottom when the strip is at the top. Iconic never has it in a strip. Needs OFP Tower." />
        <label className="st-check">
          <input type="checkbox" checked={sd.signs} onChange={(e) => set({ signs: e.target.checked })} />
          <span>
            Show each step of the flight
            <small>Off blocks, taken off, cruising, top of descent, on approach, going around and on stand, at the top as they happen. The countdown to the top of descent needs the Fenix or the PMDG 777.</small>
          </span>
        </label>
        <Pick id="sdc-cin" label="Cinematic" value={sd.tapes ? "tapes" : "plain"} options={[["plain", "Plain"], ["tapes", "Cockpit view"]] as const} onChange={(v) => set({ tapes: v === "tapes" })} />
        <Pick id="sdc-end" label="Ending" value={sd.list} options={[["both", "Both, in turn"], ["connections", "Connections"], ["arrivals", "Arrivals"], ["none", "No list"]] as const} onChange={(list) => set({ list })} note="Both, in turn: the connections, then the arrivals, 20 seconds each." />
        <label className="st-check">
          <input type="checkbox" checked={sd.window} onChange={(e) => set({ window: e.target.checked })} />
          <span>
            Show the game in a window on the Ending
            <small>
              A quarter of the screen, 16:9, in the same place in every design. In OBS’s Ending scene, set the game to {END_WINDOW.w} × {END_WINDOW.h} at {END_WINDOW.x}, {END_WINDOW.y} (Edit Transform), below this source, so the whole picture shows.
            </small>
          </span>
        </label>
        <label className="st-check">
          <input type="checkbox" checked={sd.credits} onChange={(e) => set({ credits: e.target.checked })} />
          <span>
            Show photo credits
            <small>Small, on the airline photos other people took. Their licences (CC BY-SA) ask for the credit: if you hide it, credit them in your stream’s description.</small>
          </span>
        </label>
        <h4 className="ctl-label">OBS scenes</h4>
        <p className="muted small">One Browser source in each scene, 1920 × 1080, above the game. Start’s countdown time comes from “Countdown to the stream”. Links you already use keep their look.</p>
        <ul className="ho-sources sdc-links">
          {STREAM_SCENES.map((s) => (
            <li key={s.k}>
              <span className="ho-src">
                <b>{s.name}</b>
                {s.k === "share" && <small>Draws nothing, so your screen stays clear.</small>}
              </span>
              <button type="button" className="btn btn-sm" onClick={() => copy(s.k)} aria-label={`Copy the ${s.name} link`}>
                {copied === s.k ? "Copied" : "Copy OBS URL"}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
