"""Radios and transponder for the board's HUD (read-only SimVars / L:vars, never written).

Adds to each sample:
  "radio": {"com1": {"freq": "133.875", "txSel": bool, "rxSel": bool}, "com2": {...}}
  "xpdr":  {"mode": "TA/RA"|"TA"|"ALT"|"ON"|"STBY", "code": "1000", "ident": bool}
TRANSPONDER STATE: 0 off, 1 standby, 2 test, 3 on (mode A), 4 alt (mode C).
Fenix A320: the TCAS knob L:S_XPDR_MODE is 0 STBY, 1 TA, 2 TA/RA (seen 16 Dec: 0 -> 2 before take-off).
"""

COM_KEYS = [
    ("COM ACTIVE FREQUENCY:1", "MHz"), ("COM ACTIVE FREQUENCY:2", "MHz"),
    ("COM TRANSMIT:1", "bool"), ("COM TRANSMIT:2", "bool"),
    ("COM RECEIVE:1", "bool"), ("COM RECEIVE:2", "bool"),
    ("TRANSPONDER STATE:1", "number"), ("TRANSPONDER CODE:1", "number"),
    ("TRANSPONDER IDENT:1", "bool"),
]
TCAS_LVARS = {"Fenix": ("L:S_XPDR_MODE", "number")}


def keys_for(profile_name):
    k = list(COM_KEYS)
    if profile_name in TCAS_LVARS:
        k.append(TCAS_LVARS[profile_name])
    return k


def _freq(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not 108.0 <= f <= 137.0:
        return None
    return f"{f:.3f}"


def _bool(v):
    return None if v is None else bool(round(float(v)))


def fields(d, profile_name):
    """Return {"radio": ..., "xpdr": ...} from a fetch result; never raises."""
    out = {}
    try:
        com = {}
        for n in (1, 2):
            f = _freq(d.get((f"COM ACTIVE FREQUENCY:{n}", "MHz")))
            if f:
                com[f"com{n}"] = {"freq": f, "txSel": _bool(d.get((f"COM TRANSMIT:{n}", "bool"))),
                                  "rxSel": _bool(d.get((f"COM RECEIVE:{n}", "bool")))}
        if com:
            out["radio"] = com
    except Exception:
        pass
    try:
        st = d.get(("TRANSPONDER STATE:1", "number"))
        code = d.get(("TRANSPONDER CODE:1", "number"))
        mode = None
        if st is not None:
            st = int(round(float(st)))
            mode = "STBY" if st <= 2 else "ON" if st == 3 else "ALT"
            tk = TCAS_LVARS.get(profile_name)
            if mode == "ALT" and tk and d.get(tk) is not None:
                tc = int(round(float(d[tk])))
                mode = "TA/RA" if tc == 2 else "TA" if tc == 1 else "ALT"
        x = {}
        if mode:
            x["mode"] = mode
        if code is not None:
            x["code"] = f"{int(round(float(code))):04d}"
        ident = _bool(d.get(("TRANSPONDER IDENT:1", "bool")))
        if ident is not None and x:
            x["ident"] = ident
        if x:
            out["xpdr"] = x
    except Exception:
        pass
    return out
