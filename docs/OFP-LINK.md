# OFP Tower: spec

*OFP Tower is the name of the sim-PC companion, chosen by the owner on 2026-11-11; it was called OFP Link until then. The protocol id ("app":"ofp-link"), the port (47800) and `feed=link` keep the old name, so nothing breaks.*

OFP Tower is a small Windows program for the sim PC. It reads MSFS 2024 through SimConnect and hands the readings to the gate screen in the browser (an OBS browser source, the popup or Board → Gate screen) over a WebSocket on the same PC. It also records every flight to a file that OFP Planner can replay.

**Status: spec only.** OFP Tower is not built yet, and nothing here has been tested as a program. It cannot be built or tested on the Mac; it gets built and tried on the owner's sim PC, in its own repository, not this one.

What exists today:

- The web side is built and verified (1.9 A–D): the WebSocket client (`linkSource` in `src/lib/feed/sources.ts`), the message shape and the phase detector (`src/lib/feed/core.ts`), the replay of recordings, and `feed=link` / `feed=auto` on the gate screen.
- A **recorder prototype** on the sim PC: `%USERPROFILE%\ofp-link-recorder\recorder.py` (Python 3.12, the `SimConnect` package, with `profiles.json`). It is not in this repo. It proved on 2026-11-10 that SimConnect gives everything below on MSFS 2024 1.9.24.0 with the Fenix A321. Its file format (v2) is the recording format below. The KCLT → KJFK flight in `public/recordings/` came from its first version (v1).

## What it does

1. **Reads the sim** through SimConnect: once a second, ten times a second near touchdown (see Readings).
2. **Serves the readings** to OFP Planner pages on this PC, over a WebSocket on `127.0.0.1`.
3. **Records each flight** to a `.jsonl` file the replay already reads.
4. **Relays the controls** between the controller tab and the screen in OBS (later; see Relay).

It sends facts, not opinions: position, level, speed, ground, brake, engines, lights, doors. Deciding "Pushback" or "Cruising" stays in the web page (`step()` in `core.ts`), so the rules can be tuned without a new `.exe`.

## Connection

- **Address:** `ws://127.0.0.1:47800`, also answering on `localhost`. The page tries `ws://localhost:47800` (`LINK_PORT`); `&port=` on the URL picks another (1024–65535).
- **Bound to the loopback only.** It never listens on the network. (The Fenix data server listens on `0.0.0.0:8083`; OFP Tower must not do that.)
- **Origin check:** it accepts a WebSocket upgrade only when the `Origin` header is one of:
  - `https://plans.massorbit.co.uk` (the live site)
  - `http://localhost:3000` and `http://localhost:8765` (development and the local preview of `out/`)

  It refuses everything else with HTTP 403. An OBS browser source sends the page's own origin, so the live site's origin covers OBS.
- **No account, nothing sent anywhere.** It talks only to pages on this PC.
- **Reconnects are the page's job.** The page retries every 2 s, backing off to 15 s, so OFP Tower and the sim can start in any order.

To test in the owner's browser and in OBS: whether an `https://` page may open `ws://localhost`. Chromium treats `localhost` as secure and has allowed this, but its newer "local network access" checks may ask the user for permission, and OBS's built-in Chromium is an older version. If either blocks it, a fallback is to serve the screen page from OFP Tower itself (`http://localhost:47800/…`).

## Messages

JSON text frames, one object each. Every message has a `type`.

### OFP Tower → page

**`hello`**, once on connect:

```json
{ "type": "hello", "app": "ofp-link", "version": "0.1.0", "sim": "MSFS2024", "title": "FenixA321 CFM SL SC", "atcId": "HB-IOO", "profile": "Fenix", "recording": "20261110-184821.jsonl" }
```

The page ignores it today. It is for the Stream panel to show the aircraft and the recording.

**`sample`**, once a second (and more often near touchdown). The field names are the recording's, so one reader serves both. The page (`toSample`) checks every field and treats a missing or wrong-typed one as unknown (null).

