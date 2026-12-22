"""Save a full memory dump of a frozen MSFS 2024, BEFORE it is closed (what Task Manager's
"Create memory dump file" does). Read-only: it pauses nothing and changes nothing in the sim.

    python tools\\msfs_dump.py            -> D:\\MSFS-dumps\\FlightSimulator2024-<time>.dmp (~25 GB)
    python tools\\msfs_dump.py --mini     -> a small dump (threads + stacks only, ~tens of MB) first, fast

Then also copy %LOCALAPPDATA%\\Packages\\Microsoft.Limitless_8wekyb3d8bbwe\\LocalState\\AsoboReport-RunningSession.txt
next to it. Only after this finishes, close MSFS.
"""
import ctypes, os, shutil, sys, time
from ctypes import wintypes

EXE = "FlightSimulator2024.exe"
OUT_DIR = r"D:\MSFS-dumps"
MiniDumpNormal, MiniDumpWithFullMemory, MiniDumpWithHandleData, MiniDumpWithThreadInfo = 0x0, 0x2, 0x4, 0x1000
MiniDumpWithUnloadedModules, MiniDumpWithFullMemoryInfo = 0x20, 0x800
PROCESS_QUERY_INFORMATION, PROCESS_VM_READ, PROCESS_DUP_HANDLE = 0x400, 0x10, 0x40


if "--exe" in sys.argv:                         # testing only: dump another process
    EXE = sys.argv[sys.argv.index("--exe") + 1]


def find_pid():
    import subprocess
    out = subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {EXE}", "/FO", "CSV", "/NH"],
                         capture_output=True, text=True).stdout
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if parts and parts[0].lower() == EXE.lower():
            return int(parts[1])
    return None


def main():
    mini = "--mini" in sys.argv
    pid = find_pid()
    if not pid:
        sys.exit(f"{EXE} is not running.")
    os.makedirs(OUT_DIR, exist_ok=True)
    free_gb = shutil.disk_usage(OUT_DIR).free / 1e9
    if not mini and free_gb < 40:
        sys.exit(f"Only {free_gb:.0f} GB free on {OUT_DIR}; a full dump needs ~30 GB.")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    path = os.path.join(OUT_DIR, f"FlightSimulator2024-{stamp}{'-mini' if mini else ''}.dmp")
    k32, dbg = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.WinDLL("dbghelp", use_last_error=True)
    k32.OpenProcess.restype = wintypes.HANDLE
    hp = k32.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ | PROCESS_DUP_HANDLE, False, pid)
    if not hp:
        sys.exit(f"OpenProcess failed (error {ctypes.get_last_error()}). Use Task Manager: right-click MSFS -> "
                 "Create memory dump file.")
    k32.CreateFileW.restype = wintypes.HANDLE
    hf = k32.CreateFileW(path, 0x40000000, 0, None, 2, 0x80, None)          # GENERIC_WRITE, CREATE_ALWAYS
    flags = (MiniDumpWithThreadInfo | MiniDumpWithHandleData | MiniDumpWithUnloadedModules |
             (0 if mini else MiniDumpWithFullMemory | MiniDumpWithFullMemoryInfo))
    print(f"Writing {'mini' if mini else 'full'} dump of PID {pid} to {path} ... (full: a few minutes)")
    t = time.time()
    dbg.MiniDumpWriteDump.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.HANDLE, wintypes.DWORD,
                                      ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    ok = dbg.MiniDumpWriteDump(hp, pid, hf, flags, None, None, None)
    err = ctypes.get_last_error()
    k32.CloseHandle(hf); k32.CloseHandle(hp)
    if not ok:
        sys.exit(f"MiniDumpWriteDump failed (error {err:#x}). Use Task Manager instead.")
    rep = os.path.join(os.environ["LOCALAPPDATA"], r"Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalState",
                       "AsoboReport-RunningSession.txt")
    if os.path.exists(rep):
        shutil.copy2(rep, path[:-4] + "-AsoboReport.txt")
    print(f"Done in {time.time() - t:.0f} s: {os.path.getsize(path) / 1e9:.1f} GB. You can close MSFS now.")


if __name__ == "__main__":
    main()
