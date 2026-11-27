/* NetCanvas device catalog: device types, MikroTik model port layouts, icons. */
'use strict';

const TYPES = {
  router:   { label: 'Router',       prefix: 'router',  color: '#2f6fdb', ports: 'ether1-5',          ssh: true,  web: true },
  switch:   { label: 'Switch',       prefix: 'switch',  color: '#14917d', ports: 'port1-24',          ssh: true,  web: true },
  firewall: { label: 'Firewall',     prefix: 'fw',      color: '#cf4b37', ports: 'port1-8',           ssh: true,  web: true },
  server:   { label: 'Server',       prefix: 'server',  color: '#56617a', ports: 'eth0-1',            ssh: true,  web: false },
  ap:       { label: 'Access point', prefix: 'ap',      color: '#7c55e6', ports: 'eth0,wlan0',        ssh: true,  web: true },
  pc:       { label: 'PC',           prefix: 'pc',      color: '#2b7aa8', ports: 'eth0',              ssh: false, web: false },
  laptop:   { label: 'Laptop',       prefix: 'laptop',  color: '#2b7aa8', ports: 'eth0,wlan0',        ssh: false, web: false },
  nas:      { label: 'NAS',          prefix: 'nas',     color: '#b26b12', ports: 'eth0-1',            ssh: true,  web: true },
  cloud:    { label: 'Internet/ISP', prefix: 'isp',     color: '#7887a1', ports: 'wan',               ssh: false, web: false },
  camera:   { label: 'Camera',       prefix: 'cam',     color: '#4a5363', ports: 'eth0',              ssh: false, web: true },
  phone:    { label: 'IP phone',     prefix: 'phone',   color: '#4a5363', ports: 'eth0,pc',           ssh: false, web: true },
  mobile:   { label: 'Phone (Wi-Fi)', prefix: 'phone',  color: '#2b7aa8', ports: 'wlan0',             ssh: false, web: false },
  tablet:   { label: 'Tablet',       prefix: 'tablet',  color: '#2b7aa8', ports: 'wlan0',             ssh: false, web: false },
  printer:  { label: 'Printer',      prefix: 'printer', color: '#626a78', ports: 'eth0',              ssh: false, web: true },
  generic:  { label: 'Other device', prefix: 'device',  color: '#626a78', ports: 'eth0',              ssh: true,  web: true },
};

/* MikroTik models: interface names match RouterOS default-name so provisioning
   comments land on the right ports. */
const MIKROTIK_MODELS = {
  'RB5009UG+S+IN':      { short: 'RB5009',  type: 'router', ports: 'ether1-8,sfp-sfpplus1', speeds: { ether1: '2.5G' } },
  'RB5009UPr+S+IN':     { short: 'RB5009P', type: 'router', ports: 'ether1-8,sfp-sfpplus1', speeds: { ether1: '2.5G' }, poe: 'out' },
  'CCR2004-1G-12S+2XS': { short: 'CCR2004', type: 'router', ports: 'ether1,sfp-sfpplus1-12,sfp28-1-2' },
  'CCR2004-16G-2S+':    { short: 'CCR2004', type: 'router', ports: 'ether1-16,sfp-sfpplus1-2' },
  'CCR2116-12G-4S+':    { short: 'CCR2116', type: 'router', ports: 'ether1-13,sfp-sfpplus1-4' },
  'CCR2216-1G-12XS-2XQ':{ short: 'CCR2216', type: 'router', ports: 'ether1,sfp28-1-12,qsfp28-1-1,qsfp28-2-1' },
  'L009UiGS-RM':        { short: 'L009',    type: 'router', ports: 'ether1-8,sfp1' },
  'hEX (RB750Gr3)':     { short: 'hEX',     type: 'router', ports: 'ether1-5' },
  'hEX S (RB760iGS)':   { short: 'hEXS',    type: 'router', ports: 'ether1-5,sfp1' },
  'hEX refresh (E50UG)':{ short: 'hEX',     type: 'router', ports: 'ether1-5' },
  'hAP ax3':            { short: 'hAPax3',  type: 'ap',     ports: 'ether1-5,wifi1-2' },
  'hAP ax2':            { short: 'hAPax2',  type: 'ap',     ports: 'ether1-5,wifi1-2' },
  'hAP ac2':            { short: 'hAPac2',  type: 'ap',     ports: 'ether1-5,wlan1-2' },
  'cAP ax':             { short: 'cAPax',   type: 'ap',     ports: 'ether1-2,wifi1-2' },
  'wAP ax':             { short: 'wAPax',   type: 'ap',     ports: 'ether1,wifi1-2' },
  'CRS326-24G-2S+':     { short: 'CRS326',  type: 'switch', ports: 'ether1-24,sfp-sfpplus1-2' },
  'CRS328-24P-4S+':     { short: 'CRS328',  type: 'switch', ports: 'ether1-24,sfp-sfpplus1-4', poe: 'out' },
  'CRS310-8G+2S+':      { short: 'CRS310',  type: 'switch', ports: 'ether1-8,sfp-sfpplus1-2', speed: '2.5G' },
  'CRS309-1G-8S+':      { short: 'CRS309',  type: 'switch', ports: 'ether1,sfp-sfpplus1-8' },
  'CRS317-1G-16S+':     { short: 'CRS317',  type: 'switch', ports: 'ether1,sfp-sfpplus1-16' },
  'CRS305-1G-4S+':      { short: 'CRS305',  type: 'switch', ports: 'ether1,sfp-sfpplus1-4' },
  'CRS304-4XG':         { short: 'CRS304',  type: 'switch', ports: 'ether1-5', speed: '10G', speeds: { ether5: '1G' } },
  'CSS610-8G-2S+':      { short: 'CSS610',  type: 'switch', ports: 'ether1-8,sfp-sfpplus1-2' },
  'CHR (virtual)':      { short: 'CHR',     type: 'router', ports: 'ether1-4' },
};

