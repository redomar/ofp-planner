"""Test: Tower started while MSFS is still loading (no sim needed).

python tools/sim_loading_test.py [recording.jsonl]
  synthetic: the MSFS 2024 loading spot (0°N 90°E) is ignored, the jump to the gate and the
             aircraft settling onto the ground are not a take-off or a landing, and the real
             flight afterwards gets its own off/on times and landing.
  recording: replays a recording that started during loading (e.g. 20261130-180313.jsonl,
             EDDF-EIDW) the way the fixed recorder would have written it.
"""
import json, os, sys
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from sim_ready import placeholder, MIN_TOUCHDOWN_GS_KT
from summary import FlightSummary
from replay import ReplayGuard
from link_server import TrackLog

fails = []
def check(name, cond, got=None):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else f"   got {got}"))
    if not cond:
        fails.append(name)

# --- placeholder()
check("MSFS 2024 loading spot", placeholder(-0.0, 90.000323))
check("MSFS 2020 loading spot", placeholder(0.0, 0.0))
check("0N 90W / 180 also", placeholder(0.0004, -90.0) and placeholder(0.0, 180.0))
check("missing position", placeholder(None, 8.5))
check("Frankfurt is real", not placeholder(50.047, 8.571))
check("equator at 9.5E is real", not placeholder(0.0, 9.5))
check("1 km off the spot is real", not placeholder(0.01, 90.0))


def as_fixed_recorder(samples):
    """What the fixed recorder writes: nothing at a placeholder, and no touchdown for a contact
    slower than MIN_TOUCHDOWN_GS_KT (settling after the spawn)."""
    out, guard = [], ReplayGuard()
    for r in samples:
        if placeholder(r.get("lat"), r.get("lon")):
            guard = ReplayGuard()
            continue
        r = dict(r)
        if r.get("touchdowns") or r.get("landingRate") is not None:
            if (r.get("gs") or 0) < MIN_TOUCHDOWN_GS_KT:
                r.pop("touchdowns", None); r["landingRate"] = None; r["tdSim"] = None
        r.pop("replay", None)
        if guard.check(r):
            r["replay"] = True
        out.append(r)
    return out


# --- synthetic: loading spot, jump to the gate, settle, taxi, fly, land
T0 = 1_800_000_000_000
def s(i, **kw):
    r = {"t": T0 + i * 1000, "zulu": 64800 + i, "lat": 50.047, "lon": 8.571, "alt": 352, "pressAlt": 352,
         "gs": 0, "vs": 0, "onGround": True, "engines": [False, False], "fobKg": 8400}
    r.update(kw); return r

raw = [s(0, lat=-0.0, lon=90.000323, alt=228),
       s(1, lat=-0.0, lon=90.000323, alt=228, onGround=False),           # "airborne" at the loading spot
       s(2, lat=-0.0, lon=90.000323, alt=228, onGround=False),
       s(3, touchdowns=[{"n": 1, "bounce": False, "landingRate": 0.0, "tdSim": -0.0}], landingRate=0.0),  # appears at the gate
       s(4, onGround=False), s(5, touchdowns=[{"n": 2, "bounce": True, "landingRate": 0.0}], landingRate=0.0),  # settles
       ] + [s(i) for i in range(6, 200)]                                    # sits at the gate
raw += [s(200 + i, gs=10, lat=50.047 - i * 0.0001, engines=[True, True]) for i in range(60)]   # taxi out
raw += [s(260, gs=150, lat=50.04, engines=[True, True])]
raw += [s(261 + i, gs=300, lat=50.04 + i * 0.001, alt=10000, pressAlt=10000, onGround=False, engines=[True, True])
        for i in range(300)]                                                  # 0.001 deg/s ~ 216 kt: no jump
raw += [s(561, gs=130, lat=50.34, engines=[True, True],
          touchdowns=[{"n": 1, "bounce": False, "landingRate": -150.0, "tdSim": -120.0}], landingRate=-150.0)]
raw += [s(562 + i, gs=max(0, 100 - i), lat=50.34 + i * 0.0002, engines=[True, True]) for i in range(150)]

fs = FlightSummary({"title": "FenixA319 IAE WF SD", "atcId": "DLH5EM"})
tr = TrackLog()
for r in as_fixed_recorder(raw):
    fs.add(r); tr.add(r)
d = fs.data()
check("off = real take-off", d["times"]["off"] == T0 + 261000, d["times"])
check("out = first taxi movement", d["times"]["out"] == T0 + 200000, d["times"])
check("on = real landing", d["times"]["on"] == T0 + 561000, d["times"])
check("landing -150, no bounce", d["landing"]["fpm"] == -150 and d["landing"]["bounces"] == 0, d["landing"])
check("track starts at the gate, not the loading spot",
      tr.points and abs(tr.points[0][1] - 50.047) < 0.01, tr.points[:1])

# the summary on its own (raw samples, no recorder filtering) also ignores the spot and the settle
alone = FlightSummary({"title": "FenixA319 IAE WF SD", "atcId": "DLH5EM"})
for r in raw:
    alone.add(r)
check("summary alone: off/on still right", alone.data()["times"]["off"] == T0 + 261000
      and alone.data()["times"]["on"] == T0 + 561000, alone.data()["times"])

# --- optional: a real recording
if len(sys.argv) > 1:
    rows = []
    for line in open(sys.argv[1], encoding="utf-8"):
        try:
            r = json.loads(line)
        except Exception:
            continue
        if "lat" in r and "t" in r and "type" not in r and "kind" not in r:
            rows.append(r)
    fixed = as_fixed_recorder(rows)
    fs, tr = FlightSummary({}), TrackLog()
    for r in fixed:
        fs.add(r); tr.add(r)
    d = fs.data()
    z = lambda t: None if t is None else next((r["zulu"] for r in fixed if r["t"] == t), None)
    hhmmss = lambda zz: None if zz is None else "%02d:%02d:%02d" % (zz // 3600, zz % 3600 // 60, zz % 60)
    print(f"\nrecording {os.path.basename(sys.argv[1])}: {len(rows)} samples, {len(rows) - len(fixed)} dropped at the loading spot")
    print("  out", hhmmss(z(d["times"]["out"])), " off", hhmmss(z(d["times"]["off"])),
          " on", hhmmss(z(d["times"]["on"])), " in", hhmmss(z(d["times"]["in"])))
    print("  landing", d["landing"], " distance", d["distanceNm"], "nm  track points", len(tr.points),
          " first", tr.points[0][1:3] if tr.points else None)

print("\nALL OK" if not fails else f"\nFAILED: {fails}")
sys.exit(1 if fails else 0)
