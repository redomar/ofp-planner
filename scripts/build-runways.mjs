// 1.21.0: public/data/runways.json, every open hard runway long enough for an airliner (1,200 m+)
// with both ends' threshold positions, elevation, true heading and displaced thresholds, for the
// Landings page to put a touchdown on its runway. Source: OurAirports runways.csv (public domain),
// cached under data/raw for 30 days.   node scripts/build-runways.mjs [--refresh]
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RAW, cachedFetch, parseCsv } from "./snapshot/util.mjs";

const refresh = process.argv.includes("--refresh");
const csv = (await cachedFetch("https://davidmegginson.github.io/ourairports-data/runways.csv", join(RAW, "ourairports/runways.csv"), { maxAgeH: refresh ? 0 : 24 * 30 })).toString("utf8");
const FT = 0.3048;
const num = (x) => (x === "" || x == null || Number.isNaN(Number(x)) ? null : Number(x));
const r5 = (x) => Math.round(x * 1e5) / 1e5;
const rows = [];
for (const r of parseCsv(csv)) {
  if (r.closed === "1") continue;
  const len = num(r.length_ft), w = num(r.width_ft);
  const [la1, lo1, la2, lo2] = [num(r.le_latitude_deg), num(r.le_longitude_deg), num(r.he_latitude_deg), num(r.he_longitude_deg)];
  if (len == null || len * FT < 1200 || la1 == null || lo1 == null || la2 == null || lo2 == null) continue;
  if (/^(GRASS|GRS|TURF|DIRT|GRAVEL|GVL|SAND|WATER|SNOW|ICE)/i.test(r.surface ?? "")) continue;
  // [airport, width m, low end [ident, lat, lon, elev ft, displaced m], high end [...]]
  const end = (p, la, lo) => [r[`${p}_ident`] || "", r5(la), r5(lo), num(r[`${p}_elevation_ft`]), Math.round((num(r[`${p}_displaced_threshold_ft`]) ?? 0) * FT)];
  rows.push([r.airport_ident, Math.round((w ?? 148) * FT), end("le", la1, lo1), end("he", la2, lo2)]);
}
writeFileSync("public/data/runways.json", JSON.stringify({ schema: 1, runways: rows }));
console.log(`runways.json: ${rows.length} runways`);
