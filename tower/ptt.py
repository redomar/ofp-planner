"""Push-to-talk from the joystick button, read-only (Windows HID, ctypes only, nothing written to the device).

PttReader(product_match="URSA", button=37).start(); .take() -> True if the button was down at any time
since the last take() (so a short press between 1 s samples still shows), else False; None if no device.
"""
import ctypes
import threading
import time
from ctypes import wintypes as W

hid = ctypes.WinDLL("hid")
setupapi = ctypes.WinDLL("setupapi")
k32 = ctypes.WinDLL("kernel32", use_last_error=True)


class GUID(ctypes.Structure):
    _fields_ = [("Data1", W.DWORD), ("Data2", W.WORD), ("Data3", W.WORD), ("Data4", ctypes.c_ubyte * 8)]


class SP_DEVICE_INTERFACE_DATA(ctypes.Structure):
    _fields_ = [("cbSize", W.DWORD), ("InterfaceClassGuid", GUID), ("Flags", W.DWORD), ("Reserved", ctypes.c_void_p)]


class HIDD_ATTRIBUTES(ctypes.Structure):
    _fields_ = [("Size", W.ULONG), ("VendorID", W.USHORT), ("ProductID", W.USHORT), ("VersionNumber", W.USHORT)]


class HIDP_CAPS(ctypes.Structure):
    _fields_ = [("Usage", W.USHORT), ("UsagePage", W.USHORT), ("InputReportByteLength", W.USHORT),
                ("OutputReportByteLength", W.USHORT), ("FeatureReportByteLength", W.USHORT),
                ("Reserved", W.USHORT * 17), ("NumberLinkCollectionNodes", W.USHORT),
                ("NumberInputButtonCaps", W.USHORT), ("NumberInputValueCaps", W.USHORT),
                ("NumberInputDataIndices", W.USHORT), ("NumberOutputButtonCaps", W.USHORT),
                ("NumberOutputValueCaps", W.USHORT), ("NumberOutputDataIndices", W.USHORT),
                ("NumberFeatureButtonCaps", W.USHORT), ("NumberFeatureValueCaps", W.USHORT),
                ("NumberFeatureDataIndices", W.USHORT)]


DIGCF_PRESENT, DIGCF_DEVICEINTERFACE = 0x2, 0x10
GENERIC_READ = 0x80000000
FILE_SHARE_RW = 0x3
OPEN_EXISTING = 3
INVALID = ctypes.c_void_p(-1).value
setupapi.SetupDiGetClassDevsW.restype = ctypes.c_void_p
setupapi.SetupDiGetClassDevsW.argtypes = [ctypes.POINTER(GUID), W.LPCWSTR, W.HWND, W.DWORD]
setupapi.SetupDiEnumDeviceInterfaces.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(GUID), W.DWORD,
                                                 ctypes.POINTER(SP_DEVICE_INTERFACE_DATA)]
setupapi.SetupDiGetDeviceInterfaceDetailW.argtypes = [ctypes.c_void_p, ctypes.POINTER(SP_DEVICE_INTERFACE_DATA),
                                                      ctypes.c_void_p, W.DWORD, ctypes.POINTER(W.DWORD), ctypes.c_void_p]
setupapi.SetupDiDestroyDeviceInfoList.argtypes = [ctypes.c_void_p]
k32.CreateFileW.restype = ctypes.c_void_p
k32.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, ctypes.c_void_p]
k32.ReadFile.argtypes = [ctypes.c_void_p, ctypes.c_void_p, W.DWORD, ctypes.POINTER(W.DWORD), ctypes.c_void_p]
k32.CloseHandle.argtypes = [ctypes.c_void_p]
hid.HidD_GetAttributes.argtypes = [ctypes.c_void_p, ctypes.POINTER(HIDD_ATTRIBUTES)]
hid.HidD_GetProductString.argtypes = [ctypes.c_void_p, ctypes.c_void_p, W.ULONG]
hid.HidD_GetPreparsedData.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
hid.HidD_FreePreparsedData.argtypes = [ctypes.c_void_p]
hid.HidP_GetCaps.argtypes = [ctypes.c_void_p, ctypes.POINTER(HIDP_CAPS)]
hid.HidP_GetUsages.argtypes = [ctypes.c_int, W.USHORT, W.USHORT, ctypes.POINTER(W.USHORT), ctypes.POINTER(W.ULONG),
                               ctypes.c_void_p, ctypes.c_void_p, W.ULONG]
HIDP_STATUS_SUCCESS = 0x00110000


