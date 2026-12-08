"""PMDG 777: the FMC route as an OFP Tower "plan" (same shape as the Fenix one), read-only.

The 777 shares its CDU screens but no waypoint positions. This module:
  1. reads the RTE LEGS pages the pilot looks at (page 1 shows the active waypoint),
     remembers the other pages, and merges them into one sequence;
  2. completes the arrival from the selected STAR / approach in the 777's own navdata
     (VGHS ARRIVALS page "<SEL>"/"<ACT>"), so the path reaches the runway even when the
     pilot never scrolls to the last LEGS page;
  3. looks every ident up in the 777's navdata (Navigraph DFD SQLite, opened read-only),
     picking the candidate nearest the previous fix;
  4. keeps passed waypoints (flagged) in front, like the Fenix plan.
Nothing is ever sent to the aircraft.
"""
import math
import os
import re
import sqlite3
import time

NAVDB = os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Packages\Microsoft.Limitless_8wekyb3d8bbwe"
                     r"\LocalState\WASM\MSFS2024\pmdg-aircraft-77w\work\NavigationData\db.s3db")
EARTH_NM = 3440.065
CODES = re.compile(r"[a-z]")
LEGS_TITLE = re.compile(r"^(?:ACT |MOD )?RTE (\d) LEGS (\d+)/(\d+)$")
IDENT = re.compile(r"^[A-Z0-9]{2,7}$")
APPROACH_PREFIX = {"ILS": "I", "LOC": "L", "RNV": "R", "RNP": "R", "VDM": "D", "VOR": "V", "NDB": "N",
                   "GLS": "J", "GPS": "P"}


def _plain(row):
    return CODES.sub("", row or "")