/* Which MikroTik models show directly in the palette (the rest are in the model dropdown). */
const PALETTE_MIKROTIK = ['RB5009UG+S+IN', 'CCR2004-1G-12S+2XS', 'CRS326-24G-2S+', 'CRS309-1G-8S+', 'CRS310-8G+2S+', 'hAP ax3', 'cAP ax', 'hEX (RB750Gr3)', 'CHR (virtual)'];

const VENDORS = { '': '—', mikrotik: 'MikroTik', cisco: 'Cisco', ubiquiti: 'Ubiquiti', tplink: 'TP-Link',
  linux: 'Linux', proxmox: 'Proxmox', truenas: 'TrueNAS', windows: 'Windows', other: 'Other' };

const MEDIA = { copper: 'Copper', fiber: 'Fiber', dac: 'DAC', wireless: 'Wireless', vpn: 'VPN / tunnel' };
const SPEEDS = ['', '10M', '100M', '1G', '2.5G', '5G', '10G', '25G', '40G', '50G', '100G', '400G'];
const speedRank = s => { const m = /^([\d.]+)([MG])$/.exec(s || ''); return m ? Number(m[1]) * (m[2] === 'G' ? 1000 : 1) : 0; };

/* Physical port types for the gear builder. kind drives the colour dot and the cable medium. */
const FORMS = {
  rj45:     { label: 'RJ45 (copper)',  kind: 'copper', speed: '1G' },
  combo:    { label: 'Combo RJ45/SFP', kind: 'copper', speed: '1G' },
  sfp:      { label: 'SFP',            kind: 'sfp',    speed: '1G' },
  'sfp+':   { label: 'SFP+',           kind: 'sfp',    speed: '10G' },
  sfp28:    { label: 'SFP28',          kind: 'sfp',    speed: '25G' },
  'qsfp+':  { label: 'QSFP+',          kind: 'sfp',    speed: '40G' },
  qsfp28:   { label: 'QSFP28',         kind: 'sfp',    speed: '100G' },
  wifi:     { label: 'Wi-Fi radio',    kind: 'wifi',   speed: '' },
};
const POE = { '': 'No PoE', out: 'PoE out', 'out+': 'PoE+ out', 'out++': 'PoE++ out', in: 'PoE in (powered)' };
const WIFI_BANDS = ['2.4 GHz', '5 GHz', '6 GHz', '2.4/5 GHz', '2.4/5/6 GHz', '60 GHz'];
const WIFI_STDS = ['', 'Wi-Fi 4 (n)', 'Wi-Fi 5 (ac)', 'Wi-Fi 6 (ax)', 'Wi-Fi 6E', 'Wi-Fi 7 (be)'];
/* Device types that are usually wireless-only clients: dragging them to an AP joins Wi-Fi. */
const WIRELESS_CLIENTS = new Set(['mobile', 'tablet', 'laptop']);

