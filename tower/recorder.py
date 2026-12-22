"""OFP link flight recorder for MSFS 2024 (format v2).

Connects to the running sim via SimConnect and appends one JSON object per
second to recordings/<UTC yyyymmdd-hhmmss>.jsonl. Ctrl+C stops it cleanly.

* Every SimVar is requested with an explicit unit (degrees, feet, knots,
  feet per minute, percent, bool, seconds) - no conversions after the fact.
* All values of a sample are requested together and the recorder waits for
  fresh answers, so a line describes the sim at its own timestamp.
* Aircraft quirks live in profiles.json (matched on the sim TITLE).
* Near the ground (gear height < 200 ft, airborne) vertical speed and
  on-ground are polled at ~10 Hz to catch the moment of touchdown.

Touchdown fields (only on the first line after a touchdown, else null):
  landingRate  whole-aircraft VERTICAL SPEED just before contact, fpm,
               negative = descending. Comparable to Volanta etc. Stream value.
  tdSim        the sim's latched PLANE TOUCHDOWN NORMAL VELOCITY, fpm,
               negative = descending. Kept for analysis.

Usage:  py recorder.py [--seconds N] [--dll PATH]
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone

from SimConnect import SimConnect
from SimConnect.RequestList import Request

import simconnect_quiet
simconnect_quiet.patch(SimConnect)       # no "OS error" flood when MSFS dies; broken pipe = sim gone

from sim_ready import placeholder, near, MIN_TOUCHDOWN_GS_KT, StallWatch

FALLBACK_DLL = r"C:\Program Files (x86)\MSFSAddonsLinker\Simconnect_2024\SimConnect.dll"
HERE = os.path.dirname(os.path.abspath(__file__))
FAST_BELOW_FT = 200      # gear height that switches on fast touchdown polling
FAST_DT = 0.1            # seconds between fast polls
FRESH_TIMEOUT = 0.25     # max wait for fresh answers per batch
SIM_LOST_AFTER = 15      # consecutive 1 s samples with no fresh answer = say so, then wait (see StallWatch)

# Standard SimVars used for every aircraft. (name, unit)
BASE = {
    "zulu": ("ZULU TIME", "seconds"),
    "lat": ("PLANE LATITUDE", "degrees"),
    "lon": ("PLANE LONGITUDE", "degrees"),
    "alt": ("PLANE ALTITUDE", "feet"),
    "pressAlt": ("PRESSURE ALTITUDE", "feet"),     # altimeter on STD 1013 -> flight level
    "indAlt": ("INDICATED ALTITUDE", "feet"),      # what the captain's altimeter shows (any baro)
    "agl": ("PLANE ALT ABOVE GROUND", "feet"),
    "gearAgl": ("PLANE ALT ABOVE GROUND MINUS CG", "feet"),
    "gs": ("GROUND VELOCITY", "knots"),
    "hdg": ("PLANE HEADING DEGREES TRUE", "degrees"),
    "vs": ("VERTICAL SPEED", "feet per minute"),
    "onGround": ("SIM ON GROUND", "bool"),
    "beacon": ("LIGHT BEACON", "bool"),
    "nEng": ("NUMBER OF ENGINES", "number"),
    "hdgMag": ("PLANE HEADING DEGREES MAGNETIC", "degrees"),
    "trk": ("GPS GROUND MAGNETIC TRACK", "degrees"),
    "ias": ("AIRSPEED INDICATED", "knots"),
    "mach": ("AIRSPEED MACH", "mach"),
    "windDir": ("AMBIENT WIND DIRECTION", "degrees"),
    "windKt": ("AMBIENT WIND VELOCITY", "knots"),
    "fobLb": ("FUEL TOTAL QUANTITY WEIGHT", "pounds"),
    "g": ("G FORCE", "gforce"),
}
TD_G_WINDOW = 2.0        # seconds after each touchdown to look for the peak G
# A contact after the landing is a bounce only if the wheels left the ground properly in between:
# at least BOUNCE_MIN_FT up (gear height) for at least BOUNCE_MIN_S. Less is a skip (the strut
# rebounding a few inches, BAW393 at EGLL 29 Nov 2026): counted as "skips", not a bounce.
BOUNCE_MIN_FT = 2.0
BOUNCE_MIN_S = 1.0

LB_TO_KG = 0.45359237
# Fields a profile may override, with their standard source (None = no standard var)
OVERRIDABLE = {
    "parkBrake": (("BRAKE PARKING POSITION", "bool"), "bool"),
    "seatbelts": (("CABIN SEATBELTS ALERT SWITCH", "bool"), "bool"),
    "noSmoking": (("CABIN NO SMOKING ALERT SWITCH", "bool"), "onoff"),
    "emerExitLt": (None, None),
}


def connect(dll_path=None):
    attempts = [dll_path] if dll_path else [None, FALLBACK_DLL]
    last_err = None
    for path in attempts:
        try:
            sm = SimConnect() if path is None else SimConnect(library_path=path)
            print(f"Connected to sim (DLL: {path or 'bundled'})", file=sys.stderr)
            return sm
        except Exception as e:  # bundled DLL may not work against MSFS 2024
            last_err = e
            print(f"Connect failed with DLL {path or 'bundled'}: {e}", file=sys.stderr)
    raise SystemExit(f"Could not connect to MSFS: {last_err}")


class Vars:
    """Batch reader that always returns fresh values (or the last good one)."""

    def __init__(self, sm):
        self.sm = sm
        self._req = {}
        self._last = {}
        self.fresh = 0

    def _get_req(self, key):
        r = self._req.get(key)
        if r is None:
            name, unit = key
            r = Request((name.encode(), unit.encode()), self.sm, _time=0, _attemps=1)
            self._req[key] = r
        return r

    def fetch(self, keys):
        keys = list(dict.fromkeys(keys))
        pending = []
        for k in keys:
            r = self._get_req(k)
            try:
                if r._deff_test():
                    r.outData = None
                    self.sm.request_data(r)
                    pending.append(k)
            except Exception:
                pass
        deadline = time.monotonic() + FRESH_TIMEOUT
        while time.monotonic() < deadline and any(self._req[k].outData is None for k in pending):
            time.sleep(0.002)
        self.fresh = sum(1 for k in pending if self._req[k].outData is not None)
        out = {}
        for k in keys:
            v = self._req[k].outData
            if v is None:          # missed read: keep the last good value
                v = self._last.get(k)
            else:
                self._last[k] = v
            out[k] = v
        return out


def num(v, nd=None):
    if v is None:
        return None
    v = float(v)
    return round(v, nd) if nd is not None else v


def flag(v):
    return None if v is None else bool(round(float(v)))


def text(v):
    if v is None:
        return None
    if isinstance(v, bytes):
        v = v.split(b"\x00", 1)[0].decode("utf-8", "replace")
    return str(v).strip() or None


def load_profile(title):
    path = os.path.join(HERE, "profiles.json")
    try:
        with open(path, encoding="utf-8") as f:
            profiles = json.load(f).get("profiles", [])
    except FileNotFoundError:
        return None
    t = (title or "").lower()
    for p in profiles:
        if p.get("match", "").lower() in t and p.get("match"):
            return p
    return None


def convert(spec, raw):
    if raw is None:
        return None
    if spec.get("type") == "enum":
        return spec.get("values", {}).get(str(int(round(float(raw)))), None)
    return flag(raw)


def std_convert(kind, raw):
    if raw is None or kind is None:
        return None
    b = flag(raw)
    return ("on" if b else "off") if kind == "onoff" else b


AIRCRAFT_STEADY_S = 3    # aircraft title + a real position, staying put, this many 1 s reads in a row


def wait_for_aircraft(sv, sm):
    """Block until the sim has an aircraft loaded in the world; return (title, atc_id).

    Started while MSFS is still loading or in the menu, the sim has no aircraft title and reports a
    placeholder position (see sim_ready.py). Reading the title then would pick no profile for the
    whole session, and the jump to the gate would look like a flight.
    """
    keys = [("TITLE", "string"), ("ATC ID", "string"), BASE["lat"], BASE["lon"]]
    steady, last, said = 0, None, False
    try:
        while True:
            d = sv.fetch(keys)
            if getattr(sm, "quit", 0):
                raise SystemExit("Sim closed before an aircraft loaded.")
            title = text(d[keys[0]])
            pos = (d[BASE["lat"]], d[BASE["lon"]])
            if sv.fresh and title and not placeholder(*pos):
                steady = steady + 1 if near(last, pos) else 1
                last = pos
            else:
                steady, last = 0, None
            if steady >= AIRCRAFT_STEADY_S:
                if said:
                    print(f"OFP Tower: aircraft loaded ({title})", file=sys.stderr)
                return title, text(d[keys[1]])
            if not said:
                print("OFP Tower: waiting for an aircraft to load in the sim...", file=sys.stderr)
                said = True
            time.sleep(1.0)
    except KeyboardInterrupt:
        raise SystemExit("Stopped before an aircraft loaded.")


def start_fenix_plan_thread(link, every=10.0, plan_q=None):
    """Read the Fenix MCDU flight plan (read-only) and push it to the link when it changes.

    Each changed plan is also put on plan_q (with the time it was read) so the main loop can
    write it into the recording between sample lines; the file is only ever written by one thread.
    """
    import threading
    from fenix_fms import read_plan

    def loop():
        warned = False
        while True:
            try:
                plan = read_plan()
                if not plan.get("origin") and not plan.get("destination") and len(plan.get("legs", [])) < 2:
                    time.sleep(every)
                    continue        # aircraft unloaded / FMS empty: keep the last good plan
                if link.set_plan(plan):
                    if plan_q is not None:
                        try:
                            plan_q.put_nowait({**plan, "type": "plan", "t": int(time.time() * 1000)})
                        except Exception:
                            pass            # queue full (main loop stalled): skip, never block
                    print(f"OFP Tower: Fenix MCDU plan {plan['origin']}->{plan['destination']} "
                          f"{plan['flightNumber']}, {len(plan['legs'])} waypoints", file=sys.stderr)
                warned = False
            except Exception as e:
                if not warned:
                    print(f"OFP Tower: Fenix plan not readable yet ({type(e).__name__}: {e})", file=sys.stderr)
                    warned = True
            time.sleep(every)

    threading.Thread(target=loop, daemon=True).start()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=0, help="stop after N samples (0 = until Ctrl+C)")
    ap.add_argument("--dll", help="path to SimConnect.dll to use")
    ap.add_argument("--serve", action="store_true", help="also stream readings to OFP Planner (OFP Tower live link)")
    ap.add_argument("--port", type=int, default=47800, help="OFP Link port (default 47800)")
    ap.add_argument("--tablet", action="store_true", help="also open the tablet port (47801) to paired tablets")
    ap.add_argument("--no-probe", action="store_true", help="don't write probe/mcdu lines")
    ap.add_argument("--no-traffic", action="store_true", help="don't send traffic/stands for the departures board")
    args = ap.parse_args()

    sm = connect(args.dll)
    sv = Vars(sm)

    title, atc_id = wait_for_aircraft(sv, sm)
    profile = load_profile(title)
    pvars = (profile or {}).get("vars", {})
    overrides = [f for f, s in pvars.items() if s.get("confirmed")]
    unconfirmed = [f for f, s in pvars.items() if not s.get("confirmed")]

    nEng = sv.fetch([BASE["nEng"]])[BASE["nEng"]]
    n_eng = int(nEng) if nEng is not None else 0
    eng_keys = [(f"GENERAL ENG COMBUSTION:{i}", "bool") for i in range(1, n_eng + 1)]
    ff_keys = [(f"ENG FUEL FLOW PPH:{i}", "pounds per hour") for i in range(1, n_eng + 1)]
    door_keys = [(f"EXIT OPEN:{i}", "percent") for i in range(4)]
    std_keys = [src for src, _ in OVERRIDABLE.values() if src]
    lvar_keys = [(s["var"], s.get("unit", "number")) for s in pvars.values()]
    # Aircraft whose fuel-flow SimVars read 0: flow from their fuel-used counters instead (kg)
    used_keys = [(v, "number") for v in (profile or {}).get("fuelUsed", [])]
    from fuel_rate import FuelRate
    fuel_rate = FuelRate() if used_keys else None
    import radio                       # COM1/COM2 + transponder mode for the HUD (read-only)
    radio_keys = radio.keys_for(profile["name"] if profile else None)
    ptt_reader = rx_meter = None
    try:                               # TX/RX lamps: joystick PTT button + ATC app audio (read-only)
        from ptt import PttReader
        from audio_rx import RxMeter
        ptt_reader = PttReader("URSA", 37, intercom=(22, 28, 29)).start()   # radio PTT 37; SI intercom 1-3
        rx_meter = RxMeter(mute=ptt_reader.busy,            # your own mic click/sidetone is not RX
                           intercom=ptt_reader.last_intercom).start()   # nor the crew answering intercom
    except Exception as e:
        print(f"OFP Tower: TX/RX lamps off ({type(e).__name__}: {e})", file=sys.stderr)
    si_stations = None
    try:                               # COM station names from SayIntentions (whitelisted fields only)
        from si_station import SiStations
        si_stations = SiStations()
    except Exception as e:
        print(f"OFP Tower: station names off ({type(e).__name__}: {e})", file=sys.stderr)
    full_keys = list(dict.fromkeys(list(BASE.values()) + eng_keys + ff_keys + door_keys + std_keys + lvar_keys
                                   + used_keys + radio_keys))
    fast_keys = [BASE["onGround"], BASE["vs"], BASE["gearAgl"], BASE["g"], BASE["gs"]]
    td_key = ("PLANE TOUCHDOWN NORMAL VELOCITY", "feet per minute")

    out_dir = os.path.join(HERE, "recordings")
    os.makedirs(out_dir, exist_ok=True)
    started = int(time.time() * 1000)
    path = os.path.join(out_dir, datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S") + ".jsonl")
    print(f"Recording to {path} (Ctrl+C to stop)", file=sys.stderr)
    print(f"Aircraft: {title} | profile: {profile['name'] if profile else 'none'}", file=sys.stderr)

    link = None
    traffic_ctx = {"onGround": None, "tookOff": False}   # read by the traffic thread (chosen airport)
    import queue
    plan_q = queue.Queue(maxsize=100)   # changed MCDU plans, written into the recording as "plan" lines
    if args.serve:
        from link_server import LinkServer
        link = LinkServer(args.port, {"title": title, "atcId": atc_id,
                                      "profile": profile["name"] if profile else None,
                                      "recording": os.path.basename(path)})
        link.start()
        if args.tablet:
            from tablet_server import TabletServer     # home network + Tailscale, paired tablets only
            TabletServer(link).start()
        if profile and profile.get("name") == "Fenix":
            start_fenix_plan_thread(link, plan_q=plan_q)
        if not args.no_traffic:
            from traffic import start_traffic_thread   # departures board: aircraft + stands around the airport
            start_traffic_thread(link, traffic_ctx, user_ids=[atc_id])
    # Automatic read-only probe for "Aircraft status" / "Flight deck" (see probe.py)
    from probe import ProbeLog, PROBE_EVERY_S, start_mcdu_thread, probe_vars_for
    probe_log = None if args.no_probe else ProbeLog()
    probe_vars = probe_vars_for(profile["name"] if profile else None)   # + the aircraft's own extras
    from replay import ReplayGuard
    replay_guard = ReplayGuard()
    if probe_log and profile and profile.get("name") == "Fenix":
        start_mcdu_thread(plan_q)            # MCDU pages go into the recording with the plan lines
    pmdg = None
    pmdg_route = None
    if profile and profile.get("pmdg") == "777":
        # PMDG 777: cockpit state + CDU screens from its SDK data areas (read-only, own connection).
        # Needs [SDK] EnableDataBroadcast=1 / EnableCDUBroadcast.0/.1=1 in 777_Options.ini.
        import pmdg777
        dll = args.dll or (FALLBACK_DLL if os.path.exists(FALLBACK_DLL) else None)
        if dll:
            pmdg = pmdg777.Reader(dll).start()
            if probe_log or link:
                pmdg777.start_cdu_thread(pmdg, plan_q)
            overrides = overrides + [f for f in pmdg777.OVERRIDES if f not in overrides]
            if link:
                # The FMC route with positions (LEGS pages + the 777's own navdata), as a "plan".
                try:
                    import pmdg777_route
                    pmdg_route = pmdg777_route.RouteBuilder()
                    pmdg777_route.start_route_thread(pmdg, pmdg_route, link, plan_q, data_fn=pmdg.latest)
                except Exception as e:
                    print(f"OFP Tower: 777 route off ({type(e).__name__}: {e})", file=sys.stderr)

    # pendingTd: touchdowns not yet written (a short bounce can put two between 1 Hz lines).
    # tdCount numbers the contacts of one landing: 1 = the landing, 2+ = bounces.
    # liftAt/liftMax: when the wheels left the ground after a contact, and how high they got since.
    # pendingSkips: contacts after the landing too small to be a bounce, not yet written.
    state = {"onGround": None, "lastAirVs": None, "pendingTd": [], "tdCount": 0,
             "gUntil": 0.0, "gMax": None, "gFor": None,
             "liftAt": None, "liftMax": 0.0, "pendingSkips": 0}

    def note_ground(on_ground, vs, gear=None, g=None, gs=None):
        """Track on-ground transitions; remember vs while airborne; peak G after contact."""
        prev = state["onGround"]
        if on_ground is False and vs is not None:
            state["lastAirVs"] = vs
        if on_ground is False and gear is not None and gear >= FAST_BELOW_FT:
            state["tdCount"] = 0                 # clear of the ground: the next contact is a new landing
        settling = gs is not None and gs < MIN_TOUCHDOWN_GS_KT   # spawn/slew settling, not a landing
        now = time.monotonic()
        if prev is True and on_ground is False and state["tdCount"]:
            state["liftAt"], state["liftMax"] = now, 0.0     # off the ground after a contact
        if on_ground is False and state["liftAt"] is not None and gear is not None:
            state["liftMax"] = max(state["liftMax"], gear)
        if prev is False and on_ground is True and not settling and state["tdCount"] and state["liftAt"] is not None \
                and not (now - state["liftAt"] >= BOUNCE_MIN_S and state["liftMax"] >= BOUNCE_MIN_FT):
            state["pendingSkips"] += 1               # a skip: too low or too short to be a bounce
            state["liftAt"] = None
        elif prev is False and on_ground is True and not settling:
            state["liftAt"] = None
            state["tdCount"] += 1
            n = state["tdCount"]
            state["pendingTd"].append({"n": n, "bounce": n > 1, "landingRate": num(state["lastAirVs"], 0)})
            if n == 1:                            # peak G of the landing, bounces included
                state["gUntil"], state["gMax"], state["gFor"] = time.monotonic() + TD_G_WINDOW, None, n
        if g is not None and state["gFor"] is not None and time.monotonic() <= state["gUntil"]:
            state["gMax"] = g if state["gMax"] is None else max(state["gMax"], g)
        if on_ground is not None:
            state["onGround"] = on_ground

    lines = 0
    stall = StallWatch(quiet_after=SIM_LOST_AFTER)   # waits through freezes / loading; stops when MSFS closes
    fetch_err = None
    in_menu = False
    try:
        with open(path, "a", encoding="utf-8") as f:
            header = {"v": 2, "kind": "ofp-recording", "sim": "MSFS2024", "started": started,
                      "title": title, "atcId": atc_id,
                      "profile": profile["name"] if profile else None,
                      "overrides": overrides, "unconfirmed": unconfirmed}
            f.write(json.dumps(header) + "\n")
            f.flush()
            next_tick = time.monotonic()
            while True:
                t_ms = int(time.time() * 1000)
                try:
                    d = sv.fetch(full_keys)
                    fresh = bool(sv.fresh)
                    fetch_err = None
                except Exception as e:                   # a dead / busy connection: treat as no answer
                    fresh = False
                    if fetch_err is None:
                        print(f"OFP Tower: sim read failed ({type(e).__name__}: {e})", file=sys.stderr)
                    fetch_err = e
                stop, msg = stall.tick(fresh, getattr(sm, "quit", 0))
                if msg:
                    print(f"OFP Tower: {msg}", file=sys.stderr)
                if stop:
                    break
                if not fresh:
                    next_tick += 1.0
                    time.sleep(max(0.0, next_tick - time.monotonic()))
                    continue        # no fresh data: don't write a stale line
                if placeholder(d[BASE["lat"]], d[BASE["lon"]]):
                    # Back in the menu / loading a new flight: write nothing, and forget the ground
                    # state so arriving at the next gate is not a landing.
                    state.update(onGround=None, pendingTd=[], tdCount=0, gFor=None)
                    in_menu = True
                    next_tick += 1.0
                    time.sleep(max(0.0, next_tick - time.monotonic()))
                    continue
                if in_menu:
                    replay_guard = ReplayGuard()         # the new spawn point is not a replay jump
                    in_menu = False
                on_ground = flag(d[BASE["onGround"]])
                vs = d[BASE["vs"]]
                note_ground(on_ground, vs, d[BASE["gearAgl"]], d[BASE["g"]], d[BASE["gs"]])
                traffic_ctx["onGround"] = on_ground
                traffic_ctx["lat"], traffic_ctx["lon"] = d[BASE["lat"]], d[BASE["lon"]]
                if on_ground is False:
                    traffic_ctx["tookOff"] = True        # board switches from origin to destination

                tds_list = state["pendingTd"]
                state["pendingTd"] = []
                if tds_list:
                    tds = sv.fetch([td_key])[td_key]      # the sim latches the LAST contact only
                    tds_list[-1]["tdSim"] = -abs(num(tds, 0)) if tds is not None else None
                td = tds_list[0] if tds_list else None
                skips, state["pendingSkips"] = state["pendingSkips"], 0
                td_g = None
                if state["gFor"] is not None and time.monotonic() > state["gUntil"]:
                    td_g = {"n": state["gFor"], "peakG": num(state["gMax"], 2)}
                    state["gFor"] = None

                rec = {
                    "t": t_ms,
                    "zulu": num(d[BASE["zulu"]], 1),
                    "lat": num(d[BASE["lat"]], 6),
                    "lon": num(d[BASE["lon"]], 6),
                    "alt": num(d[BASE["alt"]], 1),
                    "pressAlt": num(d[BASE["pressAlt"]], 0),
                    "indAlt": num(d[BASE["indAlt"]], 0),
                    "agl": num(d[BASE["agl"]], 1),
                    "gs": num(d[BASE["gs"]], 1),
                    "hdg": num(d[BASE["hdg"]], 1),
                    "vs": num(vs, 0),
                    "onGround": on_ground,
                    "engines": [flag(d[k]) for k in eng_keys],
                    "beacon": flag(d[BASE["beacon"]]),
                    "doors": [num(d[k], 1) for k in door_keys if d[k] is not None],
                    "hdgMag": num(d[BASE["hdgMag"]], 1),
                    "trk": num(d[BASE["trk"]], 1),
                    "ias": num(d[BASE["ias"]], 0),
                    "mach": num(d[BASE["mach"]], 3),
                    "wind": [num(d[BASE["windDir"]], 0), num(d[BASE["windKt"]], 0)],
                    "fobKg": num(d[BASE["fobLb"]] * LB_TO_KG, 0) if d[BASE["fobLb"]] is not None else None,
                    "ffKgH": (num(sum(d[k] for k in ff_keys) * LB_TO_KG, 0)
                              if ff_keys and all(d[k] is not None for k in ff_keys) else None),
                }
                if fuel_rate is not None:
                    used_kg = (sum(d[k] for k in used_keys)
                               if all(d[k] is not None for k in used_keys) else None)
                    rate = fuel_rate.add(time.monotonic(), used_kg)
                    rec["fuelUsedKg"] = num(used_kg, 0) if used_kg is not None else None
                    if rate is not None and not rec["ffKgH"]:
                        rec["ffKgH"] = num(rate, 0)       # standard flow reads 0: use the counters
                raw = {}
                for field, (src, kind) in OVERRIDABLE.items():
                    std_val = std_convert(kind, d[src]) if src else None
                    spec = pvars.get(field)
                    if spec:
                        lraw = d[(spec["var"], spec.get("unit", "number"))]
                        raw[field] = {"std": std_val, "lvar": num(lraw)}
                        rec[field] = convert(spec, lraw) if spec.get("confirmed") else std_val
                    else:
                        rec[field] = std_val
                # landingRate/tdSim: the first contact written on this line (kept for older readers).
                # touchdowns: every contact on this line; n=1 is THE landing, n>1 are bounces.
                rec["landingRate"] = td["landingRate"] if td else None
                rec["tdSim"] = td.get("tdSim") if td else None
                if tds_list:
                    rec["touchdowns"] = tds_list
                if skips:
                    rec["skips"] = skips                  # contacts too small to be bounces, on this line
                if td_g:
                    rec["tdPeakG"] = td_g                 # written ~2 s after the first contact
                rec["g"] = num(d[BASE["g"]], 2)
                rec.update(radio.fields(d, profile["name"] if profile else None))
                if "radio" in rec:
                    try:
                        p = ptt_reader.take() if ptt_reader else None
                        if p is not None:
                            rec["radio"]["ptt"] = p
                        r = rx_meter.take() if rx_meter else None
                        if r is not None:
                            rec["radio"]["rx"] = r
                        if si_stations is not None:
                            names = si_stations.names({k: v["freq"] for k, v in rec["radio"].items()
                                                       if k in ("com1", "com2")})
                            if names:
                                rec["si"] = names
                    except Exception:
                        pass
                if pmdg is not None:
                    pd = pmdg.latest()
                    if pd is not None:
                        try:
                            pmdg777.apply(rec, pd)        # the 777's own switches, doors and FMC figures
                        except Exception as e:
                            rec["pmdgError"] = f"{type(e).__name__}: {e}"
                    if pmdg_route is not None:
                        pmdg_route.note_position(rec.get("lat"), rec.get("lon"))
                if raw:
                    rec["raw"] = raw
                if replay_guard.check(rec):
                    rec["replay"] = True                  # sim replay / slew: not part of the flight

                # Plan lines: {"type":"plan","t":<ms when read>,"zulu":<sim zulu of the next sample>, ...plan}
                # Readers tell them apart from samples by "type" (samples have none).
                while True:
                    try:
                        p = plan_q.get_nowait()
                    except queue.Empty:
                        break
                    p["zulu"] = rec["zulu"]
                    f.write(json.dumps(p) + "\n")
                    if link and p.get("type") == "mcdu":
                        link.publish_mcdu(p)             # live too (rows with their colour codes, no xml)
                f.write(json.dumps(rec) + "\n")
                if probe_log and lines % PROBE_EVERY_S == 0:
                    fresh = sv.fresh                     # the probe batch must not change the sample's count
                    pl = probe_log.line(t_ms, rec["zulu"], sv.fetch(probe_vars))
                    sv.fresh = fresh
                    if pl:
                        f.write(json.dumps(pl) + "\n")
                        if link:
                            link.publish_probe(pl["v"])  # live too: only the values that changed
                f.flush()
                if link:
                    link.publish(rec)
                lines += 1
                if args.seconds and lines >= args.seconds:
                    break

                next_tick += 1.0
                gear = d[BASE["gearAgl"]]
                # Fast polling while airborne close to the ground, and through the G window after contact
                while (((state["onGround"] is False and gear is not None and gear < FAST_BELOW_FT)
                        or (state["gFor"] is not None and time.monotonic() <= state["gUntil"]))
                       and time.monotonic() + FAST_DT < next_tick):
                    fd = sv.fetch(fast_keys)
                    gear = fd[BASE["gearAgl"]]
                    note_ground(flag(fd[BASE["onGround"]]), fd[BASE["vs"]], gear, fd[BASE["g"]], fd[BASE["gs"]])
                    time.sleep(FAST_DT)
                time.sleep(max(0.0, next_tick - time.monotonic()))
    except KeyboardInterrupt:
        pass
    finally:
        print(f"Stopped. {lines} samples written to {path}", file=sys.stderr)
        if link:
            link.stop()
        try:
            sm.exit()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        import tower_log                  # mirror the window to %TEMP%\ofp-tower\tower-<time>-<pid>.log
        tower_log.start()
    except Exception as e:
        print(f"OFP Tower: no log file ({type(e).__name__}: {e})", file=sys.stderr)
    main()
