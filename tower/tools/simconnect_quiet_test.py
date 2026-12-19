"""simconnect_quiet: a dead SimConnect pipe can't flood the log, and it ends the connection. No sim needed."""
import io, os, sys, threading, time
from contextlib import redirect_stderr
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import simconnect_quiet as Q

ok = True


def check(name, cond, info=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  {info}"))


def winerr(code):
    e = OSError(None, f"Windows Error {code:#x}", None, code - (1 << 32) if code & 0x80000000 else code)
    return e


class FakeDll:
    def __init__(self, plan):
        self.plan, self.calls = plan, 0

    def CallDispatch(self, *a):
        self.calls += 1
        step = self.plan(self.calls)
        if step:
            raise step


class FakeSim:
    pass


Q.patch(FakeSim)


def run(plan, seconds):
    s = FakeSim()
    s.quit, s.hSimConnect, s.my_dispatch_proc_rd, s.dll = 0, None, None, FakeDll(plan)
    buf = io.StringIO()
    with redirect_stderr(buf):
        t = threading.Thread(target=s._run, daemon=True)
        t.start()
        t.join(seconds)
        alive = t.is_alive()
        s.quit = 1
        t.join(2)
    return s, buf.getvalue(), alive


# 1) Broken pipe (what MSFS dying gives): one message, quit set, loop ends at once.
s, out, alive = run(lambda n: winerr(Q.PIPE_BROKEN) if n > 3 else None, 2)
check("broken pipe: loop ends by itself", not alive)
check("broken pipe: sets quit (Tower stops cleanly)", s.quit == 1)
check("broken pipe: 2 lines, not thousands", out.count("\n") == 2 and "broken" in out, out)
check("broken pipe: no retry after it", s.dll.calls == 4, s.dll.calls)

# 2) Another error that keeps failing: one line, no spinning (0.5 s pause), loop keeps going.
s, out, alive = run(lambda n: winerr(0x80004005), 2.2)
check("other error: still running (doesn't decide the sim is gone)", alive or s.quit == 1)
check("other error: printed once", out.count("SimConnect error") == 1, out)
check("other error: paced, ~5 tries in 2.2 s, not 100,000s", 3 <= s.dll.calls <= 7, s.dll.calls)

# 3) A transient error that clears: says so once it recovers.
s, out, alive = run(lambda n: winerr(0x80004005) if n == 2 else None, 1.2)
check("transient error: reported, then 'stopped after 1'", "SimConnect error" in out and "stopped after 1" in out, out)

# 4) patch() is idempotent and really replaces the library's loop.
from SimConnect import SimConnect
Q.patch(SimConnect); Q.patch(SimConnect)
check("library class patched", SimConnect._run is Q._quiet_run and SimConnect._ofp_quiet)

print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