/* Best guess at a port's form and speed from its name (used for MikroTik and plain name lists). */
function inferPort(name) {
  const n = name.toLowerCase();
  if (/^qsfp28/.test(n)) return { form: 'qsfp28', speed: '100G' };
  if (/^(qsfpplus|qsfp\+|qsfp)/.test(n)) return { form: 'qsfp+', speed: '40G' };
  if (/^sfp28/.test(n)) return { form: 'sfp28', speed: '25G' };
  if (/^(sfp-sfpplus|sfpplus|sfp\+|te\d|xe-)/.test(n)) return { form: 'sfp+', speed: '10G' };
  if (/^(sfp|fiber)/.test(n)) return { form: 'sfp', speed: '1G' };
  if (/^(wlan|wifi|wl|radio)/.test(n)) return { form: 'wifi', speed: '' };
  return { form: 'rj45', speed: '1G' };
}

/* "ether1-8,sfp-sfpplus1" -> [{name:'ether1',kind:'copper'}, ...]. Whitespace/newlines also separate. */
function expandPorts(spec) {
  const out = [];
  const seen = new Set();
  for (let tok of String(spec || '').split(/[\s,;]+/)) {
    tok = tok.trim();
    if (!tok) continue;
    const m = tok.match(/^(.*?)(\d+)-(\d+)$/);
    let names = [tok];
    if (m && m[1] && Number(m[3]) > Number(m[2]) && Number(m[3]) - Number(m[2]) < 256) {
      names = [];
      for (let i = Number(m[2]); i <= Number(m[3]); i++) names.push(m[1] + i);
    }
    for (const n of names) {
      if (seen.has(n)) continue;
      seen.add(n);
      out.push({ name: n, kind: portKind(n) });
    }
  }
  return out;
}

/* Port groups (what the gear builder edits) -> flat port list.
   group: { n, prefix, start, form, speed, poe, band, std }. A single port with no start number is named just "prefix". */
function expandGroups(groups) {
  const out = [];
  const seen = new Set();
  for (const g of groups || []) {
    const n = Math.max(0, Math.min(512, parseInt(g.n, 10) || 0));
    const form = FORMS[g.form] ? g.form : 'rj45';
    const prefix = String(g.prefix ?? '').trim().replace(/\s+/g, '');
    const startRaw = String(g.start ?? '').trim();
    const start = parseInt(startRaw, 10);
    for (let i = 0; i < n; i++) {
      const name = (n === 1 && startRaw === '') ? (prefix || 'port') : prefix + ((isNaN(start) ? 1 : start) + i);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const p = { name, kind: FORMS[form].kind, form };
      if (g.speed) p.speed = String(g.speed);
      if (form === 'wifi') { if (g.band) p.band = g.band; if (g.std) p.std = g.std; }
      else if (g.poe) p.poe = g.poe;
      out.push(p);
    }
  }
  return out;
}

/* Flat port list -> compact groups (consecutive numbered ports with identical properties). */
function compressPorts(ports) {
  const groups = [];
  for (const p of ports || []) {
    const m = /^(.*?)(\d+)$/.exec(p.name);
    const form = p.form || inferPort(p.name).form;
    const props = { form, speed: p.speed || '', poe: p.poe || '', band: p.band || '', std: p.std || '' };
    const last = groups[groups.length - 1];
    if (m && last && last.prefix === m[1] && last.start !== '' && Number(last.start) + last.n === Number(m[2]) &&
        ['form', 'speed', 'poe', 'band', 'std'].every(k => last[k] === props[k])) { last.n++; continue; }
    groups.push(m ? { n: 1, prefix: m[1], start: m[2], ...props } : { n: 1, prefix: p.name, start: '', ...props });
  }
  return groups;
}

/* Fill in form/speed for ports that only have a name (old topologies, MikroTik models, text edits). */
function enrichPorts(ports, defaults = {}) {
  return ports.map(p => {
    const q = Object.assign({}, p);
    if (q.form && FORMS[q.form]) { q.kind = FORMS[q.form].kind; return q; }  // already described: leave it alone
    const inf = inferPort(p.name);
    q.form = q.kind === 'sfp' && inf.form === 'rj45' ? 'sfp' : q.kind === 'wifi' ? 'wifi' : inf.form;
    q.kind = FORMS[q.form].kind;
    if (!q.speed) q.speed = (defaults.speeds && defaults.speeds[p.name]) || (q.form === 'rj45' && defaults.speed) || (q.form === 'sfp' ? '1G' : inf.speed);
    if (!q.speed) delete q.speed;
    if (defaults.poe && q.form === 'rj45' && !q.poe) q.poe = defaults.poe;
    return q;
  });
}

function portKind(name) {
  const n = name.toLowerCase();
  if (/^(sfp|qsfp|xfp|fiber|sfp28)/.test(n)) return 'sfp';
  if (/^(wlan|wifi|wl|radio)/.test(n)) return 'wifi';
  return 'copper';
}

