"""pmdg777_route: LEGS pages + navdata -> plan. Needs the 777's navdata on this PC; no sim.
python tools/pmdg777_route_test.py [recording.jsonl]"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pmdg777_route as R

ok = True


def check(name, cond, info=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  {info}"))


def page(title, fixes, n="1/2"):
    rows = [f"  lwACT RTE 1 LEGS    s{n}"]
    for ident, crs, dist, alt in fixes:
        rows.append(f" sw{crs:03d}°    {dist:>3}NM")
        rows.append(f"lw{ident:<14}{alt}")
    while len(rows) < 12:
        rows.append("")
    rows += ["lw------------------------", "lw<RTE 2 LEGS    RTE DATA>"]
    rows[0] = f"  lw{title}    s{n}"
    return rows


p = R.parse_legs_page(page("ACT RTE 1 LEGS", [("OKVEN", 14, 6, "250w/ mFL90"), ("HS025", 41, 7, "s240/FL90"),
                                              ("RIDMO", 54, 7, "210/4500A")]))
check("LEGS page parsed", p and p[1:3] == (1, 2) and [l["id"] for l in p[3]] == ["OKVEN", "HS025", "RIDMO"], p)
check("course/dist from the small row", p[3][0].get("fmsCourse") == 14 and p[3][0].get("fmsDistNm") == 6, p[3][0])
check("large alt = constraint, small = prediction",
      p[3][2].get("altConstraint", {}).get("text") == "4500A" and "altConstraint" not in p[3][1], p[3])

b = R.RouteBuilder()
b.note_page(["  lwOEJNVGHS PROGRESS s1/4"])
b.note_position(23.70, 89.75)
b.note_page(["   lwVGHS ARRIVALS    s1/2", " swSTARS   lRTE 1sAPPROACHES", "lwADMI1E       <SEL> ILS14"])
b.note_page(page("ACT RTE 1 LEGS", [("OKVEN", 14, 6, ""), ("HS025", 41, 7, ""), ("IDRUM", 41, 7, ""),
                                    ("RIDMO", 54, 7, "210/4500A"), ("HORIN", 54, 6, "190/3500A")]))
pl = b.plan()
ids = [l["id"] for l in pl["legs"]]
check("route from LEGS + ILS14 final from navdata", ids == ["OKVEN", "HS025", "IDRUM", "RIDMO", "HORIN", "CI14", "DA", "RW14"], ids)
check("positions from navdata", abs(pl["legs"][0]["lat"] - 23.7566) < 0.01 and abs(pl["legs"][-1]["lon"] - 90.3885) < 0.01)
check("plan shape", pl["type"] == "plan" and pl["destination"] == "VGHS" and pl["destinationRunway"] == "14")

# sequencing: OKVEN passed
b.note_position(23.80, 89.88)
b.note_page(page("ACT RTE 1 LEGS", [("HS025", 41, 3, ""), ("IDRUM", 41, 7, ""), ("RIDMO", 54, 7, "210/4500A"),
                                    ("HORIN", 54, 6, "190/3500A"), ("CI14", 200, 9, "")]))
pl = b.plan()
check("passed fix kept in front, flagged", pl["legs"][0]["id"] == "OKVEN" and pl["legs"][0].get("passed")
      and pl["active"] == {"from": 0, "to": 1}, pl["active"])

# a page listing fixes already flown (route reload from the origin) is ignored
b.note_page(page("ACT RTE 1 LEGS", [("OKVEN", 14, 6, ""), ("HS025", 41, 7, ""), ("IDRUM", 41, 7, "")], "1/9"))
check("stale page ignored", b.plan()["legs"][1]["id"] == "HS025" and b.active_id == "HS025", b.active_id)

# MOD pages never change the route
b.note_page(page("MOD RTE 1 LEGS", [("DAC", 0, 30, "")]))
check("MOD page ignored", b.active_id == "HS025")

if len(sys.argv) > 1:
    b = R.RouteBuilder()
    for line in open(sys.argv[1], encoding="utf-8"):
        o = json.loads(line)
        if o.get("type") == "mcdu" and o.get("rows"):
            b.note_page(o["rows"], o["t"] / 1000)
        elif "lat" in o and "type" not in o:
            b.note_position(o["lat"], o["lon"])
    ids = [l["id"] for l in b.plan()["legs"]]
    check("recording: no repeated fixes", len(ids) == len(set(ids)), ids)
    check("recording: ends at the runway", ids[-1].startswith("RW"), ids[-5:])

print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
