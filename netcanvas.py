#!/usr/bin/env python3
"""NetCanvas — draw your network, click a device to manage it.

Local-only app: a small stdlib HTTP server bound to 127.0.0.1 serves the web UI
and launches WinBox / SSH terminals on this laptop.  Optionally syncs with a
NetCanvas provision server (e.g. in a container on a MikroTik RB5009).
"""
import argparse
import hashlib
import json
import mimetypes
import os
import re
import secrets
import shlex
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

VERSION = "1.0.0"
APP = "netcanvas"
ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
PROVISION_SERVER_FILE = ROOT / "provision" / "provision_server.py"
MAX_BODY = 32 * 1024 * 1024
HOST_RE = re.compile(r"^[A-Za-z0-9._:%\[\]-]{1,253}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

DEFAULT_SETTINGS = {
    "winboxCommand": "",       # empty = auto-detect; may use {address} {host} {port} {user}
    "terminalCommand": "",     # empty = auto-detect; may use {cmd} {title}
    "statusPolling": True,
    "statusInterval": 30,
    "snapToGrid": True,
    "showPortLabels": True,
    "provision": {
        "url": "",             # how THIS laptop reaches the server, e.g. http://192.168.88.1:8088
        "deviceUrl": "",       # how routers reach it (default: same as url)
        "token": "",
        "autoSync": False,
        "interval": "5m",      # RouterOS scheduler interval for devices
    },
}


def empty_topology():
    return {"format": "netcanvas", "version": 1, "name": "My network",
            "devices": [], "links": [], "zones": []}


# --------------------------------------------------------------------------
# Storage
# --------------------------------------------------------------------------
def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=1, ensure_ascii=False)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, path)


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as exc:
        print("warning: could not read %s (%s); keeping a copy" % (path, exc), file=sys.stderr)
        try:
            shutil.copy2(path, str(path) + ".corrupt-%d" % int(time.time()))
        except OSError:
            pass
        return default


def deep_merge(base, extra):
    out = dict(base)
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


PORT_FIELDS = ("speed", "form", "poe", "band", "std")


def normalize_ports(ports):
    """Keep a clean port list: name + kind, plus optional speed/form/PoE/Wi-Fi details."""
    out = []
    for p in ports or []:
        if isinstance(p, dict) and p.get("name"):
            q = {"name": str(p["name"])[:64], "kind": str(p.get("kind") or "copper")[:16]}
            for k in PORT_FIELDS:
                if p.get(k):
                    q[k] = str(p[k])[:24]
            out.append(q)
    return out


def empty_library():
    return {"format": "netcanvas-library-store", "version": 1, "hidden": [], "libraries": []}


def normalize_library(lib):
    """Validate the user's gear library store (custom + imported libraries). Raises ValueError."""
    if not isinstance(lib, dict):
        raise ValueError("library must be a JSON object")
    out = empty_library()
    out["hidden"] = [str(h)[:64] for h in (lib.get("hidden") or []) if isinstance(h, str)][:100]
    seen = set()
    for L in lib.get("libraries") or []:
        if not isinstance(L, dict) or not isinstance(L.get("id"), str) or not ID_RE.match(L["id"]) or L["id"] in seen:
            continue
        seen.add(L["id"])
        gear = []
        for g in L.get("gear") or []:
            if not isinstance(g, dict) or not g.get("model") or not isinstance(g.get("id"), str) or not ID_RE.match(g["id"]):
                continue
            item = {"id": g["id"], "model": str(g["model"])[:120], "short": str(g.get("short") or "")[:40],
                    "type": str(g.get("type") or "generic")[:24], "vendor": str(g.get("vendor") or "")[:40],
                    "vendorName": str(g.get("vendorName") or "")[:60], "notes": str(g.get("notes") or "")[:2000],
                    "ports": normalize_ports(g.get("ports"))[:512]}
            if isinstance(g.get("groups"), list):
                item["groups"] = [x for x in g["groups"] if isinstance(x, dict)][:64]
            gear.append(item)
        out["libraries"].append({"id": L["id"], "name": str(L.get("name") or L["id"])[:120],
                                 "gear": gear[:2000]})
    return out


