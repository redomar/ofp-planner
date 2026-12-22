"""Replace the SimConnect library's dispatch loop with one that can't flood the log.

The library (Python-SimConnect) runs SimConnect.CallDispatch every 2 ms in a background thread and, on an
OSError, prints "OS error: ..." and retries at once, with no sleep. When MSFS dies the pipe breaks
(0xC000014B, STATUS_PIPE_BROKEN) and every retry fails: 11 Dec 2026 wrote ~315,000 identical lines in
~25 s before Tower noticed MSFS had gone.

The replacement loop:
  - prints the first error, then at most one summary a minute ("... repeated N times");
  - waits 0.5 s after an error instead of spinning;
  - on a broken pipe (the sim's end is gone for good) sets sm.quit = 1, the same flag the sim's own
    QUIT message sets, so Tower stops cleanly at once ("Sim closed: stopping.").
Nothing else about the connection changes. patch() is idempotent.
"""
import sys
import time

PIPE_BROKEN = 0xC000014B          # NTSTATUS; ctypes reports it as winerror -1073741493
SUMMARY_EVERY_S = 60.0
ERROR_PAUSE_S = 0.5


def _code(err):
    w = getattr(err, "winerror", None)
    return (w & 0xFFFFFFFF) if isinstance(w, int) else None


def _quiet_run(self):
    count, first_at, last_msg = 0, 0.0, None
    while self.quit == 0:
        try:
            self.dll.CallDispatch(self.hSimConnect, self.my_dispatch_proc_rd, None)
            if count:
                print(f"OFP Tower: SimConnect errors stopped after {count} ({last_msg})", file=sys.stderr)
                count = 0
            time.sleep(.002)
        except OSError as err:
            now = time.monotonic()
            msg = f"{type(err).__name__}: {err}"
            if count == 0:
                print(f"OFP Tower: SimConnect error ({msg})", file=sys.stderr)
                first_at = now
            count += 1
            last_msg = msg
            if _code(err) == PIPE_BROKEN:
                print("OFP Tower: the connection to MSFS is broken (MSFS closed or crashed).", file=sys.stderr)
                self.quit = 1
                break
            if now - first_at >= SUMMARY_EVERY_S:
                print(f"OFP Tower: SimConnect error repeated {count} times in {now - first_at:.0f} s ({msg})",
                      file=sys.stderr)
                count, first_at = 0, now
            time.sleep(ERROR_PAUSE_S)


def patch(simconnect_cls=None):
    """Install the quiet loop on the SimConnect class (before any instance is created)."""
    if simconnect_cls is None:
        from SimConnect import SimConnect as simconnect_cls
    if getattr(simconnect_cls, "_ofp_quiet", False):
        return simconnect_cls
    simconnect_cls._run = _quiet_run
    simconnect_cls._ofp_quiet = True
    return simconnect_cls
