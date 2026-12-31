# Handover: the live flight stack (site + sim PC)

Written on 2026-11-11 by the two Claude sessions that built it: the Mac session (the repo and the site) and the PC session (the sim PC, OFP Tower, OBS). If the sessions or the Remote Control link are lost, start here. For the rest of the project, see `docs/HANDOVER.md`.

## 1. Where things stand

The live site is <https://plans.massorbit.co.uk>. The latest release is **1.24.11**. All releases are signed tags with GitHub releases, made from `main` through PRs.

| Version | What | PR |
|---|---|---|
| 1.8.1 | Pass with track: ON and IN estimated from the typical OUT | #21 |
| 1.9.0 | Gate screen in flight: live feed, phase detector, 8 views, Stream panel, rehearse, Logbook one-click, OFP Link spec | #28 (stack #22–#27) |
| 1.9.1 | Replays follow the flight's route; map: track flown, borders, grid | #29 |
| 1.9.2 | Flight and route from the Fenix FMS (via OFP Tower), runways, turns, close map near the end, joining in the air | #30 |
| 1.9.3 | Map fits the FMS route at the gate, distance along the legs, GND / 0 kt, "Heathrow" big with "London" small | #31 |
| 1.9.4 | Every fix named on a short route; aircraft drawn above the runways | #32 |
| 1.9.5 | No "On approach" right after take-off; short route stays fitted in flight | #33 |
| 1.10.0 | Stream panel made visual (phases × scenes thumbnail grid, presets, preview), settings to OBS live through OFP Tower, `&as=Scene` sources, approach zoom within 10 nm | #34 |
| 1.10.1 | The companion is called **OFP Tower** (was OFP Link) on the site | #35 |
| 1.10.2–1.11.2 | Relay sends complete settings; pressure altitude; route panel G3d, Approaching stage, seatbelt sign, G5b; landing = first contact; 0,0 guard | #37–#40, #42 |
| 1.12.0 | **Stream studio**: looks (size, corner, flip, layers) per scene and stage, the look editor, G6a/G6b/G7a/G7b | #43 |
| 1.12.1–1.12.5 | FMS landing time; go-arounds; extra-small size (`.xs`); no pre-flight elapsed times, steady landing minute, readable `strip.xs` | #44–#51 |
| 1.13.0 | **Countdown** (G8, `go=`) and **Ending screen** (G9, `bye=`, passengers' strip, numbers from OFP Tower's summary, kept in `ofp-planner:ending`); OFP Tower track backlog read; airline name / flight-number code overrides (`an=`, `ac=`, remembered per airline in `ofp-planner:airline-names`) | #53 |
| 1.13.1–1.13.2 | Countdown skips an off-block over 3 h gone; the Logbook entry from an FMS flight takes OFP Tower's reg, no made-up STD/STA | #54, #56 |
| 1.14.0 | **Vertical speed** on the strip and pills (smoothed 10 s, Level ±200, `.nvs` off); **Climb and Cruise stages** (6 in `st=`, 5 and 4 still read; `hold=flying` = cruise); **Arrived** on engines + seatbelt sign off, or 2 min after the sign; **rotations** per stage (`a@240>b|c@30>d@120`, also in `view=`), flip cards' backs only (`.bo`), preset "Pills, map now and then" | #57 |
| 1.15.0 | **One desk** (Board → Gate screen, plan in `docs/GATE-PAGE-PLAN.md`): one preview with scene tabs and a stage strip, the flight in one line with a pinned source (`fs=`), controls folded by when, Send to OBS with the open screens (`who`/`here` relay) and one copy per link; `bye`, `fs`, `anf`, `who` relayed (`sv=2`); airline names kept per airline (`anf=`); unready flip sides hidden | #58 |
| 1.16.0 | **Aircraft status** and **Flight deck** flip sides and the **Cockpit strip** (G4c) from OFP Tower's `probe` and `mcdu` messages (`src/lib/feed/deck.ts`; skipped without them); recordings' probe/mcdu lines played back; the strip drops V/S after a minute level | PR #60 |
| 1.16.1 | The Flight deck reads PROG, FUEL PRED, PERF TAKE OFF/CLB/APPR (pages captured 15–16 Nov); its four figures follow the phase (`deckRows`); a PERF page sets the phase only with ACT MODE; samples marked `replay` (OFP Tower, the sim's replay) skipped, probes during one kept but quiet | PR #63 |
| 1.16.2 | F-PLN page B (title = the callsign alone) read as F-PLN | PR #64 |
| 1.16.3 | OFP Tower's hello drops the earlier probe, MCDU pages, pop-ups and plan (planAt kept unless the route changes); the probe is read only for a Fenix profile (or none sent: older OFP Tower), so an A350 doesn't show Fenix L:vars at 0 | PR #66 |
| 1.16.4 | Next.js 16.4.3 → 16.4.6 (security advisories in `'use cache'`, not used here; the build had begun stopping on them) | PR #67 |
| 1.16.5 | The iniBuilds A350's cockpit (`a350Status`: L:INI_ lights, AP/ATHR, spoilers, autobrake, APU, GPU, brakes °C, seatbelts and chocks pop-ups; standard flaps/gear/squawk); OFP Tower probe.py with the A350 light fields | PR #68 |
| 1.16.6 | `toPlan` leaves out an Inbound (IN-BND) FROM leg over 50 nm from the next leg (Fenix DIR TO, EZY889 22 Nov: 500 nm back over the Pyrenees); `active` remapped to the legs kept. Recordings' plan lines aren't replayed, so only the live link showed it | PR #69 |
| 1.16.7 | OFP Tower `fix_inbound_leg` (fenix_fms.py): IN-BND legs[0] latched at the last PPOS/T-P (`positionFrom`, FMS point in `fmsLat/fmsLon`; 30 nm fallback on the course); the board always draws a leg with `positionFrom` | PR #70 |
| 1.17.0 | Traffic looks: **Departures board** (G10, `fids`, dot matrix, `--f-dot` DotGothic16) and **Connections card** (G10b, `conn`) in `TrafficViews.tsx`; `traffic.ts` reads VATSIM, IVAO (fetched by `useTraffic.ts` only while shown) and OFP Tower's coming `traffic`/`stands`; origin until take-off, then destination; the stream's flight marked LIVE; designs and source research in `docs/design/fids/` | PR #71 (deploy #72: Docker base images from mirror.gcr.io, the build server can't reach registry-1.docker.io) |
| 1.17.1 | OFP Tower `traffic.py` sends `traffic` (sim objects: SI = FSLTL titles, AI; SKY/SI from SayIntentions' tracker, whitelisted) and `stands` (Facilities TAXI_PARKING); board airport by position on the ground (`atOriginOf`); untimed rows after timed ones | PR #73 |
| 1.17.2 | `step`: a first reading on the ground within 5 nm of the destination (not the origin) starts as arrived (phase gate, no OUT/OFF/ON/IN made up; IN only once OFF or ON was seen); no log offer for such a feed | PR #74 |
| 1.17.3 | Review fixes: SimBrief v2 `navlog` is the list itself (route was never read); replays send recorded `plan` lines (not when refitted); cockpit strip L overlap; XS back sides/strip compact; traffic looks `side` (dep/arr) + `style` (`air`/`dot`/`flap` tokens; `brand` would parse as back sides), new G10c `fidsw`; `show=TOKEN!epochSec` (GateState.show/showUntil, relayed, sv=2) shows a look by hand (Stream → Show on stream) | PR #75 |
| 1.17.4 | Ending screen C2 (`gv-end2`: window + `EndConnections` dot board left; GateMap 1150×502 / ticket / landing right); next stream `nx nxa nxl nxr nxt` (GateState next*, relayed sv=2; stub colour `highlightFor`); chips use the callsign's 3-letter code | PR #76 |
| 1.17.5 | Ending connections always the destination's (`useBoard(..., atDest)`), even with no feed | done |
| 1.17.6 | Sim stands: snap within radius + 35 m (nose point vs reference point), one aircraft per stand (parked first); route-less registrations dropped from Tower traffic; XS strip centred by margins (was capped at half width) | done |
| 1.17.7 | Boards flip dep/arr (`side: "flip"`, token `flip` + `f<s>`, `sideAt`); ending board setting `endBoard` (`eb=`, relayed sv=2, `view=ending.<opts>` too); stream page Ending tab (preview + BoardControls) | done |
| 1.17.8 | Small boards (compact rows) show the flight: dot `.tv-fl` chip + number, flap callsign flaps; `is-nogate` drops an all-empty gate column | done |
| 1.17.9 | Dot compact flight `.tv-fl` is one airline-coloured block (code + number) | |
| 1.17.10 | Own row: real status (`ownRow`), LANDING only on short final (`landing`: <5 nm, <1,500 ft AGL) | |
| 1.17.11 | Studio preview: `preview={demo}` (real traffic at every stage); Demo traffic tick box `.dk-demo` in `.dk-under-acts` | |
| 1.17.12 | Tower `parse_plan_xml`: `MAPT_RE` (MA\d{2}[LRC]?) and a later `Origin` leg start the missed section; `tools/mapt_test.py` | |
| 1.17.13 | `planOf(f, plan)` (GateViews): SimBrief navlog as the plan over a VATSIM/absent one, for map, `routeToGo`, `routeAhead`; climb ETA uses max(gs, OFP route nm / air time) | |
| 1.17.14 | `withBurn` (useFlightFeed): ffKgH 0/absent airborne → burn from FOB drop over ≥5 min, else null | |
| 1.17.15 | GateMap `named`: all fixes ahead for `route.source === "ofp"`; `labelled` set drops overlapping names | |
| 1.17.16 | `fuelAtDest(s, toGo, f)`: OFP plan_landing + (FOB − `plannedFobAt`, from navlog `fuel_plan_onboard`), the flow projection as fallback; `deckRows(fms, est)` fills from `DeckEstimates`, hides empty rows when no FMS page; Tower `fuel_rate.py` + profile `fuelUsed` → ffKgH (A350) | |
| 1.17.17 | Tower `sim_ready.py`: `placeholder()` (0°N at 0/90/180°E), `wait_for_aircraft()` before the profile; touchdowns need ≥ 30 kt, take-offs ≥ 40 kt (`MIN_TOUCHDOWN_GS_KT`, `MIN_TAKEOFF_GS_KT`) | |
| 1.17.18 | Board side of the same: `realPos()` in `src/lib/feed/core.ts` matches Tower's placeholder spots; `step()` won't leave the ground below `RULE.takeoffGs` before take-off; `toSummary()` drops an `on` before `out` with its landing figures; verify section "sim loading" | |
| 1.17.19 | Bounce rule: Tower `recorder.note_ground` counts a contact after the landing as a bounce only after ≥ `BOUNCE_MIN_FT` (2 ft gear height) for ≥ `BOUNCE_MIN_S` (1 s); less is `rec["skips"]`, summary `landing.skips`. Board: `FeedSample.skips`, `Stamps.skips`, `afterContact()` → " · skipped" only without a bounce; `tools/skip_test.py` | |
| 1.18.0 | Tower `pmdg777.py` (from the PC, live there since 2026-12-08): profile "PMDG 777" (`pmdg: "777"`), `Reader` on its own SimConnect connection to `PMDG_777X_Data` + CDU 0/1; `apply()` overrides park brake, signs, emer lights, beacon, doors and adds `rec.pmdg`; `start_cdu_thread` → `mcdu` lines; `tools/pmdg777_test.py`. Board unchanged | |
| 1.18.1 | 777 on the board: `toSample` keeps `pmdg` (`pmdgOf`); the feed puts it into the probe as `PMDG:` values (`pmdgProbe`), `aircraftStatus` → `pmdg777Status` (`boeing`, `lnav`, `vnav`), `pmdgFigures` for the deck, `mcduPage(…, b777)` with `kind777`, `pageFigures` skips 777 pages; `fmaBoxes`. World airports: `loadWorldAirports()` + BoardApp `endAirports` when an OFP/FMS end is missing. `.gm-land` even-odd. `GateMap` measures its box (ResizeObserver) for H | |
| 1.18.2 | `activeLeg777(pages)` (deck.ts: LEGS 1/N, first `lm` row, NM on the row above) → `routeAhead(…, activeId)` picks the 777's next fix like the Fenix's `plan.active`; `withSummaryTimes(st, summary, now)` (core.ts) fills OUT/OFF from OFP Tower's summary after a reload, not from a landed summary; `progressEta777(pages, dest)` (PROGRESS 1/N, the DEST row's hhmmZ) → `liveFacts(…, mcdu)` as the FMS arrival when under 10 min old and within 30 min of the calculation | |
| 1.19.0 | Look option `td` (strip only; `Look.td`, StreamStudio checkbox): T/D tile from `PMDG:todNm` else `descentAhead`, the fix it follows from `routeAhead(…, 60)`; replaces the level V/S tile. Released with typecheck + build + one render only (owner asked for no long test) | |
| 1.19.1 | `liveFacts(…, probe)`: toGo = `PMDG:destNm` when airborne; descent/approach calc at max(150, (min(gs, 450) + 150) / 2) kt (`FINAL_KT`). The Y-shaped water SE of DAC is the Meghna estuary in Natural Earth's coastline, not the even-odd fill (same with nonzero) | |
| 1.20.0 | Tower `pmdg777_route.py` (from the PC, live there since 2026-12-08 21:01): 777 LEGS pages + its navdata → a `plan` (`source: "pmdg777-fmc"`), same shape as the Fenix one; `recorder.py` starts `start_route_thread` when linked and feeds `note_position`. Board unchanged. Test needs the PC's navdata | |
| 1.20.1 | `fmsTd(s, phase, mcdu, probe)` (deck.ts): T/D from `PMDG:todNm`, else the Fenix PERF CRZ DIST (page < 20 min old, minus gs × age), else its (T/D) UTC (PERF CRZ / F-PLN); `TopOfDescent.fms` drops "est"; GateViews `td = fmsTd(…) || descentAhead(…)`. `LiveFacts.etaSrc` FMS/FMC/est in the Arrives/Landing tile labels and the eta line. Autobrake labels unchanged (777 numbered, A320 LO/MED/MAX, A350 ARMED until its knob L:var is found). Semver rule hooks in ~/.claude/hooks + .claude/settings.local.json (untracked) | |
| 1.20.2 | Tower `tower_log.py` (from the PC, live there 2026-12-08 22:30): `recorder.py` calls `tower_log.start()` when run as a program; stdout/stderr tee to `%TEMP%\\ofp-tower\\tower-<time>-<pid>.log`, CRASH / thread-died stamps, faulthandler, exit stamp, 30-day prune. For the two unexplained Tower stops (26 Nov, 5 Dec). `tools/tower_log_test.py` runs anywhere | |
| 1.20.3 | Tower `sim_ready.StallWatch` (from the PC, live there 2026-12-08 ~22:40): replaces `stale >= SIM_LOST_AFTER → break`; waits from 15 s, `tasklist` check every 15 s (FlightSimulator2024.exe / FlightSimulator.exe), stops on `sm.quit` or process gone, None = keep waiting; `sv.fetch` errors count as no answer. `tools/sim_wait_test.py` (last check Windows-only). Profile still fixed at start after a menu reload into another aircraft | |
| 1.21.0 | Landings page (`/landings`, `LandingsApp.tsx`, `landings/scene.ts` on three 0.170, `lib/landings.ts`). Folder via `showDirectoryPicker` (handle in IndexedDB `ofp-planner-landings`), file input as fallback/extra; scan cached in localStorage per name|size|mtime. `scanLines` finds `touchdowns` n=1 (gs > 30, not replay, not placeholder), plan per flight, start position; `windowLines` −10/+2 min; `buildLanding` → runway frame (`matchRunway`: ±30°, on its length, nearest centreline, plan runway preferred; stand-in along the track if none), ground alt = median on-ground alt in the minute after TD, gates, exit = first |c| > w/2 + 5 m, track to exit + 12 s; `summaryText`. Runways: `scripts/build-runways.mjs` → `public/data/runways.json` (OurAirports, ≥1,200 m hard, displaced thresholds, 9,350). Spec from the PC (BAW393 artifact + its land_extract.py rules). Owner said "feature" | |
| 1.21.1 | Landings fixes from the PC test (59 recordings, 36 landings): `ReplayGuard` (Tower replay.py port + 15 min cap) in `scanLines`/`windowLines`, touchdown within 3 min of a jump dropped; `LandingRef.start` = last on-ground spot before take-off (null → "?"); `zulu` + `simOff` (> 2 min) shows sim and real; `matchRunway` per row in the list; scan cache v2. Keys: no Ctrl (Ctrl/Meta/Alt combos ignored), fast = double-tap-held W or F toggle, HUD "Move"; full screen (`scene.fullscreen(box)`) + `navigator.keyboard.lock()` where available: then Ctrl = fast and Ctrl combos preventDefault. `Display.landings` (default false): tab hidden, page shows a turn-on note. `.landings` 1440 px like the top bar | |
| 1.21.2 | `scanLines`: a lift-off (airborne, gs > 40, from the last ground spot) is the take-off only after 60 s airborne (wall or sim clock); a ground sample cancels it. Fixes 28 Nov BRU → BRU (bounce taken as take-off) | |
| 1.21.3 | `scanLines` plan lines: one without origin/destination or with origin = destination (Fenix EBBR → EBBR, no flight, mid-approach) keeps the previous real plan and only updates its runway | |
| 1.21.4 | `BOARD_BRANDS` in gate.ts (`brandOf`: snapshot manifest first, then these): Biman BBC/BG #DA291C / #006A4E, for brands not yet in the manifest. Also added to scripts/snapshot/airlines.mjs (extra) for the next snapshot. Released without tests (owner: "patch no test") | |
| 1.22.0 | HUD (R1 of the PC's HUD spec; the owner said feature): view `hud` (`HudView.tsx`, kind screen but over the sim), `Segments.tsx` (SVG 7/14-segment + 5x7 dots, no font), look options `m[hijk]` (mode style), `l[ghijk]` (lamps), `still`; Stream panel controls. Top bar from routeAhead / liveFacts.arrives / fmsTd; ticker items (wind, FOB + endurance, fuel vs plan via plannedFobAt, dest wx, a log of changes the feed saw). Radio end + xpdr mode wait for Tower 5.2. CSS `.hud*`, `.sgd` (`.seg` is taken by planner.css) | |
| 1.22.1 | HUD to the owner's sketches (PC sent all 24 as code): `.hud` CSS in sketch px (`--p` = 1cqw/9.6), Inter via next/font (`--f-inter`, not preloaded); `Xpdr.tsx` = the PC's hud-segments.js ported as-is; `RadioEnd`, `MomentSign` (Sk05, top right, line-height 1.21 pinned: next/font Inter's normal line height is taller), `Toasts` (4 s, 3 max). `FeedSample.xpdrMode` from `xpdr.mode`, `FeedSample.radio` from `radio` + `si`. Process the owner asked for: side-by-side against the sketch before every HUD release, release only on the owner's OK | |
| 1.22.2 | HUD replay fixes: `td` only when `fms` (fmsTd), sign + top bar; touchdown sign 15 s and bounces in the log line; top bar hidden when empty; endurance and fuel-vs-plan only airborne before `stamps.on`, one fuel item. `withSummaryTimes` ignores out/off at or after this page's `stamps.on`. Cause of the PC's "airborne 20:07Z": Tower summary.py, started airborne, skips the first contact (off is None) and takes the bounce lift-off for a take-off; PC fixing it Tower-side | |
| 1.22.3 | `withSummaryTimes` also drops out/off already taken that are at or after `stamps.on` (−2 s); DESCEND sign once per flight via module-level `descendAt` map (key flightNo|from|to|off), first reading with T/D 10–2 min out, 15 s; vs plan only ≥ 50 kg; endurance not in takeoff/climb | |
| 1.22.4 | `FeedSample.xpdrCode` from `xpdr.code` (HUD squawk = probe's ?? Tower's); `xpdrModeOf` reads TA-RA / TARA as TA/RA. Released fast during the owner's stream: typecheck, build and a render; full tests after | |
| 1.22.5 | HudView `momentOf`: DESCENT at the detector's first descent reading (`tdAt`, only within 90 s of `entered.descent`), APPROACH at the first reading in `viewStage` "approaching" (`approachAt`, only if this page saw the flight flying before it: `beforeApproach`); both 15 s, once per flight, keyed like `descendAt` | |
| 1.22.6 | core `step`: touch-and-go = airborne after `stamps.on`, `alt - tdAlt > RULE.touchAndGoFt` (300) and climbing → landing stamps cleared, `goArounds`/`goAroundAt`, phase climb; approach → climb without contact also counts; the next contact's rate from Tower's first listed touchdown (n may be 2), bounces = max n − min n. HUD: GO-AROUND sign 15 s; APPROACH keyed per go-around (after one: the detector's approach phase); ticker logs go-around. Test: EJU9009-style touch-and-go in gate feed | |
| 1.22.7 | HUD ticker: `.hud-items` min-width `var(--hud-w)`, the strip's width from a ResizeObserver (a container unit can't be used: `--u: 1cqw` would resolve against it) | |
| 1.22.8 | `CinematicView.tsx` (view `cinematic`, kind screen, overSim; token `dNN` = `Look.dark`; Inter Tight `--f-intert`, not preloaded; `cineColour`: brand as is at ≥ 3:1 on #1e2024, else up to 35 % white, else white + rule). IDENT: `FeedSample.xpdrIdent` → XpdrBlock `ident`. `vatsimStations.ts` + `useNetworkTraffic` in RadioEnd when a COM has no SI name. Side-by-side vs Sk12 sent before release | |
| 1.22.9 | `HudPanels.tsx`: `WaypointTower` (view `tower`) and `AirbusBox` (view `ecam`), fed `routeAhead(…, 10)` from GateViews; T/D only from the FMS; FOB amber below `plannedFobAt` − 100 kg; B612 Mono `--f-b612`. Both at top 52p (under the HUD's 36p bar) | |
| 1.22.10 | `ShowcaseView.tsx` (view `showcase`, token `top`); faces turn on `floor(now / 8 s) + card`; events 30 s (T/D from `entered.descent`, gear from `aircraftStatus(probe).gear`, touchdown); `FlightState.fobOff` (fuel at take-off) for burned; VATSIM inbound count from `useNetworkTraffic` | |
| 1.22.11 | `HudExtras.tsx`: `FlapStrip` (tiles keyed `i:char`, so only a changed one remounts and flips; JetBrains Mono `--f-jbm`) and `InsetMap` (equirectangular fit of `routeAhead().all` + the aircraft). Look `flap` (parsed before the traffic looks' style "flap") and `map`/`maptr`/`mapbr`; `.hud.is-flap` moves the map and signs to 112p | |
| 1.22.12 | view `inset` (InsetMap alone in `.hudp`; position from `Look.map`, token `maptr`/`mapbr`); `map` is the full-screen map's name, so not reused | |
| 1.22.13 | `hudPrefs.ts` (switches + styles, short form "-next,+flap,map=tr,l=k,m=i,d=60") as `GateState.hud` (URL `hud=`; relayed in `streamSettingsQuery` with `hv=1`, so an older page's message leaves it). HudView/Cinematic/inset apply it over the link's look options. `HudOverlays.tsx` in the gate screen's right column (#hud-overlays); the look picker points there. gate.ts can't be imported by verify.mjs (extensionless value imports), so the relay is covered by reading, the HUD by a render with `hud=` | done |
| 1.22.14 | Changing the flight keeps the stream settings: `forFlight(g, flight)` in `gate.ts` lists what belongs to one flight and drops only that (was a hand-written keep list in GateDesk that missed `hud`, `endBoard`, `show`; the Airport tab kept nothing). A new per-flight setting must be added there; any other is kept by itself. | done |
| 1.22.15 | With no live reading, `finished()` in `ending.ts` (Tower's summary of this route, else the kept ending) goes to `liveFacts`/`GateScreen` as `done`. The kept ending carries the OFP's `std`, so another OFP on the same route isn't "complete". `flown` in BoardApp is the flight loaded until the touchdown: the Logbook entry and the kept ending use it, not the OFP loaded after. Unsaved flights wait in `ofp-planner:log-waiting` (`LogWaiting`, not for replays). | done |
| 1.22.16 | The detector starts over for the next flight: `nextFlight()` in `core.ts`, only from the phase "gate": another flight from here is loaded (against `endCtx`, the ends when it landed; not a return to the departure airport), a move after `RULE.turnaround` (10 min), or a take-off (OUT = `leftAt`). `FlightState.flights` counts them; `useFlightFeed` clears the trail when it changes. | done |
| 1.22.17 | **Stream designs**: `src/lib/stream/` (`designs.ts` list, short form `sd=` such as `swiss.top.tapes.arr.nocr`; `classic.ts` and `poster.ts` draw each screen as HTML; `parts.ts` shared parts and icons; `world.ts` map projections; `pops.ts` pop-ups), `StreamScreen.tsx` (`&scene=start\|preview\|share\|flying\|cinematic\|brb\|ending`; morphs the DOM, cuts the windows out with a clip-path), `streamFacts.ts` (real data only, missing figures left out), `StreamDesignCard.tsx` (selector). Relayed with `dv=1`; links without `scene=` are unchanged. Pictures: `public/stream/`, credits in `docs/design/stream/CREDITS.md`. "Over the …" is not worked out yet, so those words are left out. | done |
| 1.23.0 | The owner made the stream designs a feature version. The designs' IBM Plex Sans is `"Stream Plex"` in `stream.css` (files in `public/stream/`), not a second `next/font` call: next/font gives every call for a family the same name, so its 700 changed the site's bold text and the older OBS sources. The count on Start is `.fit.ct`: one line, with a `max-width` in each design. After a release, compare older links with pictures taken before it. | done |
| 1.23.1 | **Tablet**: `PairTablet.tsx` on the gate screen (shown when Tower's hello has `tablet:true`, `useTabletPort` in `relay.ts`), Tower's port 47801 (`tower/tablet_server.py`) and the page it serves (`tower/tablet/`). Messages: `docs/OFP-LINK.md`, "The tablet port". `VERIFY_ONLY=tablet` compares the page's names with the site's. The PC runs copies of these files: after a change here, send them. | done |
| 1.23.2 | **Every cockpit change pops up in the stream designs**: `feed/cockpit.ts` (`cockpitParts`: each part's state from the sample and the probe; `SWITCHES`: the Fenix L:vars and their checked values; `cockpitChanges`; `loading()`) → `live.changes` → `stream/pops.ts` (`popOf` drops nothing, `POP_MAX` 4 and a queue, `GROUPS` share a card). Older views keep `live.events` (`statusEvents`), where the gear can still be missed in transit. No icon yet = a plain mark (`ICON.on/off/info`): the owner picks icons themself. | done |
| 1.23.3 | **Ending (stream designs)**: `sd=` tokens `nolist` and `win`; no list token = both in turn (`listNow`, `sideAt`, 20 s; before, no token meant no list). `END_WINDOW` (parts.ts) = 900, 60, 960 × 540 in every design: never move it per design, the owner's OBS game source sits there. Window layouts are the `o.window` branch of each `E`. Tablet page has both; the PC's copy needs `tower/tablet/app.js`. | done |
| 1.23.4 | Pop-ups: `SETTLES` in `feed/cockpit.ts` (autobrake, speedbrake, external power) change only after `SETTLE_MS` (1.5 s, so 2 s at a reading a second); external power from `L:I_OH_ELEC_EXT_PWR_L` (ON), ignored while `_U` (AVAIL) is lit too (light test). Meanings and the flicker come from the PC's recording of 2026-12-22. | done |
| 1.24.0 | **Livery's own pages**: `stream/easyjet.ts` (`windows()`: blinds as progress), `sas.ts` (`row()`: a timetable line), `finnair.ts` (`chart()` on the fixed polar projection `POLE`, `nightPath()` from `facts.utc`), picked by `OWN` in `designs.ts`; styles in `app/stream-air.css`. `poster.ts` `livery()` now serves only ba, lh and sv. Finnair (`ay`, FIN) has no photo, so `kit().plane` is null. `world.ts` drops shapes wholly past the edge (Antarctica turned land and sea about from the Pole). Fonts: Caprasimo, Jost, Commissioner, Sora; Comic Relief and Outfit removed. | done |
| 1.24.1 | SAS: the preview map sits under the window; its classes are `ss-` (the site's loading placeholders own `.sk-row`). `verify` checks both. | done |
| 1.24.2 | **Royal Jordanian** (`rj`, RJA) in Livery: `stream/jordan.ts`, `mosaic()` = `kit().map` made into 16 px squares by the SVG filter `#rj-px` under `public/stream/stones.webp` (`scripts/mosaic-tiles.py`), cut by `broken()`. Keep its panels under about 2:1: `map()` can't show a tall route in a wide strip. Reem Kufi (Arabic and Latin). No photo of the aircraft. | done |
| 1.24.3 | **Gate, strip by phase, craft art.** `streamFacts.ts`: `strip`, `pre` and `brb` depend on the phase; a `Field`'s 4th value is the wind's way (degrees from the nose, `val()` draws the arrow); `gate` = typed, else `snapStand()` in `BoardApp` (`gateOut`, `gateIn` only in phase `gate`), kept in the ending record. Livery art, all drawn by `scripts/craft-textures.py`: easyJet `hat()`/`plait()` (hat.webp, plait.webp), SAS `print()` (coast in five pieces) and the mask grain.webp, Finnair `rug()`/`woven()` (rug.webp) and `chart()` in 12 px knots under wool.webp. The owner loves the Jordanian: one real local craft per airline, no aurora-and-pines clichés | done |
| 1.24.4 | **British Airways, "The Flag Loft".** `lib/stream/british.ts` (`PIECES`: the flag's 31 polygons in sewing order, clipped out of `flag.webp`; `cut()`: figures as stitched cloth; `way()`: the progress band), `.a-ba` in `stream-air.css`, cloth from `scripts/craft-textures.py` (`flag`, `hoist`, `bunting`, `canvas`), fonts Ysabeau Office and Stardos Stencil. The map outline takes `--cw` and `--stitch`. Page seams use thread of the cloth's colour: white made it look like denim. | done |
| 1.24.5 | **Radio, steps of the flight, smaller Flying.** `sd=` tokens `rown`/`rtr` (top right corner; the pop-ups go under it with `p.under`)/`norad` (none = in the strip), `nosign`, `big` (none = nine tenths). `parts.ts`: `rad()` in the strip, `own()` its own line, `signs()`, `low()` + `W` for what stands along the bottom; `drawScreen` puts the radio on its own line when the drawing has no strip. `components/board/moments.ts` (`momentOf`, moved out of HudView) feeds the HUD and `signOf` in StreamScreen; `lib/feed/useStations.ts` names the station (SI, else VATSIM). An older tablet page on the PC keeps these tokens but has no controls for them | done |
| 1.24.6 | TX/RX lamps cut off in the strip: a `font:` shorthand with a design font (`var(--s-*)`) is dropped whole where that font isn't loaded, size and line height with it. Each design loads only its own fonts: don't name another's in shared CSS | done |
| 1.24.7 | Livery for Wizz Air (`src/lib/stream/wizz.ts`, `.a-wz`): one glazed roof, `--at` = where the sun is on it; W6, W4 and W9 change only the tiles (`roof-w*.webp`) and `--own`. The variant follows the flight number; `flightCode` in `streamFacts.ts` gives it W4 or W9 from the callsign. The map's day and night: `duskPath()` in `parts.ts` (any projection), from the real time, 18 steps from 2° above the horizon to 15° below. City lights at full night (sun 15° down, full at 16°): `lights.ts` + `useCityLights.ts`, each tile as bright as the lit share of its ground, from `lights.webp` (0.1° cells, `scripts/city-lights.py`, NASA 2012, public domain; Hawaii isn't on that picture) | done |
| 1.24.8 | VATSIM station names by range (`vatsimStations.ts`): at the departure or destination first, else the nearest transmitter that can be heard (line of sight, less for GND/TWR/APP), else no name. `transceivers-data.json` (~740 KB) is fetched only for a callsign whose sites aren't known, and kept (`useStations.ts`) | done |
| 1.24.9 | A page loaded after the landing: `arrivedBySummary()` in `core.ts` takes the landing from OFP Tower's summary when the aircraft is on the ground at the flight's destination and the route is the same. Before, `withSummaryTimes()` dropped every landed summary, as it may be the last flight's; at the departure airport it still does | done |
| 1.24.10 | The runway on the step signs (taken off, on approach, going around) has its own column: `Sign.runway` → `.s-rw` in `signs()` (`parts.ts`), `flex:none`; the place (`.s-stn`) is what gives way. The line is `--sa`, each design's accent. Framed looks (Poster, Chart, Swiss, Royal Jordanian) have a smaller number. `.s-stn` needs its 1.35 line height, or `overflow:hidden` cuts the tails of g and y | done |
| 1.24.11 | Livery for Transavia (`hv`: TRA, TVF; `src/lib/stream/transavia.ts`, `.a-hv`): sheets of cut paper. The picture is `cut.webp` (`scripts/craft-textures.py cut`). The map is drawn in the browser for the route: `lib/stream/paper.ts` (`SHEETS`: how far each sheet reaches past or in from the coast; `paperBox` must follow `kit().map`'s own framing; `coastOf` leaves out the lines where the drawn outline ends) and `components/board/usePaperMap.ts` (canvas). `OWN_CODE` in `streamFacts.ts` gives Transavia France TO. The owner turned down five other looks: dot-work, painted houses, dancers' ribbons, fields from the air, jet stripes | this release |

**Naming:** "OFP Tower" is the user-facing name, the owner's choice on 2026-11-11. In code and protocol the old name stays: `feed=link`, `linkSource`, `"app":"ofp-link"`, port 47800, `docs/OFP-LINK.md`, and the PC folder `ofp-link-recorder`. Rename both sides together or not at all.

## 2. How it fits together

```
MSFS 2024 (Fenix A320 family) ──SimConnect──▶ OFP Tower (Python, sim PC)
                                  Fenix gateway (read-only) ─┘   │  ws://127.0.0.1:47800 (loopback only, origin allowlist)
                                                                 ▼
          Board → Gate screen (owner's browser: the desk)  ◀─ relay ─▶  OBS browser sources (gate screen pages)
```

- **OFP Tower sends** `hello`, `sample` (1 Hz, 10 Hz near touchdown), `plan` (Fenix FMS route: legs, constraints, turns, runways) and `relay` (Stream panel settings, plus the last settings kept for late joiners). The shapes are in `docs/OFP-LINK.md`.
- **The page decides the phases.** The rules live in `step()` in `src/lib/feed/core.ts`, so tuning them never needs a new PC build.
- **The other feeds:** VATSIM, reading only the public data file every 15 s, and replays of recordings in `public/recordings/`. `feed=auto` picks OFP Tower, else VATSIM, else the clock.

### Code map (site)

| Where | What |
|---|---|
| `src/lib/feed/core.ts` | Message shape (`FeedSample`), `toSample`, recordings (`parseRecording`, v1 fixes), `toPlan` (Fenix plan), phase detector (`step`, `RULE`), `viewStage` (1.14: climb until `cruised`, arrived on `beltsOffAt`), `smoothVs`/`vsText`, `fitToRoute`, `alongRoute`. Imports nothing, so verify loads it in Node. |
| `src/lib/feed/sources.ts` | `replaySource`, `vatsimSource`, `linkSource` (WebSocket, plan messages, `LINK_PORT`). |
| `src/lib/feed/useFlightFeed.ts` | `feedFromParams` (`feed=`, `rec=`, `rate=`, `at=`, `who=`, `port=`), the hook, `feed=auto` priority, trail, plan. |
| `src/lib/feed/relay.ts` | Settings relay through OFP Tower (`sendRelay`, `useRelay`). |
| `src/lib/feed/obs.ts` | OBS scene name (`window.obsstudio`). |
| `src/lib/feed/deck.ts` | 1.16: the cockpit (`aircraftStatus` from the probe's Fenix fields) and the MCDU (`mcduRuns` colour codes, `mcduPage`, `pageFigures`/`fmsFigures`, `deckPage`, `deckRows`). Imports nothing (verify loads it). |
| `src/lib/feed/toLog.ts`, `logFields.ts` | Arrived flight to a Logbook entry; the fields (reg from OFP Tower's summary, no STD/STA for an FMS flight) are standalone so verify loads them. |
| `src/lib/board/looks.ts` | 1.12 looks: a view + size, corner, flip back sides and timings, seatbelt; tokens (`card.s.bl`, `g6b.l.tl.bnp.e240`), layers joined by `~`; `VIEW_INFO`, `VIEW_GROUPS`, `BACKS`. 1.14 rotations: `Turns` (steps of alternatives with seconds), `turnsFrom`/`turnsTo` (`>` `|` `@`), `stepAt`. |
| `src/lib/board/gate.ts` | `GateState` and URL params: `view` ("auto" or a look token), `st` (6 stages of look or rotation tokens: ready, taxi, climb, cruise, approaching, arrived; written as 5 or 4 while they read the same, and those still read), `sc` (`Name:look` or `Name:a,b,c,d,e,f`), `hold`, `PRESETS`, `fromSnapshot`, `fromOfp`, `fromPlan` (FMS flight, `timing:"none"`). |
| `src/lib/board/countdown.ts` | 1.13 `goParam`, `goTarget`: the countdown's start from `go=` (`5m` from load, `19:30`/`19:30Z`, `std-30`; fallbacks). Imports nothing (verify loads it). |
| `src/lib/board/ending.ts` | 1.13 the ending's numbers: `endStats` (summary over stamps over kept), `endingRecord` / `readEnding` (kept per route, 24 h), `landingFeel` (Butter … Hard). |
| `src/lib/board/naming.ts` | 1.13 `namedFlight`: the user's airline name and flight-number code over the data's. |
| `src/components/board/GateScreen.tsx` | Full view G1 (clock or live; flight steps to the arrival gate); with `countdown` it's G8. |
| `src/components/board/GateViews.tsx` | `shownTurns` / `shownLooks` (view=auto: hold, then scene rule, then stage table; BoardApp keeps when the stage began and passes the rotation's step), `liveFacts`, `routeToGo`, `routeAhead`, `descentAhead`, `flipSide`, `GateMap`, every view incl. G6/G7 and the flip back sides, layers, `sampleLive`, `MiniScreen`. |
| `src/components/board/StreamPanel.tsx` | 1.15: only `RehearseStrip` (the recorded flight's stage blocks, it reports the 60 s rate) and `LogArrival`; the panel shell went. |
| `src/components/board/StreamStudio.tsx` | `ScenesPreview` (1.15 P1: scene tabs, the one preview through `useShownStep`, the stage strip of glyphs, Rehearse / Follow-Hold / Start from / All scenes, scene menu), the look editor (`<dialog>`) with the rotation bar (`TurnsBar`), My looks (localStorage `ofp:my-looks`, rotations too), `STAGE_INFO` (the one stage-name table). |
| `src/components/board/GateDesk.tsx` | 1.15 right column: `FlightCard` (F1, sources and `fs=`, position chips, registration, Logbook note), `WrittenOn` (C1, three folds), `SendToObs` (S1, open screens, links). |
| `src/components/board/useShownStep.ts` | 1.15: one rule for what a screen shows now (stage, scene, the rotation clock), used by the OBS screen and the preview. |
| `src/components/BoardApp.tsx` | Wires the flight (snapshot, OFP or FMS plan), feed, relay, `as=`, screen mode. |
| `scripts/verify.mjs` | Sections: `gate feed`, `gate views`, `stream panel`, `log arrival`, `track estimates`. Run one with `VERIFY_ONLY="<name>"`. |

### URLs that matter

- **Controls:** `/board?tab=gate` (add `&feed=link` to follow OFP Tower; with no `f=` or `sb=`, the flight comes from the Fenix FMS).
- **OBS main source:** "Copy stream URL" in the Stream panel, which gives `…/board?tab=gate&screen=1&view=auto&feed=auto` plus the grid.
- **OBS per-scene source:** "Copy URL for this scene", which gives the same with `&as=BRB`.
- **Test replay:** `&feed=replay&rec=/recordings/kclt-kjfk.jsonl&rate=60&at=20`.

## 3. Verified, and not

**Verified:**
- Each release's targeted verify sections; the last full verify was 856/0 on 1.9.2.
- Live with the Fenix on EGLC→EGLL (TEST0002), on 2026-11-11:
  - the FMS flight and route, the constraints matching the MCDU, runways, the aircraft heading;
  - GND / 0 kt and 77 nm to go at the gate;
  - the take-off phase, and Climbing passing 7,700 ft;
  - in OBS: the Flying/BRB scene switch, the transparency, and the strip, pill and corner views.

**Not verified:**
- Live settings end to end through OFP Tower: each half was tested on its own; it needs a sim session with the panel open.
- A real gate-to-gate recording, so OUT/OFF and pushback vs taxi are covered only by a synthetic check.
- A full approach and landing with OFP Tower: the approach rule, the 10 nm zoom and the landing rate against Volanta.
- OBS after a restart with the panel closed: it should get the last settings from OFP Tower.

## 4. Rules (both sessions)

- **No AI attribution anywhere:** no co-author trailer, robot line or AI credit in commits, PRs, releases or files.
- **Workflow:**
  - Branch per change, signed commits, push and PR only when the owner says.
  - `main` is protected: merge with `gh pr merge <n> --merge`.
  - Release: a signed tag `vX.Y.Z`, then the GitHub release from CHANGELOG, then a poll of the live footer.
- **Personal data:**
  - Never commit the owner's SimBrief airframe; it stays in `.env.local` only.
  - Build releases with `NEXT_PUBLIC_DEFAULT_AIRFRAMES=` empty.
  - The registration HB-IOO in recordings is fine to publish (owner's OK).
- **OBS:**
  - Only the "OFP Planner" profile and collection are ours.
  - FS24 and "Big one - ULTRA Optimised (MSFS24)" are the owner's working setup: never change them.
  - The PC session asks the owner before any OBS change.
- **Fenix:**
  - Read-only, always: nothing is written to the Fenix gateway.
  - No decrypting or decompiling.
- **Tests:** the owner is often short on time. Run the targeted sections per patch, and the full verify (~15 min, in the background, never rebuilding while it runs) when asked.

## 5. How the two sessions work together

- The Mac session reaches the PC through `SendMessage` to **"PC and OFP Planner access"** (Remote Control). The owner approves each message on the PC, and replies come back as cross-session messages.
- **Files from PC to Mac:** the PC serves a folder read-only with `py -m http.server 8766 --bind 0.0.0.0 --directory <folder>` for a few minutes, the Mac downloads it, then the server is stopped. The owner must approve; it once worked without a firewall rule on the Private profile. The PC is `coldboot.local` (192.168.68.101) on the LAN.
- **Testing the site without the sim:** Playwright's `routeWebSocket` stands in for OFP Tower in the browser (send it a real `plan` and `sample`s). The owner's EGLC→EGLL route was used for every map check.

## 6. Open items and ideas

- **Set aside (git stash `1.9.4 schedule-time fix…`):** 8,722 Finder flights (18.5%) have no departure time and never open on the gate screen. The stash estimates the departure from the arrival (7,870 flights) and shows "No times" for the rest (796).
- **Ideas:**
  - Label collision nudging (CF09R/FF09R).
  - FMS leg courses (C177°) drawn as flown.
  - Procedure labels (ILS09R).
  - True runway lengths from OurAirports.
  - A link-only flight (no plan).
  - A manual flight entry.
  - Using the Fenix `flightPhase`.
  - Speed constraints.
- **Monorepo / OFP Tower exe** (agreed shape, not written; in the Mac session's memory):
  - `link/` in this repo plus a shared contract schema;
  - GitHub Actions on Windows builds the exe on `link-vX.Y.Z` tags;
  - the Stream panel links to `releases/latest/download/…`;
  - PyInstaller first, C# later; watch SmartScreen and code signing.
- **Unanswered:** journey-leg tickets (from 1.8).

## 7. Sim PC (written by the PC session)

### 1. Machine
- Windows 11 Pro 10.0.26300. Hostname `COLDBOOT`. Wi-Fi LAN `192.168.68.101` (DHCP, may change). Tailscale is installed but not used by OFP Tower.
- Python 3.12.10 (user install, `%LOCALAPPDATA%\Programs\Python\Python312\python.exe`, via winget). pip packages: `SimConnect` 0.4.26, `websockets` 17.4. No git/node on the PC.
- MSFS 2024: MS Store build `Microsoft.Limitless` 1.9.24.0. There's no MSFS SDK; the SimConnect.dll bundled with the pip package works. Fallback DLL: `C:\Program Files (x86)\MSFSAddonsLinker\Simconnect_2024\SimConnect.dll`.
- Fenix A320 family `Fenix.exe` 3.0.0.7613, in `C:\Program Files\FenixSim A320`. The owner's usual aircraft is the Fenix A321 CFM, reg HB-IOO (SWISS livery).
- OBS Studio 33.0.1. Also running on the PC: Volanta, vPilot, TechLog 1.3.4 (localhost:7720), SayIntentions (installed).

### 2. OFP Tower: `%USERPROFILE%\ofp-link-recorder`
| File | Job |
|---|---|
| `recorder.py` | SimConnect recorder, format v2. Writes 1 Hz JSONL to `recordings\<UTC yyyymmdd-hhmmss>.jsonl`, with a header line `{"v":2,"kind":"ofp-recording","title","atcId","profile","overrides","unconfirmed",...}`. Flags: `--serve` (start the live link), `--port N` (default 47800), `--seconds N` (stop after N samples, for tests), `--dll PATH`. Polls vs/onGround at 10 Hz below 200 ft gear height (`PLANE ALT ABOVE GROUND MINUS CG`) for touchdowns. It stops by itself when MSFS quits (SimConnect quit flag) or after 15 s with no fresh answers, and writes no stale lines. All SimVars are requested with explicit units. Values are read in fresh batches: this fixed the library's one-sample lag. |
| `link_server.py` | Live link, `0.0.3-stopgap`. WebSocket on 127.0.0.1 AND ::1 only (never 0.0.0.0). Origin allowlist: `https://plans.massorbit.co.uk`, `http://localhost:3000`, `http://localhost:8765`; anything else gets 403. Frames capped at 64 KB. |
| `fenix_fms.py` | Read-only Fenix FMS reader. Builds the `plan` message (route, constraints, symbols, turns, runways). Can be run alone (`python fenix_fms.py`), which prints the plan. |
| `profiles.json` | Per-aircraft SimVar overrides, matched on TITLE. The "Fenix" profile maps parkBrake, seatbelts, noSmoking and emerExitLt to Fenix L:vars, all confirmed. |
| `last-settings.json` | The last Stream-panel settings relay, kept as its exact text. Created by the owner's first grid change; not present at the moment. |
| `OFP Tower.bat` | Launcher: opens the board (`feed=link&view=full`), then runs `recorder.py --serve`. Desktop shortcut "OFP Tower". |
| `tools\` | `obsws.py` (stdlib obs-websocket v5 client: `python obsws.py requests.json`), `relay_test.py`, `settings_test.py`, `link_selftest.py`, `lvar_watch.py` (logs L:var changes while switches are flipped), `plan_constraints_test.py`, `fenix_sub_probe.py`. |
- Start: double-click "OFP Tower" with MSFS loaded into a flight. Stop: Ctrl+C in that window, or close the sim (it stops itself). The console log shows `Connected to sim`, `Recording to …`, `Aircraft: … | profile: …`, `OFP Tower: listening on ws://…:47800`, and `OFP Tower: Fenix MCDU plan EGLC->EGLL …`.
- Only one instance at a time: port 47800 can't be shared.

### 3. What it sends (shapes in docs/OFP-LINK.md); extras beyond that spec
- `hello` (app id is still `"ofp-link"`, version, title, atcId, profile, recording), then `plan` (if known), then the stored `settings` relay (if any), then a `sample` every second.
- `sample` = the recorder line + `type`. Fields: zulu, lat, lon, alt, agl, gs, hdg, vs, onGround, engines[], beacon, doors[] (EXIT OPEN 0–3, %), parkBrake, seatbelts, noSmoking ("off"/"auto"/"on"), emerExitLt ("off"/"arm"/"on"), landingRate, tdSim (both negative fpm, only on the line after touchdown), raw{field:{std,lvar}} for profile fields.
  - landingRate = VERTICAL SPEED at the last 10 Hz airborne poll; this is the one for the stream.
  - tdSim = the latched PLANE TOUCHDOWN NORMAL VELOCITY.
  - Last flight: −64 / −98 fpm.
- `plan` (Fenix only; re-read every 10 s; sent only when changed; an empty FMS is never sent):
  - origin, destination, originRunway, destinationRunway, alternate, flightNumber, cruiseLevel, phase.
  - legs[]: id, lat, lon, via, kind, flags (overfly / turnLeft / turnRight), altConstraint {alt, type, text}, fmsLeg {type course/track/heading, deg, magnetic, text}, procedure, fmsDistNm, distNm, courseIn (true), turn {deg, dir, style flyby/flyover, radiusNm, leadNm, atKt 220, bankDeg 25, estimated}, pseudo, missed.
  - runways[]: stylised 5 km lines from the threshold. Heading = initial course (departure) or final course (arrival); falls back to runway number ×10 if they differ by more than 30°.
- Relay: a client sends `{"type":"relay",…}`; the exact text goes to all OTHER clients. Max 16 KB; anything else from clients is ignored. The last `msg.kind=="settings"` relay is saved to `last-settings.json` and sent to every new client after connect.

### 4. Fenix specifics
- Gateway: `ws://127.0.0.1:8083/graphql`, subprotocol `graphql-transport-ws`, `connection_init`, then `subscription { dataRefs(names:[…]) { name value } }`. One `next` message per name. Read-only, nothing is ever written. HTTP introspection is disabled, and the query type names are obfuscated (`dataRef { list }` items).
- Where the method came from: the shape from the Fenix EFB's own batches in `C:\ProgramData\Fenix\FenixSim A320\logs\log-GqlGateway.log`; the names from TechLog's read-only `TechLogEngine.exe probe`, saved to `%LOCALAPPDATA%\Programs\TechLog\probe\names.txt` (3,980 names). The probe timed out on its own slow value step; names.txt was complete.
- Used: `aircraft.fms.origin|destination|alternate|flightPhase`, `aircraft.fms.flightPlanXml` (legs with lat/lon/distance/back-bearing; no constraints), `fenix.cids.flightNumber`, `fenix.registration`, `aircraft.mcdu1.display` / `mcdu2.display` (screen XML; constraints and leg annotations are parsed from the F-PLN page only, cached while the pilot pages through).
- MCDU screen codes: `g` green, `w` white, `m` magenta (constraints), `s`/`l` small/large font. Characters: `&` = Δ overfly, `£` = ← left turn, `¢` = → right turn, `¤` = ↑, `¥` = ↓.
- Confirmed L:vars (read via SimConnect, toggled both ways by the owner):
  - `L:S_MIP_PARKING_BRAKE` 0/1. The standard BRAKE PARKING POSITION never changes on the Fenix.
  - `L:S_OH_SIGNS` seatbelt 0/1. The standard var follows about 0.8 s later.
  - `L:S_OH_SIGNS_SMOKING` 0 off / 1 auto / 2 on. The standard var never changes.
  - `L:S_OH_INT_LT_EMER` emergency exit lights 0 off / 1 arm / 2 on.
  - The middle = AUTO/ARM labels are assumed from the real A320.
  - Caution: an L:var that doesn't exist reads 0.
- NOT readable / not attempted:
  - The EFB bundle `EFB\efb.bin` is encrypted (entropy 8.0, no strings).
  - The gateway exe is a packed single-file .NET binary.
  - Decrypting or decompiling = breaking Fenix's protection, so we stopped there.
  - Speed constraints are not parsed yet.
  - The FMS has no runway geometry (hence the stylised runways).

### 5. OBS
- obs-websocket: port 4455. Auth is currently OFF: the owner turned it off for us and should turn it back on (Tools → WebSocket Server Settings) when we're not working.
- The owner's setup, NEVER touch: profiles "FS24" (also "Big one"), collection "Big one - ULTRA Optimised (MSFS24)" (and "Big one", "MSFS24").
- Ours:
  - Profile "OFP Planner": a copy of FS24, differing only in Name.
  - Collection "OFP Planner": a copy of the owner's collection, plus our scenes "Flying" and "BRB". Each scene has Display Capture (fit to 1920×1080), the 6 audio sources and one browser source.
- Browser sources (1920×1080, page permission level 2 "Read access to user information"):
  - "OFP Planner" (Flying): `https://plans.massorbit.co.uk/board?view=auto&tab=gate&screen=1&feed=auto`
  - "OFP Planner BRB": `https://plans.massorbit.co.uk/board?view=auto&tab=gate&screen=1&feed=auto&as=BRB`
  - Both on 1.10.1 (refreshnocache done). Grid settings come live via the relay or `last-settings.json`.
- Currently open: profile FS24 + collection OFP Planner. That's how the owner had it; leave it unless asked.
- Studio Mode is ON, with a Fade transition. A shared source renders only for the Program scene, which is why it's one source per scene. Display Capture records the whole monitor, so whatever is on it (including the Claude window) is visible.

### 6. Coordination rules
- The Mac session messages the PC session. The PC session runs in a different permission mode, so the owner approves each held message on the PC.
- Requests that change the PC (installs, network ports, OBS changes) need the owner's own OK in the PC session; a relayed "owner said" isn't enough. Read-only checks are fine.
- LAN file transfer: `py -m http.server 8766 --bind 0.0.0.0 --directory "%USERPROFILE%\ofp-link-recorder\recordings"`, read-only, max 15 min, only with the owner's OK. No firewall rule was needed or added.
- PC changes to OBS go through the websocket, only in the OFP Planner profile/collection, after checking it's not streaming or recording.

### 7. Known issues / not verified / ideas
- Not verified live: grid changes reaching OBS through the relay (needs the sim + OFP Tower + the Stream panel open), and the last-settings restore after an OBS restart. Unit tests pass.
- Turn radii and straight leg lines are estimates; procedure legs fly coded courses (fmsLeg).
- The XML `<bearing>` looks like the back-bearing, probably magnetic.
- Missed-approach pseudo legs (e.g. "3000") are FMS-computed points.
- The plan is Fenix-only; other aircraft send samples only (the owner's fallback rule). Speed constraints and the FMS leg annotations of fixes never shown on the MCDU screen are unknown.
- Claude's own browser pane can't reach ws://localhost (it blocks it), so live board checks happen in the owner's browser or in OBS.
- Ideas: the SimConnect facility API for real runway geometry; Fenix door/APU/GSX values (`doors.entry.d1l`, `aircraft.apu.running`, `gsx.state.boarding` …) are available.

Recovery if Remote Control or the session drops:
1. MSFS + Fenix loaded.
2. Double-click "OFP Tower". Check its window shows "listening on …47800" and the "Fenix MCDU plan" line.
3. Open OBS (OFP Planner collection).
4. Open Board → Gate screen in the browser; under Flight, Position should show "OFP Tower · live", and Send to OBS lists the open screens.
5. Self-tests (no sim needed): `py tools\relay_test.py`, `py tools\settings_test.py` (temp files, real settings untouched), `py tools\link_selftest.py`.
6. With the sim: `py fenix_fms.py` prints the live plan; `py tools\lvar_watch.py 120` logs switch L:vars for 2 min.
