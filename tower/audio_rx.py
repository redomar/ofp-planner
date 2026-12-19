"""RX lamp: is vPilot / SayIntentions playing sound right now? Read-only Windows audio peak meters
(Core Audio per-session IAudioMeterInformation, ctypes only; nothing is changed).

RxMeter({"vpilot": ["vPilot.exe"], "si": ["SayIntentionsAI.exe"]}).start(); .take() -> {"vpilot": bool, "si": bool}
True if that app's peak was above THRESHOLD at any time since the last take(), held HOLD_S after.
"""
import ctypes
import os
import threading
import time
from ctypes import wintypes as W

THRESHOLD = 0.01
POLL_S = 0.1
HOLD_S = 0.3
CREW_WAIT_S = 12.0      # after an intercom call: how long the crew may take to start answering
CREW_GAP_S = 2.5        # the answer is over once the app has been quiet this long
ole32 = ctypes.WinDLL("ole32")
k32 = ctypes.WinDLL("kernel32")


class GUID(ctypes.Structure):
    _fields_ = [("Data1", W.DWORD), ("Data2", W.WORD), ("Data3", W.WORD), ("Data4", ctypes.c_ubyte * 8)]

    def __init__(self, s):
        super().__init__()
        ole32.CLSIDFromString(ctypes.c_wchar_p("{" + s + "}"), ctypes.byref(self))


CLSID_MMDeviceEnumerator = GUID("BCDE0395-E52F-467C-8E3D-C4579291692E")
IID_IMMDeviceEnumerator = GUID("A95664D2-9614-4F35-A746-DE8DB63617E6")
IID_IAudioSessionManager2 = GUID("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F")
IID_IAudioSessionControl2 = GUID("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D")
IID_IAudioMeterInformation = GUID("C02216F6-8C67-4B5B-9D00-D008E73E0064")
CLSCTX_ALL = 0x17
eRender, DEVICE_STATE_ACTIVE = 0, 1


def _call(obj, index, restype, *args):
    """Call vtable method `index` of COM pointer obj (c_void_p)."""
    vtbl = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    fn = ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *[type(a) if not isinstance(a, ctypes._Pointer) and not hasattr(a, "_obj") else ctypes.c_void_p for a in args])
    return fn(vtbl[index])(obj, *args)


def _vcall(obj, index, *args):
    vtbl = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    proto = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *([ctypes.c_void_p] * len(args)))
    return proto(vtbl[index])(obj, *args)


def _release(obj):
    if obj:
        _vcall(obj, 2)


def _proc_name(pid):
    h = k32.OpenProcess(0x1000, False, pid)      # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return None
    try:
        buf = ctypes.create_unicode_buffer(512)
        n = W.DWORD(512)
        if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):
            return os.path.basename(buf.value).lower()
    finally:
        k32.CloseHandle(h)
    return None


