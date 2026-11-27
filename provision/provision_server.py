#!/usr/bin/env python3
"""NetCanvas provision server.

A tiny, dependency-free HTTP server meant to run inside a RouterOS container
(for example on an RB5009) or on any Linux box.  It does two jobs:

1. Stores the NetCanvas topology so laptops can push/pull it (admin token).
2. Serves a RouterOS config script per device.  Each MikroTik runs a small
   scheduler script that asks for the current config version and imports the
   script when it changed, then reports back (per-device key).

Run:  python3 provision_server.py --port 8088 --data /data --token SECRET
"""
import argparse
import hashlib
import hmac
import json
import os
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSION = "1.0.0"
MAX_BODY = 32 * 1024 * 1024


class State:
    def __init__(self, data_dir):
        self.dir = data_dir
        os.makedirs(self.dir, exist_ok=True)
        self.path = os.path.join(self.dir, "state.json")
        self.reports_path = os.path.join(self.dir, "reports.json")
        self.lock = threading.Lock()
        self.state = self._read(self.path, {"revision": 0, "updated": None, "topology": None, "devices": {}})
        self.reports = self._read(self.reports_path, {})

    @staticmethod
    def _read(path, default):
        try:
            with open(path, "r", encoding="utf-8") as fh:
                return json.load(fh)
        except FileNotFoundError:
            return default
        except (OSError, ValueError) as exc:
            print("warning: could not read %s: %s" % (path, exc), file=sys.stderr)
            return default

    @staticmethod
    def _write(path, data):
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, separators=(",", ":"))
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)

    def put(self, payload):
        """Replace topology + device configs. Returns (ok, revision)."""
        with self.lock:
            base = payload.get("baseRevision")
            if not payload.get("force") and base is not None and int(base) != int(self.state["revision"]):
                return False, self.state["revision"]
            devices = {}
            for dev_id, info in (payload.get("devices") or {}).items():
                if not isinstance(info, dict):
                    continue
                config = str(info.get("config") or "")
                devices[str(dev_id)] = {
                    "name": str(info.get("name") or dev_id),
                    "key": str(info.get("key") or ""),
                    "config": config,
                    "version": hashlib.sha256(config.encode("utf-8")).hexdigest()[:12],
                }
            self.state = {
                "revision": int(self.state["revision"]) + 1,
                "updated": time.time(),
                "topology": payload.get("topology"),
                "devices": devices,
            }
            self._write(self.path, self.state)
            return True, self.state["revision"]

    def device(self, dev_id):
        with self.lock:
            return self.state["devices"].get(dev_id)

    def report(self, dev_id, version, status, addr):
        with self.lock:
            prev = self.reports.get(dev_id, {})
            now = time.time()
            rep = dict(prev)
            rep["lastSeen"] = now
            rep["address"] = addr
            if status in ("ok", "error"):
                rep["lastApply"] = now
                rep["lastApplyStatus"] = status
            if status in ("ok", "current"):
                rep["appliedVersion"] = version
            rep["status"] = status
            self.reports[dev_id] = rep
            # Only touch the disk when something meaningful changed (flash wear).
            if prev.get("appliedVersion") != rep.get("appliedVersion") or prev.get("status") != status:
                self._write(self.reports_path, self.reports)

    def status(self):
        with self.lock:
            out = {}
            for dev_id, dev in self.state["devices"].items():
                rep = self.reports.get(dev_id, {})
                out[dev_id] = {
                    "name": dev["name"],
                    "version": dev["version"],
                    "appliedVersion": rep.get("appliedVersion"),
                    "inSync": rep.get("appliedVersion") == dev["version"],
                    "status": rep.get("status"),
                    "lastSeen": rep.get("lastSeen"),
                    "lastApply": rep.get("lastApply"),
                    "lastApplyStatus": rep.get("lastApplyStatus"),
                    "address": rep.get("address"),
                }
            return {"revision": self.state["revision"], "updated": self.state["updated"], "devices": out}


