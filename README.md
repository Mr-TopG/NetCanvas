# NetCanvas

Draw your network on a canvas, then click any device to manage it. You can open **WinBox**, an **SSH** terminal or the device's **web UI** on whatever ports it actually listens on. You can build your own gear with exact port counts, types and speeds, pick models from vendor libraries (MikroTik, Ubiquiti, Cisco, TP-Link), and connect phones and laptops over Wi-Fi. MikroTik routers can also **auto-provision** their config from a small server that runs on the router itself.

NetCanvas runs locally: a Python server bound to `127.0.0.1` plus a browser window. It uses only the Python standard library. There are no npm packages, no build step and nothing to install.

## Contents

- [Quick start](#quick-start)
- [Drawing your network](#drawing-your-network)
- [Custom gear](#custom-gear)
- [Gear libraries](#gear-libraries)
- [Wireless](#wireless)
- [Managing devices](#managing-devices)
- [Provisioning MikroTik routers](#provisioning-mikrotik-routers)
- [Import, export and where data lives](#import-export-and-where-data-lives)
- [Security](#security)
- [Development](#development)

## Quick start

Requirements: Linux, Python 3 (developed and tested on 3.12), and a browser. If Chrome, Chromium, Brave, Edge or Vivaldi is installed, NetCanvas opens in its own app window. Otherwise it opens in your default browser.

```bash
git clone git@github.com:Mr-TopG/NetCanvas.git
cd NetCanvas
./netcanvas
```

This opens <http://127.0.0.1:8770>. Running `./netcanvas` again while it is already running just opens another window.

To add NetCanvas to your app menu and get a `netcanvas` command in `~/.local/bin`:

```bash
./install.sh
```

Options:

| Option | Default | |
|---|---|---|
| `--port` | `8770` (or `$NETCANVAS_PORT`) | Port on 127.0.0.1 |
| `--data-dir` | `~/.local/share/netcanvas` | Topology, gear library, backups |
| `--config-dir` | `~/.config/netcanvas` | Settings |
| `--no-browser` | off | Start the server without opening a window |

## Drawing your network

- **Add devices:** drag them from the palette on the left, or click one to drop it in the middle of the view.
- **Cables:** drag from the blue ● handle on one device to another device, then pick the exact port on each end. Ports that are already cabled are greyed out, and the speed defaults to the slower of the two ports. You can also connect from a device's **Ports** tab.
- **Cable details:** each cable has a medium (copper, fiber, DAC, wireless or VPN, picked from the port types), a speed, a label and a *disconnected / planned* flag. Port names appear at both ends of the cable, and a port that isn't set shows as **?**. Parallel cables, such as an LACP pair, are drawn side by side. Lines get thicker at 10G and above.
- **Zones:** the Zone tool draws labelled areas for a rack, site or VLAN. Moving a zone moves the devices inside it (hold Alt to move only the zone).
- **Editing:** undo and redo, copy and paste, duplicate, box-select (Shift+drag), align, snap to grid, search (Ctrl+F) and fit to screen (F).

## Custom gear

Click **+ Custom gear…** in the palette to describe any device:

1. Set the **vendor** (any name, such as Juniper or Aruba), the **model**, a **short label** for the map and the **device type**.
2. Add **port groups**. Each row is one set of identical ports:

   | Field | Choices |
   |---|---|
   | Count | 1–512 |
   | Type | RJ45, Combo RJ45/SFP, SFP, SFP+, SFP28, QSFP+, QSFP28, Wi-Fi radio |
   | Speed | 10M, 100M, 1G, 2.5G, 5G, 10G, 25G, 40G, 50G, 100G, 400G |
   | PoE | none, PoE in (powered), PoE / PoE+ / PoE++ out |
   | Wi-Fi radios | band (2.4 / 5 / 6 GHz, dual- or tri-band, 60 GHz) and standard (Wi-Fi 4–7) instead of speed and PoE |
   | Name, From # | prefix and first number: `ge-0/0/` from `0` gives `ge-0/0/0`, `ge-0/0/1`, … Leave *From #* empty on a single port to name it exactly, e.g. `wan` |

   Presets give you a starting layout (5-port router, 8-port switch, 24 + 4 SFP, 48 PoE + 4 SFP+, 16 SFP+, Wi-Fi AP, phone or laptop). A live preview lists every port name and warns about duplicates.
3. Choose which **library** to save it in, then click **Save gear** or **Save & add to map**.

You can also start from an existing device:

- **Ports → Port builder…** edits one device's ports with the same editor. Ports that keep their name keep their cables.
- **Ports → Save as custom gear…** (or right-click → *Save as custom gear…*) turns a device you've set up into reusable gear.
- **Ports → Edit names…** is the quick text editor: one port per line, ranges like `ether1-8` work.

## Gear libraries

The palette has a library picker and a **Search gear…** box that searches every library at once. Picking a model in a device's **Settings → Model** gives it that model's real ports.

Built-in libraries:

| Library | Models | Examples |
|---|---|---|
| MikroTik | 24 | RB5009, CCR2004/2116/2216, CRS3xx, hAP/cAP/wAP, hEX, L009, CHR. Interface names match RouterOS (`ether1`, `sfp-sfpplus1`, `sfp28-1`, `wifi1`) so provisioning comments land on the right ports |
| Ubiquiti | 25 | UDM Pro / SE / Pro Max, Cloud Gateway Ultra / Max, Dream Router, USW Lite / Pro / Enterprise / Aggregation, U6 / U7 APs, NanoStation |
| Cisco | 19 | Catalyst 9200L / 9300 / 1000 / 2960-X, CBS350, Nexus 93180YC-FX, ISR 4331, C1111, Firepower 1010 / 1120, ASA 5506-X, Meraki MX68 / MR36 / MR46, Catalyst 9120 / 9130 APs |
| TP-Link | 23 | ER605, Archer AX55 / AX73, Deco X50, TL-SG / SX switches (Omada and unmanaged), EAP225 – EAP773, OC200 |

> Built-in port layouts are a starting point. Hardware revisions differ, so check yours and adjust with **Customize** or **Port builder…**.

**Manage** (next to *Gear library*) opens the library manager. There you can:

- show or hide each library in the palette
- create libraries of your own and rename or delete them
- **Customize** a built-in model, which saves an editable copy to your library (for example a switch with a different uplink module)
- edit, duplicate or delete your own gear
- **Export** any library to a `.netcanvas-library.json` file, and **Import** one someone shared

### Library file format

```json
{
  "format": "netcanvas-library",
  "version": 1,
  "name": "Juniper",
  "vendor": "juniper",
  "gear": [
    {
      "model": "EX2300-24P",
      "short": "EX2300",
      "type": "switch",
      "groups": [
        { "n": 24, "prefix": "ge-0/0/", "start": "0", "form": "rj45", "speed": "1G", "poe": "out+" },
        { "n": 4, "prefix": "xe-0/1/", "start": "0", "form": "sfp+", "speed": "10G" }
      ]
    }
  ]
}
```

- `type` is one of `router`, `switch`, `firewall`, `server`, `ap`, `pc`, `laptop`, `mobile`, `tablet`, `nas`, `cloud`, `camera`, `phone`, `printer`, `generic`.
- `form` is one of `rj45`, `combo`, `sfp`, `sfp+`, `sfp28`, `qsfp+`, `qsfp28`, `wifi`. Wi-Fi groups use `band` and `std` instead of `speed` and `poe`.
- Instead of `groups`, a gear entry can list `ports` explicitly as `[{ "name": "eth0", "form": "rj45", "speed": "1G" }, …]` or as a plain string like `"ether1-8,sfp1"`.

## Wireless

- **Phone (Wi-Fi)**, **Tablet** and **Laptop** connect over Wi-Fi. Drag their ● handle onto an access point, or right-click → **Join Wi-Fi…**. The client's Wi-Fi port and the AP's 5 GHz radio are picked for you.
- From the AP's side, use right-click → **Add wireless client…**, or **Add client** next to a radio in its **Ports** tab.
- One radio can hold any number of clients. The AP's **Ports** tab lists them per radio.
- Wireless links have an **SSID** (with suggestions from SSIDs you've already used) and a **band**. They're drawn as dashed purple lines with a Wi-Fi mark and *SSID · band*.
- Any device with a Wi-Fi radio port works as an access point, including APs from the libraries, MikroTik hAP and Ubiquiti Dream Router.

## Managing devices

Click a device to open its **Manage** tab, or double-click it to run its main action.

- **WinBox** is auto-detected on your `PATH` and in common install folders such as `~/.apps/WinBox`, `~/Applications/WinBox` and `/opt/winbox`. It opens as `WinBox <host[:port]> <user>`, so a non-default WinBox port just works. You can set a custom command in **Settings → Launchers**, e.g. `wine ~/winbox64.exe {address} {user}`.
- **SSH** opens in your terminal (gnome-terminal, ptyxis, konsole, kitty, alacritty and others are detected) as `ssh -p <port> -l <user> <host>`, using your normal `~/.ssh/config` and keys. If the connection fails, the window stays open so you can read the error.
- **Web / WebFig** opens over http or https on any port.
- Each device has its own WinBox, SSH and web ports under **Settings → Management**. Library gear comes with sensible defaults, such as https for UniFi, Cisco and Omada.
- The status dot comes from a ping every 30 s. You can change or disable this in Settings.

Passwords are never stored. WinBox and SSH ask for them, or you can use SSH keys.

## Provisioning MikroTik routers

`provision/provision_server.py` is a single stdlib-only Python file. It does two things:

1. **Topology sync.** Laptops push and pull the whole map with an admin token. With *auto-sync* on, every edit is pushed within a couple of seconds, and remote changes are pulled every 20 s. If both sides changed, you're asked which one to keep. Your version is always backed up first.
2. **Router config.** Each MikroTik with *Auto-provision* turned on gets a generated RouterOS script:
   - `/system identity` set to the device name
   - interface comments built from your cabling, e.g. `sfp-sfpplus1` → `NC: CRS326-1 sfp-sfpplus1` (stale `NC:` comments are cleared, and a Wi-Fi radio with several clients gets `NC: 3 clients`)
   - your own RouterOS config for that device

The router runs a small scheduler script, every 5 minutes and at boot. It asks for the config version and runs `/import` only when the version changed, then reports back. The **Provision** tab shows *in sync*, *update pending* or *import failed* and the last check-in time. Each router has its own key, so one router can't read another's config.

### Hosting it on a MikroTik (e.g. RB5009)

1. In NetCanvas open **Settings → Provisioning**. Generate an admin token, fill in *Host it on a MikroTik* (storage such as `usb1`, the container IP, and your LAN IP for dst-nat), then click **Generate RouterOS script**.
2. On the router, install the `container` package and run `/system/device-mode/update container=yes`. This needs one physical button press.
3. Paste the generated script. Upload `provision_server.py` (from Settings or `provision/`) into `usb1/netcanvas/app/`, either with WinBox → Files or with `scp`.
4. In NetCanvas set **Server URL** to `http://<router-lan-ip>:8088` and turn on auto-sync.
5. For each router, open its **Provision** tab, tick *Auto-provision*, write its config, click **Router setup script** and paste the result into that router's terminal once. The RB5009 can provision itself too.

The container uses the stock `python:3.12-alpine` image (multi-arch, about 20 MB), so there's no image to build. You can also run the server on any Linux machine:

```bash
python3 provision/provision_server.py --port 8088 --data ./data --token <token>
```

> Configs run again whenever they change, so write idempotent RouterOS commands (`set …`, or guard `add` with `:if ([:len [find …]] = 0) do={…}`).
> RouterOS 7.20+ renamed container mounts and envs to *lists*. If `mounts add name=` is rejected, see the comment in the generated script.

## Import, export and where data lives

Everything saves automatically:

| What | Where |
|---|---|
| Topology | `~/.local/share/netcanvas/topology.json` |
| Custom gear and imported libraries | `~/.local/share/netcanvas/library.json` |
| Backups (before every import, pull or new map; last 30 kept) | `~/.local/share/netcanvas/backups/` |
| Settings | `~/.config/netcanvas/settings.json` |

- **Export** saves the whole topology as `.netcanvas.json`, **including provisioning keys, so keep the file private**. **Import** replaces the current map after backing up the old one.
- **SVG** exports the drawing as an image.
- Devices store their own ports, so a map stays complete on another laptop even if that laptop doesn't have your custom gear library.

## Security

- The app listens only on `127.0.0.1`. The API rejects foreign `Host` and `Origin` headers (DNS rebinding, cross-site requests) and requires a custom `X-NetCanvas` header, so a web page can't make it launch programs.
- Launch commands are built from the saved topology as argument lists, never through a shell. Hostnames and usernames starting with `-` are rejected.
- The provision server uses plain HTTP, so run it on a management VLAN. The admin token and per-device keys are compared in constant time.

## Development

```text
netcanvas.py                  local server: API, storage, launchers, provisioning sync
netcanvas                     launcher script
install.sh                    app-menu entry and ~/.local/bin/netcanvas
provision/provision_server.py provision server (runs on a router or any Linux machine)
web/index.html                UI shell
web/catalog.js                device types, icons, port types and speeds, MikroTik models
web/libraries.js              built-in Ubiquiti / Cisco / TP-Link libraries and the gear registry
web/app.js                    canvas, inspector, cables, Wi-Fi, palette, settings, sync
web/gear.js                   custom gear builder and library manager
web/app.css, canvas.css       styles (canvas.css is also embedded in SVG exports)
tests/test_e2e.py             end-to-end tests: app + provision server + simulated router
```

Run the tests:

```bash
python3 -m unittest discover -s tests -v
```

To try changes without touching your real map, start a second copy on another port with its own data:

```bash
python3 netcanvas.py --port 8771 --data-dir /tmp/nc-data --config-dir /tmp/nc-conf
```

Set `NETCANVAS_DEBUG=1` to log every HTTP request.