| Field | Type | Meaning | SimConnect (default) |
|---|---|---|---|
| `type` | `"sample"` | | |
| `zulu` | number, s | sim UTC time of day | `ZULU TIME` |
| `t` | number, ms | wall clock, only used when `zulu` is missing | |
| `lat`, `lon` | number, deg | position | `PLANE LATITUDE`, `PLANE LONGITUDE` (degrees) |
| `alt` | number, ft | true altitude above sea level (map, heights; not flight levels) | `PLANE ALTITUDE` |
| `pressAlt` | number, ft | pressure altitude on 1013 hPa: flight levels (optional; the site reads it from 1.10.3) | `PRESSURE ALTITUDE` |
| `indAlt` | number, ft | what the altimeter shows on the baro set: below FL100 (optional) | `INDICATED ALTITUDE` |
| `hdgMag`, `trk` | number, deg | magnetic heading, magnetic ground track (1.11, optional) | `PLANE HEADING DEGREES MAGNETIC`, `GPS GROUND MAGNETIC TRACK` |
| `ias`, `mach` | number | indicated airspeed (kt), Mach (1.11, optional) | `AIRSPEED INDICATED`, `AIRSPEED MACH` |
| `wind` | [deg, kt] | the wind where the aircraft is, from (1.11, optional) | `AMBIENT WIND DIRECTION`, `AMBIENT WIND VELOCITY` |
| `fobKg`, `ffKgH` | number | fuel on board (kg), total fuel flow (kg/h) (1.11, optional) | |
| `agl` | number, ft | above ground (reference point, reads about 9–12 ft parked) | `PLANE ALT ABOVE GROUND` |
| `gs` | number, kt | ground speed | `GROUND VELOCITY` |
| `hdg` | number, deg | heading, true | `PLANE HEADING DEGREES TRUE` (degrees) |
| `vs` | number, ft/min | vertical speed | `VERTICAL SPEED` (feet per minute) |
| `onGround` | bool | | `SIM ON GROUND` |
| `parkBrake` | bool | | `BRAKE PARKING POSITION`, or the aircraft profile |
| `engines` | bool[] | one per engine, running | `GENERAL ENG COMBUSTION:n`, n = 1…`NUMBER OF ENGINES` |
| `beacon` | bool | | `LIGHT BEACON` |
| `doors` | number[] | 0 shut … 100 open | `EXIT OPEN:0…3` (percent) |
| `seatbelts` | bool | | `CABIN SEATBELTS ALERT SWITCH`, or profile |
| `noSmoking` | `"off"` \| `"auto"` \| `"on"` | | `CABIN NO SMOKING ALERT SWITCH` (on/off), or profile |
| `emerExitLt` | `"off"` \| `"arm"` \| `"on"` | not read by the page yet | profile only |
| `landingRate` | number, ft/min, negative | only on the reading where the wheels touch | see Landing rate |
| `tdSim` | number, ft/min, negative | the sim's latched touchdown velocity, same reading | `PLANE TOUCHDOWN NORMAL VELOCITY` (converted) |

Request every value with an explicit unit, as the recorder does, so nothing needs converting afterwards. Values must be fresh when sent: the first recorder returned each value one reading late, because the Python library hands back the previous request's answer. A read that fails keeps the last value; it does not send 0.

The page reads `sample` messages only. Others are ignored, so new types can be added without breaking older pages.

### Page → OFP Tower

None needed for the readings. Reserved for the relay (below) and for the Stream panel to ask for `hello` again (`{"type":"hello?"}`).

## Readings