def normalize_topology(topo):
    """Validate and clean an incoming topology. Raises ValueError."""
    if not isinstance(topo, dict):
        raise ValueError("topology must be a JSON object")
    if topo.get("format") not in (None, "netcanvas"):
        raise ValueError("not a NetCanvas topology file")
    out = empty_topology()
    out["name"] = str(topo.get("name") or "My network")[:200]
    seen = set()
    for d in topo.get("devices") or []:
        if not isinstance(d, dict) or not isinstance(d.get("id"), str) or not ID_RE.match(d["id"]):
            continue
        if d["id"] in seen:
            continue
        seen.add(d["id"])
        d = dict(d)
        d["name"] = str(d.get("name") or d["id"])[:120]
        d["x"] = float(d.get("x") or 0)
        d["y"] = float(d.get("y") or 0)
        d["ports"] = normalize_ports(d.get("ports"))
        out["devices"].append(d)
    for l in topo.get("links") or []:
        if not isinstance(l, dict) or not isinstance(l.get("id"), str) or not ID_RE.match(l["id"]):
            continue
        a, b = l.get("a") or {}, l.get("b") or {}
        if a.get("device") not in seen or b.get("device") not in seen or l["id"] in seen:
            continue
        seen.add(l["id"])
        out["links"].append(l)
    for z in topo.get("zones") or []:
        if isinstance(z, dict) and isinstance(z.get("id"), str) and ID_RE.match(z["id"]) and z["id"] not in seen:
            seen.add(z["id"])
            out["zones"].append(z)
    return out


class Store:
    def __init__(self, data_dir, conf_dir):
        self.data_dir = Path(data_dir)
        self.conf_dir = Path(conf_dir)
        self.topo_path = self.data_dir / "topology.json"
        self.sync_path = self.data_dir / "sync.json"
        self.settings_path = self.conf_dir / "settings.json"
        self.library_path = self.data_dir / "library.json"
        self.backup_dir = self.data_dir / "backups"
        self.lock = threading.RLock()
        self.topology = read_json(self.topo_path, None) or empty_topology()
        try:
            self.topology = normalize_topology(self.topology)
        except ValueError:
            self.topology = empty_topology()
        self.settings = deep_merge(DEFAULT_SETTINGS, read_json(self.settings_path, {}))
        try:
            self.library = normalize_library(read_json(self.library_path, None) or empty_library())
        except ValueError:
            self.library = empty_library()
        self.sync = deep_merge({"revision": 0, "dirty": False, "lastSync": None, "lastError": None,
                                "conflict": False, "serverRevision": None}, read_json(self.sync_path, {}))
        self.topo_version = 1  # bumps on every change; lets the UI notice external pulls

    def save_topology(self, topo, mark_dirty=True, source="ui"):
        topo = normalize_topology(topo)
        with self.lock:
            self.topology = topo
            self.topo_version += 1
            atomic_write(self.topo_path, topo)
            if mark_dirty:
                self.sync["dirty"] = True
                self.save_sync()
            return self.topo_version

    def backup(self, reason):
        with self.lock:
            if not self.topology.get("devices") and not self.topology.get("zones"):
                return
            self.backup_dir.mkdir(parents=True, exist_ok=True)
            name = time.strftime("%Y%m%d-%H%M%S") + "-" + reason + ".json"
            atomic_write(self.backup_dir / name, self.topology)
            backups = sorted(self.backup_dir.glob("*.json"))
            for old in backups[:-30]:
                try:
                    old.unlink()
                except OSError:
                    pass

    def save_settings(self, settings):
        with self.lock:
            self.settings = deep_merge(DEFAULT_SETTINGS, settings)
            atomic_write(self.settings_path, self.settings)

    def save_library(self, lib):
        lib = normalize_library(lib)
        with self.lock:
            self.library = lib
            atomic_write(self.library_path, lib)
        return lib

    def save_sync(self):
        atomic_write(self.sync_path, self.sync)

    def device(self, dev_id):
        with self.lock:
            for d in self.topology["devices"]:
                if d["id"] == dev_id:
                    return d
        return None


# --------------------------------------------------------------------------
# Launchers (WinBox, SSH terminal, web browser)
# --------------------------------------------------------------------------
def find_winbox():
    for name in ("WinBox", "winbox", "winbox4", "WinBox4"):
        p = shutil.which(name)
        if p:
            return p
    home = Path.home()
    for cand in (home / ".apps/WinBox", home / ".apps/WinBox_Linux/WinBox", home / "Applications/WinBox",
                 home / "Applications/WinBox/WinBox", home / ".local/bin/WinBox", Path("/opt/winbox/WinBox"),
                 Path("/opt/WinBox/WinBox"), Path("/usr/local/bin/WinBox")):
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


TERMINALS = [
    ("gnome-terminal", lambda t, c: ["gnome-terminal", "--title", t, "--"] + c),
    ("ptyxis", lambda t, c: ["ptyxis", "--new-window", "--"] + c),
    ("konsole", lambda t, c: ["konsole", "-p", "tabtitle=" + t, "-e"] + c),
    ("xfce4-terminal", lambda t, c: ["xfce4-terminal", "-T", t, "-x"] + c),
    ("mate-terminal", lambda t, c: ["mate-terminal", "-t", t, "--"] + c),
    ("tilix", lambda t, c: ["tilix", "-t", t, "-e", shlex.join(c)]),
    ("kitty", lambda t, c: ["kitty", "--title", t] + c),
    ("alacritty", lambda t, c: ["alacritty", "-t", t, "-e"] + c),
    ("wezterm", lambda t, c: ["wezterm", "start", "--"] + c),
    ("foot", lambda t, c: ["foot", "-T", t] + c),
    ("x-terminal-emulator", lambda t, c: ["x-terminal-emulator", "-e"] + c),
    ("xterm", lambda t, c: ["xterm", "-T", t, "-e"] + c),
]


