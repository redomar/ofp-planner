"""OFP Tower tablet port: a second, paired-devices-only door to the live link.

Off unless recorder.py runs with --tablet. The normal link (link_server.py, this PC only) is unchanged.

One port does both jobs, over the home network or Tailscale:
  http://<this PC>:47801/     the files in the "tablet" folder (static, read-only)
  ws://<this PC>:47801/ws     the same messages as the normal link, after pairing

Pairing: a page on this PC sends {"type":"tabletPair"} on the normal link and gets
  {"type":"tabletCode","code":"123456","seconds":300,"urls":[...]}   (only that page gets it).
The tablet's first message is then {"type":"pair","code":"123456","name":"iPad"} and it gets
  {"type":"paired","token":"..."}; later visits start with {"type":"auth","token":"..."} -> {"type":"authed"}.
Anything else, or a wrong code, gets {"type":"denied","reason":...} and is closed. No flight data before that.
{"type":"tabletForget"} on the normal link unpairs every tablet.

A code works once, for five minutes, and dies after five wrong tries. Only hashes of tokens are saved.
A tablet can do what any page can: read the live data and relay stream settings. Nothing reaches the sim.
"""
import hashlib
import hmac
import ipaddress
import json
import os
import queue
import secrets
import socket
import sys
import threading
import time

from websockets.datastructures import Headers
from websockets.http11 import Response
from websockets.sync.server import serve

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 47801
CODE_S = 300
TRIES = 5
FIRST_MESSAGE_S = 60
FRAME_MAX = 64 * 1024
MAX_WAITING = 8                 # connections that have not paired yet
BACKLOG = 400                   # messages a slow tablet may fall behind before it is dropped
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
         ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json"}
