"""Replay part of a recording into a board through a second OFP Tower link (own port).
python tools/replay_link.py recording.jsonl plans.jsonl HH:MM:SS seconds [port]
Publishes the plan in effect at the start time, then the samples (and CDU pages) from there at 1 Hz,
looping. Nothing touches the sim or the live Tower (port 47800)."""
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import link_server

rec_path, plans_path, start, secs = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
port = int(sys.argv[5]) if len(sys.argv) > 5 else 47801
hh, mm, ss = map(int, start.split(":"))
z0 = hh * 3600 + mm * 60 + ss

samples, pages = [], []
for line in open(rec_path, encoding="utf-8"):
    o = json.loads(line)
    if o.get("type") == "mcdu":
        pages.append(o)
    elif "zulu" in o and "type" not in o and z0 <= o["zulu"] < z0 + secs:
        samples.append(o)
t0 = samples[0]["t"]
plan = None
for line in open(plans_path, encoding="utf-8"):
    p = json.loads(line)
    if p["t"] <= t0:
        plan = p
plan.pop("t", None)
link_server.SETTINGS_FILE = os.path.join(os.path.dirname(rec_path), "__none__.json")
srv = link_server.LinkServer(port=port, hello={"aircraft": "PMDG 777-300ER", "replay": True})
srv._settings_file = link_server.SETTINGS_FILE
srv._settings_msg = None
srv.start()
srv.set_plan(plan)
for pg in pages:
    if pg["t"] <= t0:
        srv.publish_mcdu(pg) if False else None
last_pg = {}
for pg in pages:
    if pg["t"] <= t0:
        last_pg[pg["unit"]] = pg
for pg in last_pg.values():
    srv.publish_mcdu(pg)
print(f"replay link on {port}: plan {plan['origin']}->{plan['destination']} {len(plan['legs'])} legs, "
      f"{len(samples)} samples from {start}", flush=True)
while True:
    for s in samples:
        s = dict(s, t=int(time.time() * 1000))
        srv.publish(s)
        time.sleep(1.0)