def _paths():
    g = GUID()
    hid.HidD_GetHidGuid(ctypes.byref(g))
    h = setupapi.SetupDiGetClassDevsW(ctypes.byref(g), None, None, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE)
    out, i = [], 0
    try:
        while True:
            d = SP_DEVICE_INTERFACE_DATA()
            d.cbSize = ctypes.sizeof(d)
            if not setupapi.SetupDiEnumDeviceInterfaces(h, None, ctypes.byref(g), i, ctypes.byref(d)):
                break
            need = W.DWORD()
            setupapi.SetupDiGetDeviceInterfaceDetailW(h, ctypes.byref(d), None, 0, ctypes.byref(need), None)
            buf = ctypes.create_string_buffer(need.value)
            ctypes.cast(buf, ctypes.POINTER(W.DWORD))[0] = 8 if ctypes.sizeof(ctypes.c_void_p) == 8 else 6
            if setupapi.SetupDiGetDeviceInterfaceDetailW(h, ctypes.byref(d), buf, need, None, None):
                out.append(ctypes.wstring_at(ctypes.addressof(buf) + 4))
            i += 1
    finally:
        setupapi.SetupDiDestroyDeviceInfoList(h)
    return out


def find(vendor=0x4098, product_match="URSA", min_buttons=37):
    """[(path, product name)] for matching joysticks (read-only open to look)."""
    found = []
    for p in _paths():
        h = k32.CreateFileW(p, 0, FILE_SHARE_RW, None, OPEN_EXISTING, 0, None)
        if not h or h == INVALID:
            continue
        try:
            a = HIDD_ATTRIBUTES()
            a.Size = ctypes.sizeof(a)
            if not hid.HidD_GetAttributes(h, ctypes.byref(a)) or a.VendorID != vendor:
                continue
            name = ctypes.create_unicode_buffer(128)
            hid.HidD_GetProductString(h, name, ctypes.sizeof(name))
            if product_match and product_match.lower() not in name.value.lower():
                continue
            found.append((p, name.value, a.ProductID))
        finally:
            k32.CloseHandle(h)
    return found


class PttReader:
    def __init__(self, product_match="URSA", button=37, vendor=0x4098, intercom=()):
        self.product_match, self.button, self.vendor = product_match, button, vendor
        self.intercom = tuple(intercom)    # SayIntentions intercom PTT buttons (crew, not ATC)
        self.device = None
        self._down = False
        self._seen = False
        self._last_down = 0.0
        self._ic_down = False
        self._ic_last = 0.0                # last time an intercom button was down
        self._lock = threading.Lock()

    def busy(self, after_s=0.8):
        """True while any PTT (radio or intercom) is held and for after_s after release (used to mute RX:
        the ATC apps play their own mic click / sidetone while you transmit)."""
        now = time.monotonic()
        return (self._down or self._ic_down or now - self._last_down < after_s
                or now - self._ic_last < after_s)

    def last_intercom(self):
        """Release time (monotonic) of the latest intercom PTT if it came after the latest radio PTT, else None:
        app audio after it is the crew answering, not ATC."""
        if self._ic_down:
            return time.monotonic()
        return self._ic_last if self._ic_last > self._last_down and self._ic_last > 0 else None

    def start(self):
        threading.Thread(target=self._run, daemon=True, name="ptt").start()
        return self

    def take(self):
        if self.device is None:
            return None
        with self._lock:
            v = self._seen or self._down
            self._seen = False
            return v

    def _run(self):
        while True:
            try:
                devs = find(self.vendor, self.product_match)
                for path, name, pid in devs:
                    if self._read(path, name):
                        break
            except Exception:
                pass
            self.device = None
            time.sleep(5)          # unplugged / not found: look again

    def _read(self, path, name):
        h = k32.CreateFileW(path, GENERIC_READ, FILE_SHARE_RW, None, OPEN_EXISTING, 0, None)
        if not h or h == INVALID:
            return False
        pp = ctypes.c_void_p()
        try:
            if not hid.HidD_GetPreparsedData(h, ctypes.byref(pp)):
                return False
            caps = HIDP_CAPS()
            hid.HidP_GetCaps(pp, ctypes.byref(caps))
            n = caps.InputReportByteLength
            buf = ctypes.create_string_buffer(n)
            got = W.DWORD()
            usages = (W.USHORT * 256)()
            self.device = name
            while True:
                if not k32.ReadFile(h, buf, n, ctypes.byref(got), None):
                    return True                      # device gone
                ln = W.ULONG(256)
                st = hid.HidP_GetUsages(0, 0x09, 0, usages, ctypes.byref(ln), pp, buf, got.value)
                if st & 0xFFFFFFFF != HIDP_STATUS_SUCCESS:
                    continue                          # a report without buttons
                held = {usages[i] for i in range(ln.value)}
                down = self.button in held
                ic = any(b in held for b in self.intercom)
                with self._lock:
                    if self._ic_down or ic:
                        self._ic_last = time.monotonic()
                    self._ic_down = ic
                    if self._down or down:
                        self._last_down = time.monotonic()
                    self._down = down
                    if down:
                        self._seen = True
        finally:
            if pp:
                hid.HidD_FreePreparsedData(pp)
            k32.CloseHandle(h)


if __name__ == "__main__":
    import sys
    print("devices:", find(product_match=""))
    r = PttReader(*(sys.argv[1:2] or ["URSA"])).start()
    for _ in range(int(sys.argv[2]) if len(sys.argv) > 2 else 15):
        time.sleep(1)
        print(r.device, r.take(), flush=True)
