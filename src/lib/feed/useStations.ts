/**
 * 1.22.8: the radio with its stations named: SayIntentions' names (through OFP Tower) first; without
 * them, who is on the frequency on VATSIM. Reads VATSIM only while a name is missing and `on`.
 */
import { useEffect, useState } from "react";
import type { Com, Radio } from "./core";
import { VATSIM_SITES_URL } from "./sources";
import { useNetworkTraffic } from "./useTraffic";
import { sitesFrom, sitesWanted, vatsimStation, type At, type Sites } from "./vatsimStations";

/** A station that has just come on may not be in the list yet: asked again after this long, while it is needed. */
const AGAIN_MS = 60_000;
let sites: Sites | null = null;
let askedAt = 0;
let asking: Promise<void> | null = null;
/** The list is about 740 KB: fetched only for a station it isn't known for, and kept. Transmitters don't move. */
function fetchSites(): Promise<void> {
  askedAt = Date.now();
  return (asking ??= fetch(VATSIM_SITES_URL)
    .then(async (r) => {
      if (r.ok) sites = new Map([...(sites ?? []), ...sitesFrom(await r.json())]);
    })
    .catch(() => {})
    .finally(() => (asking = null)));
}

/** Names frequencies; `at` is where the aircraft is. */
function useNames(freqs: (string | null)[], near: string[], at: At | null): (string | null)[] {
  const ask = freqs.map((f) => (f === "121.500" || f === "122.800" ? null : f));
  const net = useNetworkTraffic(ask.some((f) => f != null));
  const [, bump] = useState(0);
  const wanted = at ? ask.flatMap((f) => (f ? sitesWanted(net.vatsim, f, near, sites) : [])).join() : "";
  useEffect(() => {
    if (!wanted) return;
    let live = true,
      id: ReturnType<typeof setTimeout>;
    const next = () => {
      id = setTimeout(async () => {
        await fetchSites();
        if (!live) return;
        bump((n) => n + 1);
        next();
      }, Math.max(0, askedAt + AGAIN_MS - Date.now()));
    };
    // another view is asking just now: its answer is ours too
    if (asking) void asking.then(() => live && (bump((n) => n + 1), next()));
    else next();
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [wanted]);
  return ask.map((f) => (f ? vatsimStation(net.vatsim, f, near, at, sites) : null));
}

export function useStations<R extends Radio | null>(r: R, near: string[], on: boolean, at: At | null): R {
  const missing = (c: Com | null | undefined) => (on && c?.freq && !c.station ? c.freq : null);
  const f1 = missing(r?.com1),
    f2 = missing(r?.com2);
  const [n1, n2] = useNames([f1, f2], near, at);
  const named = (c: Com | null, f: string | null, n: string | null) => (c && f ? { ...c, station: n } : c);
  return r && (f1 || f2) ? { ...r, com1: named(r.com1, f1, n1), com2: named(r.com2, f2, n2) } : r;
}

/** The name of the station on one frequency; null while it isn't known. */
export function useStationAt(freq: string | null, near: string[], at: At | null): string | null {
  return useNames([freq], near, at)[0];
}
