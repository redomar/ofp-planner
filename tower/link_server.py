"""OFP Tower (OFP Link stopgap): broadcasts recorder readings to OFP Planner over WebSocket.

Loopback only (127.0.0.1 and ::1), allowed browser origins only.
Runs in background threads; publish() never blocks the recorder loop.

Clients may send exactly one kind of message: a relay
  {"type":"relay","channel":"stream","msg":{...}}
which is forwarded, as the exact same text, to every OTHER connected client
(e.g. Stream panel settings -> the OBS page). Nothing else from clients is
acted on, and nothing a client sends ever reaches the sim.
"""
import json
import queue
import socket
import sys
import threading
import time

from websockets.sync.server import serve

from sim_ready import placeholder, MIN_TOUCHDOWN_GS_KT

ORIGINS = ["https://plans.massorbit.co.uk", "http://localhost:3000", "http://localhost:8765"]
HOSTS = ["127.0.0.1", "::1"]
VERSION = "0.0.3-stopgap"
import os
SETTINGS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "last-settings.json")
RELAY_MAX = 16 * 1024          # relay messages larger than this are ignored
FRAME_MAX = 64 * 1024          # hard cap per incoming frame (connection closes above it)
TRACK_EVERY_S = 30.0           # flown-path backlog: keep a point every 30 s ...
TRACK_EVERY_NM = 2.0           # ... or every 2 nm ...
TRACK_TURN_DEG = 10.0          # ... or after a 10 degree change of track (keeps turns round)
TRACK_MAX = 3000               # thin to every other point above this (very long flights)
SUMMARY_EVERY_S = 10.0         # flight summary: running figures (distance, max alt...) at most this often


def _nm(a, b):
    """Great-circle distance in nm between (lat, lon) pairs."""
    import math
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 3440.065 * 2 * math.asin(min(1.0, math.sqrt(h)))


def _bearing(a, b):
    import math
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return math.degrees(math.atan2(y, x)) % 360


class TrackLog:
    """Decimated flown path for this flight, sent to boards that connect late (or reload).

    Points are [zuluSec, lat, lon, altFt]. A new flight starts when the plan's origin or
    destination changes, or when the aircraft takes off again after a landing.
    """

    def __init__(self):
        self.points = []
        self._last = None          # last raw fix (lat, lon)
        self._course = None        # course of the last kept segment
        self._on_ground = None
        self._landed = False
        self._route = None

    def reset(self):
        self.points, self._last, self._course, self._landed = [], None, None, False
        self._landed_z = self._rest_z = None
        self._stopped = False

    def note_route(self, origin, destination):
        route = (origin or None, destination or None)
        if self._route is not None and route != self._route and any(route) and self._on_ground is not False:
            self.reset()                             # airborne = a diversion: keep the flown path
        if any(route):
            self._route = route

    def add(self, rec):
        lat, lon, zulu = rec.get("lat"), rec.get("lon"), rec.get("zulu")
        if lat is None or lon is None or zulu is None:
            return
        if placeholder(lat, lon):                    # sim still loading: no real position
            return
        if rec.get("replay"):                        # the sim's replay (see replay.py)
            return
        on_ground = rec.get("onGround")
        if self._on_ground is False and on_ground is True:
            if not self._landed and (rec.get("gs") or 0) >= MIN_TOUCHDOWN_GS_KT:   # slower = settling after a spawn
                self._landed, self._landed_z, self._rest_z, self._stopped = True, zulu, None, False
        elif on_ground is True and self._landed:
            if (rec.get("gs") or 0) < 1:
                self._rest_z = zulu if self._rest_z is None else self._rest_z
                if (zulu - self._rest_z) % 86400 > 60:
                    self._stopped = True
            else:
                self._rest_z = None
        elif self._on_ground is True and on_ground is False and self._landed:
            # A bounce or a touch-and-go is the same flight; after a stop at the stand, or
            # 10 min on the ground, this take-off starts the next flight.
            if self._stopped or (zulu - self._landed_z) % 86400 > 600:
                self.reset()
            else:
                self._landed = False
        self._on_ground = on_ground
        moving = (rec.get("gs") or 0) >= 3 or on_ground is False
        if not moving and self.points:
            return                                   # parked: one point is enough
        here = (lat, lon)
        pt = [zulu, round(lat, 5), round(lon, 5), round(rec.get("alt") or 0)]
        if not self.points:
            self.points.append(pt)
            self._last = here
            return
        prev = self.points[-1]
        dist = _nm((prev[1], prev[2]), here)
        if dist < 0.05:
            return
        course = _bearing((prev[1], prev[2]), here)
        turned = self._course is not None and dist >= 0.5 and \
            abs((course - self._course + 180) % 360 - 180) >= TRACK_TURN_DEG
        dt = (zulu - prev[0]) % 86400                # zulu wraps at midnight
        if dt >= TRACK_EVERY_S or dist >= TRACK_EVERY_NM or turned:
            self.points.append(pt)
            self._course = course
            if len(self.points) > TRACK_MAX:
                self.points = self.points[:-1:2] + [self.points[-1]]
        self._last = here

    def message(self):
        return json.dumps({"type": "track", "points": self.points}) if self.points else None