def peaks():
    """{exe name lower: max peak} over every active output device's sessions."""
    out = {}
    en = ctypes.c_void_p()
    if ole32.CoCreateInstance(ctypes.byref(CLSID_MMDeviceEnumerator), None, CLSCTX_ALL,
                              ctypes.byref(IID_IMMDeviceEnumerator), ctypes.byref(en)) != 0:
        return out
    coll = ctypes.c_void_p()
    try:
        # IMMDeviceEnumerator::EnumAudioEndpoints(dataFlow, stateMask, ppDevices) = vtable 3
        proto = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.c_int, W.DWORD, ctypes.c_void_p)
        vt = ctypes.cast(en, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        if proto(vt[3])(en, eRender, DEVICE_STATE_ACTIVE, ctypes.byref(coll)) != 0:
            return out
        cnt = W.UINT()
        _vcall(coll, 3, ctypes.byref(cnt))                       # GetCount
        for i in range(cnt.value):
            dev = ctypes.c_void_p()
            vt = ctypes.cast(coll, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
            ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, W.UINT, ctypes.c_void_p)(vt[4])(coll, i, ctypes.byref(dev))
            mgr = ctypes.c_void_p()
            try:
                # IMMDevice::Activate(iid, clsctx, params, ppv) = vtable 3
                vt = ctypes.cast(dev, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
                act = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p, W.DWORD, ctypes.c_void_p, ctypes.c_void_p)
                if act(vt[3])(dev, ctypes.byref(IID_IAudioSessionManager2), CLSCTX_ALL, None, ctypes.byref(mgr)) != 0:
                    continue
                senum = ctypes.c_void_p()
                _vcall(mgr, 5, ctypes.byref(senum))              # GetSessionEnumerator
                n = ctypes.c_int()
                _vcall(senum, 3, ctypes.byref(n))                # GetCount
                for j in range(n.value):
                    ctl = ctypes.c_void_p()
                    vt = ctypes.cast(senum, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
                    ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p)(vt[4])(senum, j, ctypes.byref(ctl))
                    ctl2 = ctypes.c_void_p()
                    meter = ctypes.c_void_p()
                    try:
                        if _vcall(ctl, 0, ctypes.byref(IID_IAudioSessionControl2), ctypes.byref(ctl2)) != 0:
                            continue
                        pid = W.DWORD()
                        _vcall(ctl2, 14, ctypes.byref(pid))          # GetProcessId
                        if not pid.value:
                            continue
                        if _vcall(ctl, 0, ctypes.byref(IID_IAudioMeterInformation), ctypes.byref(meter)) != 0:
                            continue
                        pk = ctypes.c_float()
                        _vcall(meter, 3, ctypes.byref(pk))           # GetPeakValue
                        name = _proc_name(pid.value)
                        if name:
                            out[name] = max(out.get(name, 0.0), pk.value)
                    finally:
                        for o in (meter, ctl2, ctl):
                            _release(o)
                _release(senum)
            finally:
                _release(mgr)
                _release(dev)
    finally:
        _release(coll)
        _release(en)
    return out


class RxMeter:
    def __init__(self, apps=None, mute=None, intercom=None, crew_apps=("si",)):
        self.mute = mute                       # callable -> True while you transmit: ignore app audio then
        self.intercom = intercom               # callable -> release time of the latest intercom PTT, or None
        self.crew_apps = set(crew_apps)        # apps whose audio after an intercom call is the crew answering
        self._ic_t = None                      # the intercom call being answered
        self._ic_audio = None                  # last crew audio heard for it
        self.apps = {k: [x.lower() for x in v] for k, v in (apps or {
            "vpilot": ["vpilot.exe"], "si": ["sayintentionsai.exe"]}).items()}
        self._last_on = {k: 0.0 for k in self.apps}
        self._seen = {k: False for k in self.apps}
        self._lock = threading.Lock()
        self.ok = False

    def start(self):
        threading.Thread(target=self._run, daemon=True, name="rx").start()
        return self

    def take(self):
        if not self.ok:
            return None
        now = time.monotonic()
        with self._lock:
            out = {k: self._seen[k] or now - self._last_on[k] < HOLD_S for k in self.apps}
            self._seen = {k: False for k in self.apps}
        return out

    def _crew_reply(self, now, audio_on):
        """True while app audio is the crew's answer to your latest intercom call: from release until the
        answer has been quiet for CREW_GAP_S (or CREW_WAIT_S passes with no answer). A radio PTT ends it."""
        if self.intercom is None:
            return False
        try:
            t = self.intercom()
        except Exception:
            return False
        if t is None:
            self._ic_t = None
            return False
        if t != self._ic_t:                           # a new intercom call (polls are muted while it is held)
            self._ic_t, self._ic_audio = t, None
        if self._ic_audio == "done":
            return False                              # this call's answer is over: audio is ATC again
        last = self._ic_t if self._ic_audio is None else self._ic_audio
        limit = CREW_WAIT_S if self._ic_audio is None else CREW_GAP_S
        if now - last >= limit:
            self._ic_audio = "done"
            return False
        if audio_on:
            self._ic_audio = now
        return True

    def _run(self):
        ole32.CoInitializeEx(None, 0)          # COINIT_MULTITHREADED, this thread only
        while True:
            try:
                pk = peaks()
                self.ok = True
                if self.mute is not None:
                    try:
                        if self.mute():
                            time.sleep(POLL_S)
                            continue
                    except Exception:
                        pass
                now = time.monotonic()
                crew = self._crew_reply(now, any(pk.get(e, 0.0) > THRESHOLD
                                                 for k in self.crew_apps for e in self.apps.get(k, [])))
                with self._lock:
                    for k, exes in self.apps.items():
                        if crew and k in self.crew_apps:
                            continue                   # the crew answering an intercom call, not ATC
                        if any(pk.get(e, 0.0) > THRESHOLD for e in exes):
                            self._last_on[k] = now
                            self._seen[k] = True
            except Exception:
                pass
            time.sleep(POLL_S)


if __name__ == "__main__":
    ole32.CoInitializeEx(None, 0)
    for _ in range(5):
        print({k: round(v, 3) for k, v in peaks().items()}, flush=True)
        time.sleep(1)