- **Once a second**, steady (the recorder holds 1,000 ms ± 25).
- **Ten times a second** for `vs` and `onGround` while airborne below 200 ft above ground (`PLANE ALT ABOVE GROUND MINUS CG`). `landingRate` is `vs` at the last airborne poll, at most 0.1 s before contact. Only the once-a-second readings go to the page, plus the touchdown reading itself.
- **Sim time, not wall time.** At 4× sim rate a minute of flight takes 15 s. The page and the replay use `zulu`, so the times stamped (OUT, OFF, ON, IN) are the sim's.
- **The sim's replay** (watching a landing again) is marked `"replay": true` on each sample, in the file and on the link. OFP Tower's `ReplayGuard`, from 16 Nov, starts a replay at a jump of more than 0.3 nm that is also more than 3× what the ground speed could cover plus 0.2 nm (dt on the sim clock, so sim rate isn't a jump). It ends the replay on a jump back to the spot before it, or after 2 min on the ground with no jump. The summary and the track leave replays out. The page (1.16.1) skips those samples (no map, stage or stamp moves) and still takes `probe`/`mcdu` during one, so the cockpit is right afterwards, but pops nothing up. A recording's replay samples are skipped the same way. Recordings from before the flag still carry their replays.

### Landing rate

Three numbers came out of the same landing (KCLT → KJFK, 2026-11-10): Volanta −251 fpm, TechLog −262 fpm, and the sim's latched `PLANE TOUCHDOWN NORMAL VELOCITY` 489 fpm. The flare floated for about 4 s, then dropped in the last 1–2 s, so small differences in when and where each tool measures give very different numbers.

Owner's decision: keep both.

- `landingRate` is the whole-aircraft vertical speed at contact, comparable to Volanta and TechLog. It's the one shown on the stream and written to the Logbook.
- `tdSim` is the sim's figure, kept for the record.

The fast-polling path is built in the recorder prototype but **not yet tried on a real landing**: compare it with Volanta and TechLog on the next flight. A bounce gives one touchdown reading per contact; the page keeps the first.

Owner's decision (1.17.19): a contact after the landing is a **bounce** only if the wheels were at least 2 ft off the ground (`PLANE ALT ABOVE GROUND MINUS CG`) for at least 1 s in between. Anything less is a **skip**: no touchdown entry, `"skips": n` on the sample line instead, and the screens say "skipped" when there's no bounce.

## The FMS plan (Fenix)

`{"type":"plan","source":…,"origin","destination","alternate","flightNumber","cruiseLevel","phase","legs":[…],"runways":[…]}`, sent when it changes. The site reads it in `toPlan` (`src/lib/feed/core.ts`).

- Each leg: `id`, `lat`, `lon`, `via`, `kind`, `flags`, `altConstraint`, `pseudo`, `missed`, `turn`. From 1.11 also `eta` ("hh:mm" UTC, the FMS's prediction) and `wind` ([deg, kt], where the FMS has one).
- 1.11: `active: {"from":0,"to":1}`. The Fenix drops passed fixes from its plan, so `legs[0]` is the last fix passed and `legs[1]` the one flown to. The route panel (G3d) uses it. Without it, the site works out the next fix from the position.
- 1.11: `vSpeeds: {v1, vr, v2, vapp}` (kt), read in but not shown yet.
- 1.16.7: after a DIR TO the Fenix's FROM leg can be `IN-BND` (`kind` "Inbound"), which the Fenix places on the new course extended far back (500 nm on 22 Nov 2026). OFP Tower moves it to the last PPOS/T-P position, latched per next fix, sets `positionFrom: "lastPresentPosition"` and keeps the FMS's point as `fmsLat`/`fmsLon`. With no position seen, it places it 30 nm before the next fix on that course and sets `positionFrom: "inboundCourse"`. The site draws a leg that has `positionFrom`, and leaves out an Inbound leg without it when that leg is more than 50 nm from the next leg (from older OFP Tower versions, 1.16.6).

## The track and the summary (1.13)

On connect OFP Tower sends, in this order: `hello`, `plan`, `track`, `summary`, then the relayed settings.

- **`{"type":"track","points":[[zuluSec, lat, lon, altFt], …]}`**: the line flown so far this flight (about one point every 2 nm in cruise), kept for OFP Tower's session. A page opened mid-flight, or an OBS source refreshed, draws the whole flown line from it. Read by `toTrack` and merged into the feed's trail by `mergeTrail` (`src/lib/feed/core.ts`). It resets on a new flight (a take-off after a stop of 60 s or more, or 10 min on the ground; a route change on the ground), not on a bounce or a diversion.
- **`{"type":"summary","v":1, …}`**: the flight's numbers for the ending screen, sent on connect and when they change (events at once, running figures at most every 10 s), kept for the session. Every field may be null:
  - `flight`: `origin`, `destination`, `flightNumber` (the MCDU's FLT NBR), `callsign`, `reg` (ATC ID), `aircraft`;
  - `times`: `out`, `off`, `on`, `in` (UTC epoch ms);
  - `runways`: `departure`, `arrival` (the ones used: arrival is the plan's destination runway at touchdown);
  - `landing`: `fpm`, `tdSim`, `peakG`, `bounces`, `skips`;
  - `maxAltFt`, `maxGsKt`, `distanceNm` (airborne track, take-off to touchdown);
  - `fuel`: `outKg`, `offKg`, `onKg`, `inKg`, `tripKg` (off − on), `cruiseFfKgH`;
  - `complete`: true from on-blocks.

  Read by `toSummary`. The board keeps the last ending in this PC's browser storage (`ofp-planner:ending`, for its route, 24 h), so the ending screen still shows it after a refresh with OFP Tower closed.

## The cockpit and the MCDU (1.16)

The board's "Aircraft status" and "Flight deck" sides, the Cockpit strip and the cockpit pop-ups read two more messages. OFP Tower writes both into every recording (`probe.py`) and publishes them on the link (`recorder.py`, `link_server.py` `publish_probe` / `publish_mcdu`; test: `tools/cockpit_link_test.py`). The board reads them in `src/lib/feed/deck.ts`; recordings with these lines already play them back.

- **`{"type":"probe","v":{"<name>":value,…},"full":bool}`**: the probe's values, the same names and values as the recording's probe line. Live: only the values that changed, at the probe's pace (every 5 s), `full` false. **On connect**, after `summary`: every value kept so far in one message with `"full":true` (the board starts over from it; it never pops up a change for it). The merged values are kept for the whole OFP Tower session, **across flights**: they are the cockpit's switches, not a flight's figures, and the probe only sends a value when it changes, so clearing them at a new flight would leave a switch that stays put (nav lights, batteries) blank on a board that joins later. A new OFP Tower run starts empty.
- **`{"type":"mcdu","unit":1|2,"title":"…","text":["row",…],"zulu":sec}`**: an MCDU page as shown, rows exactly as the Fenix gives them (lower-case letters are the colour and size codes: keep them, the board draws the colours). `xml` isn't needed on the link. `title` is the page's first line without the colour codes ("CRZ", "FROM TST123"); the board reads the page from `text` itself. Live: when a page is written to the recording. **On connect**: the last page of each unit, after the probe and before the relayed settings.
- Fields the board uses (all optional; a value that isn't there shows as "—"):
  - lights: `L:S_OH_EXT_LT_BEACON`, `_STROBE` (0 OFF, 1 AUTO, 2 ON), `_NAV_LOGO`, `_LANDING_BOTH` / `_L` / `_R` (0 RETRACT, 1 OFF, 2 ON), `_NOSE` (0 OFF, 1 TAXI, 2 T.O), `_RWY_TURNOFF`;
  - configuration: `L:S_FC_FLAPS` (0–4), `L:S_MIP_GEAR` (or `GEAR HANDLE POSITION`), `GEAR TOTAL PCT EXTENDED`, `L:A_FC_SPEEDBRAKE` (0 armed, 1 retracted, to 3 full), `L:I_MIP_AUTOBRAKE_LO_L` / `_MED_L` / `_MAX_L`;
  - autoflight: `L:I_FCU_AP1`, `L:I_FCU_AP2`, `L:I_FCU_ATHR`;
  - engines and power: `L:S_ENG_MASTER_1` / `_2`, `TURB ENG N1:1` / `:2`, `L:S_ENG_MODE`, `L:S_OH_ELEC_APU_MASTER`, `L:S_OH_PNEUMATIC_APU_BLEED`, `EXTERNAL POWER AVAILABLE:1`;
  - other: `TRANSPONDER CODE:1`, `L:S_XPDR_OPERATION`, `KOHLSMAN SETTING MB:1`, `PRESSURIZATION CABIN ALTITUDE`, `TOTAL WEIGHT` (lb).
- **The stream designs' pop-ups** (`src/lib/feed/cockpit.ts`) tell every change of: the sample's `parkBrake`, `seatbelts`, `noSmoking`, `emerExitLt`, `beacon`, `doors`, `xpdr` (mode, code) and `radio` frequencies; and the probe's fields above plus, on the Fenix, `L:S_OH_EXT_LT_WING`, `L:S_ENG_MODE` (0 crank, 1 norm, 2 ign/start), `L:S_OH_PNEUMATIC_PACK_1` / `_2`, `L:S_OH_ELEC_BAT1` / `BAT2`, `L:S_OH_PNEUMATIC_ENG1_ANTI_ICE` / `_ENG2_` / `_WING_ANTI_ICE`, `L:S_OH_PROBE_HEAT` (0/1), `L:S_OH_INT_LT_DOME` (0 off; 1 and 2 are taken as on), `L:S_OH_NAV_IR1_MODE` (0 off, 1 nav). Checked by the PC against 69 Fenix recordings and live, 22 Dec 2026.
  - Press counters, never on/off (up 2 a press, odd while held): `L:S_OH_ELEC_EXT_PWR` (its lights are read instead: `L:I_OH_ELEC_EXT_PWR_L` = ON, `_U` = AVAIL, both only in the light test), `L:S_OH_ELEC_APU_START` (a press says "APU Start"), `L:S_MIP_AUTOBRAKE_LO` / `_MED` / `_MAX`.
  - Never moved on the Fenix: `L:S_TCAS_MODE`, `L:S_FC_SPEEDBRAKE`, `AUTO BRAKE SWITCH CB`, `AUTOPILOT MASTER`, `AUTOTHROTTLE ACTIVE`, `PUSHBACK STATE`. Misleading: `ENG ANTI ICE:1` / `:2` (not with the engines off), `LIGHT RECOGNITION`, `LIGHT LOGO`, `LIGHT TAXI`, `SPOILERS ARMED`, `FLAPS HANDLE INDEX`, `STRUCTURAL DEICE SWITCH`.
  - Not told: AP1, AP2 and A/THR while parked with the engines off (the light test); a reading where the aircraft is unloaded or loaded (`loading()`), and the 10 s after it.
- MCDU pages the board reads figures from (by their text, codes stripped; captured on A320 flights 13–16 Nov):
  - PROG (title = the active phase written out, then the flight number: PREFLIGHT, TAKE OFF, CLIMB, CRUISE, DESCENT, APPROACH, GO AROUND, DONE): the phase, CRZ / OPT / REC MAX levels, VDEV, the bearing/distance TO a fix. It is told apart by `<REPORT` and `BRG /DIST`, because "GO AROUND TST123" reads like a PERF title.
  - PERF: TAKE OFF (`TAKE OFF RWY 26`): V1/VR/V2, flex, flaps; CLB, CRZ, DES: UTC DEST, EFOB, CI, T/D, the managed speed; APPR (`DEST APPR`): FINAL, VAPP, VLS, landing flaps; GO AROUND: nothing. A PERF page gives the phase only when it shows ACT MODE, so opening PERF APPR in the cruise doesn't make it the approach.
  - FUEL PRED: the destination's UTC (in flight; on the ground the column is TIME, elapsed, and isn't used) and EFOB, FOB, GW, extra.
  - F-PLN (title "FROM TST123", or the callsign alone once scrolled to page B): the DEST row and (T/D). INIT FUEL PREDICTION: trip, block, TOW, LW and extra.
  - The Flight deck shows four of these by phase (`deckRows`): on the ground trip, block, V-speeds and take-off; in climb and cruise arrival, fuel at arrival, T/D, managed speed (then levels, FOB); in descent and approach arrival, fuel, the approach and the next fix (then VDEV).
  - Fenix's "SIMULATOR CONTROL" (an MCDU2 menu) is an "other" page and is never chosen for the deck.
- Without these messages (OFP Tower from before, another aircraft) the sides and the strip are skipped, never shown empty.
- **PMDG 777 (OFP Tower 1.18.0, `tower/pmdg777.py`)**: no L:vars or probe. OFP Tower opens its own read-only SimConnect connection to PMDG's SDK data areas (`PMDG_777X_Data`, 684 bytes, and the left/right CDU screens `PMDG_777X_CDU_0`/`_1`, which only answer timed requests). It needs `[SDK] EnableDataBroadcast=1`, `EnableCDUBroadcast.0=1`, `EnableCDUBroadcast.1=1` in the aircraft's `work\777_Options.ini` and an aircraft reload. Nothing is written to the sim.
  - The sample's `parkBrake`, `seatbelts` (AUTO resolved: on with gear down, flaps out or below 10,300 ft), `noSmoking`, `emerExitLt`, `beacon` and `doors` (1L, 1R, 2L, 2R, % open) come from the 777, and the header lists them in `overrides`.
  - A new sample field `pmdg`: `flt`, `crzFt`, `v1`/`vr`/`v2`, `toFlaps`, `vref`, `ldgFlaps`, `thrLim`, `todNm`, `destNm`, `perfDone`, `flaps` (deg), `gearDown`, `speedbrake`, `autobrake`, `ap`/`at`/`lnav`/`vnav`, `mcpAlt`/`mcpHdg`/`mcpSpd` (Mach below 10), `apu`, `chocks`, `fuelKg`, `lights{…}`, `doorsAll` (16 raw PMDG door states). Empty FMC values are null; a failure is `pmdgError`. The board (1.18.1) reads it as `PMDG:` probe values: the status side, the strip, the pop-ups and the Flight deck's figures (`pmdgFigures`).
  - CDU pages go out as the same `mcdu` messages, in the Fenix's code style (PMDG red → `a`, its arrows → `<` `>`). The recording line also has `rows` (all 14) and `"src":"pmdg777"`. The board (1.18.1) knows a 777 page by OFP Tower's profile and sorts it by its Boeing title (PROGRESS, CLB/CRZ/DES, TAKEOFF/APPROACH REF, LEGS, PERF INIT); no figures are read from its text.
- **777 route as a plan (OFP Tower 1.20.0, `tower/pmdg777_route.py`, from the PC)**: `RouteBuilder` reads `ACT RTE n LEGS` pages (never MOD), RTE 1/N (origin, destination, departure runway), `PROGRESS` (origin/destination) and `<dest> ARRIVALS` (`<SEL>`/`<ACT>`: STAR, approach, runway). It looks idents up in the 777's Navigraph DFD SQLite (`…\pmdg-aircraft-77w\work\NavigationData\db.s3db`, opened `mode=ro&immutable=1`), choosing the candidate nearest the previous fix. Fixes before the TO fix stay in front with `passed`. The selected STAR/approach is completed from `tbl_stars`/`tbl_iaps` to the runway, and the approach's final segment is joined when it is within 80 nm. A page 1 listing fixes already flown, or one more than 400 nm away, is a reload and is ignored. Output: `type: "plan"`, `source: "pmdg777-fmc"`, legs with `id/lat/lon/passed/altConstraint/fmsCourse/fmsDistNm/fromNavdata`, `active {from,to}`, `historyComplete`. A large-font altitude is a constraint; a small one is a prediction and is dropped. `tools/pmdg777_route_test.py` needs that navdata, so it only runs on the PC.

## Traffic and stands (1.17)

For the departures board (G10) and the connections card (G10b). The page reads VATSIM and IVAO itself. OFP Tower adds what only the sim (and the PC) can see. Research: `docs/design/fids/SOURCES.md`. Read by `fromTower` and `standsFrom` (`src/lib/feed/traffic.ts`). Sent by OFP Tower from 1.17.1 (`tower/traffic.py`; `--no-traffic` turns it off).

- **`{"type":"traffic","airport":"LEMD","aircraft":[…]}`**: the aircraft around the chosen airport (about 100 nm), every 10–15 s, the whole list each time.
  - Leave out the user's own aircraft, and any aircraft without a callsign (parked statics have an empty ATC ID).
  - Each entry: every field optional except `callsign`.
  - `callsign`: "SAS126": the sim's ATC ID, or the tracker's `flight_icao` for SayIntentions tracker pilots.
  - `from`, `to`: ICAO. The tracker gives `origin` / `final_destination`. MSFS's AI TRAFFIC FROMAIRPORT / TOAIRPORT are empty for SI and MSFS traffic (checked 24 Nov), so usually omitted for sim objects.
  - `etd`, `eta`: UTC epoch seconds, when known (the AI TRAFFIC ETD / ETA turned into real time; empty in practice).
  - `parking`: AI TRAFFIC ASSIGNED PARKING as the sim gives it ("Gate J 46, RAMP lrg (18m)"; the page reads "J46"). Empty in practice except the user's own; the page snaps to `stands` instead.
  - `state`: AI TRAFFIC STATE ("sleep", "push back 1", "taxi out", "landing", …). Send it only when it's one of these; "STATE_WAIT_INIT_CONFIRM" says nothing, so leave it out. Without it, the page works the status out from `onGround`, `gs` and position.
  - `lat`, `lon`; `alt` in ft above sea level (for tracker pilots their `altitude` reads negative on the ground, so send `onGround` from `altitude_agl` instead); `gs` (kt).
  - `onGround` (bool): needed for the status and the stand. Without `from`/`to`, an aircraft on the ground counts as a departure to come, and one in the air isn't shown.
  - `type` (ICAO type, when it looks like one: not "ATCCOM" or "$$:E17").
  - `src`: "AI" (MSFS traffic, e.g. "Asobo PassiveAircraft"; the default), "SI" (SayIntentions traffic: TITLE starting "FSLTL", or an object id seen in `L:SIAI_*_REF`; or a tracker pilot with `skynet_enabled` 0), "SKY" (a tracker pilot with `skynet_enabled` 1).
  - A callsign that's also on VATSIM or IVAO is matched by the page (the network wins), so send it as it is.
  - Never personal fields: no names, user ids, e-mail, API keys (SI's `flightJSON` and the tracker carry them: drop `displayname`, `userId`, `encoded_skynet_group_code`, `si_app_version`, `mission_*`, `crisis_*`). Leave the user's own flight out of the tracker rows too (by tail number or callsign).
- **`{"type":"stands","airport":"LEMD","stands":[{"name":"J46","lat":…,"lon":…,"radius":18}, …]}`**: the airport's parking places from the scenery (Facilities API `TAXI_PARKING`, `radius` in metres; skip VEHICLE spots). Sent once per airport, and again on connect. The page puts an aircraft on the ground at the stand it sits on (within its radius plus 15 m), since the sim, VATSIM and IVAO give no gates.
- "The chosen airport": the flight's origin until take-off, then its destination, the same as the board.
- On the board, a network's row wins over the same callsign in the sim, keeping the sim's gate when the network has none. A hello drops both messages; OFP Tower resends them.
- Fetching from the PC (the tracker, every 60 s or slower): send a browser-like User-Agent. IVAO answers 403 to Python's default, and VATSIM to an unusual custom one.

## Aircraft profiles

Some aircraft keep systems in their own variables, so the default SimVars can be wrong. A profile maps a field to an L:var for aircraft whose `TITLE` contains a given string. The first match wins; with no match, the defaults apply. Shape, as the recorder's `profiles.json`:

```json
[
  {
    "match": "Fenix",
    "vars": {
      "parkBrake": "L:S_MIP_PARKING_BRAKE",
      "seatbelts": "L:S_OH_SIGNS",
      "noSmoking": "L:S_OH_SIGNS_SMOKING",
      "emerExitLt": "L:S_OH_INT_LT_EMER"
    },
    "unconfirmed": []
  }
]
```

Fenix A320 family. Each was confirmed on 2026-11-10 by the owner flipping the switch both ways while the value was watched:

| Field | L:var | Values | Default SimVar on the Fenix |
|---|---|---|---|
| `parkBrake` | `L:S_MIP_PARKING_BRAKE` | 0 released, 1 set | `BRAKE PARKING POSITION` never changes: **wrong** |
| `seatbelts` | `L:S_OH_SIGNS` | 0 off, 1 on | `CABIN SEATBELTS ALERT SWITCH` follows about 0.8 s later: fine |
| `noSmoking` | `L:S_OH_SIGNS_SMOKING` | 0 off, 1 middle (AUTO, from the real A320's labels), 2 on | never changes: **wrong** |
| `emerExitLt` | `L:S_OH_INT_LT_EMER` | 0 off, 1 middle (ARM, assumed), 2 on | none |

Rules:

- An L:var that doesn't exist reads 0, so a 0 proves nothing. An entry counts only after the switch has been flipped and seen to change. Until then it goes in `unconfirmed`, and its value is recorded in `raw` only.
- Recordings keep both values for overridden fields (`raw: {"parkBrake": {"std": false, "lvar": 1}}`), so a wrong mapping can be fixed afterwards.
- Read L:vars through SimConnect, as the recorder does. The Fenix's own GraphQL server (port 8083) has introspection off and scrambled names, accepts writes, and is undocumented: don't use it.

Correct on the Fenix with the defaults: position, altitudes, speeds, heading, vertical speed, on ground, the latched touchdown rate, engines, beacon, doors (`EXIT OPEN:0` and `:3` went 0 → 100 at the gate).

iniBuilds A350 (`"match": "a350"`, its TITLE reads "A350-900 (Default Cabin)"). Confirmed on 2026-11-18. Its sign switches are 3-position, the other way round from the Fenix: 0 ON, 1 AUTO, 2 OFF.

| Field | L:var | Values |
|---|---|---|
| `seatbelts` | `L:INI_SEATBELTS_ON` | the sign the cabin sees (the aircraft resolves AUTO): 0 off, 1 on. The switch is `L:INI_SEATBELTS_SWITCH`. |
| `noSmoking` | `L:INI_NO_SMOKING_SWITCH` | 0 on, 1 auto, 2 off (the switch position, like the Fenix's) |

Beacon, park brake, doors (`INTERACTIVE POINT OPEN:0`, 0 → 1), the lights and the engines read right from the standard SimVars. No `emerExitLt` yet.

The A350 has no MCDU or plan feed: the Fenix gateway is Fenix-only, and the sim's GPS flight plan is empty. The probe reads the 81 Fenix fields (they come back as 0; the standard SimVars among them work) plus 39 of the A350's own `L:INI_*` fields (`PROFILE_PROBE_VARS` in `probe.py`), checked against its first flight (LSGG → LSZH, 19 Nov 2026) and the owner's dev-mode mapping of the lights (17 Nov).

From 1.16.5 the board reads an A350's cockpit (`a350Status` in `deck.ts`, chosen when the probe has `L:INI_` fields; the hello's profile must be a Fenix or an A350):

| Board | A350 field | Values |
|---|---|---|
| Strobe, logo | `L:INI_LIGHTS_STROBE`, `L:INI_LIGHTS_LOGO` | 0 ON, 1 AUTO, 2 OFF (iniBuilds' own list says otherwise; the sim shows this) |
| Nose | `L:INI_LIGHTS_NOSE` | 0 T.O, 1 TAXI, 2 OFF |
| Nav | `L:INI_LIGHTS_NAV` | 0 NAV1, 1 NAV2, 2 OFF |
| Beacon, landing, wing | `L:INI_LIGHTS_BEACON`, `_LANDING`, `_WING` | 0 OFF, 1 ON |
| (lights, fallback) | `LIGHT STROBE/LANDING/TAXI/NAV/BEACON` | lit or not; used when the switch field isn't there |
| Flaps, gear, squawk | `FLAPS HANDLE INDEX` (0–4), `GEAR HANDLE POSITION`, `TRANSPONDER CODE:1` | standard |
| AP1, AP2, A/THR | `L:INI_ap1_on`, `L:INI_ap2_on`, `L:INI_ATHR_LIGHT` | 1 engaged (`L:INI_AUTOTHROTTLE_ARMED` is armed, blue) |
| Spoilers | `L:INI_SPOILERS_ARMED`, `L:INI_SPOILERS_HANDLE_POSITION` | armed; lever 0 in to 1 full |
| Autobrake | `L:INI_AUTOBRAKE_ARMED` | armed or not (no setting) |
| APU, ext power | `L:INI_APU_MASTER_SWITCH`, `L:INI_GPU_AVAIL` | 1 on (`L:INI_APU_AVAILABLE`, `L:INI_APU_N1` %) |
| Brakes | `L:INI_GEAR1/2_WHEEL0_BRAKE_TEMP` | °C; the hotter shown (peaked 368 °C 12 min after landing) |
| Seatbelts, chocks | `L:INI_SEATBELTS_ON`, `L:INI_CHOCKS_ENABLED` | pop-ups; chocks and GPU went 1 → 0 together at pushback |
| Engines | the samples' `engines` (GENERAL ENG COMBUSTION), else `TURB ENG N1:1/2` | running; N1 above 15 % only as the fallback (idle 20 %, lags by 20–35 s) |

Not read: `AUTOPILOT MASTER`, `AUTOTHROTTLE ACTIVE`, `SPOILERS ARMED` (never move on the A350), `L:INI_tcas_mode`, `L:INI_XPDR_SYS`, `L:INI_SURV_ROW_ROP`, `L:INI_GPU1_SWITCH` (never moved). Seen and kept for later: master warning/caution (`L:INI_MASTER_*_CAPT_TOP`), engine anti-ice, `L:INI_ATC_MSG_LIGHT`, `L:INI_ECAM_ACTIVE_PAGE` (probably 1 ENG, 9 APU, 10 F/CTL, 11 DOOR, 12 WHEEL, 13 CRUISE). An autoland shows as AP1 + AP2 staying on through touchdown.

## Recording

From 1.17.3 a replay also plays the recording's `plan` lines (the FMS plan as it changed), so rehearsals show the next fixes and the plan side. It doesn't when the recording is laid along another flight's route.

Every flight is written to `%USERPROFILE%\Documents\OFP Tower\recordings\<UTC yyyymmdd-hhmmss>.jsonl`. It starts when SimConnect connects, or when the aircraft changes, and ends when the sim closes or the aircraft has been at the gate with the engines off for 10 minutes.

- **Line 1, the header:**

  ```json
  {"v": 2, "kind": "ofp-recording", "sim": "MSFS2024", "started": 1794339722514, "title": "FenixA321 CFM SL SC", "atcId": "HB-IOO", "profile": "Fenix", "overrides": ["parkBrake", "seatbelts", "noSmoking", "emerExitLt"], "unconfirmed": []}
  ```

- **Then one reading per line:** the `sample` fields without `type`, plus `raw` for profile fields.
- `parseRecording()` in `core.ts` reads v1 and v2. v1 files are corrected on reading: their values are shifted back one line, the parking brake is read as unknown, and `td` becomes `tdSim`.
- A recording replays on the gate screen (`&feed=replay&rec=/recordings/….jsonl&rate=60&at=20`), feeds the rehearse strip, and is how the Mac tests everything without a sim. To use one there, copy it into `public/recordings/`. Registrations in recordings are fine to publish (owner, 2026-11-10).

## Relay: the Stream panel's settings to OBS (1.10)

The page side is built (1.10, `src/lib/feed/relay.ts`). The Stream panel on Board → Gate screen and every open gate screen (the OBS browser source too) keep a WebSocket to OFP Tower. OFP Tower must pass relay messages on:

- **A page sends** `{"type":"relay","channel":"stream","msg":{…}}`.
- **OFP Tower forwards it, unchanged, to every OTHER connected page** (not back to the sender). It doesn't read `msg`. Same origin checks as for samples.
- **Messages in `msg`:**
  - `{"kind":"settings","q":"st=strip%2Cpill%2Cpill%2Cfull&sc=BRB%3Aframe&late=10&…"}` comes from the panel when the owner changes a setting (never just for opening a tab or loading a flight). `q` is the screen's own URL query (stage table `st`, scene rules `sc`, `hold`, delay, gate, message, …), and since 1.10.2 always complete: `st` and `sc` are written out even at their defaults (`sc=-` for no scenes). A screen (and another open panel) applies only those display settings, checked as if they came from its URL, and keeps its flight and feed. A `q` without `st` and `sc` (empty, or from before 1.10.2) is ignored, so the screen keeps its URL settings.
  - `{"kind":"hello"}` comes from a screen when it connects. A panel answers with the current settings only if the owner changed them in that tab; otherwise the last settings OFP Tower kept are the answer.
  - **1.15, `sv=2` in `q`:** the settings also carry the sign-off (`bye`), the pinned flight source (`fs`), the airline the names are for (`anf`) and the board's VATSIM callsign (`who`); absent means empty. A `q` without `sv=2` (an older board, or the copy OFP Tower kept from before) leaves those as the screen has them.
  - **1.15, `{"kind":"who"}`** comes from a Board page on every (re)connect and every 30 s. **`{"kind":"here","id","as","view","v"}`** is a screen's answer (and it says it once when it connects, after its hello): `id` random per page load, `as` the scene it is (`as=` in its link, or null), `view` its `view=` ("auto" or a fixed look), `v` the site version it runs. Only screens answer; screens ignore `here`, boards ignore `who`. OFP Tower keeps none of these (only `kind:"settings"`), so a board asks again after it reconnects, and a screen that misses two asks (65 s) is dropped from the list. A hello that no `here` follows is a page from before 1.15 ("refresh this source"). The relay queue drops the oldest of 50 under load, so nothing relies on one answer arriving.

Without OFP Tower, nothing is sent. The panel then says "copy the stream URL again" after a change.

## The tablet port (in OFP Tower since 2026-12-22)

With `--tablet`, OFP Tower also listens on port 47801 on the home network (`tower/tablet_server.py`). `http://<PC>:47801/` serves the files in `tower/tablet/`; `ws://<PC>:47801/ws` carries the same messages as the normal link, after pairing.

- Page on the PC, on the normal link: `{"type":"tabletPair"}` gets `{"type":"tabletCode","code","seconds","urls"}`, only to that page. `{"type":"tabletForget"}` gets `{"type":"tabletForgotten"}` and unpairs every tablet. With the port on, the normal link's hello has `"tablet":true`; the page shows its button only then. On the site: `PairTablet.tsx` (gate screen only, never a stream page).
- Tablet's first message: `{"type":"pair","code","name"}` gets `{"type":"paired","token"}`; later `{"type":"auth","token"}` gets `{"type":"authed"}`. Anything else gets `{"type":"denied","reason"}` and is closed.
- The tablet's page changes only its own part of the settings query and sends the rest back as it came. Its names and short forms are copies of the site's: change both together; `VERIFY_ONLY=tablet node scripts/verify.mjs` compares them.
- Never commit `tower/tablet-devices.json` (the paired tablets).

## The program

As sheet 07, FL4, sketched it:

- **Tray icon and one small window:** Simulator (MSFS 2024, connected or not), Aircraft (title, on the ground or not), Screens (how many pages are connected, and which are in OBS), Recording (file and length), Start with the sim (on/off). Buttons: Open Stream panel (opens Board → Gate screen in the browser) and Quit.
- **One file, no installer.** Windows warns about an unknown publisher unless the file is code-signed: decide when it's built.
- **Language:** open. C# with the managed SimConnect wrapper from the MSFS 2024 SDK is the usual choice. The prototype shows Python works too, but it needs a runtime.
- **Repository:** its own, not this one. Signed commits, no AI credit anywhere, as here.

## Testing on the sim PC

Nothing below is done:

1. With the page open on `&feed=link`, the screen follows the aircraft at the gate. Check the Stream panel shows "OFP Tower · live".
2. A full flight, gate to gate, while recording. Then check:
   - every phase in order;
   - OUT at pushback, OFF at wheels-up, ON at touchdown, IN at the gate;
   - `landingRate` against Volanta and TechLog;
   - the Logbook one-click writing all four times.
3. OBS:
   - the stream URL as a Browser source;
   - Page permissions so the page can read the scene name;
   - the scene rules (BRB → frame and so on);
   - the transparent views over the game capture;
   - whether OBS lets the page connect to `ws://localhost`.
4. Pushback vs taxi: the page guesses from the direction of movement (1.9 A). If it's wrong with GSX or the Fenix tug, add `PUSHBACK STATE` (or the tug's L:var) to the readings and use it.
5. Bring the recording to the Mac (as on 2026-11-10: the PC serves the recordings folder read-only for a few minutes) and add it to `scripts/verify.mjs` as a departure check, replacing the synthetic one.

## Parked

- **SayIntentions:** the owner will provide its API. It slots in between OFP Tower and VATSIM in `feed=auto`, mapped to the same message shape.
- **Other aircraft profiles:** add them as they're flown, each switch confirmed by flipping it.
