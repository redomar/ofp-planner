"""StallWatch: Tower waits through sim freezes / loading and stops only when MSFS has gone. No sim needed."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from sim_ready import StallWatch, sim_process_running

ok = True


def check(name, cond, info=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  {info}"))


def run(watch, pattern):
    """pattern: list of fresh flags, one per second. Returns (second it stopped or None, messages)."""
    msgs = []
    for i, fresh in enumerate(pattern, 1):
        stop, msg = watch.tick(fresh)
        if msg:
            msgs.append((i, msg))
        if stop:
            return i, msgs
    return None, msgs


checks = []
alive = StallWatch(process_check=lambda: (checks.append(1), True)[1])
stop, msgs = run(alive, [True] * 5 + [False] * 600 + [True] * 3)
check("10 min freeze with MSFS running: never stops", stop is None, msgs)
check("says it is waiting at 15 s", msgs and msgs[0][0] == 20 and "waiting" in msgs[0][1], msgs[:1])
check("reminds every 5 min", any("Still waiting" in m for _, m in msgs), msgs)
check("says when the sim answers again", "answering again after 600 s" in msgs[-1][1], msgs[-1:])
check("process checked about every 15 s, not every second", 30 <= len(checks) <= 45, len(checks))

gone = StallWatch(process_check=lambda: False)
stop, msgs = run(gone, [True] * 5 + [False] * 100)
check("MSFS closed or crashed: stops at the first check (15 s)", stop == 20 and "no longer running" in msgs[-1][1], (stop, msgs))

unknown = StallWatch(process_check=lambda: None)
stop, _ = run(unknown, [False] * 200)
check("can't check the process: keeps waiting", stop is None)

short = StallWatch(process_check=lambda: False)
stop, msgs = run(short, [False] * 10 + [True] + [False] * 10 + [True])
check("short hiccups: no stop, no messages", stop is None and msgs == [], msgs)

q = StallWatch(process_check=lambda: True)
check("sim says quit: stops at once", q.tick(True, quit_flag=1)[0] is True)

r = sim_process_running()
check("process check runs on this PC (True/False)", r in (True, False), r)

print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
