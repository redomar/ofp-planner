"""Tablet port tests: this PC only (127.0.0.1), spare ports, temporary files. Never touches the live Tower."""
import warnings
warnings.simplefilter("ignore")
import base64, json, os, socket, sys, tempfile, threading, time, urllib.error, urllib.request
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import link_server
from tablet_server import TabletServer, near
from websockets.sync.client import connect

tmp = tempfile.mkdtemp()
link_server.SETTINGS_FILE = tmp + "/settings.json"
dev = tmp + "/devices.json"
L = link_server.LinkServer(57800, {"title": "Test"})
L.start()
with connect("ws://127.0.0.1:57800", origin="https://plans.massorbit.co.uk") as w0:
    no_port = "tablet" not in json.loads(w0.recv(timeout=2))
T = TabletServer(L, 57801, "127.0.0.1", devices_file=dev)
assert T.start()
bad = 0


def ok(name, v):
    global bad
    bad += not v
    print(("ok   " if v else "FAIL ") + name, flush=True)


def pc():
    return connect("ws://127.0.0.1:57800", origin="https://plans.massorbit.co.uk")


def tab(o="http://127.0.0.1:57801"):
    return connect("ws://127.0.0.1:57801/ws", origin=o)


def rx(w, t=2):
    try:
        return json.loads(w.recv(timeout=t))
    except Exception as e:
        return {"type": "closed:" + type(e).__name__}


def quiet(w):
    return rx(w, .4)["type"] == "closed:TimeoutError"


def until(w, typ, t=3):
    e = time.time() + t
    while time.time() < e:
        m = rx(w, .5)
        if m["type"] == typ:
            return m
    return None


def say(w, **m):
    w.send(json.dumps(m))


def raw(path):
    s = socket.create_connection(("127.0.0.1", 57801), timeout=5)
    s.sendall(f"GET {path} HTTP/1.1\r\nHost: x\r\n\r\n".encode())
    r = s.recv(60)
    s.close()
    return r


def refused(f):
    try:
        f()
        return False
    except Exception:
        return True


# the old way
a = pc()
h = rx(a)
ok("PC page still gets hello first", h["type"] == "hello")
ok("hello says there is a tablet port", h.get("tablet") is True)
b = pc()
rx(b)
for w in (a, b):                      # the flight summary every new page gets
    while not quiet(w):
        pass
R = {"type": "relay", "channel": "stream", "msg": {"kind": "settings", "v": 1}}
time.sleep(.2)
a.send(json.dumps(R))
ok("PC page to PC page relay unchanged", rx(b) == R)
ok("sender gets no echo", quiet(a))
ok("strange website refused on the PC link", refused(lambda: connect("ws://127.0.0.1:57800", origin="http://evil.example")))

ok("hello is unchanged without a tablet port", no_port)

# files
with urllib.request.urlopen("http://127.0.0.1:57801/", timeout=3) as r:
    ok("tablet page served", r.status == 200 and b"OFP Tower" in r.read())
up = "." * 2
paths = [f"/{up}/recorder.py", f"/{up}%2frecorder.py", f"/{up}/tablet-devices.json", f"/tablet/{up}/{up}/recorder.py", f"/{up}\\recorder.py", "/nothing.html", "/C:/Windows/win.ini"]
ok("files outside the folder refused", all(b" 404 " in raw(p) or b" 400 " in raw(p) for p in paths))

# pairing
t = tab()
say(t, type="pair", code="000000")
ok("no code asked for yet = refused", rx(t).get("reason") == "no code")
t = tab()
t.send(json.dumps(R))
ok("unpaired tablet cannot relay", rx(t)["type"] == "denied")
ok("... and the PC heard nothing", quiet(b))
ok("strange website refused on the tablet port", refused(lambda: tab("http://evil.example")))
say(a, type="tabletPair")
c = rx(a)
ok("PC page gets a code", c["type"] == "tabletCode" and len(c["code"]) == 6)
ok("other pages, such as OBS, do not see it", quiet(b))
wrong = "111111" if c["code"] != "111111" else "222222"
for _ in range(5):
    t = tab()
    say(t, type="pair", code=wrong)
    last = rx(t)
