"""Test: Tower started mid-flight (summary.py). A bounce on the landing must not become a take-off.

python tools/summary_midflight_test.py [recording.jsonl HH:MM:SS]
  synthetic: joined airborne + bounce, joined + touch-and-go then landing, joined + turnaround to a
             new flight, ground spawn contact still ignored, slow airborne first sample not "joined".
  recording: feeds the recording from HH:MM:SS (a mid-flight start) and prints the summary times.
"""
import json, os, sys
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from summary import FlightSummary

fails = []
def check(name, cond, got=None):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else f"   got {got}"))
    if not cond:
        fails.append(name)

T0 = 1_800_000_000_000
def s(i, **kw):
    r = {"t": T0 + i * 1000, "zulu": 64800 + i, "lat": 47.0 + i * 0.001, "lon": 19.0, "alt": 500, "pressAlt": 500,
         "gs": 0, "vs": 0, "onGround": True, "engines": [True, True], "fobKg": 7500 - i * 0.5, "ffKgH": 600}
    r.update(kw)
    return r

def fly(fs, start, end, alt=3000, gs=150):
    for i in range(start, end):
        fs.add(s(i, onGround=False, alt=alt, pressAlt=alt, agl=alt, gs=gs))

PLAN = {"origin": "ELLX", "destination": "LFBO", "flightNumber": "EJU44H", "originRunway": "24", "destinationRunway": "14R"}

# --- 1. joined on final, landing with a 6 s bounce, roll-out, taxi, shutdown
fs = FlightSummary(); fs.note_plan(PLAN)
fly(fs, 0, 30, alt=1500, gs=140)
fs.add(s(30, gs=135, touchdowns=[{"n": 1, "landingRate": -404, "tdSim": -203}], landingRate=-404, tdSim=-203))
for i in range(31, 37):
    fs.add(s(i, gs=130, onGround=False, agl=8))                     # bounce: back in the air 6 s
fs.add(s(37, gs=128, touchdowns=[{"n": 2, "bounce": True, "landingRate": -243, "tdSim": -349}], landingRate=-243))
fs.add(s(38, gs=110, tdPeakG={"n": 1, "peakG": 1.20}))
for i in range(39, 120): fs.add(s(i, gs=15))
for i in range(120, 190): fs.add(s(i, gs=0))
fs.add(s(190, gs=0, engines=[False, False]))
d = fs.data()
check("joined: no off/out invented", d["times"]["off"] is None and d["times"]["out"] is None, d["times"])
check("joined: on = first contact", d["times"]["on"] == T0 + 30000, d["times"])
check("joined: in at rest", d["times"]["in"] == T0 + 120000, d["times"])
check("joined: landing with 1 bounce", d["landing"]["fpm"] == -404 and d["landing"]["bounces"] == 1
      and d["landing"]["peakG"] == 1.20, d["landing"])
check("joined: arrival runway", d["runways"] == {"departure": None, "arrival": "14R"}, d["runways"])
check("joined: complete", d["complete"] is True)

# --- 2. joined, touch-and-go (climbs away), then the real landing
fs = FlightSummary(); fs.note_plan(PLAN)
fly(fs, 0, 20, alt=1500, gs=140)
fs.add(s(20, gs=130, touchdowns=[{"n": 1, "landingRate": -300}], landingRate=-300))
fs.add(s(21, gs=135, onGround=False, agl=20))
fly(fs, 22, 80, alt=1500, gs=140)                                   # climbs away above 200 ft
fs.add(s(80, gs=130, touchdowns=[{"n": 1, "landingRate": -150}], landingRate=-150))
d = fs.data()
check("joined t&g: off still unknown", d["times"]["off"] is None, d["times"])
check("joined t&g: on = the later landing", d["times"]["on"] == T0 + 80000 and d["landing"]["fpm"] == -150,
      (d["times"], d["landing"]))

# --- 3. joined, landed and shut down, then a genuine new flight takes off
fs = FlightSummary(); fs.note_plan(PLAN)
fly(fs, 0, 10, alt=1500, gs=140)
fs.add(s(10, gs=130, touchdowns=[{"n": 1, "landingRate": -200}], landingRate=-200))
for i in range(11, 100): fs.add(s(i, gs=0))
fs.add(s(100, gs=0, engines=[False, False]))
for i in range(101, 1000): fs.add(s(i, gs=0, engines=[False, False]))   # turnaround
fs.note_plan({"origin": "LFBO", "destination": "ELLX", "flightNumber": "EJU44J"})
fs.add(s(1000, gs=5)); fs.add(s(1001, gs=150))
fly(fs, 1002, 1010, gs=170)
d = fs.data()
check("new flight after joined one: out/off set", d["times"]["out"] == T0 + 1000000
      and d["times"]["off"] == T0 + 1002000 and d["times"]["on"] is None, d["times"])

# --- 4. ground spawn with a loading "contact" is still ignored
fs = FlightSummary(); fs.note_plan(PLAN)
fs.add(s(0, gs=0, touchdowns=[{"n": 1, "landingRate": -900}], landingRate=-900))
fs.add(s(1, gs=0))
d = fs.data()
check("ground spawn contact ignored", d["times"]["on"] is None and d["landing"]["fpm"] is None, d)

# --- 5. slow airborne first sample (settling after an in-air spawn/slew) is not "joined"
fs = FlightSummary(); fs.note_plan(PLAN)
fs.add(s(0, onGround=False, gs=0, agl=3))
fs.add(s(1, gs=0, touchdowns=[{"n": 1, "landingRate": -50}], landingRate=-50))
d = fs.data()
check("slow first airborne sample: contact ignored", d["times"]["on"] is None, d["times"])

# --- 6. normal flight unchanged: bounce still counted, off from the real take-off
fs = FlightSummary(); fs.note_plan(PLAN)
fs.add(s(0, gs=5)); fs.add(s(1, gs=150))
fly(fs, 2, 50, gs=200)
fs.add(s(50, gs=130, touchdowns=[{"n": 1, "landingRate": -404}], landingRate=-404))
fs.add(s(51, gs=128, onGround=False, agl=8))
fs.add(s(52, gs=125, touchdowns=[{"n": 2, "bounce": True, "landingRate": -243}], landingRate=-243))
d = fs.data()
check("normal: off at take-off, not at the bounce", d["times"]["off"] == T0 + 2000 and d["times"]["out"] == T0
      and d["landing"]["bounces"] == 1, (d["times"], d["landing"]))

# --- recording: start mid-flight
if len(sys.argv) > 2:
    hh, mm, ss = map(int, sys.argv[2].split(":"))
    z0 = hh * 3600 + mm * 60 + ss
    fs = FlightSummary()
    for line in open(sys.argv[1], encoding="utf-8"):
        o = json.loads(line)
        if o.get("type") == "plan":
            fs.note_plan(o)
        elif not o.get("type") and o.get("zulu", 0) >= z0:
            fs.add(o)
    d = fs.data()
    z = lambda ms: None if ms is None else __import__("time").strftime("%H:%M:%SZ", __import__("time").gmtime(ms / 1000))
    print("recording from", sys.argv[2], {k: z(v) for k, v in d["times"].items()}, d["landing"], d["runways"])
    check("recording: no take-off invented", d["times"]["off"] is None and d["times"]["out"] is None, d["times"])

print("ALL OK" if not fails else f"{len(fails)} FAILED: {fails}")
sys.exit(1 if fails else 0)