def find_terminal():
    for name, _ in TERMINALS:
        if shutil.which(name):
            return name
    return None


def expand_template(template, values, cmd=None):
    """Split a user command template and substitute {placeholders} per token."""
    out = []
    used = False
    for tok in shlex.split(template):
        if cmd is not None and tok == "{cmd}":
            out.extend(cmd)
            used = True
            continue
        for k, v in values.items():
            if "{" + k + "}" in tok:
                used = True
                tok = tok.replace("{" + k + "}", v)
        if cmd is not None and "{cmd}" in tok:
            tok = tok.replace("{cmd}", shlex.join(cmd))
            used = True
        out.append(tok)
    return out, used


def spawn(argv):
    try:
        subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)
    except FileNotFoundError:
        raise LaunchError("program not found: %s" % argv[0])
    except OSError as exc:
        raise LaunchError("could not start %s: %s" % (argv[0], exc))
    return argv


class LaunchError(Exception):
    pass


def check_host(host):
    host = (host or "").strip()
    if not host:
        raise LaunchError("this device has no management address — set one in Settings")
    if host.startswith("-") or not HOST_RE.match(host):
        raise LaunchError("invalid management address: %r" % host)
    return host


def port_of(dev, key, default):
    try:
        p = int((dev.get("mgmt") or {}).get(key) or default)
    except (TypeError, ValueError):
        p = default
    if not 1 <= p <= 65535:
        raise LaunchError("invalid %s port %r" % (key, p))
    return p


def launch_winbox(settings, dev):
    host = check_host(dev.get("ip"))
    port = port_of(dev, "winbox", 8291)
    hp = ("[%s]" % host if ":" in host and not host.startswith("[") else host)
    address = hp if port == 8291 else "%s:%d" % (hp, port)
    user = str(dev.get("username") or "")
    values = {"address": address, "host": host, "port": str(port), "user": user}
    tmpl = (settings.get("winboxCommand") or "").strip()
    if tmpl:
        argv, used = expand_template(tmpl, values)
        if not used:
            argv += [address] + ([user] if user else [])
    else:
        exe = find_winbox()
        if not exe:
            raise LaunchError("WinBox not found. Install WinBox 4 for Linux or set its path in Settings → Launchers.")
        argv = [exe, address] + ([user] if user else [])
    return spawn(argv)


def ssh_argv(dev, remote_cmd=None):
    host = check_host(dev.get("ip"))
    port = port_of(dev, "ssh", 22)
    argv = ["ssh", "-p", str(port)]
    user = str(dev.get("username") or "").strip()
    if user:
        if user.startswith("-") or not re.match(r"^[A-Za-z0-9._@+-]{1,64}$", user):
            raise LaunchError("invalid username")
        argv += ["-l", user]
    argv.append(host.strip("[]"))
    if remote_cmd:
        argv.append(remote_cmd)
    return argv


def run_in_terminal(settings, title, cmd, hold="on-error"):
    if hold == "always":
        script = shlex.join(cmd) + '; rc=$?; echo; read -n1 -rsp "[exit $rc] press any key to close"'
    else:
        script = shlex.join(cmd) + '; rc=$?; if [ $rc -ne 0 ]; then echo; read -n1 -rsp "[exit $rc] press any key to close"; fi'
    wrapped = ["bash", "-c", script]
    tmpl = (settings.get("terminalCommand") or "").strip()
    if tmpl:
        argv, used = expand_template(tmpl, {"title": title}, cmd=wrapped)
        if "{cmd}" not in tmpl:
            argv += wrapped
    else:
        name = find_terminal()
        if not name:
            raise LaunchError("no terminal emulator found — set one in Settings → Launchers")
        argv = dict(TERMINALS)[name](title, wrapped)
    return spawn(argv)


def open_url(url):
    if not re.match(r"^https?://", url):
        raise LaunchError("refusing to open non-http URL")
    opener = shutil.which("xdg-open")
    if opener:
        return spawn([opener, url])
    webbrowser.open(url)
    return ["webbrowser", url]


def web_url(dev):
    host = check_host(dev.get("ip"))
    mg = dev.get("mgmt") or {}
    scheme = "https" if mg.get("webScheme") == "https" else "http"
    port = port_of(dev, "web", 443 if scheme == "https" else 80)
    hp = "[%s]" % host if ":" in host and not host.startswith("[") else host
    default = 443 if scheme == "https" else 80
    return "%s://%s%s/" % (scheme, hp, "" if port == default else ":%d" % port)