class LinkServer:
    def __init__(self, port=47800, hello=None):
        self.port = port
        self.hello = dict(hello or {})
        self._clients = set()
        self._lock = threading.Lock()
        self._q = queue.Queue(maxsize=50)
        self._servers = []
        self._plan_msg = None
        self._settings_file = SETTINGS_FILE
        self._settings_msg = None
        self._save_lock = threading.Lock()
        self._saved = False
        self._track = TrackLog()
        self._track_lock = threading.Lock()
        from summary import FlightSummary
        self._summary = FlightSummary(self.hello)
        self._summary_msg = None       # last summary sent
        self._summary_key = None
        self._summary_sent_at = 0.0
        # Cockpit state for late joiners: every probe value seen this session (name -> last value)
        # and the last page per MCDU. Kept across a new flight on purpose: the recorder only sends
        # values that change, so clearing them would leave a fresh board blank until each switch moves.
        self._probe = {}
        self._mcdu = {}                # unit -> message text
        self._stands_msg = None        # chosen airport's parking places (traffic.py)
        self._traffic_msg = None       # last aircraft list around it
        self.tablet = None             # TabletServer, when the tablet port is on (tablet_server.py)
        try:   # the last Stream-panel settings survive a restart
            with open(self._settings_file, encoding="utf-8") as f:
                txt = f.read()
            if len(txt) <= RELAY_MAX and json.loads(txt).get("msg", {}).get("kind") == "settings":
                self._settings_msg = txt
        except (OSError, ValueError, AttributeError):
            pass

    def start(self):
        for host in HOSTS:
            try:
                if ":" in host:   # bind IPv6 loopback explicitly (name lookup of "::1" can fail on Windows)
                    sock = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
                    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                    sock.bind((host, self.port, 0, 0))
                    sock.listen()
                    srv = serve(self._handler, sock=sock, origins=ORIGINS, max_size=FRAME_MAX)
                else:
                    srv = serve(self._handler, host, self.port, origins=ORIGINS, max_size=FRAME_MAX)
            except OSError as e:
                print(f"OFP Tower: could not listen on [{host}]:{self.port}: {e}", file=sys.stderr)
                continue
            self._servers.append(srv)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            print(f"OFP Tower: listening on ws://{'[::1]' if ':' in host else host}:{self.port}", file=sys.stderr)
        if not self._servers:
            raise SystemExit("OFP Link: no listener could be started")
        threading.Thread(target=self._sender, daemon=True).start()

    def _handler(self, ws, local=True):
        hello = {"type": "hello", "app": "ofp-link", "version": VERSION, "sim": "MSFS2024", **self.hello}
        if local and self.tablet:
            hello["tablet"] = True         # the PC page shows its "Pair a tablet" button
        try:
            ws.send(json.dumps(hello))
        except Exception:
            return
        # The track backlog is built and the client joins broadcasts under the same lock that
        # publish() takes, so no sample can arrive before the backlog or fall between them.
        with self._track_lock:
            track_msg = self._track.message()
            summary_msg = self._summary.message()
            probe_msg = json.dumps({"type": "probe", "v": self._probe, "full": True}) if self._probe else None
            mcdu_msgs = [self._mcdu[u] for u in sorted(self._mcdu)]
            for extra in (self._plan_msg, track_msg, summary_msg, probe_msg, *mcdu_msgs, self._settings_msg,
                          self._stands_msg, self._traffic_msg):
                if extra:
                    try:
                        ws.send(extra)
                    except Exception:
                        return
            with self._lock:
                self._clients.add(ws)
        try:
            for raw in ws:
                if isinstance(raw, str) and len(raw) <= RELAY_MAX:
                    try:
                        obj = json.loads(raw)
                        is_relay = obj.get("type") == "relay"
                    except (ValueError, AttributeError):
                        obj, is_relay = None, False
                    if is_relay:
                        self._enqueue(raw, exclude=ws)     # exact text, not back to the sender
                        msg = obj.get("msg")
                        if isinstance(msg, dict) and msg.get("kind") == "settings":
                            self._remember_settings(raw)
                    elif local and self.tablet and isinstance(obj, dict):
                        # pairing is only offered to pages on this PC, and only the asking page gets the code
                        if obj.get("type") == "tabletPair":
                            ws.send(json.dumps(self.tablet.new_code()))
                        elif obj.get("type") == "tabletForget":
                            ws.send(json.dumps(self.tablet.forget()))
        except Exception:
            pass
        finally:
            with self._lock:
                self._clients.discard(ws)

    def _remember_settings(self, raw):
        """Keep the last settings relay (exact text) for clients that connect later, and on disk."""
        with self._save_lock:          # one client thread at a time (several pages can send at once)
            if raw == self._settings_msg and self._saved:
                return
            self._settings_msg = raw
            tmp = f"{self._settings_file}.{threading.get_ident()}.tmp"
            err = None
            for attempt in range(5):   # Windows may briefly lock the file (antivirus / indexer)
                try:
                    with open(tmp, "w", encoding="utf-8") as f:
                        f.write(raw)
                    os.replace(tmp, self._settings_file)
                    self._saved = True
                    return
                except OSError as e:
                    err = e
                    time.sleep(0.05 * (attempt + 1))
            self._saved = False
            try:
                os.remove(tmp)
            except OSError:
                pass
            print(f"OFP Tower: could not save settings (relay still delivered): {err}", file=sys.stderr)

    def set_plan(self, plan):
        """Store the latest flight plan; broadcast it only when it changed."""
        msg = json.dumps(plan)
        if msg == self._plan_msg:
            return False
        with self._track_lock:
            self._track.note_route(plan.get("origin"), plan.get("destination"))
            self._summary.note_plan(plan)
            self._plan_msg = msg
            self._enqueue(msg)
            self._send_summary()
        return True

    def set_stands(self, msg):
        """Parking places of the chosen airport ({"type":"stands",...}); resent to every client that connects."""
        txt = json.dumps(msg)
        with self._track_lock:
            if txt != self._stands_msg:
                self._stands_msg = txt
                self._enqueue(txt)

    def set_traffic(self, msg):
        """Aircraft around the chosen airport ({"type":"traffic",...}), the whole list each time."""
        txt = json.dumps(msg)
        with self._track_lock:
            self._traffic_msg = txt
            self._enqueue(txt)

    def publish(self, rec):
        with self._track_lock:
            self._track.add(rec)
            self._summary.add(rec)
            self._enqueue(json.dumps({"type": "sample", **rec}))
            self._send_summary()

    def publish_probe(self, values):
        """Changed cockpit values (same v as the recording's probe line)."""
        if not values:
            return
        with self._track_lock:
            self._probe.update(values)
            self._enqueue(json.dumps({"type": "probe", "v": values, "full": False}))

    def publish_mcdu(self, line):
        """An MCDU page as recorded, without the xml: rows keep the Fenix colour/size codes."""
        unit = line.get("unit")
        if unit not in (1, 2):
            return
        msg = json.dumps({"type": "mcdu", "unit": unit, "title": line.get("title"),
                          "text": line.get("text") or [], "zulu": line.get("zulu")})
        with self._track_lock:
            self._mcdu[unit] = msg
            self._enqueue(msg)

    def _send_summary(self, every=SUMMARY_EVERY_S):
        """Event fields (times, runways, landing...) go out at once; running figures every 10 s."""
        msg = self._summary.message()
        if msg == self._summary_msg:
            return
        key = self._summary.key()
        now = time.monotonic()
        if key != self._summary_key or now - self._summary_sent_at >= every:
            self._summary_msg, self._summary_key, self._summary_sent_at = msg, key, now
            self._enqueue(msg)

    def _enqueue(self, msg, exclude=None):
        item = (msg, exclude)
        try:
            self._q.put_nowait(item)
        except queue.Full:            # never block the recorder: drop oldest
            try:
                self._q.get_nowait()
                self._q.put_nowait(item)
            except Exception:
                pass

    def _sender(self):
        while True:
            msg, exclude = self._q.get()
            with self._lock:
                clients = [c for c in self._clients if c is not exclude]
            for ws in clients:
                try:
                    ws.send(msg)
                except Exception:
                    with self._lock:
                        self._clients.discard(ws)
                    try:
                        ws.close()
                    except Exception:
                        pass

    def stop(self):
        for srv in self._servers:
            try:
                srv.shutdown()
            except Exception:
                pass
