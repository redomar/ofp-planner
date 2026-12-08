"""Tell the sim's loading / menu state apart from a real aircraft in the world.

While MSFS loads (or sits in the menu) it reports a placeholder position on the equator:
0°N 0°E in MSFS 2020, and 0°N 90°E in MSFS 2024 (seen 2026-11-30: -0.0, 90.000323). The
aircraft can also look "airborne" there, then appear at the gate a second later. Nothing
that happens at a placeholder is part of a flight.

Spawning at the gate, the aircraft can also flicker off and back onto the ground while it
settles. A real landing or take-off happens well above walking pace, so ground transitions
below these speeds are not counted.
"""

PLACEHOLDER_TOL_DEG = 1e-3          # about 110 m: no real flight sits this exactly on these spots
PLACEHOLDER_LONS = (0.0, 90.0, 180.0)
MIN_TOUCHDOWN_GS_KT = 30            # slower contacts are the aircraft settling after a spawn/slew
MIN_TAKEOFF_GS_KT = 40              # an airliner cannot lift off slower than this


def placeholder(lat, lon):
    """True when the sim reports no real position (missing, or a loading-screen spot)."""
    if lat is None or lon is None:
        return True
    if abs(lat) >= PLACEHOLDER_TOL_DEG:
        return False
    a = abs(lon)
    return any(abs(a - x) < PLACEHOLDER_TOL_DEG for x in PLACEHOLDER_LONS)


def near(a, b, deg=0.05):
    """Two (lat, lon) positions within about 5 km: the aircraft is staying put."""
    return a is not None and b is not None and abs(a[0] - b[0]) < deg and abs(a[1] - b[1]) < deg


SIM_EXES = ("FlightSimulator2024.exe", "FlightSimulator.exe")


def sim_process_running():
    """True while an MSFS process exists (None if that can't be checked: treat as running)."""
    import subprocess
    try:
        out = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True,
                             timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
    except Exception:
        return None
    low = out.lower()
    return any(f'"{exe.lower()}"' in low for exe in SIM_EXES)


class StallWatch:
    """Decide what to do when the sim stops answering, one call per 1 s tick.

    A freeze, a loading screen or a trip to the menu can keep MSFS silent for well over 15 s.
    Tower waits through those; it stops only when the sim says it is quitting or its process
    has gone (closed or crashed). tick() returns (stop, message or None)."""

    def __init__(self, quiet_after=15, check_every=15, remind_every=300, process_check=sim_process_running):
        self.quiet_after, self.check_every, self.remind_every = quiet_after, check_every, remind_every
        self.process_check = process_check
        self.stale = 0

    def tick(self, fresh, quit_flag=False):
        if quit_flag:
            return True, "Sim closed: stopping."
        if fresh:
            n, self.stale = self.stale, 0
            return False, (f"Sim answering again after {n} s." if n >= self.quiet_after else None)
        self.stale += 1
        s = self.stale
        if s < self.quiet_after or (s - self.quiet_after) % self.check_every:
            return False, None
        if self.process_check() is False:
            return True, f"Sim not answering for {s} s and MSFS is no longer running: stopping."
        if s == self.quiet_after:
            return False, (f"Sim not answering for {s} s (loading, menu or a freeze?): "
                           "waiting. Tower stops only when MSFS closes.")
        if (s - self.quiet_after) % self.remind_every == 0:
            return False, f"Still waiting for the sim ({s // 60} min without an answer)."
        return False, None