def _nm(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * EARTH_NM * math.asin(min(1.0, math.sqrt(h)))


class NavDB:
    """Ident -> candidate positions from the 777's own navdata (read-only, immutable)."""

    def __init__(self, path=NAVDB):
        self.path = path
        uri = "file:" + path.replace("\\", "/") + "?mode=ro&immutable=1"
        self.c = sqlite3.connect(uri, uri=True, check_same_thread=False)
        self._cache = {}

    def candidates(self, ident, airport=None):
        key = (ident, airport)
        if key in self._cache:
            return self._cache[key]
        out = []
        q = self.c.execute
        if re.fullmatch(r"RW\d{2}[LCR]?", ident) and airport:
            out += q("select runway_latitude, runway_longitude from tbl_runways where airport_identifier=? and runway_identifier=?",
                     (airport, ident)).fetchall()
        if re.fullmatch(r"[A-Z]{4}", ident):
            out += q("select airport_ref_latitude, airport_ref_longitude from tbl_airports where airport_identifier=?",
                     (ident,)).fetchall()
        out += q("select waypoint_latitude, waypoint_longitude from tbl_enroute_waypoints where waypoint_identifier=?",
                 (ident,)).fetchall()
        out += q("select waypoint_latitude, waypoint_longitude from tbl_terminal_waypoints where waypoint_identifier=?",
                 (ident,)).fetchall()
        out += q("select vor_latitude, vor_longitude from tbl_vhfnavaids where vor_identifier=? and vor_latitude is not null",
                 (ident,)).fetchall()
        out += q("select ndb_latitude, ndb_longitude from tbl_enroute_ndbnavaids where ndb_identifier=?", (ident,)).fetchall()
        out += q("select ndb_latitude, ndb_longitude from tbl_terminal_ndbnavaids where ndb_identifier=?", (ident,)).fetchall()
        out = [(float(a), float(b)) for a, b in out if a is not None and b is not None]
        self._cache[key] = out
        return out

    def nearest(self, ident, near, airport=None):
        cands = self.candidates(ident, airport)
        if not cands:
            return None
        if near is None:
            return cands[0] if len(cands) == 1 else None      # ambiguous with nothing to compare
        best = min(cands, key=lambda p: _nm(p, near))
        return best if _nm(best, near) < 1500 else None

    def procedure(self, table, airport, proc):
        """{transition: [(ident, lat, lon, route_type), ...]} in sequence order."""
        rows = self.c.execute(
            f"select route_type, transition_identifier, waypoint_identifier, waypoint_latitude, waypoint_longitude "
            f"from {table} where airport_identifier=? and procedure_identifier=? order by route_type, transition_identifier, seqno",
            (airport, proc)).fetchall()
        groups = {}
        for rt, tr, ident, la, lo in rows:
            if not ident or la is None:
                continue
            g = groups.setdefault((rt, tr or ""), [])
            if g and g[-1][0] == ident:
                continue                                      # repeated fix (hold / course reversal)
            g.append((ident, float(la), float(lo), rt))
        return groups

    def procedures_with(self, table, airport, ident):
        return [r[0] for r in self.c.execute(
            f"select distinct procedure_identifier from {table} where airport_identifier=? and waypoint_identifier=?",
            (airport, ident)).fetchall()]


def _size_at_end(raw):
    """Font size (s/l) in force at the last digit of a coded CDU row."""
    size = None
    for ch in raw or "":
        if ch in "sl":
            size = ch
    return size


def parse_legs_page(rows):
    """CDU rows of a RTE LEGS page -> (route no, page, pages, [{id, crs, distNm, alt}])."""
    m = LEGS_TITLE.match(re.sub(r"\s+", " ", _plain(rows[0]).strip())) if rows else None
    if not m:
        return None
    legs = []
    for i in range(2, 12, 2):                                 # rows 2,4,6,8,10: the fixes
        if i >= len(rows):
            break
        line = _plain(rows[i])
        ident = line[:12].strip().split(" ")[0] if line.strip() else ""
        if not IDENT.match(ident) or ident.startswith("-"):
            if "THEN" in line or "DISCONTINUITY" in line or "VECTORS" in line:
                legs.append({"id": None, "gap": True})
            continue
        above = _plain(rows[i - 1]) if i - 1 >= 0 else ""
        leg = {"id": ident}
        cm = re.search(r"(\d{3})°", above)
        if cm:
            leg["fmsCourse"] = int(cm.group(1))
        dm = re.search(r"(\d+(?:\.\d)?)NM", above)
        if dm:
            leg["fmsDistNm"] = float(dm.group(1))
        am = re.search(r"/\s*(FL\d{3}|\d{3,5})([AB]?)\s*$", line)
        if am and _size_at_end(rows[i]) == "l":            # large = a constraint, small = a prediction
            val, ab = am.groups()
            ft = int(val[2:]) * 100 if val.startswith("FL") else int(val)
            leg["altConstraint"] = {"alt": ft, "type": {"A": "atOrAbove", "B": "atOrBelow"}.get(ab, "at"),
                                    "text": val + ab}
        legs.append(leg)
    return int(m.group(1)), int(m.group(2)), int(m.group(3)), legs


class RouteBuilder:
    def __init__(self, navdb=None):
        self.db = navdb or NavDB()
        self.origin = self.dest = self.dep_rwy = self.arr_rwy = None
        self.star = self.approach = self.app_trans = None
        self.pages = {}          # page -> (t, pages, [legs])
        self.master = []         # the whole route in order, with positions (passed part in front)
        self.active_id = None
        self.pos = None
        self.history_from_origin = None
        self._resolved = {}      # ident -> (lat, lon) chosen for this route
        self.flight_no = None
        self.cruise = None

    # --- inputs ---------------------------------------------------------------------------
    def note_position(self, lat, lon):
        if lat is not None and lon is not None and not (abs(lat) < 0.01 and abs(lon) < 0.01):
            self.pos = (lat, lon)

    def note_page(self, rows, t=None):
        t = t if t is not None else time.time()
        if not rows:
            return
        title = re.sub(r"\s+", " ", _plain(rows[0]).strip())
        if re.match(r"^(?:ACT |MOD )?RTE \d \d+/\d+$", title) and len(rows) > 3 and "ORIGIN" in _plain(rows[1]):
            parts = _plain(rows[2]).split()
            if len(parts) == 2 and all(re.fullmatch(r"[A-Z]{4}", p) for p in parts):
                self._set_route(parts[0], parts[1])
            rw = _plain(rows[4]).split()
            if rw and re.fullmatch(r"RW\d{2}[LCR]?", rw[0]):
                self.dep_rwy = rw[0][2:]
            return
        m = re.match(r"^([A-Z]{4})([A-Z]{4}) PROGRESS", title)
        if m:
            self._set_route(m.group(1), m.group(2))
            return
        m = re.match(r"^([A-Z]{4}) ARRIVALS", title)
        if m and m.group(1) == self.dest:
            self._note_arrivals(rows)
            return
        p = parse_legs_page(rows)
        if p and title.startswith("ACT "):     # the active route only, never a MOD (unexecuted) or inactive route
            _, page, pages, legs = p
            if not legs or not any(l.get("id") for l in legs):
                return
            if page == 1:
                first = next(l["id"] for l in legs if l.get("id"))
                fp = self.db.nearest(first, self.pos, self.dest if first.startswith("RW") else None)
                mids = [m["id"] for m in self.master]
                act_i = mids.index(self.active_id) if self.active_id in mids else 0
                flown = set(mids[:act_i])
                page_ids = [l["id"] for l in legs if l.get("id")]
                # starts at / lists fixes already flown past: an old or reloaded route, not the TO fix
                stale = page_ids[0] in flown or sum(1 for i in page_ids if i in flown) >= 2
                if self.master and (stale or (self.pos and fp and _nm(self.pos, fp) > 400)):
                    self._rebuilding = True
                    return             # a route being rebuilt / reloaded from the origin, not flown
                self._rebuilding = False
                if first != self.active_id and first not in [m["id"] for m in self.master]:
                    self.pages = {}    # direct-to / new route: the other pages are stale
                # other pages from a different page count belong to an older version of the route
                self.pages = {k: v for k, v in self.pages.items() if v[1] == pages}
            elif getattr(self, "_rebuilding", False) or (1 in self.pages and self.pages[1][1] != pages):
                return                 # a page of a route being rebuilt / another page count
            self.pages[page] = (t, pages, legs)
            self._update_master()

    def _set_route(self, origin, dest):
        if (origin, dest) != (self.origin, self.dest):
            self.origin, self.dest = origin, dest
            self.pages, self.master, self.active_id = {}, [], None
            self.star = self.approach = self.app_trans = self.arr_rwy = None
            self._resolved = {}
            self.history_from_origin = None

    def _note_arrivals(self, rows):
        for r in rows[2:12]:
            line = _plain(r)
            for tag in ("<SEL>", "<ACT>"):
                if tag not in line:
                    continue
                left, right = line.split(tag, 1)
                gap_l = len(left) - len(left.rstrip()) if left.strip() else 99
                gap_r = len(right) - len(right.lstrip()) if right.strip() else 99
                if gap_r < gap_l:                         # "<SEL> ILS14": the tag sits by the right column
                    name = right.split()[0]
                    if re.match(r"^(ILS|LOC|RNV|RNP|VDM|VOR|NDB|GLS|GPS)Z?\d", name):
                        self.approach = name
                    elif re.fullmatch(r"RW?\d{2}[LCR]?", name) or re.fullmatch(r"\d{2}[LCR]?", name):
                        self.arr_rwy = re.sub(r"^RW?", "", name)
                    elif self.approach and IDENT.match(name):
                        self.app_trans = name                # approach transition row
                elif left.strip():                       # "IKOG1E <SEL>": left column (STAR) chosen
                    self.star = left.split()[-1]

    def _update_master(self):
        """Splice what the LEGS pages show (from the TO fix on) into the one ordered route.
        Everything in front of the TO fix is flown (passed); the order never jumps about."""
        if 1 not in self.pages:
            return
        ids = [m["id"] for m in self.master]
        active_i = ids.index(self.active_id) if self.active_id in ids else len(ids)
        seq = self._resolve(self._merged_ids(), self.master[active_i - 1] if 0 < active_i <= len(self.master) else None)
        if not seq:
            return
        first = seq[0]["id"]
        if first in ids and ids.index(first) >= max(0, active_i - 3):
            i = ids.index(first)
            last = seq[-1]["id"]
            tail = []
            if last in ids[i + 1:]:            # keep what earlier pages showed beyond this view
                j = ids.index(last, i + 1)
                tail = [m for m in self.master[j + 1:] if m["id"] not in {s["id"] for s in seq}]
            self.master = self.master[:i] + seq + tail
        else:
            keep = [m for m in self.master[:active_i] if m["id"] not in {s["id"] for s in seq}]
            self.master = keep + seq
        self.active_id = first
        if self.history_from_origin is None and self.origin:
            ap = self.db.candidates(self.origin)
            self.history_from_origin = bool(ap and _nm(ap[0], (self.master[0]["lat"], self.master[0]["lon"])) < 120)

    # --- output ---------------------------------------------------------------------------
    def _merged_ids(self):
        if 1 not in self.pages:
            return []
        t1, n1, legs1 = self.pages[1]
        out = [dict(l) for l in legs1 if l.get("id")]
        for p in range(2, n1 + 1):
            if p not in self.pages:
                continue
            t, n, legs = self.pages[p]
            legs = [dict(l) for l in legs if l.get("id")]
            if not legs:
                continue
            ids = [l["id"] for l in out]
            first = legs[0]["id"]
            if first in ids:
                out = out[:ids.index(first)] + legs
            elif t >= t1 - 3600:
                out += legs
        # drop repeats (stale pages overlapping)
        seen, res = set(), []
        for l in out:
            if l["id"] in seen:
                continue
            seen.add(l["id"]); res.append(l)
        return res

    def _complete_arrival(self, seq):
        """Append the rest of the STAR / approach after the last known fix, down to the runway."""
        if not self.dest or not seq:
            return seq
        ids = [l["id"] for l in seq]
        if any(re.fullmatch(r"RW\d{2}[LCR]?", i) for i in ids):
            return seq
        proc_app = None
        if self.approach:
            m = re.match(r"^([A-Z]{3})(Z?)(\d{2}[LCR]?)$", self.approach)
            if m and m.group(1) in APPROACH_PREFIX:
                proc_app = APPROACH_PREFIX[m.group(1)] + m.group(3) + ("-Z" if m.group(2) else "")
                self.arr_rwy = self.arr_rwy or m.group(3)
        for _ in range(3):
            tail = seq[-1]["id"]
            added = False
            for table, pref in (("tbl_iaps", proc_app), ("tbl_stars", self.star)):
                if not pref:
                    continue                      # only the procedures the pilot selected, never a guess
                if pref not in self.db.procedures_with(table, self.dest, tail):
                    continue
                proc = pref
                groups = self.db.procedure(table, self.dest, proc)
                rest = self._continue(groups, tail, table)
                rest = [r for r in rest if r[0] not in ids]
                if rest:
                    for ident, la, lo, _rt in rest:
                        if ident in ids:
                            continue
                        seq.append({"id": ident, "lat": la, "lon": lo, "fromNavdata": proc})
                        ids.append(ident)
                        if re.fullmatch(r"RW\d{2}[LCR]?", ident):
                            return seq
                    added = True
                    break
            if not added:
                break
        # The STAR ends at a fix that isn't on the approach (vectors / an intercept): join the
        # selected approach's final segment (IF/FAF -> runway), as the FMC's LEGS page does.
        if proc_app and not any(re.fullmatch(r"RW\d{2}[LCR]?", l["id"]) for l in seq):
            final = next((v for k, v in self.db.procedure("tbl_iaps", self.dest, proc_app).items() if k[0] == "I"), [])
            if final and _nm((seq[-1]["lat"], seq[-1]["lon"]), (final[0][1], final[0][2])) > 80:
                final = []         # the known route stops far out: don't draw a long straight join
            cut = []
            for g in final:
                cut.append(g)
                if re.fullmatch(r"RW\d{2}[LCR]?", g[0]):
                    break
            for ident, la, lo, _rt in cut:
                if ident not in ids:
                    seq.append({"id": ident, "lat": la, "lon": lo, "fromNavdata": proc_app})
                    ids.append(ident)
        return seq

    def _continue(self, groups, tail, table):
        """Fixes after `tail` in its group, then the following common / final segments."""
        keys = list(groups)
        for k in keys:
            ids = [g[0] for g in groups[k]]
            if tail not in ids:
                continue
            out = groups[k][ids.index(tail) + 1:]
            rt = k[0]
            if table == "tbl_iaps":
                if rt != "I":
                    out += next((groups[x] for x in keys if x[0] == "I"), [])
            else:
                # STAR: enroute transition (1/4/7) -> common (2/5/8) -> runway transition (3/6/9)
                order = {"1": 0, "4": 0, "7": 0, "2": 1, "5": 1, "8": 1, "3": 2, "6": 2, "9": 2, "F": 0, "M": 1, "S": 2}
                stage = order.get(str(rt), 1)
                for x in keys:
                    st = order.get(str(x[0]), 1)
                    if st <= stage:
                        continue
                    if st == 2 and self.arr_rwy and x[1] and not x[1].endswith(self.arr_rwy) and x[1] != "ALL":
                        continue
                    out += groups[x]
                    stage = st
                    if st == 2:
                        break
            # stop after the runway (drop the missed approach)
            cut = []
            for g in out:
                cut.append(g)
                if re.fullmatch(r"RW\d{2}[LCR]?", g[0]):
                    break
            return cut
        return []

    def _resolve(self, seq, before=None):
        """Idents -> legs with positions, each candidate chosen nearest the fix before it."""
        near = (before["lat"], before["lon"]) if before else self.pos
        out = []
        for l in seq:
            ap = self.dest if l["id"].startswith("RW") else None
            p = self.db.nearest(l["id"], near, ap)
            if p is None and l["id"] in self._resolved:
                p = self._resolved[l["id"]]
            if p is None:
                continue                                       # unknown ident: skip, keep the path
            self._resolved[l["id"]] = p
            l = dict(l, lat=round(p[0], 6), lon=round(p[1], 6))
            out.append(l)
            near = p
        return out

    def _state_key(self):
        return (self.origin, self.dest, self.dep_rwy, self.arr_rwy, self.star, self.approach,
                tuple(m["id"] for m in self.master), self.active_id, self.flight_no, self.cruise)

    def plan(self):
        key = self._state_key()
        if key == getattr(self, "_plan_key", None):
            return self._plan_val
        self._plan_val = self._build_plan()
        self._plan_key = key
        return self._plan_val

    def _build_plan(self):
        if not (self.origin or self.dest) or not self.master:
            return None
        ids = [m["id"] for m in self.master]
        n_passed = ids.index(self.active_id) if self.active_id in ids else 0
        passed = [dict(m, passed=True) for m in self.master[:n_passed]]
        fwd = self._complete_arrival([dict(m) for m in self.master[n_passed:]])
        if len(fwd) < 1:
            return None
        legs = passed + fwd
        from fenix_fms import add_geometry
        add_geometry(legs)
        if self.arr_rwy is None:
            rw = next((l["id"] for l in reversed(fwd) if re.fullmatch(r"RW\d{2}[LCR]?", l["id"])), None)
            self.arr_rwy = rw[2:] if rw else None
        return {
            "type": "plan", "source": "pmdg777-fmc",
            "origin": self.origin, "destination": self.dest,
            "originRunway": self.dep_rwy, "destinationRunway": self.arr_rwy,
            "alternate": None, "flightNumber": self.flight_no, "cruiseLevel": self.cruise,
            "phase": None, "runways": [], "vSpeeds": None,
            "star": self.star, "approach": self.approach,
            "active": {"from": n_passed - 1, "to": n_passed} if n_passed >= 1 and len(fwd) >= 1 else None,
            "historyComplete": bool(self.history_from_origin),
            "legs": legs,
        }


def start_route_thread(reader, builder, link, plan_q=None, every=1.0, data_fn=None):
    """Feed both CDUs' pages to the builder and publish the plan when it changes."""
    import threading
    import sys

    def loop():
        warned = False
        last_rows = {}
        while True:
            try:
                for u in reader.cdus:
                    scr = reader.cdu(u)
                    if scr and scr[0] and scr[1] != last_rows.get(u):
                        last_rows[u] = scr[1]
                        builder.note_page(scr[1])
                d = data_fn() if data_fn else None
                if d:
                    builder.flight_no = d.get("FMC_flightNumber") or builder.flight_no
                    builder.cruise = d.get("FMC_CruiseAlt") or builder.cruise
                plan = builder.plan()
                if plan and link is not None and link.set_plan(plan):
                    if plan_q is not None:
                        try:
                            plan_q.put_nowait({**plan, "t": int(time.time() * 1000)})
                        except Exception:
                            pass
                warned = False
            except Exception as e:
                if not warned:
                    print(f"OFP Tower: 777 route not built ({type(e).__name__}: {e})", file=sys.stderr)
                    warned = True
            time.sleep(every)

    threading.Thread(target=loop, daemon=True).start()
