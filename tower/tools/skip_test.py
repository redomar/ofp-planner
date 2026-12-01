"""Test: a skip after touchdown is not a bounce (no sim needed).

A contact after the landing is a bounce only if the wheels were at least BOUNCE_MIN_FT (2 ft) up
for at least BOUNCE_MIN_S (1 s) in between; anything less is written as "skips". Modelled on
BAW393 at EGLL 27R, 29 Nov 2026: -267 fpm, the wheels up a few inches for under 2 s, -19 fpm.

  skip       0.3 ft for 1.5 s (BAW393)         -> 1 touchdown, 1 skip
  quick hop  4 ft for 0.5 s                    -> 1 touchdown, 1 skip
  bounce     4 ft for 1.5 s                    -> 2 touchdowns (n=2 a bounce), no skip
Then the summary counts them the same way.
"""
import glob, json, os, sys, time
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
import recorder
from summary import FlightSummary

fails = []
def check(name, cond, got=None):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else f"   got {got}"))
    if not cond:
        fails.append(name)

TD1, LIFT = 1.55, 1.95                         # seconds after start: the landing, then the wheels lift


def run(up_s, up_ft):
    t0 = [None]
    td2 = LIFT + up_s

    def state_at(t):
        if t < TD1:
            return dict(onGround=False, vs=-267.0, gear=max(1.0, 40 - 25 * t), g=0.95)
        if t < LIFT:
            return dict(onGround=True, vs=-100.0, gear=0.0, g=1.4)
        if t < td2:
            return dict(onGround=False, vs=-19.0, gear=up_ft, g=1.05)
        return dict(onGround=True, vs=0.0, gear=0.0, g=1.0)

    class FakeSm:
        quit = 0
        def exit(self): pass

    class FakeVars:
        def __init__(self, sm): self.fresh = 0
        def fetch(self, keys):
            if t0[0] is None and any(k[0] == "SIM ON GROUND" for k in keys):
                t0[0] = time.monotonic()
            el = time.monotonic() - t0[0] if t0[0] is not None else 0.0
            s = state_at(el)
            val = {"TITLE": b"Skip Test", "ATC ID": b"TEST", "NUMBER OF ENGINES": 2.0,
                   "PLANE LATITUDE": 51.4775, "PLANE LONGITUDE": -0.4614, "GROUND VELOCITY": 135.0,
                   "SIM ON GROUND": float(s["onGround"]), "VERTICAL SPEED": s["vs"],
                   "PLANE ALT ABOVE GROUND MINUS CG": s["gear"], "G FORCE": s["g"],
                   "PLANE TOUCHDOWN NORMAL VELOCITY": 4.4}
            self.fresh = len(keys)
            return {k: val.get(k[0], 0.0) for k in keys}

    recorder.connect = lambda dll=None: FakeSm()
    recorder.Vars = FakeVars
    before = set(glob.glob(os.path.join(HERE, "recordings", "*.jsonl")))
    sys.argv = ["recorder.py", "--seconds", "6"]
    recorder.main()
    new = sorted(set(glob.glob(os.path.join(HERE, "recordings", "*.jsonl"))) - before)
    rows = [json.loads(l) for l in open(new[-1], encoding="utf-8")][1:]
    os.remove(new[-1])
    tds = [td for r in rows for td in r.get("touchdowns", [])]
    skips = sum(r.get("skips", 0) for r in rows)
    return tds, skips


tds, skips = run(1.5, 0.3)
check("BAW393 skip (0.3 ft, 1.5 s): the landing only, 1 skip",
      len(tds) == 1 and tds[0]["n"] == 1 and tds[0]["landingRate"] == -267 and skips == 1, (tds, skips))
tds, skips = run(0.5, 4.0)
check("quick hop (4 ft, 0.5 s): the landing only, 1 skip", len(tds) == 1 and skips == 1, (tds, skips))
tds, skips = run(1.5, 4.0)
check("bounce (4 ft, 1.5 s): n=2 is a bounce, no skip",
      len(tds) == 2 and tds[1]["n"] == 2 and tds[1]["bounce"] and skips == 0, (tds, skips))

# --- the summary: skips counted apart from bounces
T0 = 1_800_000_000_000
def s(i, **kw):
    r = {"t": T0 + i * 1000, "zulu": 79000 + i, "lat": 51.47 + i * 1e-4, "lon": -0.46, "alt": 80,
         "gs": 140, "vs": 0, "onGround": True, "engines": [True, True], "fobKg": 6000}
    r.update(kw); return r
fs = FlightSummary({"title": "Skip Test", "atcId": "TEST"})
for r in [s(0), s(1, onGround=False, vs=1500, agl=50), s(2, onGround=False, vs=-700, agl=30),
          s(3, touchdowns=[{"n": 1, "bounce": False, "landingRate": -267.0}], landingRate=-267.0),
          s(4, skips=1), s(5, gs=100)]:
    fs.add(r)
ld = fs.data()["landing"]
check("summary: -267, 0 bounces, 1 skip", ld["fpm"] == -267 and ld["bounces"] == 0 and ld["skips"] == 1, ld)

print("\nALL OK" if not fails else f"\nFAILED: {fails}")
sys.exit(1 if fails else 0)
