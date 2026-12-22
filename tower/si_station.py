"""Station names for the HUD's COM1/COM2, from SayIntentions' local flight.json (read-only).

Only these fields are ever used: flight_details.atc.com1/com2 {frequency, station, position} and
flight_details.atc.controller {frequency, station}. Nothing else from the file (it also holds the
user's account details) is read out, logged or sent.
A name is given only when SayIntentions' frequency matches the sim's active COM frequency.
"""
import json
import os
import time

PATH = os.path.join(os.environ.get("LOCALAPPDATA", ""), "SayIntentionsAI", "flight.json")
MAX_AGE_S = 600          # an old file (SayIntentions not running) gives no names


def _f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _demangle(s):
    """SayIntentions writes some accents double-encoded ("MÃ©rignac"): undo that, leave good text alone."""
    if not any(ch in s for ch in "ÃÂÅ"):
        return s
    for enc in ("cp1252", "latin-1"):
        try:
            return s.encode(enc).decode("utf-8")
        except UnicodeError:
            continue
    return s


class SiStations:
    def __init__(self, path=PATH):
        self.path = path
        self._mtime = None
        self._atc = None
        self._checked = 0.0

    def _load(self):
        now = time.time()
        if now - self._checked < 2.0:
            return self._atc
        self._checked = now
        try:
            mt = os.path.getmtime(self.path)
        except OSError:
            self._atc = None
            return None
        if now - mt > MAX_AGE_S:
            self._atc = None
            return None
        if mt != self._mtime:
            try:
                with open(self.path, encoding="utf-8-sig") as f:
                    atc = (json.load(f).get("flight_details") or {}).get("atc") or {}
                pick = {}
                for k in ("com1", "com2", "controller"):
                    v = atc.get(k) or {}
                    pick[k] = {"frequency": _f(v.get("frequency")), "station": v.get("station"),
                               "position": v.get("position")}
                self._atc, self._mtime = pick, mt
            except Exception:
                pass                     # half-written file: keep the last good one
        return self._atc

    def names(self, sim_freqs):
        """sim_freqs {"com1": "121.675", ...} -> {"com1Station": "Roma Departure", ...} (only matches)."""
        atc = self._load()
        if not atc:
            return {}
        ctl = atc.get("controller") or {}
        out = {}
        for k, sim_f in sim_freqs.items():
            f = _f(sim_f)
            if f is None:
                continue
            name = None
            if ctl.get("frequency") is not None and abs(ctl["frequency"] - f) < 0.006 and ctl.get("station"):
                name = str(ctl["station"]).strip()
            else:
                for c in (atc.get("com1") or {}, atc.get("com2") or {}):
                    if c.get("frequency") is not None and abs(c["frequency"] - f) < 0.006 and c.get("station"):
                        pos = (c.get("position") or "").strip().title()
                        name = f"{c['station']} {pos}".strip()
                        break
            if not name and abs(f - 121.5) < 0.006:
                name = "Guard"
            if name:
                out[f"{k}Station"] = _demangle(name)[:40]
        return out


if __name__ == "__main__":
    import sys
    print(SiStations().names(dict(zip(("com1", "com2"), sys.argv[1:] or ["130.9", "121.5"]))))
