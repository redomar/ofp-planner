"""Mirror everything OFP Tower prints to its window into a unique log file in %TEMP%.

start() is called once, first thing, when recorder.py runs as a program:
  - stdout and stderr go to the window AND to %TEMP%\\ofp-tower\\tower-<local time>-<pid>.log,
    flushed on every write, so the file is complete even if the process dies;
  - uncaught errors in the main program and in background threads are written with a time stamp;
  - faulthandler writes a stack dump there if Python itself crashes (e.g. inside the SimConnect DLL);
  - the exit (normal, Ctrl+C or error) is stamped, so a log that just stops means the window was closed
    or the process was killed.
Logs older than KEEP_DAYS are deleted from that folder. Nothing here can stop Tower from running.
"""
import atexit
import faulthandler
import os
import sys
import tempfile
import threading
import time
from datetime import datetime

KEEP_DAYS = 30
_file = None


class _Tee:
    def __init__(self, stream, f):
        self._stream, self._f = stream, f

    def write(self, s):
        try:
            n = self._stream.write(s) if self._stream is not None else len(s)
        except Exception:
            n = len(s)
        try:
            self._f.write(s)
            self._f.flush()
        except Exception:
            pass
        return n

    def flush(self):
        for x in (self._stream, self._f):
            try:
                if x is not None:
                    x.flush()
            except Exception:
                pass

    def __getattr__(self, name):            # isatty, encoding, fileno ... from the real console
        return getattr(self._stream, name)


def _stamp(msg):
    try:
        _file.write(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}\n")
        _file.flush()
    except Exception:
        pass


def _prune(folder):
    cutoff = time.time() - KEEP_DAYS * 86400
    for name in os.listdir(folder):
        p = os.path.join(folder, name)
        try:
            if name.startswith("tower-") and name.endswith(".log") and os.path.getmtime(p) < cutoff:
                os.remove(p)
        except OSError:
            pass


def start(argv=None):
    """Start mirroring; returns the log path (None if the log could not be opened)."""
    global _file
    if _file is not None:
        return _file.name
    try:
        folder = os.path.join(tempfile.gettempdir(), "ofp-tower")
        os.makedirs(folder, exist_ok=True)
        _prune(folder)
        path = os.path.join(folder, f"tower-{datetime.now():%Y%m%d-%H%M%S}-{os.getpid()}.log")
        _file = open(path, "a", encoding="utf-8", errors="replace", buffering=1)
    except Exception as e:
        print(f"OFP Tower: no log file ({type(e).__name__}: {e})", file=sys.stderr)
        return None
    _stamp(f"OFP Tower started, pid {os.getpid()}, python {sys.version.split()[0]}, "
           f"args {' '.join(argv if argv is not None else sys.argv[1:])}")
    sys.stdout = _Tee(sys.stdout, _file)
    sys.stderr = _Tee(sys.stderr, _file)
    try:
        faulthandler.enable(file=_file, all_threads=True)
    except Exception:
        pass

    old_hook = sys.excepthook

    def hook(etype, value, tb):
        _stamp(f"CRASH: uncaught {etype.__name__}: {value}")
        old_hook(etype, value, tb)             # the traceback, to the window and (via the tee) the file

    sys.excepthook = hook

    def thread_hook(a):
        if a.exc_type is SystemExit:
            return
        _stamp(f"thread {a.thread.name if a.thread else '?'} died: {a.exc_type.__name__}: {a.exc_value}")
        import traceback
        traceback.print_exception(a.exc_type, a.exc_value, a.exc_traceback, file=sys.stderr)

    threading.excepthook = thread_hook
    atexit.register(lambda: _stamp("OFP Tower exited"))
    print(f"OFP Tower: log file {path}", file=sys.stderr)
    return path
