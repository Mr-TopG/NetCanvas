"""End-to-end test: local app + provision server + a simulated RouterOS device.

Run:  python3 -m unittest discover -s tests -v
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import netcanvas  # noqa: E402


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def wait_port(port, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            return
        except OSError:
            time.sleep(0.05)
    raise RuntimeError("port %d never opened" % port)


def http(method, url, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    h = {"Content-Type": "application/json"} if body is not None else {}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            raw = r.read().decode()
            return r.status, raw
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


class E2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.token = "test-admin-token"
        cls.pport, cls.aport = free_port(), free_port()
        cls.prov = subprocess.Popen([sys.executable, os.path.join(ROOT, "provision", "provision_server.py"),
                                     "--host", "127.0.0.1", "--port", str(cls.pport),
                                     "--data", os.path.join(cls.tmp.name, "prov"), "--token", cls.token],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        env = dict(os.environ, NETCANVAS_PORT=str(cls.aport))
        cls.app = subprocess.Popen([sys.executable, os.path.join(ROOT, "netcanvas.py"), "--no-browser",
                                    "--data-dir", os.path.join(cls.tmp.name, "data"),
                                    "--config-dir", os.path.join(cls.tmp.name, "conf")],
                                   env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        wait_port(cls.pport)
        wait_port(cls.aport)
        cls.base = "http://127.0.0.1:%d" % cls.aport
        cls.pbase = "http://127.0.0.1:%d" % cls.pport

    @classmethod
    def tearDownClass(cls):
        for p in (cls.prov, cls.app):
            p.terminate()
            p.wait(5)
        cls.tmp.cleanup()

    def api(self, method, path, body=None, **kw):
        headers = {"X-NetCanvas": "1"}
        headers.update(kw.get("headers", {}))
        code, raw = http(method, self.base + path, body, headers)
        return code, (json.loads(raw) if raw.startswith("{") else raw)

    def topology(self):
        return {
            "format": "netcanvas", "version": 1, "name": "Lab",
            "devices": [
                {"id": "d_core", "name": "core", "type": "router", "vendor": "mikrotik", "model": "RB5009UG+S+IN",
                 "x": 0, "y": 0, "ip": "127.0.0.1", "username": "admin",
                 "ports": [{"name": "ether1"}, {"name": "ether2"}, {"name": "sfp-sfpplus1", "kind": "sfp"}],
                 "mgmt": {"ssh": 2222, "winbox": 8291},
                 "provision": {"enabled": True, "key": "devkey123", "setIdentity": True, "portComments": True,
                               "script": "/ip dns set servers=1.1.1.1"}},
                {"id": "d_sw", "name": "sw1", "type": "switch", "vendor": "mikrotik", "x": 200, "y": 0,
                 "ports": [{"name": "sfp-sfpplus1"}]},
            ],
            "links": [{"id": "l_1", "a": {"device": "d_core", "port": "sfp-sfpplus1"},
                       "b": {"device": "d_sw", "port": "sfp-sfpplus1"}, "medium": "fiber"}],
            "zones": [],
        }

    def test_1_guards(self):
        code, _ = http("GET", self.base + "/api/bootstrap")
        self.assertEqual(code, 403, "API must require the X-NetCanvas header")
        code, _ = http("GET", self.base + "/api/bootstrap", headers={"X-NetCanvas": "1", "Host": "evil.example:%d" % self.aport})
        self.assertEqual(code, 403, "API must reject foreign Host headers (DNS rebinding)")
        code, _ = http("GET", self.base + "/api/bootstrap", headers={"X-NetCanvas": "1", "Origin": "http://evil.example"})
        self.assertEqual(code, 403)
        code, body = http("GET", self.base + "/")
        self.assertEqual(code, 200)
        self.assertIn("NetCanvas", body)
        code, _ = http("GET", self.base + "/../netcanvas.py")
        self.assertNotEqual(code, 200)

    def test_2_topology_roundtrip(self):
        code, r = self.api("PUT", "/api/topology", {"topology": self.topology()})
        self.assertEqual(code, 200, r)
        code, r = self.api("GET", "/api/topology")
        self.assertEqual([d["id"] for d in r["topology"]["devices"]], ["d_core", "d_sw"])
        # links to missing devices are dropped on save
        bad = self.topology()
        bad["links"].append({"id": "l_bad", "a": {"device": "d_core"}, "b": {"device": "nope"}})
        code, r = self.api("POST", "/api/import", {"topology": bad})
        self.assertEqual(code, 200)
        self.assertEqual(len(r["topology"]["links"]), 1)
        code, r = self.api("POST", "/api/import", {"topology": {"format": "drawio"}})
        self.assertEqual(code, 400)

    def test_3_launch_errors_are_reported(self):
        self.api("PUT", "/api/topology", {"topology": self.topology()})
        code, r = self.api("POST", "/api/launch", {"deviceId": "d_sw", "kind": "ssh"})
        self.assertEqual(code, 400)
        self.assertIn("management address", r["error"])
        code, r = self.api("POST", "/api/launch", {"deviceId": "nope", "kind": "ssh"})
        self.assertEqual(code, 404)

    def test_4_provisioning_flow(self):
        self.api("PUT", "/api/topology", {"topology": self.topology()})
        settings = {"provision": {"url": self.pbase, "token": self.token, "autoSync": False}}
        code, r = self.api("PUT", "/api/settings", {"settings": settings})
        self.assertEqual(code, 200, r)

        code, prev = self.api("GET", "/api/provision/preview/d_core")
        self.assertEqual(code, 200)
        cfg = prev["config"]
        self.assertIn('/system identity set name="core"', cfg)
        self.assertIn('comment="NC: sw1 sfp-sfpplus1"', cfg)
        self.assertIn('comment~"^NC:"', cfg)          # free ports get stale comments cleared
        self.assertIn("/ip dns set servers=1.1.1.1", cfg)
        self.assertIn('"X-Token: devkey123"', prev["bootstrap"])
        self.assertIn(self.pbase, prev["bootstrap"])

        code, r = self.api("POST", "/api/provision/test", {})
        self.assertTrue(r["ok"], r)

        code, r = self.api("POST", "/api/provision/push", {})
        self.assertEqual(code, 200, r)
        rev = r["revision"]

        # --- simulated RouterOS device ---
        dev = {"X-Token": "devkey123"}
        code, ver = http("GET", self.pbase + "/d/d_core/version", headers=dev)
        self.assertEqual((code, ver), (200, prev["version"]))
        code, body = http("GET", self.pbase + "/d/d_core/config.rsc", headers=dev)
        self.assertEqual(body, cfg)
        code, _ = http("GET", self.pbase + "/d/d_core/version", headers={"X-Token": "wrong"})
        self.assertEqual(code, 403)
        code, _ = http("GET", self.pbase + "/d/d_sw/version", headers=dev)
        self.assertEqual(code, 403, "devices without provisioning get nothing")
        code, _ = http("GET", self.pbase + "/d/d_core/report?status=ok&version=" + ver, headers=dev)
        self.assertEqual(code, 200)

        code, st = self.api("GET", "/api/provision/status")
        self.assertTrue(st["devices"]["d_core"]["inSync"], st)
        code, _ = http("GET", self.pbase + "/api/state")
        self.assertEqual(code, 401, "admin API needs the token")

        # --- another laptop pushes; our next push must conflict, then pull resolves it ---
        other = self.topology()
        other["name"] = "Changed elsewhere"
        code, _ = http("PUT", self.pbase + "/api/state", {"baseRevision": rev, "topology": other, "devices": {}},
                       {"Authorization": "Bearer " + self.token})
        self.assertEqual(code, 200)
        self.api("PUT", "/api/topology", {"topology": self.topology()})
        code, r = self.api("POST", "/api/provision/push", {})
        self.assertEqual(code, 409, r)
        code, s = self.api("GET", "/api/sync/state")
        self.assertTrue(s["conflict"])
        code, r = self.api("POST", "/api/provision/pull", {})
        self.assertEqual(code, 200, r)
        self.assertEqual(r["topology"]["name"], "Changed elsewhere")
        code, s = self.api("GET", "/api/sync/state")
        self.assertFalse(s["conflict"])
        self.assertFalse(s["dirty"])

    def test_6_port_details_and_library(self):
        topo = self.topology()
        topo["devices"][0]["ports"] = [{"name": "ether1", "kind": "copper", "form": "rj45", "speed": "2.5G", "poe": "out+"},
                                       {"name": "wifi1", "kind": "wifi", "form": "wifi", "band": "5 GHz", "std": "Wi-Fi 6 (ax)"}]
        topo["devices"].append({"id": "d_ph", "name": "phone", "type": "mobile", "x": 0, "y": 100,
                                "ports": [{"name": "wlan0", "kind": "wifi"}]})
        topo["devices"].append({"id": "d_lp", "name": "laptop", "type": "laptop", "x": 0, "y": 200,
                                "ports": [{"name": "wlan0", "kind": "wifi"}]})
        topo["links"] = [
            {"id": "l_w1", "a": {"device": "d_ph", "port": "wlan0"}, "b": {"device": "d_core", "port": "wifi1"}, "medium": "wireless", "ssid": "Home", "band": "5 GHz"},
            {"id": "l_w2", "a": {"device": "d_lp", "port": "wlan0"}, "b": {"device": "d_core", "port": "wifi1"}, "medium": "wireless", "ssid": "Home"},
        ]
        code, r = self.api("PUT", "/api/topology", {"topology": topo})
        self.assertEqual(code, 200, r)
        code, r = self.api("GET", "/api/topology")
        core = r["topology"]["devices"][0]
        self.assertEqual(core["ports"][0], {"name": "ether1", "kind": "copper", "form": "rj45", "speed": "2.5G", "poe": "out+"})
        self.assertEqual(core["ports"][1]["band"], "5 GHz")
        self.assertEqual(r["topology"]["links"][0]["ssid"], "Home")
        code, prev = self.api("GET", "/api/provision/preview/d_core")
        self.assertIn('comment="NC: 2 clients"', prev["config"], "one radio, two wireless clients")

        lib = {"hidden": ["cisco"], "libraries": [{"id": "my-gear", "name": "My gear", "gear": [
            {"id": "g_1", "model": "EX2300-24P", "short": "EX2300", "type": "switch", "vendor": "juniper", "vendorName": "Juniper",
             "groups": [{"n": 24, "prefix": "ge-0/0/", "start": "0", "form": "rj45", "speed": "1G", "poe": "out+"}],
             "ports": [{"name": "ge-0/0/0", "kind": "copper", "form": "rj45", "speed": "1G", "poe": "out+"}]},
            {"id": "bad id!", "model": "dropped"}]},
            {"id": "../evil", "name": "dropped"}]}
        code, r = self.api("PUT", "/api/library", {"library": lib})
        self.assertEqual(code, 200, r)
        self.assertEqual([l["id"] for l in r["library"]["libraries"]], ["my-gear"])
        self.assertEqual([g["model"] for g in r["library"]["libraries"][0]["gear"]], ["EX2300-24P"])
        code, r = self.api("GET", "/api/bootstrap")
        self.assertEqual(r["library"]["hidden"], ["cisco"])
        self.assertEqual(r["library"]["libraries"][0]["gear"][0]["ports"][0]["poe"], "out+")
        code, r = self.api("PUT", "/api/library", {"library": "nope"})
        self.assertEqual(code, 400)

    def test_5_setup_script(self):
        code, r = self.api("POST", "/api/provision/setup-script",
                           {"disk": "usb1", "ip": "172.20.0.2", "gateway": "172.20.0.1", "lanIp": "192.168.88.1", "port": 8088})
        self.assertEqual(code, 200)
        self.assertIn("/container add name=netcanvas", r["script"])
        self.assertIn("dst-address=192.168.88.1", r["script"])
        code, r = self.api("POST", "/api/provision/setup-script", {"ip": "not-an-ip"})
        self.assertEqual(code, 400)
        code, body = http("GET", self.base + "/provision_server.py")
        self.assertEqual(code, 200)
        self.assertIn("NetCanvas provision server", body)


class Units(unittest.TestCase):
    def test_ros_string_escaping(self):
        self.assertEqual(netcanvas.ros_str('a"b$c?d\\e'), '"a\\"b\\$c\\?d\\\\e"')

    def test_ssh_argv_uses_custom_port_and_rejects_option_injection(self):
        dev = {"ip": "10.0.0.5", "username": "root", "mgmt": {"ssh": 2222}}
        self.assertEqual(netcanvas.ssh_argv(dev), ["ssh", "-p", "2222", "-l", "root", "10.0.0.5"])
        with self.assertRaises(netcanvas.LaunchError):
            netcanvas.ssh_argv({"ip": "-oProxyCommand=evil"})
        with self.assertRaises(netcanvas.LaunchError):
            netcanvas.ssh_argv({"ip": "10.0.0.1", "mgmt": {"ssh": 70000}})

    def test_winbox_template(self):
        argv, used = netcanvas.expand_template("wine /x/winbox64.exe {address} {user}",
                                               {"address": "10.0.0.1:8299", "user": "admin", "host": "10.0.0.1", "port": "8299"})
        self.assertEqual(argv, ["wine", "/x/winbox64.exe", "10.0.0.1:8299", "admin"])
        self.assertTrue(used)

    def test_terminal_template_expands_cmd(self):
        argv, _ = netcanvas.expand_template("gnome-terminal --title {title} -- {cmd}", {"title": "core"}, cmd=["ssh", "x"])
        self.assertEqual(argv, ["gnome-terminal", "--title", "core", "--", "ssh", "x"])

    def test_web_url(self):
        self.assertEqual(netcanvas.web_url({"ip": "10.0.0.1", "mgmt": {"webScheme": "https", "web": 8443}}), "https://10.0.0.1:8443/")
        self.assertEqual(netcanvas.web_url({"ip": "10.0.0.1", "mgmt": {}}), "http://10.0.0.1/")


if __name__ == "__main__":
    unittest.main()
