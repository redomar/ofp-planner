/**
 * 1.22.13: "HUD & overlays", one place on the gate screen for the HUD and its OBS sources: each
 * source as a card (its OBS name, where it sits on the frame, its link), then every part of the HUD
 * as a switch with a one-line note, and a summary of what's on. The settings are the gate screen's
 * own ("hud="), so with OFP Tower running they reach the OBS sources live; without it, a link copied
 * before a change is flagged until it's copied again.
 */

import { useState } from "react";
import type { GateState } from "@/lib/board/gate";
import { HUD_LAMPS, HUD_SEGS, CINE_DARKS } from "@/lib/board/looks";
import { HUD_GROUPS, hudOn, hudPrefsFrom, hudPrefsTo, hudSummary, withSwitch, type HudPrefs, type MapPos } from "@/lib/board/hudPrefs";

/** Where a source sits on the 960 × 540 frame (x, y, w, h in %), for its thumbnail. */
type Area = [number, number, number, number];
const MAP_AREA: Record<MapPos, Area> = { tl: [1.3, 8.9, 22.9, 27.8], tr: [75.8, 8.9, 22.9, 27.8], br: [75.8, 64.8, 22.9, 27.8] };

interface Source {
  key: string;
  obs: string;
  view: string;
  where: string;
  areas: (p: HudPrefs) => Area[];
}
const SOURCES: Source[] = [
  { key: "hud", obs: "OFP Planner HUD", view: "hud", where: "Flying scene: the bar along the top, the ticker along the bottom, signs and pop-ups between.", areas: () => [[0, 0, 100, 6.7], [0, 94.8, 100, 5.2]] },
  { key: "cinematic", obs: "OFP Planner Cinematic", view: "cinematic", where: "Its own scene over the outside view: the big level bottom left, the numbers bottom right.", areas: () => [[0, 50, 100, 50]] },
  { key: "tower", obs: "OFP Planner Tower", view: "tower", where: "Top left under the bar: the next ten fixes.", areas: () => [[1.7, 9.6, 20.8, 58]] },
  { key: "ecam", obs: "OFP Planner ECAM", view: "ecam", where: "Top right under the bar: the Airbus-colours box.", areas: () => [[76.3, 9.6, 22, 31]] },
  { key: "showcase", obs: "OFP Planner Showcase", view: "showcase", where: "Three turning cards across the top, under the bar.", areas: () => [[2.1, 9.6, 95.8, 16.7]] },
  { key: "showcase-top", obs: "OFP Planner Showcase (top)", view: "showcase.top", where: "The same cards at the very top, for the Cinematic scene (no bar there).", areas: () => [[2.1, 3.3, 95.8, 16.7]] },
  { key: "inset", obs: "OFP Planner Map", view: "inset", where: "The route and where you are; its corner is set below, under Map.", areas: (p) => [MAP_AREA[p.map ?? "tl"]] },
];

function Thumb({ areas }: { areas: Area[] }) {
  return (
    <span className="ho-thumb" aria-hidden="true">
      {areas.map(([x, y, w, h], i) => (
        <i key={i} style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }} />
      ))}
    </span>
  );
}

