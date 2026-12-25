/**
 * 1.22.8: the radio with its stations named: SayIntentions' names (through OFP Tower) first; without
 * them, who is on the frequency on VATSIM. Reads VATSIM only while a name is missing and `on`.
 */
import type { Com, Radio } from "./core";
import { useNetworkTraffic } from "./useTraffic";
import { vatsimStation } from "./vatsimStations";

export function useStations<R extends Radio | null>(r: R, near: string[], on: boolean): R {
  const want = on && ((!!r?.com1?.freq && !r.com1.station) || (!!r?.com2?.freq && !r.com2.station));
  const net = useNetworkTraffic(want);
  const named = (c: Com | null) => (c && !c.station ? { ...c, station: vatsimStation(net.vatsim, c.freq, near) } : c);
  return r && want ? { ...r, com1: named(r.com1), com2: named(r.com2) } : r;
}

/** The name of the station on one frequency, only one at these airports; null while it isn't known. */
export function useStationAt(freq: string | null, near: string[]): string | null {
  const want = freq != null && freq !== "121.500" && freq !== "122.800";
  const net = useNetworkTraffic(want);
  return want ? vatsimStation(net.vatsim, freq, near, true) : null;
}