PING_POOL = ThreadPoolExecutor(max_workers=32)


def ping(host):
    try:
        host = check_host(host).strip("[]")
    except LaunchError:
        return {"up": None}
    try:
        res = subprocess.run(["ping", "-c", "1", "-W", "1", "-n", host], capture_output=True, text=True, timeout=3)
    except (OSError, subprocess.TimeoutExpired):
        return {"up": False}
    m = re.search(r"time[=<]([\d.]+)", res.stdout)
    return {"up": res.returncode == 0, "ms": float(m.group(1)) if m else None}


# --------------------------------------------------------------------------
# RouterOS provisioning
# --------------------------------------------------------------------------
def ros_str(s):
    """Quote a value as a RouterOS string literal."""
    s = str(s).replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$").replace("?", "\\?")
    s = s.replace("\r", " ").replace("\n", " ")
    return '"' + s + '"'


def device_links(topo, dev_id):
    """port name -> list of (peer device, peer port). Wi-Fi radios can have many clients."""
    by_id = {d["id"]: d for d in topo["devices"]}
    out = {}
    for l in topo["links"]:
        for me, other in (("a", "b"), ("b", "a")):
            if l[me].get("device") == dev_id and l[me].get("port"):
                peer = by_id.get(l[other].get("device"))
                if peer:
                    out.setdefault(l[me]["port"], []).append((peer, l[other].get("port")))
    return out


def render_config(topo, dev):
    prov = dev.get("provision") or {}
    lines = ["# NetCanvas provisioning config for %s" % dev.get("name"),
             "# Generated by NetCanvas. Edit it in NetCanvas, not on the router.", ""]
    if prov.get("setIdentity", True):
        lines += ["# --- identity ---",
                  ":do { /system identity set name=%s } on-error={}" % ros_str(dev.get("name", "")), ""]
    if prov.get("portComments", True):
        lines.append("# --- interface comments from the NetCanvas topology ---")
        links = device_links(topo, dev["id"])
        for p in dev.get("ports") or []:
            name = p["name"]
            match = "(default-name=%s or name=%s)" % (ros_str(name), ros_str(name))
            if name in links:
                if len(links[name]) == 1:
                    peer, peer_port = links[name][0]
                    comment = "NC: %s%s" % (peer.get("name"), (" " + peer_port) if peer_port else "")
                else:
                    comment = "NC: %d clients" % len(links[name])
                lines.append(":do { :foreach i in=[/interface find where %s] do={ /interface set $i comment=%s } } on-error={}"
                             % (match, ros_str(comment)))
            else:
                lines.append(':do { :foreach i in=[/interface find where %s and comment~"^NC:"] do={ /interface set $i comment="" } } on-error={}'
                             % match)
        lines.append("")
    script = str(prov.get("script") or "").replace("\r\n", "\n").strip("\n")
    if script:
        lines += ["# --- custom config ---", script, ""]
    return "\n".join(lines)


def config_version(config):
    return hashlib.sha256(config.encode("utf-8")).hexdigest()[:12]


def bootstrap_script(settings, dev):
    prov_cfg = settings.get("provision") or {}
    url = (prov_cfg.get("deviceUrl") or prov_cfg.get("url") or "http://PROVISION-SERVER:8088").rstrip("/")
    interval = prov_cfg.get("interval") or "5m"
    if not re.match(r"^\d+[smhd]?$|^\d{1,2}:\d{2}:\d{2}$", str(interval)):
        interval = "5m"
    key = (dev.get("provision") or {}).get("key") or "SET-A-DEVICE-KEY"
    pol = "ftp,reboot,read,write,policy,test,password,sniff,sensitive,romon"
    return """# NetCanvas provisioning bootstrap for %(name)s
# Paste into a RouterOS 7 terminal (WinBox > New Terminal). Run once.
/system script remove [find name="netcanvas-provision"]
/system script add name="netcanvas-provision" policy=%(pol)s source={
:local srv %(url)s
:local dev %(dev)s
:local hdr %(hdr)s
:local st [/system script find name="netcanvas-state"]
:if ([:len $st] = 0) do={ /system script add name="netcanvas-state" policy=read source=""; :set st [/system script find name="netcanvas-state"] }
:local cur [/system script get $st source]
:local res
:do { :set res [/tool fetch url=($srv . "/d/" . $dev . "/version") http-header-field=$hdr output=user as-value] } on-error={ :log warning "netcanvas: provision server unreachable"; :error "netcanvas: unreachable" }
:local ver ($res->"data")
:if ([:len $ver] > 0 && $ver != $cur) do={
  :log info ("netcanvas: applying config " . $ver)
  /tool fetch url=($srv . "/d/" . $dev . "/config.rsc") http-header-field=$hdr dst-path="netcanvas.rsc"
  :delay 2s
  :local ok "ok"
  :do { /import file-name="netcanvas.rsc" } on-error={ :set ok "error"; :log error "netcanvas: config import failed" }
  :if ($ok = "ok") do={ /system script set $st source=$ver }
  :do { /tool fetch url=($srv . "/d/" . $dev . "/report?status=" . $ok . "&version=" . $ver) http-header-field=$hdr output=none } on-error={}
  :do { /file remove [find name="netcanvas.rsc"] } on-error={}
} else={
  :do { /tool fetch url=($srv . "/d/" . $dev . "/report?status=current&version=" . $cur) http-header-field=$hdr output=none } on-error={}
}
}
/system scheduler remove [find name="netcanvas-provision"]
/system scheduler add name="netcanvas-provision" interval=%(interval)s start-time=startup policy=%(pol)s on-event="/system script run netcanvas-provision"
/system script run netcanvas-provision
""" % {"name": dev.get("name"), "pol": pol, "url": ros_str(url), "dev": ros_str(dev["id"]),
       "hdr": ros_str("X-Token: " + key), "interval": interval}


