/* NetCanvas gear libraries: the built-in vendor libraries plus helpers that merge in the
   user's own libraries (custom gear and imported .netcanvas-library.json files).
   Port layouts are a starting point; check your exact hardware revision and adjust in the Ports tab. */
'use strict';

/* pg(count, prefix, start, form, speed, poe|band, std) -> port group. start '' + count 1 = a single named port. */
const pg = (n, prefix, start, form, speed = '', extra = '', std = '') =>
  form === 'wifi' ? { n, prefix, start, form, speed, band: extra, std } : { n, prefix, start, form, speed, poe: extra };
const wifiRadios = (std, ...bands) => bands.map((b, i) => pg(1, 'wifi' + (i + 1), '', 'wifi', '', b, std));

const LIB_DEFAULTS = {
  ubiquiti: { username: 'ubnt', mgmt: { webScheme: 'https', web: 443 }, access: { winbox: false, ssh: true, web: true } },
  cisco:    { username: 'admin', mgmt: { webScheme: 'https', web: 443 }, access: { winbox: false, ssh: true, web: true } },
  tplink:   { username: 'admin', mgmt: { webScheme: 'https', web: 443 }, access: { winbox: false, ssh: true, web: true } },
};

const UBIQUITI_GEAR = [
  // gateways
  { model: 'UDM-Pro', short: 'UDM-Pro', type: 'router', notes: 'Port 9 = WAN, 10 = SFP+ WAN, 11 = SFP+ LAN',
    groups: [pg(8, 'port', 1, 'rj45', '1G'), pg(1, 'port', 9, 'rj45', '1G'), pg(2, 'port', 10, 'sfp+', '10G')] },
  { model: 'UDM-SE', short: 'UDM-SE', type: 'router', notes: 'Port 9 = 2.5G WAN, 10 = SFP+ WAN, 11 = SFP+ LAN',
    groups: [pg(6, 'port', 1, 'rj45', '1G', 'out'), pg(2, 'port', 7, 'rj45', '1G', 'out+'), pg(1, 'port', 9, 'rj45', '2.5G'), pg(2, 'port', 10, 'sfp+', '10G')] },
  { model: 'UDM-Pro-Max', short: 'UDM-ProMax', type: 'router',
    groups: [pg(8, 'port', 1, 'rj45', '1G'), pg(1, 'port', 9, 'rj45', '2.5G'), pg(2, 'port', 10, 'sfp+', '10G')] },
  { model: 'UCG-Ultra', short: 'UCG-Ultra', type: 'router', notes: 'Port 5 = 2.5G WAN',
    groups: [pg(4, 'port', 1, 'rj45', '1G'), pg(1, 'port', 5, 'rj45', '2.5G')] },
  { model: 'UCG-Max', short: 'UCG-Max', type: 'router', groups: [pg(5, 'port', 1, 'rj45', '2.5G')] },
  { model: 'UDR (Dream Router)', short: 'UDR', type: 'router', notes: 'Port 5 = WAN',
    groups: [pg(2, 'port', 1, 'rj45', '1G'), pg(2, 'port', 3, 'rj45', '1G', 'out'), pg(1, 'port', 5, 'rj45', '1G'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'UX (Express)', short: 'UX', type: 'router',
    groups: [pg(1, 'wan', '', 'rj45', '1G'), pg(1, 'lan', '', 'rj45', '1G'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  // switches
  { model: 'USW-Flex-Mini', short: 'FlexMini', type: 'switch', groups: [pg(1, 'port', 1, 'rj45', '1G', 'in'), pg(4, 'port', 2, 'rj45', '1G')] },
  { model: 'USW-Lite-8-PoE', short: 'USW-Lite8', type: 'switch', groups: [pg(4, 'port', 1, 'rj45', '1G', 'out+'), pg(4, 'port', 5, 'rj45', '1G')] },
  { model: 'USW-Lite-16-PoE', short: 'USW-Lite16', type: 'switch', groups: [pg(8, 'port', 1, 'rj45', '1G', 'out+'), pg(8, 'port', 9, 'rj45', '1G')] },
  { model: 'USW-24-PoE', short: 'USW-24P', type: 'switch', groups: [pg(16, 'port', 1, 'rj45', '1G', 'out+'), pg(8, 'port', 17, 'rj45', '1G'), pg(2, 'port', 25, 'sfp', '1G')] },
  { model: 'USW-Pro-24-PoE', short: 'USW-Pro24P', type: 'switch', groups: [pg(16, 'port', 1, 'rj45', '1G', 'out+'), pg(8, 'port', 17, 'rj45', '1G', 'out++'), pg(2, 'port', 25, 'sfp+', '10G')] },
  { model: 'USW-Pro-48-PoE', short: 'USW-Pro48P', type: 'switch', groups: [pg(40, 'port', 1, 'rj45', '1G', 'out+'), pg(8, 'port', 41, 'rj45', '1G', 'out++'), pg(4, 'port', 49, 'sfp+', '10G')] },
  { model: 'USW-Enterprise-8-PoE', short: 'USW-Ent8P', type: 'switch', groups: [pg(8, 'port', 1, 'rj45', '2.5G', 'out+'), pg(2, 'port', 9, 'sfp+', '10G')] },
  { model: 'USW-Aggregation', short: 'USW-Agg', type: 'switch', groups: [pg(8, 'port', 1, 'sfp+', '10G')] },
  { model: 'USW-Pro-Aggregation', short: 'USW-ProAgg', type: 'switch', groups: [pg(28, 'port', 1, 'sfp+', '10G'), pg(4, 'port', 29, 'sfp28', '25G')] },
  // access points
  { model: 'U6-Lite', short: 'U6-Lite', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'U6+', short: 'U6+', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'U6-Pro', short: 'U6-Pro', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'U6-Mesh', short: 'U6-Mesh', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'U6-Enterprise', short: 'U6-Ent', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '2.5G', 'in'), ...wifiRadios('Wi-Fi 6E', '2.4 GHz', '5 GHz', '6 GHz')] },
  { model: 'U7-Pro', short: 'U7-Pro', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '2.5G', 'in'), ...wifiRadios('Wi-Fi 7 (be)', '2.4 GHz', '5 GHz', '6 GHz')] },
  { model: 'UAP-AC-Lite', short: 'AC-Lite', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 5 (ac)', '2.4 GHz', '5 GHz')] },
  { model: 'NanoStation 5AC', short: 'NS-5AC', type: 'ap', notes: 'airMAX point-to-point / sector radio',
    groups: [pg(1, 'main', '', 'rj45', '1G', 'in'), pg(1, 'secondary', '', 'rj45', '1G'), ...wifiRadios('Wi-Fi 5 (ac)', '5 GHz')] },
  { model: 'UCK-G2-Plus (Cloud Key)', short: 'CloudKey', type: 'server', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in')] },
];

const CISCO_GEAR = [
  { model: 'C9200L-24P-4G', short: 'C9200L-24P', type: 'switch', groups: [pg(24, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(4, 'Gi1/1/', 1, 'sfp', '1G')] },
  { model: 'C9200L-48P-4X', short: 'C9200L-48P', type: 'switch', groups: [pg(48, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(4, 'Te1/1/', 1, 'sfp+', '10G')] },
  { model: 'C9300-48P + NM-8X', short: 'C9300-48P', type: 'switch', groups: [pg(48, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(8, 'Te1/1/', 1, 'sfp+', '10G')] },
  { model: 'C1000-8P-2G-L', short: 'C1000-8P', type: 'switch', groups: [pg(8, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(2, 'Gi1/0/', 9, 'combo', '1G')] },
  { model: 'C1000-24P-4G-L', short: 'C1000-24P', type: 'switch', groups: [pg(24, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(4, 'Gi1/0/', 25, 'sfp', '1G')] },
  { model: 'C1000-48P-4X-L', short: 'C1000-48P', type: 'switch', groups: [pg(48, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(4, 'Te1/0/', 49, 'sfp+', '10G')] },
  { model: 'CBS350-24P-4G', short: 'CBS350-24P', type: 'switch', groups: [pg(24, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(4, 'Gi1/0/', 25, 'sfp', '1G')] },
  { model: 'WS-C2960X-48FPS-L', short: 'C2960X-48', type: 'switch', groups: [pg(48, 'Gi1/0/', 1, 'rj45', '1G', 'out+'), pg(4, 'Gi1/0/', 49, 'sfp', '1G')] },
  { model: 'Nexus 93180YC-FX', short: 'N9K-93180', type: 'switch', groups: [pg(48, 'Eth1/', 1, 'sfp28', '25G'), pg(6, 'Eth1/', 49, 'qsfp28', '100G')] },
  { model: 'ISR 4331', short: 'ISR4331', type: 'router', groups: [pg(2, 'Gi0/0/', 0, 'combo', '1G'), pg(1, 'Gi0/0/', 2, 'rj45', '1G')] },
  { model: 'C1111-8P', short: 'C1111', type: 'router', notes: 'Gi0/0/x = WAN, Gi0/1/x = LAN switch ports',
    groups: [pg(1, 'Gi0/0/', 0, 'combo', '1G'), pg(1, 'Gi0/0/', 1, 'rj45', '1G'), pg(8, 'Gi0/1/', 0, 'rj45', '1G')] },
  { model: 'Firepower 1010', short: 'FPR1010', type: 'firewall', groups: [pg(6, 'Eth1/', 1, 'rj45', '1G'), pg(2, 'Eth1/', 7, 'rj45', '1G', 'out+')] },
  { model: 'Firepower 1120', short: 'FPR1120', type: 'firewall', groups: [pg(8, 'Eth1/', 1, 'rj45', '1G'), pg(4, 'Eth1/', 9, 'sfp', '1G')] },
  { model: 'ASA 5506-X', short: 'ASA5506', type: 'firewall', groups: [pg(8, 'Gi1/', 1, 'rj45', '1G')] },
  { model: 'Meraki MX68', short: 'MX68', type: 'firewall', notes: 'Ports 11–12 are PoE+',
    groups: [pg(2, 'wan', 1, 'rj45', '1G'), pg(8, 'port', 3, 'rj45', '1G'), pg(2, 'port', 11, 'rj45', '1G', 'out+')] },
  { model: 'Meraki MR36', short: 'MR36', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'Meraki MR46', short: 'MR46', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '2.5G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'Catalyst 9120AXI', short: 'C9120AXI', type: 'ap', groups: [pg(1, 'Gi0', '', 'rj45', '2.5G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'Catalyst 9130AXI', short: 'C9130AXI', type: 'ap', groups: [pg(1, 'Gi0', '', 'rj45', '5G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
];

const TPLINK_GEAR = [
  { model: 'ER605', short: 'ER605', type: 'router', notes: 'Port 1 = SFP WAN, 2 = WAN, 3–5 = WAN/LAN, 6 = LAN',
    groups: [pg(1, 'port', 1, 'sfp', '1G'), pg(5, 'port', 2, 'rj45', '1G')] },
  { model: 'Archer AX55', short: 'AX55', type: 'router', groups: [pg(1, 'wan', '', 'rj45', '1G'), pg(4, 'lan', 1, 'rj45', '1G'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'Archer AX73', short: 'AX73', type: 'router', groups: [pg(1, 'wan', '', 'rj45', '1G'), pg(4, 'lan', 1, 'rj45', '1G'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'Deco X50', short: 'DecoX50', type: 'ap', groups: [pg(3, 'port', 1, 'rj45', '1G'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'TL-SG105', short: 'SG105', type: 'switch', groups: [pg(5, 'port', 1, 'rj45', '1G')] },
  { model: 'TL-SG108', short: 'SG108', type: 'switch', groups: [pg(8, 'port', 1, 'rj45', '1G')] },
  { model: 'TL-SG108PE', short: 'SG108PE', type: 'switch', groups: [pg(4, 'port', 1, 'rj45', '1G', 'out'), pg(4, 'port', 5, 'rj45', '1G')] },
  { model: 'TL-SG1024D', short: 'SG1024D', type: 'switch', groups: [pg(24, 'port', 1, 'rj45', '1G')] },
  { model: 'TL-SG2210P', short: 'SG2210P', type: 'switch', groups: [pg(8, 'port', 1, 'rj45', '1G', 'out+'), pg(2, 'port', 9, 'sfp', '1G')] },
  { model: 'TL-SG2428P', short: 'SG2428P', type: 'switch', groups: [pg(24, 'port', 1, 'rj45', '1G', 'out+'), pg(4, 'port', 25, 'sfp', '1G')] },
  { model: 'TL-SG3428', short: 'SG3428', type: 'switch', groups: [pg(24, 'port', 1, 'rj45', '1G'), pg(4, 'port', 25, 'sfp', '1G')] },
  { model: 'TL-SG3428X', short: 'SG3428X', type: 'switch', groups: [pg(24, 'port', 1, 'rj45', '1G'), pg(4, 'port', 25, 'sfp+', '10G')] },
  { model: 'TL-SG3428XMP', short: 'SG3428XMP', type: 'switch', groups: [pg(24, 'port', 1, 'rj45', '1G', 'out+'), pg(4, 'port', 25, 'sfp+', '10G')] },
  { model: 'TL-SG3210XHP-M2', short: 'SG3210XHP', type: 'switch', groups: [pg(8, 'port', 1, 'rj45', '2.5G', 'out+'), pg(2, 'port', 9, 'sfp+', '10G')] },
  { model: 'TL-SX3008F', short: 'SX3008F', type: 'switch', groups: [pg(8, 'port', 1, 'sfp+', '10G')] },
  { model: 'TL-SX3016F', short: 'SX3016F', type: 'switch', groups: [pg(16, 'port', 1, 'sfp+', '10G')] },
  { model: 'EAP225', short: 'EAP225', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 5 (ac)', '2.4 GHz', '5 GHz')] },
  { model: 'EAP610', short: 'EAP610', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'EAP650', short: 'EAP650', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'EAP670', short: 'EAP670', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '2.5G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')] },
  { model: 'EAP772', short: 'EAP772', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '2.5G', 'in'), ...wifiRadios('Wi-Fi 7 (be)', '2.4 GHz', '5 GHz', '6 GHz')] },
  { model: 'EAP773', short: 'EAP773', type: 'ap', groups: [pg(1, 'eth0', '', 'rj45', '10G', 'in'), ...wifiRadios('Wi-Fi 7 (be)', '2.4 GHz', '5 GHz', '6 GHz')] },
  { model: 'OC200 (Omada controller)', short: 'OC200', type: 'server', groups: [pg(1, 'port', 1, 'rj45', '1G', 'in'), pg(1, 'port', 2, 'rj45', '1G')] },
];

const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';

function buildLib(id, name, vendor, gear) {
  return { id, name, vendor, builtin: true, gear: gear.map(x => ({ id: slug(x.model), vendor, ...x })) };
}

const BUILTIN_LIBS = [
  buildLib('mikrotik', 'MikroTik', 'mikrotik', Object.entries(MIKROTIK_MODELS).map(([model, m]) => ({
    model, short: m.short, type: m.type, ports: enrichPorts(expandPorts(m.ports), m),
    palette: PALETTE_MIKROTIK.includes(model) }))),
  buildLib('ubiquiti', 'Ubiquiti', 'ubiquiti', UBIQUITI_GEAR),
  buildLib('cisco', 'Cisco', 'cisco', CISCO_GEAR),
  buildLib('tplink', 'TP-Link', 'tplink', TPLINK_GEAR),
];

/* ---- registry: built-in + the user's libraries (S.library from /api/library) ---- */
function userLibs() { return (typeof S !== 'undefined' && S.library?.libraries) || []; }
function allLibraries() { return [...BUILTIN_LIBS, ...userLibs()]; }
function hiddenLibs() { return new Set((typeof S !== 'undefined' && S.library?.hidden) || []); }
function visibleLibraries() { const h = hiddenLibs(); return allLibraries().filter(l => !h.has(l.id)); }
const gearKey = (lib, gr) => lib.id + '::' + gr.id;
function findGear(key) {
  const [lid, gid] = String(key || '').split('::');
  const lib = allLibraries().find(l => l.id === lid);
  const gr = lib && lib.gear.find(x => x.id === gid);
  return gr ? { lib, gear: gr } : null;
}
/* Look up gear for an existing device (vendor + model name). */
function gearFor(vendor, model) {
  if (!model) return null;
  for (const lib of allLibraries()) {
    const gr = lib.gear.find(x => x.model === model && (x.vendor || lib.vendor || '') === (vendor || ''));
    if (gr) return { lib, gear: gr };
  }
  return null;
}
function gearPorts(gr) {
  if (Array.isArray(gr.ports) && gr.ports.length) return enrichPorts(gr.ports.map(p => Object.assign({}, p)));
  return expandGroups(gr.groups || []);
}
function gearVendor(lib, gr) { return gr.vendor || lib.vendor || ''; }
function vendorLabel(k) {
  if (!k) return '';
  if (VENDORS[k]) return VENDORS[k];
  for (const lib of userLibs()) for (const gr of lib.gear) if (gr.vendor === k && gr.vendorName) return gr.vendorName;
  return k;
}
/* Vendors offered in pickers: the fixed list plus any vendor used by the user's own gear or the current map. */
function vendorChoices(extra = []) {
  const out = Object.assign({}, VENDORS);
  for (const lib of userLibs()) for (const gr of lib.gear) if (gr.vendor && !out[gr.vendor]) out[gr.vendor] = gr.vendorName || gr.vendor;
  for (const v of extra) if (v && !out[v]) out[v] = vendorLabel(v);
  return out;
}
function portSummary(ports) {
  const by = new Map();
  for (const p of ports) {
    const f = p.form || inferPort(p.name).form;
    const k = f === 'wifi' ? 'Wi-Fi' : `${p.speed || ''} ${FORMS[f]?.label.replace(' (copper)', '') || f}`.trim();
    by.set(k, (by.get(k) || 0) + 1);
  }
  const poe = ports.filter(p => p.poe && p.poe !== 'in').length;
  return [...by].map(([k, n]) => `${n}× ${k}`).join(', ') + (poe ? ` · ${poe} PoE` : '');
}