t = tab()
say(t, type="pair", code=c["code"])
ok("five wrong tries kill the code", last["reason"] == "wrong code" and rx(t).get("reason") == "no code")
say(a, type="tabletPair")
c = rx(a)
t = tab()
say(t, type="pair", code=c["code"], name="iPad")
p = rx(t)
ok("right code pairs", p["type"] == "paired")
ok("then live data starts", rx(t)["type"] == "hello")
ok("saved settings reach the tablet", until(t, "relay") == R)
t2 = tab()
say(t2, type="pair", code=c["code"])
ok("a code works once", rx(t2)["type"] == "denied")
ok("the token itself is not saved", p["token"] not in open(dev).read())

# use
time.sleep(.2)
S = {"type": "relay", "channel": "stream", "msg": {"kind": "settings", "v": 2}}
t.send(json.dumps(S))
ok("tablet tap reaches both PC pages", rx(a) == S and rx(b) == S)
S3 = {"type": "relay", "channel": "stream", "msg": {"kind": "settings", "v": 3}}
a.send(json.dumps(S3))
ok("PC change reaches the tablet", until(t, "relay") == S3)
rx(b)
L.publish({"lat": 51.0, "lon": 0.1, "zulu": 1.0, "alt": 3000, "gs": 200, "onGround": False})
ok("flight data reaches the tablet", until(t, "sample") is not None)
say(t, type="tabletPair")
say(t, type="tabletForget")
m = [rx(t, .4)["type"] for _ in range(3)]
ok("a tablet cannot make codes or unpair others", "tabletCode" not in m and "tabletForgotten" not in m)
t.close()
t = tab()
say(t, type="auth", token=p["token"])
ok("comes back without a code", rx(t)["type"] == "authed")
t.close()
T2 = TabletServer(L, 57802, "127.0.0.1", devices_file=dev)
ok("still paired after a Tower restart", T2._check(json.dumps({"type": "auth", "token": p["token"]}))[1])
t2 = tab()
say(t2, type="auth", token="x")
ok("wrong token refused", rx(t2)["type"] == "denied")
ok("garbage does not crash it", not any(T._check(x)[1] for x in ("[1]", "{", b"\xff\xfe", "null")))

# a sleeping tablet: signs in, then never reads
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2048)
s.connect(("127.0.0.1", 57801))
s.sendall(("GET /ws HTTP/1.1\r\nHost: 127.0.0.1:57801\r\nOrigin: http://127.0.0.1:57801\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
           "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " + base64.b64encode(os.urandom(16)).decode() + "\r\n\r\n").encode())
s.recv(400)
pl = json.dumps({"type": "auth", "token": p["token"]}).encode()
s.sendall(bytes([0x81, 0x80 | len(pl)]) + b"\0\0\0\0" + pl)
time.sleep(.5)
asleep = len(L._clients) == 3
while not quiet(b):
    pass
got = []


def listen():
    for _ in range(900):
        got.append((rx(b, 3).get("i"), time.time()))


th = threading.Thread(target=listen)
th.start()
gap = threading.Thread(target=lambda: [rx(a, 3) for _ in range(900)], daemon=True)
gap.start()
for i in range(900):
    L._enqueue(json.dumps({"type": "traffic", "i": i, "pad": "x" * 8000}))
    time.sleep(.004)
t0 = time.time()
th.join(20)
gap.join(20)
ok("a sleeping tablet does not hold up OBS", asleep and [g[0] for g in got] == list(range(900)) and got[-1][1] - t0 < 1)
ok("... and is dropped", len(L._clients) == 2)
s.close()

# unpairing
t = tab()
say(t, type="auth", token=p["token"])
rx(t)
while not quiet(a):
    pass
say(a, type="tabletForget")
ok("PC can unpair all tablets", until(a, "tabletForgotten") is not None)
time.sleep(1)
e = [rx(t, .3)["type"] for _ in range(12)]
ok("... and they are cut off", any("ConnectionClosed" in x for x in e))
t = tab()
say(t, type="auth", token=p["token"])
ok("... for good", rx(t)["type"] == "denied")
ok("internet addresses refused", not near("8.8.8.8") and not near("172.32.0.1") and near("192.168.68.50") and near("100.101.102.103"))
print("FAILED" if bad else "ALL PASSED", bad, flush=True)
os._exit(1 if bad else 0)