def setup_script(opts, token):
    disk = re.sub(r"[^A-Za-z0-9._/-]", "", str(opts.get("disk") or "usb1")).strip("/") or "usb1"
    ip = str(opts.get("ip") or "172.20.0.2")
    gw = str(opts.get("gateway") or "172.20.0.1")
    lan = str(opts.get("lanIp") or "").strip()
    port = int(opts.get("port") or 8088)
    for v in (ip, gw) + ((lan,) if lan else ()):
        if not re.match(r"^\d{1,3}(\.\d{1,3}){3}$", v):
            raise ValueError("invalid IPv4 address: %s" % v)
    base = disk + "/netcanvas"
    nat = ""
    if lan:
        nat = """
# 5. Make it reachable on the router's LAN address (laptops + other MikroTiks):
/ip firewall nat add chain=dstnat dst-address=%(lan)s protocol=tcp dst-port=%(port)d action=dst-nat to-addresses=%(ip)s to-ports=%(port)d comment="netcanvas provision"
""" % {"lan": lan, "port": port, "ip": ip}
    return """# ---- NetCanvas provision server on RouterOS (RB5009 / any ARM64, ARM or x86 RouterOS 7 box) ----
# Prerequisites:
#   * RouterOS 7.x with the "container" package installed (System > Packages)
#   * Container mode enabled (one time, needs physical confirmation):
#       /system/device-mode/update container=yes
#     then press the reset button / power-cycle within 5 minutes when prompted.
#   * Storage for the image: a USB stick/SSD (recommended) mounted as %(disk)s

# 1. Network for the container
/interface veth add name=veth-netcanvas address=%(ip)s/24 gateway=%(gw)s
/interface bridge add name=br-containers
/interface bridge port add bridge=br-containers interface=veth-netcanvas
/ip address add address=%(gw)s/24 interface=br-containers

# 2. Folders, mounts and image source
:do { /file add type=directory name="%(base)s/app" } on-error={}
:do { /file add type=directory name="%(base)s/data" } on-error={}
/container config set registry-url=https://registry-1.docker.io tmpdir=%(base)s/tmp
/container mounts add name=netcanvas-app src=%(base)s/app dst=/app
/container mounts add name=netcanvas-data src=%(base)s/data dst=/data
#   (RouterOS 7.20+: if "mounts add name=" is rejected, use  list=netcanvas  and  mountlists=netcanvas  below)

# 3. Upload provision_server.py into %(base)s/app/
#    WinBox > Files: drag-and-drop it into that folder, or from the laptop:
#      scp -P <ssh-port> provision_server.py admin@<router>:/%(base)s/app/

# 4. Create and start the container (python:3.12-alpine is multi-arch, ~20 MB download)
/container add name=netcanvas remote-image=python:3.12-alpine interface=veth-netcanvas root-dir=%(base)s/root mounts=netcanvas-app,netcanvas-data cmd="python3 /app/provision_server.py --port %(port)d --data /data --token %(token)s" start-on-boot=yes logging=yes
#    wait until  /container print  shows status=stopped (image extracted), then:
/container start [find name=netcanvas]
%(nat)s
# Check:  /container log print   — then in NetCanvas Settings use  http://%(where)s:%(port)d
""" % {"disk": disk, "ip": ip, "gw": gw, "base": base, "port": port, "token": token, "nat": nat,
       "where": lan or ip}