/* ---- Icons: original simple network-diagram glyphs, drawn in a 64x48 box centred on 0,0 ---- */
const SHADE = 'fill="#000" fill-opacity=".2"';
const Wn = (sw = 2.2) => `fill="none" stroke="#fff" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"`;
const W = Wn();

const ICONS = {
  router: c => `
    <path d="M-26 -5v10a26 10 0 0 0 52 0v-10z" fill="${c}"/>
    <path d="M-26 -5v10a26 10 0 0 0 52 0v-10z" ${SHADE}/>
    <ellipse cx="0" cy="-5" rx="26" ry="10" fill="${c}"/>
    <path ${W} d="M-15 -5h30M-15 -5l4 -2.6M-15 -5l4 2.6M15 -5l-4 -2.6M15 -5l-4 2.6M-5 -12l10 14M-5 -12v4M-5 -12h4M5 2v-4M5 2h-4"/>`,
  switch: c => `
    <path d="M-24 -13h50l-6 9h-50z" fill="${c}"/>
    <path d="M-30 -4h50v15h-50z" fill="${c}"/><path d="M-30 -4h50v15h-50z" ${SHADE}/>
    <path d="M20 -4l6 -9v15l-6 9z" fill="${c}"/><path d="M20 -4l6 -9v15l-6 9z" fill="#000" fill-opacity=".35"/>
    <path ${Wn(1.8)} d="M-17 -10.5h12l-2 -1.6M-17 -10.5l2 1.6M4 -6.5h-12M4 -6.5l-2 1.6M2 -10.5h12l-2 -1.6M14 -6.5h-12"/>
    <g fill="#fff" fill-opacity=".85"><rect x="-26" y="1" width="4" height="4" rx=".8"/><rect x="-20" y="1" width="4" height="4" rx=".8"/><rect x="-14" y="1" width="4" height="4" rx=".8"/><rect x="-8" y="1" width="4" height="4" rx=".8"/><rect x="-2" y="1" width="4" height="4" rx=".8"/><rect x="6" y="1" width="10" height="4" rx=".8" fill-opacity=".5"/></g>`,
  firewall: c => `
    <rect x="-26" y="-18" width="52" height="36" rx="3" fill="${c}"/>
    <path fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="2" d="M-26 -6h52M-26 6h52M-12 -18v12M10 -18v12M-1 -6v12M-20 -6v12M18 -6v12M-12 6v12M10 6v12"/>`,
  server: c => `
    <rect x="-15" y="-23" width="30" height="46" rx="3.5" fill="${c}"/>
    <rect x="9" y="-23" width="6" height="46" rx="2" ${SHADE}/>
    <g fill="#fff" fill-opacity=".9"><rect x="-10" y="-17" width="16" height="4" rx="1"/><rect x="-10" y="-9" width="16" height="4" rx="1"/><rect x="-10" y="-1" width="16" height="4" rx="1"/></g>
    <circle cx="-5" cy="14" r="2.6" fill="#7dffb0"/><circle cx="2" cy="14" r="2.6" fill="#fff" fill-opacity=".55"/>`,
  ap: c => `
    <path d="M-22 10a22 7 0 0 0 44 0v-4h-44z" fill="${c}"/><path d="M-22 10a22 7 0 0 0 44 0v-4h-44z" ${SHADE}/>
    <ellipse cx="0" cy="6" rx="22" ry="7" fill="${c}"/>
    <circle cx="0" cy="6" r="2.4" fill="#fff"/>
    <path fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" d="M-8 -6a12 12 0 0 1 16 0M-14 -12a20 20 0 0 1 28 0M-20 -18a28 28 0 0 1 40 0"/>`,
  pc: c => `
    <rect x="-24" y="-21" width="48" height="32" rx="3" fill="${c}"/>
    <rect x="-20" y="-17" width="40" height="24" rx="1.5" fill="#fff" fill-opacity=".9"/>
    <path d="M-5 11h10l2 7h-14z" fill="${c}"/><path d="M-5 11h10l2 7h-14z" ${SHADE}/>
    <rect x="-13" y="17" width="26" height="4" rx="2" fill="${c}"/>`,
  laptop: c => `
    <rect x="-20" y="-20" width="40" height="27" rx="3" fill="${c}"/>
    <rect x="-16.5" y="-16.5" width="33" height="20" rx="1.5" fill="#fff" fill-opacity=".9"/>
    <path d="M-27 9h54l-4 8h-46z" fill="${c}"/><path d="M-27 9h54l-4 8h-46z" ${SHADE}/>`,
  nas: c => `
    <rect x="-20" y="-20" width="40" height="40" rx="4" fill="${c}"/>
    <rect x="-20" y="12" width="40" height="8" rx="3" ${SHADE}/>
    <g fill="#fff" fill-opacity=".9"><rect x="-15" y="-15" width="12" height="24" rx="2"/><rect x="3" y="-15" width="12" height="24" rx="2"/></g>
    <g fill="${c}"><circle cx="-9" cy="5" r="1.6"/><circle cx="9" cy="5" r="1.6"/></g>`,
  cloud: c => `
    <path d="M-17 16h34a12 12 0 0 0 1 -24a16 16 0 0 0 -30 -4a12 12 0 0 0 -5 28z" fill="${c}"/>
    <path fill="none" stroke="#fff" stroke-width="1.8" stroke-opacity=".9" d="M-10 4a10 4 0 0 0 20 0a10 4 0 0 0 -20 0M0 -4v16M-10 4h20"/>`,
  camera: c => `
    <rect x="-24" y="-12" width="36" height="20" rx="4" fill="${c}"/>
    <path d="M12 -6l12 -6v20l-12 -6z" fill="${c}"/><path d="M12 -6l12 -6v20l-12 -6z" ${SHADE}/>
    <circle cx="-6" cy="-2" r="6" fill="#fff" fill-opacity=".9"/><circle cx="-6" cy="-2" r="3" fill="${c}"/>
    <path d="M-10 8v8h-6" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`,
  phone: c => `
    <rect x="-18" y="-10" width="36" height="28" rx="4" fill="${c}"/>
    <path d="M-20 -12a20 6 0 0 1 40 0v4h-10v-2h-20v2h-10z" fill="${c}"/><path d="M-20 -12a20 6 0 0 1 40 0v4h-10v-2h-20v2h-10z" ${SHADE}/>
    <g fill="#fff" fill-opacity=".9"><rect x="-11" y="-2" width="5" height="4" rx="1"/><rect x="-2.5" y="-2" width="5" height="4" rx="1"/><rect x="6" y="-2" width="5" height="4" rx="1"/><rect x="-11" y="5" width="5" height="4" rx="1"/><rect x="-2.5" y="5" width="5" height="4" rx="1"/><rect x="6" y="5" width="5" height="4" rx="1"/></g>`,
  mobile: c => `
    <rect x="-12" y="-22" width="24" height="44" rx="5" fill="${c}"/>
    <rect x="-9" y="-17" width="18" height="31" rx="1.5" fill="#fff" fill-opacity=".9"/>
    <rect x="-4" y="16.5" width="8" height="2.4" rx="1.2" fill="#fff" fill-opacity=".8"/>
    <path fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" d="M-5 -4a7 7 0 0 1 10 0M-2.5 -0.8a3.4 3.4 0 0 1 5 0"/>
    <circle cx="0" cy="3" r="1.4" fill="${c}"/>`,
  tablet: c => `
    <rect x="-20" y="-22" width="40" height="44" rx="5" fill="${c}"/>
    <rect x="-16" y="-18" width="32" height="34" rx="1.5" fill="#fff" fill-opacity=".9"/>
    <circle cx="0" cy="19" r="1.6" fill="#fff" fill-opacity=".8"/>
    <path fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" d="M-7 -5a10 10 0 0 1 14 0M-3.5 -1.4a5 5 0 0 1 7 0"/>
    <circle cx="0" cy="2.4" r="1.6" fill="${c}"/>`,
  printer: c => `
    <rect x="-13" y="-21" width="26" height="12" rx="1.5" fill="#fff" stroke="${c}" stroke-width="2"/>
    <rect x="-24" y="-10" width="48" height="22" rx="4" fill="${c}"/>
    <rect x="-13" y="6" width="26" height="14" rx="1.5" fill="#fff" stroke="${c}" stroke-width="2"/>
    <circle cx="17" cy="-3" r="2" fill="#7dffb0"/>`,
  generic: c => `
    <rect x="-22" y="-16" width="44" height="32" rx="6" fill="${c}"/>
    <rect x="-22" y="8" width="44" height="8" rx="3" ${SHADE}/>
    <g fill="#fff" fill-opacity=".9"><circle cx="-10" cy="-2" r="3"/><circle cx="0" cy="-2" r="3"/><circle cx="10" cy="-2" r="3"/></g>`,
};

function iconSvg(type, color) {
  const t = TYPES[type] ? type : 'generic';
  return (ICONS[t] || ICONS.generic)(color || TYPES[t].color);
}