NEAR = [ipaddress.ip_network(n) for n in ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10")]


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def near(addr):
    """This PC, the home network or Tailscale; never the open internet."""
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return False
    return ip.version == 4 and any(ip in n for n in NEAR)


class SlowSafe:
    """A tablet connection with its own send thread, so a sleeping tablet can never hold up OBS."""

    def __init__(self, ws):
        self._ws = ws
        self._q = queue.Queue(maxsize=BACKLOG)
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            msg = self._q.get()
            if msg is None:
                return
            try:
                self._ws.send(msg)
            except Exception:
                return

    def send(self, msg):
        self._q.put_nowait(msg)                  # full = too far behind: raises, and the link drops it

    def close(self):
        threading.Thread(target=self._ws.close, daemon=True).start()

    def done(self):
        try:
            self._q.put_nowait(None)
        except queue.Full:
            pass

    def __iter__(self):
        return iter(self._ws)


class TabletServer:
    def __init__(self, link, port=PORT, host="0.0.0.0", folder=None, devices_file=None):
        self.link, self.port, self.host = link, port, host
        self.folder = os.path.realpath(folder or os.path.join(HERE, "tablet"))
        self._file = devices_file or os.path.join(HERE, "tablet-devices.json")
        self._lock = threading.Lock()
        self._code, self._until, self._left = None, 0.0, 0
        self._waiting = 0
        self._open = set()
        self._srv = None
        try:
            with open(self._file, encoding="utf-8") as f:
                self._devices = {str(k): str(v) for k, v in json.load(f).items()}
        except (OSError, ValueError, AttributeError):
            self._devices = {}

    # ---- pairing ----
    def new_code(self):
        with self._lock:
            self._code, self._until, self._left = f"{secrets.randbelow(10**6):06d}", time.monotonic() + CODE_S, TRIES
            return {"type": "tabletCode", "code": self._code, "seconds": CODE_S, "urls": self.urls()}

    def forget(self):
        with self._lock:
            self._devices, self._code = {}, None
            self._save()
            tablets = list(self._open)
        for ws in tablets:
            ws.close()
        return {"type": "tabletForgotten"}

    def urls(self):
        try:
            ips = {i[4][0] for i in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
        except OSError:
            ips = set()
        return [f"http://{ip}:{self.port}/" for ip in sorted(ips) if near(ip) and not ip.startswith("127.")]

    def _save(self):
        tmp = self._file + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self._devices, f)
            os.replace(tmp, self._file)
        except OSError as e:
            print(f"OFP Tower: could not save the paired tablets: {e}", file=sys.stderr)

    def _check(self, raw):
        """First message of a tablet -> (reply, let in?)."""
        try:
            m = json.loads(raw)
            kind = m.get("type")
        except (ValueError, AttributeError, TypeError):
            return {"type": "denied", "reason": "bad message"}, False
        with self._lock:
            if kind == "auth":
                h = _hash(str(m.get("token") or ""))
                if any(hmac.compare_digest(h, d) for d in self._devices):
                    return {"type": "authed"}, True
                return {"type": "denied", "reason": "not paired"}, False
            if kind == "pair":
                if self._code is None or time.monotonic() > self._until:
                    self._code = None
                    return {"type": "denied", "reason": "no code"}, False
                if not hmac.compare_digest(str(m.get("code") or "").encode(), self._code.encode()):
                    self._left -= 1
                    if self._left <= 0:
                        self._code = None
                    return {"type": "denied", "reason": "wrong code"}, False
                self._code = None
                token = secrets.token_urlsafe(32)
                self._devices[_hash(token)] = str(m.get("name") or "tablet")[:40]
                self._save()
                return {"type": "paired", "token": token}, True
        return {"type": "denied", "reason": "pair first"}, False

    # ---- web server ----
    def _reply(self, status, reason, body=b"", ctype="text/plain; charset=utf-8"):
        return Response(status, reason, Headers([
            ("Content-Type", ctype), ("Content-Length", str(len(body))), ("Connection", "close"),
            ("Cache-Control", "no-cache"), ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"),
            ("Referrer-Policy", "no-referrer")]), body)

    def _request(self, conn, req):
        if not near(conn.remote_address[0]):
            return self._reply(403, "Forbidden", b"Home network only")
        path = req.path.split("?", 1)[0]
        if path == "/ws":
            # only a page served from this same address may connect
            origin, host = req.headers.get("Origin"), req.headers.get("Host")
            if not host or origin != f"http://{host}":
                return self._reply(403, "Forbidden", b"Wrong page")
            return None
        full = os.path.realpath(os.path.join(self.folder, path.lstrip("/") or "index.html"))
        ctype = TYPES.get(os.path.splitext(full)[1].lower())
        if not full.startswith(self.folder + os.sep) or not ctype or not os.path.isfile(full):
            return self._reply(404, "Not Found", b"Not found")
        with open(full, "rb") as f:
            return self._reply(200, "OK", f.read(), ctype)

    def _handler(self, ws):
        with self._lock:
            if self._waiting >= MAX_WAITING:
                return
            self._waiting += 1
        try:
            raw = ws.recv(timeout=FIRST_MESSAGE_S)
            reply, ok = self._check(raw)
            ws.send(json.dumps(reply))
        except Exception:
            return
        finally:
            with self._lock:
                self._waiting -= 1
        if not ok:
            return
        safe = SlowSafe(ws)
        with self._lock:
            self._open.add(safe)
        try:
            self.link._handler(safe, local=False)
        finally:
            safe.done()
            with self._lock:
                self._open.discard(safe)

    def start(self):
        try:
            self._srv = serve(self._handler, self.host, self.port, process_request=self._request, max_size=FRAME_MAX)
        except OSError as e:                     # the tablet is an extra: Tower carries on without it
            print(f"OFP Tower: tablet port {self.port} not available: {e}", file=sys.stderr)
            return False
        threading.Thread(target=self._srv.serve_forever, daemon=True).start()
        self.link.tablet = self
        print(f"OFP Tower: tablet port {self.port} open to paired devices", file=sys.stderr)
        return True

    def stop(self):
        if self._srv:
            try:
                self._srv.shutdown()
            except Exception:
                pass
