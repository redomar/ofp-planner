"""tower_log: the window's text lands in a unique %TEMP%\\ofp-tower log, with crashes stamped. No sim needed."""
import os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ok = True


def check(name, cond, info=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  {info}"))


child = r"""
import sys, threading, time
sys.path.insert(0, ROOT)
import tower_log
tower_log.start(["--test"])
print("hello stdout")
print("hello stderr", file=sys.stderr)
t = threading.Thread(target=lambda: 1/0, name="worker"); t.start(); t.join()
raise RuntimeError("boom")
""".replace("ROOT", repr(ROOT))
r = subprocess.run([sys.executable, "-c", child], capture_output=True, text=True, timeout=30)
m = re.search(r"log file (\S+\.log)", r.stderr)
check("log path printed to the window", m, r.stderr[-400:])
log = open(m.group(1), encoding="utf-8").read() if m else ""
check("unique name in %TEMP%\\ofp-tower", m and os.path.dirname(m.group(1)).endswith("ofp-tower")
      and re.search(r"tower-\d{8}-\d{6}-\d+\.log$", m.group(1)))
check("window still shows the output", "hello stdout" in r.stdout and "hello stderr" in r.stderr)
check("stdout and stderr in the log", "hello stdout" in log and "hello stderr" in log, log)
check("thread error in the log", "thread worker died: ZeroDivisionError" in log
      and "ZeroDivisionError: division by zero" in log.split("died:", 1)[-1], log)
check("uncaught error stamped with traceback", "CRASH: uncaught RuntimeError: boom" in log
      and "Traceback" in log, log)
check("exit stamped", log.rstrip().endswith("OFP Tower exited"), log[-200:])
check("process still failed normally", r.returncode == 1, r.returncode)
if m:
    os.remove(m.group(1))
print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
