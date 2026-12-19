/**
 * 1.22.8: the Cinematic scene (the owner's sketch 12, "editorial type"): a full frame drawn over the
 * external view. A dark gradient up from the bottom (its strength a look setting), the flight level
 * huge in the airline's colour at the bottom left with the flight under it, and at the bottom right
 * the ground speed, the distance to the top of descent (after it: to go) and the landing time.
 * On the ground the airport (and the stand when the sim's stands place it) take the level's place.
 *
 * Real data only: a value that isn't known isn't drawn.
 */
"use client";

import type { CSSProperties } from "react";
import type { ViewProps } from "./GateViews";
import type { Look } from "@/lib/board/looks";
import type { TopOfDescent } from "@/lib/feed/deck";
import { levelFt } from "@/lib/feed/core";
import { snapStand } from "@/lib/feed/traffic";
import { cityName } from "@/lib/data/flight";
import { contrast, routeColor } from "@/lib/colors";
import { hudPrefsFrom } from "@/lib/board/hudPrefs";

const zClock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const num = (x: number) => Math.round(x).toLocaleString("en-GB");
/** What the big type sits on at its darkest: the gradient over a dark scene. */
const UNDER = "#1e2024";
const INK = "#f2f3f5";

/**
 * The airline's colour for the big type, readable over the dark bottom of the frame: as it is when
 * it contrasts 3:1 (large type, WCAG AA), else lightened toward white until it does; a colour that
 * would wash out on the way (past 35 % white) gives white type with a thin rule in the colour instead.
 */
export function cineColour(hex: string): { ink: string; rule: string | null } {
  if (contrast(hex, UNDER) >= 3) return { ink: hex, rule: null };
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let k = 2; k <= 7; k++) {
    const w = k * 0.05;
    const m = `#${rgb.map((c) => Math.round(c + (255 - c) * w).toString(16).padStart(2, "0")).join("")}`;
    if (contrast(m, UNDER) >= 3) return { ink: m, rule: null };
  }
  return { ink: INK, rule: hex };
}

export function CinematicView(p: ViewProps & { look: Look; toGo: number | null; arrives: number | null; td: TopOfDescent | null }) {
  const f = p.flight, live = p.live, s = live?.last ?? null, st = live?.stamps;
  const city = (a: typeof f.from) => cityName(a) ?? a.name;
  const air = !!live && !!s && live.stage === "flying" && s.onGround !== true && st?.on == null;
  const landed = st?.on != null;
  // on the ground: the destination once landed, else the origin
  const here = landed || live?.stage === "arrived" ? f.to : f.from;
  const stand = !air && s && p.stands && p.stands.airport === here.icao ? snapStand(s, p.stands.stands) : null;
  const brand = f.brand ? routeColor(f.brand) : null;
  const col = brand ? cineColour(brand) : { ink: INK, rule: null };

  let big: string, cap: string;
  if (air) {
    const lv = levelFt(s!);
    if (lv >= 10_000) {
      big = String(Math.round(lv / 100)).padStart(3, "0");
      cap = "flight level";
    } else {
      big = num(Math.max(0, Math.round(lv / 100) * 100));
      cap = "feet";
    }
  } else if (stand) {
    big = stand;
    cap = `stand · ${city(here)}`;
  } else {
    big = here.icao;
    cap = city(here);
  }
  const line = `${f.callsign ?? f.flightNo} · ${city(f.from)} → ${city(f.to)}`;

  // the right column: only what's known
  const rows: [string, string][] = [];
  if (air) {
    if (s!.gs != null) rows.push([num(s!.gs), "kt over the ground"]);
    const beforeTd = p.td?.fms && !["descent", "approach"].includes(live!.phase);
    if (beforeTd) rows.push([num(p.td!.nm), "nm to top of descent"]);
    else if (p.toGo != null) rows.push([num(p.toGo), "nm to go"]);
    if (p.arrives != null) rows.push([zClock(p.arrives), `on the runway in ${city(f.to)}`]);
  } else if (landed) {
    if (st!.landingRate != null) rows.push([`${Math.round(st!.landingRate)}`, "fpm at touchdown"]);
    rows.push([zClock(st!.on!), `on the runway in ${city(f.to)}`]);
    if (st!.in != null) rows.push([zClock(st!.in), "on blocks"]);
  } else if (live && s) {
    // before take-off: only the taxi speed (a landing time now would be the schedule's guess)
    if (s.gs != null && s.gs >= 3) rows.push([num(s.gs), "kt taxiing"]);
  }

  // 1.22.13: the gate screen's HUD settings first, then the source's own link
  const dark = Math.max(0, Math.min(100, hudPrefsFrom(p.state.hud).dark ?? p.look.dark ?? 40)) / 100;
  const style = { "--cine-dark": String(dark), "--cine-ink": col.ink } as CSSProperties;
  return (
    <div className="gv gv-over cine" role="region" aria-label={`Cinematic: ${f.flightNo}`} style={style}>
      <div className="cine-shade" aria-hidden="true" />
      <div className="cine-left">
        <span className={`cine-big${big.length > 4 ? " is-long" : ""}`}>
          {big}
          {col.rule && <i className="cine-rule" style={{ background: col.rule }} />}
        </span>
        <div className="cine-cap">
          <span className="cine-what">{cap}</span>
          <span>{line}</span>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="cine-right">
          {rows.map(([v, t]) => (
            <span key={t}>
              <b>{v}</b> {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
