/**
 * 1.22.8: who is on a frequency on VATSIM (data.vatsim.net v3, its "controllers" and "atis"), for the
 * HUD's radio end when SayIntentions isn't the ATC. A callsign ("EGPH_APP") reads "EGPH APP"; with
 * more than one on the frequency, one at the flight's departure or destination first (`nearOnly`: no
 * other, as the same frequency is used all over the world). None: null.
 */
type Station = { callsign?: unknown; frequency?: unknown };

const freqKey = (v: unknown): string | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 108 && n < 137 ? n.toFixed(3) : null;
};

export function vatsimStation(data: unknown, freq: string | null | undefined, near: string[] = [], nearOnly = false): string | null {
  const f = freqKey(freq);
  if (!f || f === "122.800" || f === "121.500" || !data || typeof data !== "object") return null;
  const d = data as { controllers?: unknown; atis?: unknown };
  const all = [...(Array.isArray(d.controllers) ? d.controllers : []), ...(Array.isArray(d.atis) ? d.atis : [])] as Station[];
  const on = all
    .map((x) => ({ cs: typeof x?.callsign === "string" ? x.callsign.trim().toUpperCase() : "", f: freqKey(x?.frequency) }))
    .filter((x) => x.cs && x.f === f && !/_OBS$/.test(x.cs));
  if (!on.length) return null;
  const pick = on.find((x) => near.some((a) => a && x.cs.startsWith(`${a}_`))) ?? (nearOnly ? null : on[0]);
  return pick && pick.cs.replace(/_/g, " ").slice(0, 40);
}