export function HudOverlays({ gate, relayOpen, hasFlight, lookUrl, onPatch }: { gate: GateState; relayOpen: boolean; hasFlight: boolean; lookUrl: (view: string) => string; onPatch: (p: Partial<GateState>) => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [copiedAt, setCopiedAt] = useState<Record<string, string>>({});
  const pr = hudPrefsFrom(gate.hud);
  const set = (p: HudPrefs) => onPatch({ hud: hudPrefsTo(p) });
  const copy = (key: string, url: string) =>
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(key);
      setCopiedAt((c) => ({ ...c, [key]: url }));
      setTimeout(() => setCopied(null), 1800);
    });
  // without OFP Tower, a source copied before a change shows the old settings until it's copied again
  const stale = relayOpen ? [] : SOURCES.filter((s) => copiedAt[s.key] && copiedAt[s.key] !== lookUrl(s.view));

  return (
    <section className="ho" id="hud-overlays" aria-labelledby="ho-h">
      <div className="ho-bar">
        <button type="button" className="btn btn-primary dk-send" aria-expanded={open} aria-controls="ho-b" onClick={() => setOpen((o) => !o)}>
          <span id="ho-h">HUD &amp; overlays</span> <span aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
        <span className={`st-chip${relayOpen ? " is-on" : ""}`} title={relayOpen ? "Changes here reach the OBS sources live through OFP Tower" : "Without OFP Tower, copy a source's link again after a change"}>
          {relayOpen ? "Changes go live to OBS" : "OBS: copy after changes"}
        </span>
      </div>
      <p className="ho-sum small">HUD: {hudSummary(pr)}</p>
      {stale.length > 0 && (
        <p className="ho-stale" role="alert">
          Changed since you copied {stale.map((s) => s.obs).join(", ")}: copy {stale.length > 1 ? "them" : "it"} again and paste into OBS (or run OFP Tower, and changes reach OBS by themselves).
        </p>
      )}
      <div id="ho-b" hidden={!open} className="dk-card ho-b">
        <h4 className="ctl-label">OBS sources</h4>
        <p className="muted small">One Browser source each, 1920 × 1080, above the game; show or hide them in OBS. Every one follows the switches below.</p>
        <ul className="ho-sources">
          {SOURCES.map((s) => (
            <li key={s.key}>
              <Thumb areas={s.areas(pr)} />
              <span className="ho-src">
                <b>{s.obs}</b>
                <small>{s.where}</small>
              </span>
              <button type="button" className="btn btn-sm" disabled={!hasFlight} onClick={() => copy(s.key, lookUrl(s.view))}>
                {copied === s.key ? "Copied" : "Copy OBS URL"}
              </button>
            </li>
          ))}
        </ul>

        {HUD_GROUPS.map((g) => (
          <fieldset key={g.k} className="ho-group">
            <legend className="ctl-label">{g.name}</legend>
            {g.items.map(([k, name, note]) => {
              const sub = g.k === "moments" && k !== "moments";
              return (
                <label key={k} className={`st-check ho-sw${sub ? " is-sub" : ""}`}>
                  <input type="checkbox" checked={hudOn(pr, k)} disabled={sub && !hudOn(pr, "moments")} onChange={(e) => set(withSwitch(pr, k, e.target.checked))} />
                  <span>
                    {name}
                    <small>{note}</small>
                  </span>
                </label>
              );
            })}
            {g.k === "top" && (
              <div className="st-field">
                <span className="ctl-label" id="ho-seg">Transponder mode style</span>
                <div className="seg" role="radiogroup" aria-labelledby="ho-seg">
                  {HUD_SEGS.map(({ k, name }) => (
                    <button type="button" role="radio" key={k} aria-checked={(pr.seg ?? "h") === k} className="seg-btn" onClick={() => set({ ...pr, seg: k })}>
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {g.k === "more" && (
              <>
                <div className="st-field">
                  <span className="ctl-label" id="ho-lamps">Lights and signs style</span>
                  <div className="seg" role="radiogroup" aria-labelledby="ho-lamps">
                    {HUD_LAMPS.map(({ k, name }) => (
                      <button type="button" role="radio" key={k} aria-checked={(pr.lamps ?? "g") === k} className="seg-btn" onClick={() => set({ ...pr, lamps: k })}>
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="st-field">
                  <span className="ctl-label" id="ho-map">Map corner (the HUD&apos;s map and the Map source)</span>
                  <div className="seg" role="radiogroup" aria-labelledby="ho-map">
                    {([["tl", "Top left"], ["tr", "Top right"], ["br", "Bottom right"]] as const).map(([k, name]) => (
                      <button type="button" role="radio" key={k} aria-checked={(pr.map ?? "tl") === k} className="seg-btn" onClick={() => set({ ...pr, map: k })}>
                        {name}
                      </button>
                    ))}
                  </div>
                  <small className="muted">Never bottom left: that&apos;s where the webcam goes.</small>
                </div>
                <div className="st-field">
                  <span className="ctl-label" id="ho-dark">Cinematic gradient</span>
                  <div className="seg" role="radiogroup" aria-labelledby="ho-dark">
                    {CINE_DARKS.map((k) => (
                      <button type="button" role="radio" key={k} aria-checked={(pr.dark ?? 40) === k} className="seg-btn" onClick={() => set({ ...pr, dark: k })}>
                        {k ? `${k} %` : "None"}
                      </button>
                    ))}
                  </div>
                  <small className="muted">How dark the bottom of the Cinematic frame gets behind its type.</small>
                </div>
              </>
            )}
          </fieldset>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => onPatch({ hud: "" })} disabled={!gate.hud}>
          Back to the defaults
        </button>
      </div>
    </section>
  );
}