# --------------------------------------------------------------------------
# Provision server client + auto-sync
# --------------------------------------------------------------------------
class SyncError(Exception):
    def __init__(self, msg, status=None, data=None):
        super().__init__(msg)
        self.status = status
        self.data = data or {}


class Syncer:
    def __init__(self, store):
        self.store = store
        self.timer = None
        self.lock = threading.Lock()
        self.op_lock = threading.Lock()
        self.status_cache = {}

    def _cfg(self):
        p = self.store.settings.get("provision") or {}
        url = (p.get("url") or "").strip().rstrip("/")
        if not url:
            raise SyncError("provision server URL is not set")
        if not re.match(r"^https?://", url):
            raise SyncError("provision server URL must start with http:// or https://")
        return url, p.get("token") or ""

    def request(self, method, path, body=None, timeout=8):
        url, token = self._cfg()
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url + path, data=data, method=method, headers={
            "Authorization": "Bearer " + token, "Content-Type": "application/json",
            "User-Agent": "NetCanvas/" + VERSION})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            try:
                payload = json.loads(e.read().decode() or "{}")
            except ValueError:
                payload = {}
            raise SyncError(payload.get("error") or "server returned HTTP %d" % e.code, e.code, payload)
        except (urllib.error.URLError, socket.timeout, OSError) as e:
            raise SyncError("cannot reach provision server: %s" % getattr(e, "reason", e))

    def build_payload(self, force=False):
        with self.store.lock:
            topo = json.loads(json.dumps(self.store.topology))
            devices = {}
            for d in topo["devices"]:
                prov = d.get("provision") or {}
                if prov.get("enabled") and prov.get("key"):
                    devices[d["id"]] = {"name": d.get("name"), "key": prov["key"], "config": render_config(topo, d)}
            return {"baseRevision": self.store.sync.get("revision"), "force": force,
                    "topology": topo, "devices": devices}

    def _record(self, **kw):
        with self.store.lock:
            self.store.sync.update(kw)
            self.store.save_sync()

    def push(self, force=False):
        with self.op_lock:
            payload = self.build_payload(force)
            try:
                res = self.request("PUT", "/api/state", payload)
            except SyncError as e:
                if e.status == 409:
                    self._record(conflict=True, serverRevision=e.data.get("revision"),
                                 lastError="server has newer changes (r%s)" % e.data.get("revision"))
                else:
                    self._record(lastError=str(e))
                raise
            self._record(revision=res["revision"], serverRevision=res["revision"], dirty=False,
                         conflict=False, lastError=None, lastSync=time.time())
            return res

    def pull(self):
        with self.op_lock:
            try:
                res = self.request("GET", "/api/state")
            except SyncError as e:
                self._record(lastError=str(e))
                raise
            if not res.get("topology"):
                raise SyncError("the provision server has no topology yet — push first")
            self.store.backup("before-pull")
            self.store.save_topology(res["topology"], mark_dirty=False, source="pull")
            self._record(revision=res["revision"], serverRevision=res["revision"], dirty=False,
                         conflict=False, lastError=None, lastSync=time.time())
            return res

    def status(self):
        res = self.request("GET", "/api/status")
        self.status_cache = res
        with self.store.lock:
            rev = res.get("revision")
            if rev is not None and rev != self.store.sync.get("serverRevision"):
                self.store.sync["serverRevision"] = rev
                self.store.save_sync()
        return res

    # -- automatic sync ------------------------------------------------------
    def auto_enabled(self):
        p = self.store.settings.get("provision") or {}
        return bool(p.get("autoSync") and p.get("url"))

    def schedule_push(self, delay=2.0):
        if not self.auto_enabled():
            return
        with self.lock:
            if self.timer:
                self.timer.cancel()
            self.timer = threading.Timer(delay, self._auto_push)
            self.timer.daemon = True
            self.timer.start()

    def _auto_push(self):
        if self.store.sync.get("conflict"):
            return
        try:
            self.push()
        except SyncError:
            pass

    def loop(self):
        """Background: pull remote changes when we have none, push pending ones."""
        while True:
            time.sleep(20)
            if not self.auto_enabled():
                continue
            try:
                st = self.request("GET", "/api/status", timeout=5)
                self.status_cache = st
                remote = st.get("revision")
                sync = self.store.sync
                if remote is not None and remote != sync.get("revision"):
                    if not sync.get("dirty"):
                        self.pull()
                    else:
                        self._record(conflict=True, serverRevision=remote,
                                     lastError="both this laptop and the server have changes")
                elif sync.get("dirty") and not sync.get("conflict"):
                    self.push()
                elif sync.get("lastError"):
                    self._record(lastError=None)
            except SyncError as e:
                if not self.store.sync.get("conflict"):
                    self._record(lastError=str(e))


