// 1.18.1: public/data/airports-world.json, every airport with an IATA code and scheduled service
// (or a large / medium one), with its IANA time zone. The board loads it only for an OFP or FMS
// flight's end the timetables' airports.json doesn't have (Dhaka, Addis Ababa), so the end gets its
// IATA code, city and local time. Same sources as the snapshot: OurAirports + mwgg/Airports
// (cached under data/raw for 30 days).   node scripts/build-airports-world.mjs [--refresh]
import { writeFileSync } from "node:fs";
import { loadAirports } from "./snapshot/sources/reference.mjs";

const a = await loadAirports({ refresh: process.argv.includes("--refresh") });
const rows = {};
for (const x of [...a.byIcao.values()].sort((p, q) => p.icao.localeCompare(q.icao))) {
  if (!x.iata || !(x.sched || x.kind === "large_airport" || x.kind === "medium_airport")) continue;
  rows[x.icao] = [x.iata, x.name, x.city, x.country, +x.lat.toFixed(4), +x.lon.toFixed(4), x.elev, x.tz];
}
writeFileSync("public/data/airports-world.json", JSON.stringify({ schema: 1, airports: rows }));
console.log(`airports-world.json: ${Object.keys(rows).length} airports`);
