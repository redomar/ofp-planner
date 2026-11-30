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