# --------------------------------------------------------------------------
# HTTP server
# --------------------------------------------------------------------------
def make_handler(store, syncer, port):
    allowed_hosts = {"127.0.0.1:%d" % port, "localhost:%d" % port, "[::1]:%d" % port}

    class Handler(BaseHTTPRequestHandler):
        server_version = "NetCanvas/" + VERSION

        def log_message(self, fmt, *args):
            if os.environ.get("NETCANVAS_DEBUG"):
                sys.stderr.write("%s\n" % (fmt % args))

        def send_json(self, code, obj):
            body = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def guard(self):
            # Block DNS-rebinding and cross-site requests: only our own origin may talk to us.
            if self.headers.get("Host") not in allowed_hosts:
                self.send_json(403, {"error": "bad host"})
                return False
            origin = self.headers.get("Origin")
            if origin and urlparse(origin).netloc not in allowed_hosts:
                self.send_json(403, {"error": "bad origin"})
                return False
            if self.path.startswith("/api/") and self.headers.get("X-NetCanvas") != "1":
                self.send_json(403, {"error": "missing X-NetCanvas header"})
                return False
            return True

        def body(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                raise ValueError("request too large")
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw.decode("utf-8") or "{}")

        def static(self, path):
            if path == "/":
                path = "/index.html"
            if path == "/provision_server.py":
                f = PROVISION_SERVER_FILE
            else:
                f = (WEB_DIR / path.lstrip("/")).resolve()
                if WEB_DIR.resolve() not in f.parents or not f.is_file():
                    return self.send_json(404, {"error": "not found"})
            data = f.read_bytes()
            ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
            self.send_response(200)
            self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith(("text", "application/javascript")) else ""))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            if f == PROVISION_SERVER_FILE:
                self.send_header("Content-Disposition", 'attachment; filename="provision_server.py"')
            self.end_headers()
            self.wfile.write(data)

        def sync_state(self):
            s = dict(store.sync)
            p = store.settings.get("provision") or {}
            s.update(configured=bool(p.get("url")), autoSync=bool(p.get("autoSync")),
                     topoVersion=store.topo_version)
            return s

        def env(self):
            return {"version": VERSION, "winbox": find_winbox(), "terminal": find_terminal(),
                    "dataDir": str(store.data_dir), "settingsFile": str(store.settings_path)}

        def do_GET(self):
            if not self.guard():
                return
            path = urlparse(self.path).path
            try:
                if not path.startswith("/api/"):
                    return self.static(path)
                if path == "/api/bootstrap":
                    with store.lock:
                        return self.send_json(200, {"topology": store.topology, "settings": store.settings,
                                                    "library": store.library,
                                                    "env": self.env(), "sync": self.sync_state()})
                if path == "/api/library":
                    with store.lock:
                        return self.send_json(200, {"library": store.library})
                if path == "/api/topology":
                    with store.lock:
                        return self.send_json(200, {"topology": store.topology, "topoVersion": store.topo_version})
                if path == "/api/sync/state":
                    return self.send_json(200, self.sync_state())
                if path == "/api/provision/status":
                    return self.send_json(200, syncer.status())
                if path.startswith("/api/provision/preview/"):
                    dev = store.device(path.rsplit("/", 1)[1])
                    if not dev:
                        return self.send_json(404, {"error": "unknown device"})
                    with store.lock:
                        cfg = render_config(store.topology, dev)
                    return self.send_json(200, {"config": cfg, "version": config_version(cfg),
                                                "bootstrap": bootstrap_script(store.settings, dev)})
                return self.send_json(404, {"error": "not found"})
            except SyncError as e:
                return self.send_json(502, {"error": str(e)})

        def do_PUT(self):
            if not self.guard():
                return
            path = urlparse(self.path).path
            try:
                body = self.body()
                if path == "/api/topology":
                    v = store.save_topology(body.get("topology"))
                    syncer.schedule_push()
                    return self.send_json(200, {"ok": True, "topoVersion": v})
                if path == "/api/library":
                    return self.send_json(200, {"ok": True, "library": store.save_library(body.get("library") or {})})
                if path == "/api/settings":
                    store.save_settings(body.get("settings") or {})
                    return self.send_json(200, {"ok": True, "settings": store.settings, "env": self.env()})
                return self.send_json(404, {"error": "not found"})
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})

        def do_POST(self):
            if not self.guard():
                return
            path = urlparse(self.path).path
            try:
                body = self.body()
                if path == "/api/import":
                    topo = normalize_topology(body.get("topology"))
                    store.backup("before-" + ("new" if body.get("reason") == "new" else "import"))
                    v = store.save_topology(topo)
                    syncer.schedule_push()
                    return self.send_json(200, {"ok": True, "topology": store.topology, "topoVersion": v})
                if path == "/api/launch":
                    dev = store.device(str(body.get("deviceId")))
                    if not dev:
                        return self.send_json(404, {"error": "unknown device (save first?)"})
                    kind = body.get("kind")
                    title = "%s (%s)" % (dev.get("name"), dev.get("ip"))
                    if kind == "winbox":
                        argv = launch_winbox(store.settings, dev)
                    elif kind == "ssh":
                        argv = run_in_terminal(store.settings, title, ssh_argv(dev))
                    elif kind == "provision-now":
                        argv = run_in_terminal(store.settings, title,
                                               ssh_argv(dev, "/system script run netcanvas-provision"), hold="always")
                    elif kind == "web":
                        argv = open_url(web_url(dev))
                    else:
                        return self.send_json(400, {"error": "unknown launch kind"})
                    return self.send_json(200, {"ok": True, "argv": argv})
                if path == "/api/launch/test":
                    kind = body.get("kind")
                    if kind == "winbox":
                        tmpl = (store.settings.get("winboxCommand") or "").strip()
                        exe = shlex.split(tmpl)[0] if tmpl else find_winbox()
                        if not exe:
                            raise LaunchError("WinBox not found")
                        return self.send_json(200, {"ok": True, "argv": spawn([exe])})
                    argv = run_in_terminal(store.settings, "NetCanvas test",
                                           ["echo", "NetCanvas terminal works."], hold="always")
                    return self.send_json(200, {"ok": True, "argv": argv})
                if path == "/api/ping":
                    ids = [str(i) for i in (body.get("ids") or [])][:500]
                    devs = [(i, store.device(i)) for i in ids]
                    futs = {i: PING_POOL.submit(ping, d.get("ip")) for i, d in devs if d and d.get("ip")}
                    return self.send_json(200, {"status": {i: f.result() for i, f in futs.items()}})
                if path == "/api/provision/push":
                    return self.send_json(200, syncer.push(force=bool(body.get("force"))))
                if path == "/api/provision/pull":
                    res = syncer.pull()
                    return self.send_json(200, {"ok": True, "revision": res["revision"],
                                                "topology": store.topology, "topoVersion": store.topo_version})
                if path == "/api/provision/test":
                    try:
                        st = syncer.status()
                    except SyncError as e:
                        return self.send_json(200, {"ok": False, "error": str(e)})
                    return self.send_json(200, {"ok": True, "revision": st.get("revision"),
                                                "devices": len(st.get("devices") or {})})
                if path == "/api/provision/setup-script":
                    token = (store.settings.get("provision") or {}).get("token") or "SET-A-TOKEN"
                    return self.send_json(200, {"script": setup_script(body, token)})
                if path == "/api/token":
                    return self.send_json(200, {"token": secrets.token_urlsafe(24)})
                return self.send_json(404, {"error": "not found"})
            except LaunchError as e:
                return self.send_json(400, {"error": str(e)})
            except SyncError as e:
                return self.send_json(409 if e.status == 409 else 502, {"error": str(e), "status": e.status})
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})

    return Handler