def make_handler(state, token):
    class Handler(BaseHTTPRequestHandler):
        server_version = "NetCanvasProvision/" + VERSION

        def log_message(self, fmt, *args):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

        # -- helpers --------------------------------------------------------
        def send(self, code, body, ctype="application/json"):
            if not isinstance(body, (bytes, bytearray)):
                if ctype == "application/json":
                    body = json.dumps(body).encode("utf-8")
                else:
                    body = str(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith("text") else ""))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def admin_ok(self):
            auth = self.headers.get("Authorization", "")
            given = auth[7:] if auth.startswith("Bearer ") else ""
            return bool(token) and hmac.compare_digest(given.encode(), token.encode())

        def device_ok(self, dev, query):
            given = self.headers.get("X-Token") or (query.get("key") or [""])[0]
            return bool(dev and dev.get("key")) and hmac.compare_digest(given.encode(), dev["key"].encode())

        def body_json(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                raise ValueError("bad body length")
            return json.loads(self.rfile.read(length).decode("utf-8"))

        # -- routes ---------------------------------------------------------
        def do_GET(self):
            url = urlparse(self.path)
            parts = [p for p in url.path.split("/") if p]
            query = parse_qs(url.query)

            if url.path in ("/", "/health"):
                return self.send(200, {"ok": True, "service": "netcanvas-provision", "version": VERSION})

            # Device endpoints: /d/<id>/version | config.rsc | report
            if len(parts) == 3 and parts[0] == "d":
                dev_id, what = parts[1], parts[2]
                dev = state.device(dev_id)
                if not self.device_ok(dev, query):
                    return self.send(403, "forbidden\n", "text/plain")
                if what == "version":
                    return self.send(200, dev["version"], "text/plain")
                if what == "config.rsc":
                    return self.send(200, dev["config"], "text/plain")
                if what == "report":
                    version = (query.get("version") or [""])[0][:64]
                    status = (query.get("status") or [""])[0][:16]
                    state.report(dev_id, version, status, self.client_address[0])
                    return self.send(200, "ok\n", "text/plain")
                return self.send(404, "not found\n", "text/plain")

            if parts[:1] == ["api"]:
                if not self.admin_ok():
                    return self.send(401, {"error": "invalid or missing admin token"})
                if url.path == "/api/state":
                    with state.lock:
                        return self.send(200, {"revision": state.state["revision"],
                                               "updated": state.state["updated"],
                                               "topology": state.state["topology"]})
                if url.path == "/api/status":
                    return self.send(200, state.status())
                if len(parts) == 4 and parts[1] == "devices" and parts[3] == "config":
                    dev = state.device(parts[2])
                    if not dev:
                        return self.send(404, {"error": "unknown device"})
                    return self.send(200, {"config": dev["config"], "version": dev["version"]})
            return self.send(404, {"error": "not found"})

        def do_PUT(self):
            if urlparse(self.path).path != "/api/state":
                return self.send(404, {"error": "not found"})
            if not self.admin_ok():
                return self.send(401, {"error": "invalid or missing admin token"})
            try:
                payload = self.body_json()
                if not isinstance(payload, dict):
                    raise ValueError("expected object")
            except (ValueError, UnicodeDecodeError) as exc:
                return self.send(400, {"error": "bad request: %s" % exc})
            ok, rev = state.put(payload)
            if not ok:
                return self.send(409, {"error": "server has a newer revision", "revision": rev})
            return self.send(200, {"ok": True, "revision": rev})

    return Handler


def main():
    ap = argparse.ArgumentParser(description="NetCanvas provision server")
    ap.add_argument("--host", default=os.environ.get("NC_HOST", "0.0.0.0"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("NC_PORT", "8088")))
    ap.add_argument("--data", default=os.environ.get("NC_DATA", "/data"))
    ap.add_argument("--token", default=os.environ.get("NC_TOKEN", ""),
                    help="admin token used by NetCanvas laptops (default: read/generate <data>/admin_token)")
    args = ap.parse_args()

    state = State(args.data)
    token = args.token
    token_file = os.path.join(args.data, "admin_token")
    if not token:
        try:
            with open(token_file, encoding="utf-8") as fh:
                token = fh.read().strip()
        except FileNotFoundError:
            token = secrets.token_urlsafe(24)
            with open(token_file, "w", encoding="utf-8") as fh:
                fh.write(token + "\n")
            print("generated admin token (saved to %s): %s" % (token_file, token), flush=True)

    httpd = ThreadingHTTPServer((args.host, args.port), make_handler(state, token))
    print("netcanvas provision server %s listening on %s:%d, data in %s"
          % (VERSION, args.host, args.port, args.data), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
