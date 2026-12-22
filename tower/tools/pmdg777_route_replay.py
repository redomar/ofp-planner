"""Replay a 777 recording through pmdg777_route and print the plan at chosen times (no sim).
python tools/pmdg777_route_replay.py recording.jsonl [HH:MM ...] [--out plans.jsonl]"""
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pmdg777_route as R

args = sys.argv[1:]
out_path = None
if "--out" in args:
    i = args.index("--out"); out_path = args[i + 1]; del args[i:i + 2]
path, marks = args[0], args[1:]
b = R.RouteBuilder()
last_msg, changes, shown = None, 0, set()
outf = open(out_path, "w") if out_path else None


def utc(ms):
    return time.strftime("%H:%M", time.gmtime(ms / 1000))


def show(label, p):
    if not p:
        print(f"--- {label}: no plan"); return
    legs = p["legs"]; a = p["active"]
    print(f"--- {label}: {p['origin']}->{p['destination']} rwy {p['destinationRunway']} star {p['star']} app {p['approach']} "
          f"legs {len(legs)} passed {sum(1 for l in legs if l.get('passed'))} active {a}")
    print("   ", " ".join((l["id"] + ("*" if l.get("passed") else "") + ("+" if l.get("fromNavdata") else "")) for l in legs))


for line in open(path, encoding="utf-8"):
    o = json.loads(line)
    t = o.get("t")
    if o.get("type") == "mcdu" and o.get("rows"):
        b.note_page(o["rows"], t / 1000)
    elif "lat" in o and "type" not in o:
        b.note_position(o.get("lat"), o.get("lon"))
    else:
        continue
    p = b.plan()
    msg = json.dumps(p) if p else None
    if msg and msg != last_msg:
        changes += 1; last_msg = msg
        if outf:
            outf.write(json.dumps({**p, "t": t}) + "\n")
    hm = utc(t)
    for m in marks:
        if hm >= m and m not in shown:
            shown.add(m); show(m, p)
show("end", b.plan())
print("plan changes:", changes)