def open_window(url):
    """Open the UI as a standalone app window when a Chromium-family browser exists."""
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser",
                 "microsoft-edge", "vivaldi"):
        exe = shutil.which(name)
        if exe:
            try:
                spawn([exe, "--app=" + url, "--class=NetCanvas", "--window-size=1440,900"])
                return
            except LaunchError:
                pass
    webbrowser.open(url)


def already_running(port):
    try:
        req = urllib.request.Request("http://127.0.0.1:%d/api/sync/state" % port, headers={"X-NetCanvas": "1"})
        with urllib.request.urlopen(req, timeout=1) as r:
            return r.status == 200
    except (OSError, urllib.error.URLError):
        return False


def main():
    xdg_data = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    xdg_conf = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    ap = argparse.ArgumentParser(description="NetCanvas — draw and manage your network")
    ap.add_argument("--port", type=int, default=int(os.environ.get("NETCANVAS_PORT", "8770")))
    ap.add_argument("--data-dir", default=str(xdg_data / APP))
    ap.add_argument("--config-dir", default=str(xdg_conf / APP))
    ap.add_argument("--no-browser", action="store_true", help="do not open a window")
    args = ap.parse_args()

    url = "http://127.0.0.1:%d/" % args.port
    if already_running(args.port):
        print("NetCanvas already running at %s" % url)
        if not args.no_browser:
            open_window(url)
        return

    store = Store(args.data_dir, args.config_dir)
    syncer = Syncer(store)
    threading.Thread(target=syncer.loop, daemon=True).start()
    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(store, syncer, args.port))
    httpd.daemon_threads = True
    print("NetCanvas %s running at %s  (data: %s)" % (VERSION, url, store.data_dir), flush=True)
    if not args.no_browser:
        threading.Timer(0.3, open_window, args=(url,)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")


if __name__ == "__main__":
    main()
