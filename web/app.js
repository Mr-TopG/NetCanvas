/* NetCanvas — front end. No build step, no dependencies. */
'use strict';

/* ============================================================ utils */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const getPath = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, path, v) {
  const ks = path.split('.');
  let c = o;
  for (let i = 0; i < ks.length - 1; i++) {
    if (typeof c[ks[i]] !== 'object' || c[ks[i]] === null) c[ks[i]] = {};
    c = c[ks[i]];
  }
  c[ks[ks.length - 1]] = v;
}
function randomKey() {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function ago(ts) {
  if (!ts) return 'never';
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return Math.round(s) + 's ago';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast('Copied to clipboard');
}
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6500 : 2800);
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function api(method, path, body) {
  const headers = { 'X-NetCanvas': '1' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok) {
    const e = new Error(data.error || `HTTP ${r.status}`);
    e.status = r.status; e.data = data;
    throw e;
  }
  return data;
}

/* ============================================================ state */
const S = {
  topo: null, settings: null, env: {}, sync: {},
  view: { x: 0, y: 0, k: 1 },
  sel: new Set(), tool: 'select', tab: 'manage',
  status: {}, provStatus: null, provStatusAt: 0,
  undo: [], redo: [],
  topoVersion: 0, saving: false, saveTimer: null, dirtyLocal: false, saveAgain: false, savingPromise: null,
  clipboard: null, matches: null, drag: null, bindSnap: null, portEdit: false,
  library: { hidden: [], libraries: [] }, palLib: localStorage.getItem('nc.palLib') || 'mikrotik', palQuery: '',
};
const IDX = { dev: new Map(), link: new Map(), zone: new Map() };

function reindex() {
  IDX.dev = new Map(S.topo.devices.map(d => [d.id, d]));
  IDX.link = new Map(S.topo.links.map(l => [l.id, l]));
  IDX.zone = new Map(S.topo.zones.map(z => [z.id, z]));
}
const kindOf = id => (IDX.dev.has(id) ? 'dev' : IDX.link.has(id) ? 'link' : IDX.zone.has(id) ? 'zone' : null);
const ent = id => (id === '__topo' ? S.topo : IDX.dev.get(id) || IDX.link.get(id) || IDX.zone.get(id));
function pruneSel() { for (const id of [...S.sel]) if (!kindOf(id)) S.sel.delete(id); }

function normalizeDevice(d) {
  const t = TYPES[d.type] ? d.type : 'generic';
  d.type = t;
  d.ports = enrichPorts(Array.isArray(d.ports) ? d.ports : [], (d.vendor === 'mikrotik' && MIKROTIK_MODELS[d.model]) || {});
  d.mgmt = Object.assign({ ssh: 22, winbox: 8291, webScheme: 'http', web: 80 }, d.mgmt || {});
  d.access = Object.assign({ winbox: d.vendor === 'mikrotik', ssh: TYPES[t].ssh, web: TYPES[t].web }, d.access || {});
  d.provision = Object.assign({ enabled: false, setIdentity: true, portComments: true, script: '', key: '' }, d.provision || {});
  return d;
}
function normalizeTopo(t) {
  t = Object.assign({ format: 'netcanvas', version: 1, name: 'My network', devices: [], links: [], zones: [] }, t || {});
  t.devices.forEach(normalizeDevice);
  t.links.forEach(l => { l.a = l.a || {}; l.b = l.b || {}; l.medium = l.medium || 'copper'; });
  return t;
}

/* ---- persistence ---- */
function scheduleSave() {
  S.dirtyLocal = true;
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(saveNow, 350);
}
function saveNow() {
  clearTimeout(S.saveTimer);
  S.saveTimer = null;
  if (S.saving) { S.saveAgain = true; return S.savingPromise; }
  S.saving = true;
  S.dirtyLocal = false;
  S.savingPromise = (async () => {
    try {
      const r = await api('PUT', '/api/topology', { topology: S.topo });
      S.topoVersion = r.topoVersion;
    } catch (e) {
      S.dirtyLocal = true;
      toast('Save failed: ' + e.message, 'err');
    } finally {
      S.saving = false;
    }
    if (S.saveAgain) { S.saveAgain = false; await saveNow(); }
  })();
  return S.savingPromise;
}
async function flushSave() {
  if (S.saveTimer || S.dirtyLocal) await saveNow();
  else if (S.saving) await S.savingPromise;
}

/* ---- undo ---- */
const snapshot = () => JSON.stringify(S.topo);
function pushUndo(snap = snapshot()) {
  S.undo.push(snap);
  if (S.undo.length > 200) S.undo.shift();
  S.redo.length = 0;
  updateUndoButtons();
}
function changed(inspector = true) {
  reindex();
  pruneSel();
  renderCanvas();
  if (inspector) renderInspector();
  scheduleSave();
}
function mutate(fn, inspector = true) { pushUndo(); fn(); changed(inspector); }
function undo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot());
  S.topo = JSON.parse(S.undo.pop());
  changed(); updateUndoButtons(); syncNameInput();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot());
  S.topo = JSON.parse(S.redo.pop());
  changed(); updateUndoButtons(); syncNameInput();
}
function updateUndoButtons() {
  $('[data-act=undo]').disabled = !S.undo.length;
  $('[data-act=redo]').disabled = !S.redo.length;
}

/* ============================================================ model helpers */
function linksOf(devId) { return S.topo.links.filter(l => l.a.device === devId || l.b.device === devId); }
const portObj = (dev, name) => (dev && name ? dev.ports.find(p => p.name === name) : null);
const isWifiPort = (dev, name) => portObj(dev, name)?.kind === 'wifi';
const hasWifi = dev => !!dev && dev.ports.some(p => p.kind === 'wifi');
/* Every link on one port. Wi-Fi radios can carry many clients; cabled ports carry one. */
function linksOnPort(devId, port) {
  const out = [];
  for (const l of S.topo.links) for (const [me, ot] of [['a', 'b'], ['b', 'a']]) if (l[me].device === devId && l[me].port === port) out.push({ link: l, peer: l[ot] });
  return out;
}
function wirelessPair(A, B) {
  if (!hasWifi(A) || !hasWifi(B)) return false;
  const onlyWifi = d => d.ports.every(p => p.kind === 'wifi');
  return WIRELESS_CLIENTS.has(A.type) || WIRELESS_CLIENTS.has(B.type) || onlyWifi(A) || onlyWifi(B);
}
function minSpeed(a, b) {
  if (!a || !b) return a || b || '';
  return speedRank(a) <= speedRank(b) ? a : b;
}
function portMeta(p) {
  if (p.kind === 'wifi') return [p.band, p.std].filter(Boolean).join(' · ');
  const form = p.form && !['rj45', 'combo'].includes(p.form) ? FORMS[p.form]?.label : p.form === 'combo' ? 'combo' : '';
  return [p.speed, form, p.poe ? POE[p.poe]?.replace(' (powered)', '') : ''].filter(Boolean).join(' · ');
}
function setPorts(dev, ports) {
  const set = new Set(ports.map(p => p.name));
  dev.ports = ports;
  for (const l of linksOf(dev.id)) for (const end of [l.a, l.b]) if (end.device === dev.id && end.port && !set.has(end.port)) end.port = null;
}
function portUse(devId, exceptLink) {
  const m = new Map();
  for (const l of S.topo.links) {
    if (l.id === exceptLink) continue;
    for (const [me, ot] of [['a', 'b'], ['b', 'a']]) {
      if (l[me].device === devId && l[me].port) m.set(l[me].port, { link: l, peer: l[ot] });
    }
  }
  return m;
}
function uniqueName(prefix) {
  const names = new Set(S.topo.devices.map(d => d.name));
  let i = 1;
  while (names.has(`${prefix}-${i}`)) i++;
  return `${prefix}-${i}`;
}
function newDevice(type, gear, x, y) {
  const f = gear ? findGear(gear) : null;
  if (f) {
    const gr = f.gear, vendor = gearVendor(f.lib, gr), def = LIB_DEFAULTS[vendor] || {};
    return normalizeDevice({
      id: uid('d'), name: uniqueName(String(gr.short || gr.model).replace(/\s+/g, '-')), type: TYPES[gr.type] ? gr.type : 'generic',
      vendor, model: gr.model, x, y, ip: '', username: vendor === 'mikrotik' ? 'admin' : (def.username || ''),
      ports: gearPorts(gr), notes: '', mgmt: def.mgmt ? clone(def.mgmt) : undefined, access: def.access ? clone(def.access) : undefined,
    });
  }
  const t = TYPES[type] ? type : 'generic';
  return normalizeDevice({
    id: uid('d'), name: uniqueName(TYPES[t].prefix), type: t, vendor: '', model: '',
    x, y, ip: '', username: '', ports: enrichPorts(expandPorts(TYPES[t].ports)), notes: '',
  });
}
function addDeviceAt(type, gear, x, y) {
  const g = S.settings.snapToGrid ? 10 : 1;
  const d = newDevice(type, gear, Math.round(x / g) * g, Math.round(y / g) * g);
  mutate(() => S.topo.devices.push(d), false);
  setSel([d.id]);
  S.tab = 'settings';
  renderInspector();
  const f = $('[data-bind=ip]');
  if (f) f.focus();
  return d;
}
function deleteIds(ids) {
  ids = new Set(ids);
  if (!ids.size) return;
  mutate(() => {
    S.topo.devices = S.topo.devices.filter(d => !ids.has(d.id));
    S.topo.links = S.topo.links.filter(l => !ids.has(l.id) && !ids.has(l.a.device) && !ids.has(l.b.device));
    S.topo.zones = S.topo.zones.filter(z => !ids.has(z.id));
  });
}
function mediumFor(A, pa, B, pb) {
  const kinds = [[A, pa], [B, pb]].filter(([, p]) => p).map(([d, p]) => portObj(d, p)?.kind || portKind(p));
  if (kinds.includes('wifi')) return 'wireless';
  if (kinds.length === 2 && kinds.every(k => k === 'sfp')) return 'fiber';
  return 'copper';
}
function addLink(aDev, aPort, bDev, bPort, medium, speed, extra = {}) {
  const l = { id: uid('l'), a: { device: aDev, port: aPort || null }, b: { device: bDev, port: bPort || null },
    medium: medium || 'copper', speed: speed || '', label: '', ...extra };
  mutate(() => S.topo.links.push(l));
  return l;
}
function primaryAction(d) {
  if (d.access.winbox) return 'winbox';
  if (d.access.ssh) return 'ssh';
  if (d.access.web) return 'web';
  return null;
}

/* ============================================================ canvas render */
const svg = $('#canvas');
const world = $('#world');
const stage = $('#stage');

function applyView() {
  const { x, y, k } = S.view;
  world.setAttribute('transform', `translate(${x},${y}) scale(${k})`);
  let g = 20 * k;
  while (g < 12) g *= 4;
  stage.style.backgroundImage = 'radial-gradient(circle, var(--grid) 1.3px, transparent 1.5px)';
  stage.style.backgroundSize = `${g}px ${g}px`;
  stage.style.backgroundPosition = `${x}px ${y}px`;
  $('#zoomLabel').textContent = Math.round(k * 100) + '%';
}

function devMarkup(d, exporting) {
  const st = !exporting && S.status[d.id];
  const stc = st ? (st.up ? 'up' : st.up === false ? 'down' : '') : '';
  const sub = d.ip || (d.model ? (gearFor(d.vendor, d.model)?.gear.short || d.model) : '');
  const cls = ['dev', !exporting && S.sel.has(d.id) && 'sel', !exporting && S.matches?.has(d.id) && 'match'].filter(Boolean).join(' ');
  return `<g class="${cls}" data-id="${d.id}" transform="translate(${d.x},${d.y})">
<rect class="plate" x="-36" y="-29" width="72" height="58" rx="10"/>
<g class="ic">${iconSvg(d.type)}</g>
${d.vendor === 'mikrotik' ? '<rect class="ros-bg" x="-35" y="-28" width="21" height="11" rx="3"/><text class="ros" x="-24.5" y="-20">ROS</text>' : ''}
${stc ? `<circle class="st ${stc}" cx="30" cy="-23" r="5"><title>${stc === 'up' ? 'reachable' + (st.ms != null ? ` (${st.ms} ms)` : '') : 'not responding to ping'}</title></circle>` : ''}
<text class="label" y="43">${esc(d.name)}</text>
${sub ? `<text class="sub" y="56">${esc(sub)}</text>` : ''}
${exporting ? '' : '<circle class="handle" cx="39" cy="0" r="6"><title>Drag to another device to connect a cable</title></circle>'}
</g>`;
}

function linkGeometry() {
  const groups = new Map();
  for (const l of S.topo.links) {
    const k = [l.a.device, l.b.device].sort().join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  const geo = new Map();
  for (const ls of groups.values()) {
    ls.forEach((l, i) => {
      const A = IDX.dev.get(l.a.device), B = IDX.dev.get(l.b.device);
      if (!A || !B || A === B) return;
      const [p, q] = l.a.device < l.b.device ? [A, B] : [B, A];
      const dx = q.x - p.x, dy = q.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const off = (i - (ls.length - 1) / 2) * 16;
      geo.set(l.id, { ax: A.x + nx * off, ay: A.y + ny * off, bx: B.x + nx * off, by: B.y + ny * off, len });
    });
  }
  return geo;
}

/* A phone/laptop end on its only Wi-Fi port: the port name adds nothing, so it is left off the drawing. */
function soleWifi(end) {
  const d = IDX.dev.get(end.device);
  return !!d && WIRELESS_CLIENTS.has(d.type) && isWifiPort(d, end.port) && d.ports.filter(p => p.kind === 'wifi').length === 1;
}
function linkMarkup(l, g, exporting) {
  const ux = (g.bx - g.ax) / g.len, uy = (g.by - g.ay) / g.len;
  const pillW = port => (port || '?').length * 6.2 + 11;
  // Distance along the cable at which a port pill clears the device box (icon + name/IP labels below it).
  const clearDist = (dx, dy, w) => {
    const tx = Math.abs(dx) > 1e-3 ? (42 + w / 2 + 3) / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 1e-3 ? (dy > 0 ? 62 + 7.5 + 3 : 31 + 7.5 + 3) / Math.abs(dy) : Infinity;
    return Math.min(Math.min(tx, ty), g.len * 0.45);
  };
  const pill = (port, cx, cy, dx, dy) => {
    const txt = port || '?';
    const w = pillW(port);
    const t = clearDist(dx, dy, w);
    const x = cx + dx * t, y = cy + dy * t;
    return `<g class="plabel${port ? '' : ' unset'}" transform="translate(${x.toFixed(1)},${y.toFixed(1)})"><rect x="${(-w / 2).toFixed(1)}" y="-7.5" width="${w.toFixed(1)}" height="15" rx="7.5"/><text>${esc(txt)}</text></g>`;
  };
  const fast = ['10G', '25G'].includes(l.speed) ? ' fast' : ['40G', '100G'].includes(l.speed) ? ' vfast' : '';
  const cls = `link ${esc(l.medium || 'copper')}${fast}${l.down ? ' down' : ''}${!exporting && S.sel.has(l.id) ? ' sel' : ''}`;
  const d = `M${g.ax.toFixed(1)},${g.ay.toFixed(1)}L${g.bx.toFixed(1)},${g.by.toFixed(1)}`;
  const wl = l.medium === 'wireless';
  const mid = (wl ? [l.ssid, l.band, l.speed, l.label] : [l.speed, l.label]).filter(Boolean).join(' · ');
  const showPorts = S.settings.showPortLabels !== false && g.len > 110;
  const mx = (g.ax + g.bx) / 2, my = (g.ay + g.by) / 2;
  const glyph = wl && g.len > 70 ? `<g class="wglyph" transform="translate(${mx.toFixed(1)},${my.toFixed(1)})"><circle r="8.5"/><path d="M-4.6 -0.6a6.5 6.5 0 0 1 9.2 0M-2.5 1.9a3.4 3.4 0 0 1 5 0"/><circle class="dot" cy="4.3" r="1.2"/></g>` : '';
  return `<g class="${cls}" data-id="${l.id}">
<path class="hit" d="${d}"/><path class="ln" d="${d}"/>${glyph}
${mid ? `<text class="mlabel" x="${mx.toFixed(1)}" y="${(glyph ? my + 21 : my - 6).toFixed(1)}">${esc(mid)}</text>` : ''}
${showPorts ? (soleWifi(l.a) ? '' : pill(l.a.port, g.ax, g.ay, ux, uy)) + (soleWifi(l.b) ? '' : pill(l.b.port, g.bx, g.by, -ux, -uy)) : ''}
</g>`;
}

function zoneMarkup(z, exporting) {
  const c = z.color || '#1f5fd1';
  const sel = !exporting && S.sel.has(z.id);
  return `<g class="zone${sel ? ' sel' : ''}" data-id="${z.id}" transform="translate(${z.x},${z.y})">
<rect class="zbody" width="${z.w}" height="${z.h}" rx="12" fill="${c}" fill-opacity=".06" stroke="${c}" pointer-events="none"/>
${exporting ? '' : `<rect class="zedge" width="${z.w}" height="${z.h}" rx="12" fill="none" stroke="transparent" stroke-width="10" pointer-events="stroke" style="cursor:move"/>
<rect class="zhead" width="${Math.min(z.w, Math.max(60, (z.label || '').length * 7.5 + 28))}" height="28" style="cursor:move"/>`}
<text class="zlabel" x="12" y="19" fill="${c}" pointer-events="none">${esc(z.label || '')}</text>
${sel ? `<rect class="zresize" x="${z.w - 8}" y="${z.h - 8}" width="13" height="13" rx="3"/>` : ''}
</g>`;
}

function worldMarkup(exporting = false) {
  const geo = linkGeometry();
  return {
    zones: S.topo.zones.map(z => zoneMarkup(z, exporting)).join(''),
    links: S.topo.links.map(l => (geo.has(l.id) ? linkMarkup(l, geo.get(l.id), exporting) : '')).join(''),
    devices: S.topo.devices.map(d => devMarkup(d, exporting)).join(''),
  };
}

let renderQueued = false;
function renderCanvas() {
  const m = worldMarkup();
  $('#zonesLayer').innerHTML = m.zones;
  $('#linksLayer').innerHTML = m.links;
  $('#devicesLayer').innerHTML = m.devices;
  $('#emptyHint').hidden = S.topo.devices.length > 0 || S.topo.zones.length > 0;
}
function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderCanvas(); });
}

/* ============================================================ canvas interaction */
function toWorld(e) {
  const r = svg.getBoundingClientRect();
  return { x: (e.clientX - r.left - S.view.x) / S.view.k, y: (e.clientY - r.top - S.view.y) / S.view.k };
}
function setSel(ids) {
  S.sel = new Set(ids);
  S.portEdit = false;
  renderCanvas();
  renderInspector();
}
function toggleSel(id) {
  const s = new Set(S.sel);
  s.has(id) ? s.delete(id) : s.add(id);
  setSel([...s]);
}
const overlay = $('#overlayLayer');
let lastClick = { id: null, t: 0 };

svg.addEventListener('pointerdown', e => {
  hideCtx();
  if (e.button === 2) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  const pt = toWorld(e);
  const t = e.target;
  const devEl = t.closest('.dev'), linkEl = t.closest('.link'), zoneEl = t.closest('.zone');

  if (e.button === 1) { startPan(e, false); e.preventDefault(); return; }

  if (devEl && (t.classList.contains('handle') || S.tool === 'connect')) {
    S.drag = { type: 'connect', from: devEl.dataset.id, x: pt.x, y: pt.y };
    return;
  }
  if (devEl) {
    const id = devEl.dataset.id;
    const now = performance.now();
    if (lastClick.id === id && now - lastClick.t < 380 && !e.shiftKey) {
      lastClick = { id: null, t: 0 };
      const d = IDX.dev.get(id);
      const act = primaryAction(d);
      if (act) launch(d, act); else { S.tab = 'settings'; renderInspector(); }
      return;
    }
    lastClick = { id, t: now };
    const collapse = !(e.shiftKey || e.ctrlKey || e.metaKey) && S.sel.has(id) && S.sel.size > 1;
    if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSel(id);
    else if (!S.sel.has(id)) setSel([id]);
    if (S.sel.has(id)) { startMove(e, pt, id); if (collapse) S.drag.collapseTo = id; }
    return;
  }
  if (t.classList.contains('zresize')) {
    const z = IDX.zone.get(zoneEl.dataset.id);
    S.drag = { type: 'zresize', z, w0: z.w, h0: z.h, sx: pt.x, sy: pt.y, snap: snapshot(), moved: false };
    return;
  }
  if (zoneEl) {
    const id = zoneEl.dataset.id;
    if (e.shiftKey || e.ctrlKey) toggleSel(id);
    else if (!S.sel.has(id)) setSel([id]);
    startMove(e, pt, id);
    return;
  }
  if (linkEl) {
    if (e.shiftKey || e.ctrlKey) toggleSel(linkEl.dataset.id); else setSel([linkEl.dataset.id]);
    return;
  }
  if (S.tool === 'zone') {
    S.drag = { type: 'zonecreate', x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
    return;
  }
  if (e.shiftKey) {
    S.drag = { type: 'rubber', x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, add: new Set(S.sel) };
    return;
  }
  startPan(e, true);
});

function startPan(e, clearOnClick) {
  S.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y, moved: false, clearOnClick };
  stage.classList.add('panning');
}
function startMove(e, pt, primaryId) {
  const items = [];
  const seen = new Set();
  const add = o => { if (o && !seen.has(o.id)) { seen.add(o.id); items.push({ o, x0: o.x, y0: o.y }); } };
  for (const id of S.sel) add(IDX.dev.get(id) || IDX.zone.get(id));
  if (!e.altKey) {
    // moving a zone carries the devices inside it
    for (const id of S.sel) {
      const z = IDX.zone.get(id);
      if (!z) continue;
      for (const d of S.topo.devices) if (d.x >= z.x && d.x <= z.x + z.w && d.y >= z.y && d.y <= z.y + z.h) add(d);
    }
  }
  const prim = ent(primaryId);
  S.drag = { type: 'move', sx: pt.x, sy: pt.y, items, prim, px: prim.x, py: prim.y, snap: snapshot(), moved: false };
}

window.addEventListener('pointermove', e => {
  const D = S.drag;
  if (!D) return;
  if (D.type === 'pan') {
    const dx = e.clientX - D.sx, dy = e.clientY - D.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) D.moved = true;
    S.view.x = D.vx + dx; S.view.y = D.vy + dy;
    applyView();
    return;
  }
  const pt = toWorld(e);
  if (D.type === 'move') {
    let dx = pt.x - D.sx, dy = pt.y - D.sy;
    if (!D.moved && Math.hypot(dx, dy) * S.view.k < 3) return;
    D.moved = true;
    if (S.settings.snapToGrid && !e.altKey) {
      const g = 10;
      dx = Math.round((D.px + dx) / g) * g - D.px;
      dy = Math.round((D.py + dy) / g) * g - D.py;
    }
    for (const it of D.items) { it.o.x = it.x0 + dx; it.o.y = it.y0 + dy; }
    renderSoon();
  } else if (D.type === 'connect') {
    const A = IDX.dev.get(D.from);
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const target = el && el.closest && el.closest('.dev');
    $$('.drop-target').forEach(n => n.classList.remove('drop-target'));
    let tx = pt.x, ty = pt.y;
    if (target && target.dataset.id !== D.from) {
      target.classList.add('drop-target');
      const B = IDX.dev.get(target.dataset.id);
      tx = B.x; ty = B.y;
    }
    overlay.innerHTML = `<path class="temp-link" d="M${A.x},${A.y}L${tx},${ty}"/>`;
  } else if (D.type === 'rubber' || D.type === 'zonecreate') {
    D.x1 = pt.x; D.y1 = pt.y;
    const x = Math.min(D.x0, D.x1), y = Math.min(D.y0, D.y1), w = Math.abs(D.x1 - D.x0), h = Math.abs(D.y1 - D.y0);
    overlay.innerHTML = `<rect class="rubber" x="${x}" y="${y}" width="${w}" height="${h}" rx="${D.type === 'zonecreate' ? 12 : 2}"/>`;
  } else if (D.type === 'zresize') {
    D.moved = true;
    const g = S.settings.snapToGrid ? 10 : 1;
    D.z.w = Math.max(80, Math.round((D.w0 + pt.x - D.sx) / g) * g);
    D.z.h = Math.max(60, Math.round((D.h0 + pt.y - D.sy) / g) * g);
    renderSoon();
  }
});

window.addEventListener('pointerup', e => {
  const D = S.drag;
  if (!D) return;
  S.drag = null;
  stage.classList.remove('panning');
  overlay.innerHTML = '';
  if (D.type === 'pan') {
    if (!D.moved && D.clearOnClick && S.sel.size) setSel([]);
  } else if (D.type === 'move' || D.type === 'zresize') {
    if (D.moved) { pushUndo(D.snap); renderCanvas(); scheduleSave(); }
    else if (D.collapseTo) setSel([D.collapseTo]);
  } else if (D.type === 'connect') {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const target = el && el.closest && el.closest('.dev');
    renderCanvas();
    if (target && target.dataset.id !== D.from) connectDialog(D.from, target.dataset.id);
    else if (target) setSel([D.from]);
  } else if (D.type === 'rubber') {
    const x0 = Math.min(D.x0, D.x1), x1 = Math.max(D.x0, D.x1), y0 = Math.min(D.y0, D.y1), y1 = Math.max(D.y0, D.y1);
    const ids = new Set(D.add);
    for (const d of S.topo.devices) if (d.x >= x0 && d.x <= x1 && d.y >= y0 && d.y <= y1) ids.add(d.id);
    for (const z of S.topo.zones) if (z.x >= x0 && z.x + z.w <= x1 && z.y >= y0 && z.y + z.h <= y1) ids.add(z.id);
    setSel([...ids]);
  } else if (D.type === 'zonecreate') {
    const x = Math.min(D.x0, D.x1), y = Math.min(D.y0, D.y1), w = Math.abs(D.x1 - D.x0), h = Math.abs(D.y1 - D.y0);
    if (w > 30 && h > 30) {
      const g = S.settings.snapToGrid ? 10 : 1;
      const z = { id: uid('z'), x: Math.round(x / g) * g, y: Math.round(y / g) * g, w: Math.round(w / g) * g, h: Math.round(h / g) * g,
        label: 'Zone ' + (S.topo.zones.length + 1), color: ZONE_COLORS[S.topo.zones.length % ZONE_COLORS.length] };
      mutate(() => S.topo.zones.push(z), false);
      setTool('select');
      setSel([z.id]);
      setTimeout(() => { const f = $('[data-bind=label]'); if (f) { f.focus(); f.select(); } }, 30);
    }
  }
});

svg.addEventListener('wheel', e => {
  e.preventDefault();
  const r = svg.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
  zoomAt(mx, my, S.view.k * factor);
}, { passive: false });

function zoomAt(mx, my, k) {
  k = clamp(k, 0.15, 3);
  const wx = (mx - S.view.x) / S.view.k, wy = (my - S.view.y) / S.view.k;
  S.view.k = k;
  S.view.x = mx - wx * k;
  S.view.y = my - wy * k;
  applyView();
}
function zoomCenter(f) {
  const r = svg.getBoundingClientRect();
  zoomAt(r.width / 2, r.height / 2, S.view.k * f);
}
function contentBBox() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const d of S.topo.devices) { x0 = Math.min(x0, d.x - 50); y0 = Math.min(y0, d.y - 40); x1 = Math.max(x1, d.x + 50); y1 = Math.max(y1, d.y + 62); }
  for (const z of S.topo.zones) { x0 = Math.min(x0, z.x); y0 = Math.min(y0, z.y); x1 = Math.max(x1, z.x + z.w); y1 = Math.max(y1, z.y + z.h); }
  if (x0 === Infinity) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function fitView() {
  const bb = contentBBox();
  const r = svg.getBoundingClientRect();
  if (!bb) { S.view = { x: r.width / 2, y: r.height / 2, k: 1 }; applyView(); return; }
  const k = clamp(Math.min((r.width - 80) / bb.w, (r.height - 80) / bb.h), 0.15, 1.4);
  S.view.k = k;
  S.view.x = r.width / 2 - (bb.x + bb.w / 2) * k;
  S.view.y = r.height / 2 - (bb.y + bb.h / 2) * k;
  applyView();
}
function centerOn(d) {
  const r = svg.getBoundingClientRect();
  S.view.x = r.width / 2 - d.x * S.view.k;
  S.view.y = r.height / 2 - d.y * S.view.k;
  applyView();
}
function viewCenterWorld() {
  const r = svg.getBoundingClientRect();
  return { x: (r.width / 2 - S.view.x) / S.view.k, y: (r.height / 2 - S.view.y) / S.view.k };
}

/* palette drag & drop */
stage.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-netcanvas')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
stage.addEventListener('drop', e => {
  const raw = e.dataTransfer.getData('text/x-netcanvas');
  if (!raw) return;
  e.preventDefault();
  const { type, gear } = JSON.parse(raw);
  const pt = toWorld(e);
  addDeviceAt(type, gear, pt.x, pt.y);
});

/* ============================================================ palette */
function renderPalette() {
  const pal = $('#palette');
  const item = (type, gear, label, sub, title) => `
    <div class="pal-item" draggable="true" data-type="${esc(type)}" data-gear="${esc(gear)}" title="${esc(title || label)} — drag onto the canvas or click to add">
      <svg viewBox="-32 -25 64 50" aria-hidden="true">${iconSvg(type)}</svg>
      <span>${esc(label)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}
    </div>`;
  const gearItem = (lib, gr) => {
    const short = gr.short || gr.model;
    let sub = gr.model.startsWith(short) ? gr.model.slice(short.length).replace(/^[-\s]+/, '').replace(/[()]/g, '') : gr.model;
    if (!sub || sub === short) sub = vendorLabel(gearVendor(lib, gr)) || lib.name;
    return item(TYPES[gr.type] ? gr.type : 'generic', gearKey(lib, gr), short, sub, `${gr.model} · ${portSummary(gearPorts(gr))}`);
  };
  const libs = visibleLibraries();
  if (!libs.some(l => l.id === S.palLib)) S.palLib = libs[0]?.id || '';
  const q = S.palQuery.trim().toLowerCase();
  const general = Object.entries(TYPES).filter(([, t]) => !q || t.label.toLowerCase().includes(q)).map(([k, t]) => item(k, '', t.label)).join('');
  let gearHtml;
  if (q) {
    const hits = [];
    for (const lib of libs) for (const gr of lib.gear) {
      if ([gr.model, gr.short, lib.name, vendorLabel(gearVendor(lib, gr)), TYPES[gr.type]?.label].some(v => (v || '').toLowerCase().includes(q))) hits.push(gearItem(lib, gr));
    }
    gearHtml = hits.length ? `<div class="pal-grid">${hits.slice(0, 80).join('')}</div>` : '<p class="pal-tip" style="margin-top:4px">No gear matches.</p>';
  } else {
    const lib = libs.find(l => l.id === S.palLib);
    gearHtml = lib && lib.gear.length ? `<div class="pal-grid">${lib.gear.map(gr => gearItem(lib, gr)).join('')}</div>`
      : `<p class="pal-tip" style="margin-top:4px">${lib ? 'This library is empty.' : 'No libraries shown.'} <a data-act="gear-new">Create custom gear</a></p>`;
  }
  const keepFocus = document.activeElement?.id === 'palSearch';
  pal.innerHTML = `
    <input id="palSearch" class="pal-search" type="search" placeholder="Search gear…" value="${esc(S.palQuery)}" aria-label="Search gear">
    <div class="pal-h row"><span class="grow">Gear library</span><button class="linkbtn" data-act="library" title="Manage libraries: show/hide vendors, import, export">Manage</button></div>
    ${q ? '' : `<select id="palLib" class="pal-lib" aria-label="Library">${libs.map(l => opt(l.id, `${l.name} (${l.gear.length})`, S.palLib)).join('')}</select>`}
    ${gearHtml}
    <button class="btn sm pal-new" data-act="gear-new">+ Custom gear…</button>
    <div class="pal-h">General</div><div class="pal-grid">${general}</div>
    <p class="pal-tip">Phones, tablets and laptops join Wi-Fi when you drag their <b>●</b> handle onto an access point.</p>`;
  if (keepFocus) { const f = $('#palSearch'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
}
$('#palette').addEventListener('input', e => {
  if (e.target.id === 'palSearch') { S.palQuery = e.target.value; renderPalette(); }
});
$('#palette').addEventListener('change', e => {
  if (e.target.id === 'palLib') { S.palLib = e.target.value; localStorage.setItem('nc.palLib', S.palLib); renderPalette(); }
});
$('#palette').addEventListener('dragstart', e => {
  const it = e.target.closest('.pal-item');
  if (!it) return;
  e.dataTransfer.setData('text/x-netcanvas', JSON.stringify({ type: it.dataset.type, gear: it.dataset.gear }));
  e.dataTransfer.effectAllowed = 'copy';
});
$('#palette').addEventListener('click', e => {
  const it = e.target.closest('.pal-item');
  if (!it) return;
  const c = viewCenterWorld();
  let x = c.x, y = c.y, n = 0;
  while (S.topo.devices.some(d => Math.abs(d.x - x) < 90 && Math.abs(d.y - y) < 90) && n++ < 40) { x += 150; if (n % 6 === 0) { x = c.x; y += 130; } }
  addDeviceAt(it.dataset.type, it.dataset.gear, x, y);
});

/* ============================================================ inspector */
const insp = $('#inspector');
const ZONE_COLORS = ['#1f5fd1', '#14917d', '#b26b12', '#cf4b37', '#7c55e6', '#56617a'];

function opt(value, label, cur, extra = '') {
  return `<option value="${esc(value)}"${String(value) === String(cur ?? '') ? ' selected' : ''}${extra}>${esc(label)}</option>`;
}
function renderInspector() {
  const ids = [...S.sel];
  if (ids.length === 0) return inspNetwork();
  if (ids.length > 1) return inspMulti(ids);
  const k = kindOf(ids[0]);
  if (k === 'dev') return inspDevice(IDX.dev.get(ids[0]));
  if (k === 'link') return inspLink(IDX.link.get(ids[0]));
  if (k === 'zone') return inspZone(IDX.zone.get(ids[0]));
  inspNetwork();
}

function inspNetwork() {
  const t = S.topo;
  let unset = 0;
  for (const l of t.links) { if (!l.a.port) unset++; if (!l.b.port) unset++; }
  const prov = t.devices.filter(d => d.provision?.enabled).length;
  const swatch = (cls, color, dash) => `<svg viewBox="0 0 34 8"><line x1="1" y1="4" x2="33" y2="4" stroke="${color}" stroke-width="2.4" ${dash ? `stroke-dasharray="${dash}"` : ''}/></svg>`;
  insp.innerHTML = `
  <div class="pane" data-target="__topo">
    <div class="sec"><div class="sec-h">Network</div>
      <div class="field"><label>Name</label><input type="text" data-bind="name" value="${esc(t.name)}"></div>
    </div>
    <div class="stats">
      <div class="stat"><b>${t.devices.length}</b><span>devices</span></div>
      <div class="stat"><b>${t.links.length}</b><span>cables</span></div>
      <div class="stat"><b>${prov}</b><span>provisioned</span></div>
    </div>
    ${unset ? `<div class="note">${unset} cable end${unset > 1 ? 's have' : ' has'} no port set (shown as <b>?</b>). Click a cable to pick the physical ports.</div>` : ''}
    <div class="sec"><div class="sec-h">Cable types</div>
      <div class="legend">
        <div>${swatch('', '#7d8797')}Copper</div><div>${swatch('', '#e0821f')}Fiber</div><div>${swatch('', '#3c8f8f')}DAC</div>
        <div>${swatch('', '#7c55e6', '7 5')}Wireless</div><div>${swatch('', '#8a93a3', '2 5')}VPN / tunnel</div>
      </div>
      <p class="hint">Thicker lines are 10G+. Port names sit at each end of a cable. Wireless links show their SSID and band.</p>
    </div>
    <div class="sec"><div class="sec-h">Shortcuts</div>
      <div class="shortcuts">
        <kbd>Dbl-click</kbd><span>open WinBox / SSH / Web</span>
        <kbd>●</kbd><span>drag handle to connect a cable</span>
        <kbd>Shift+drag</kbd><span>box select</span>
        <kbd>Ctrl+D</kbd><span>duplicate</span>
        <kbd>Ctrl+C / V</kbd><span>copy / paste</span>
        <kbd>Ctrl+Z</kbd><span>undo</span>
        <kbd>V C Z</kbd><span>select / connect / zone tool</span>
        <kbd>F</kbd><span>fit to screen</span>
        <kbd>Arrows</kbd><span>nudge selection</span>
      </div>
    </div>
    <p class="hint">Saved automatically to <code>${esc(S.env.dataDir || '')}</code></p>
  </div>`;
}

function inspMulti(ids) {
  const nd = ids.filter(id => IDX.dev.has(id)).length;
  insp.innerHTML = `
  <div class="pane">
    <div class="sec"><div class="sec-h">${ids.length} selected</div>
      <p class="hint">${nd} device${nd === 1 ? '' : 's'}, ${ids.length - nd} other item${ids.length - nd === 1 ? '' : 's'}.</p>
      <div class="btns">
        <button class="btn" data-act="align-h" ${nd < 2 ? 'disabled' : ''}>Align in a row</button>
        <button class="btn" data-act="align-v" ${nd < 2 ? 'disabled' : ''}>Align in a column</button>
        <button class="btn" data-act="distribute" ${nd < 3 ? 'disabled' : ''}>Space evenly</button>
      </div>
    </div>
    <div class="btns"><button class="btn" data-act="duplicate">Duplicate</button><button class="btn danger" data-act="delete-sel">Delete</button></div>
  </div>`;
}

function statusChip(d) {
  const st = S.status[d.id];
  if (!d.ip) return '';
  if (!st) return '<span class="status-chip"><i></i>unknown</span>';
  return st.up ? `<span class="status-chip up"><i></i>online${st.ms != null ? ' · ' + st.ms + ' ms' : ''}</span>` : '<span class="status-chip down"><i></i>no ping reply</span>';
}

function inspDevice(d) {
  const isMt = d.vendor === 'mikrotik';
  if (S.tab === 'provision' && !isMt) S.tab = 'manage';
  const tabs = [['manage', 'Manage'], ['settings', 'Settings'], ['ports', 'Ports'], ...(isMt ? [['provision', 'Provision']] : [])];
  const modelLabel = [vendorLabel(d.vendor), d.model || TYPES[d.type].label].filter(Boolean).join(' ');
  insp.innerHTML = `
  <div data-target="${d.id}">
    <div class="insp-head">
      <svg viewBox="-32 -25 64 50" aria-hidden="true">${iconSvg(d.type)}</svg>
      <div class="t"><h3 id="inspName">${esc(d.name)}</h3><div class="s"><span>${esc(modelLabel)}</span><span id="inspStatus">${statusChip(d)}</span></div></div>
    </div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab${S.tab === k ? ' on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
    <div class="pane" id="devPane">${({ manage: paneManage, settings: paneSettings, ports: panePorts, provision: paneProvision })[S.tab](d)}</div>
  </div>`;
  if (S.tab === 'provision') refreshProvStatus(d);
}

function mgmtStrings(d) {
  const ip = d.ip || '';
  const hp = ip.includes(':') && !ip.startsWith('[') ? `[${ip}]` : ip;
  const wb = Number(d.mgmt.winbox) || 8291, ssh = Number(d.mgmt.ssh) || 22;
  const scheme = d.mgmt.webScheme === 'https' ? 'https' : 'http';
  const web = Number(d.mgmt.web) || (scheme === 'https' ? 443 : 80);
  return {
    winbox: `${wb === 8291 ? hp : hp + ':' + wb}${d.username ? '  ·  ' + d.username : ''}`,
    ssh: `ssh ${ssh !== 22 ? '-p ' + ssh + ' ' : ''}${d.username ? d.username + '@' : ''}${ip}`,
    web: `${scheme}://${hp}${web !== (scheme === 'https' ? 443 : 80) ? ':' + web : ''}/`,
  };
}

function paneManage(d) {
  const m = mgmtStrings(d);
  const noIp = !d.ip;
  const act = (kind, color, abbr, title, sub) => `
    <button class="action${noIp ? ' disabled' : ''}" data-act="launch" data-kind="${kind}" ${noIp ? 'disabled' : ''}>
      <span class="ai" style="background:${color}">${abbr}</span><span><b>${title}</b><small>${esc(sub)}</small></span><span class="go">↗</span>
    </button>`;
  const actions = [
    d.access.winbox && act('winbox', '#293241', 'WB', 'Open in WinBox', m.winbox),
    d.access.ssh && act('ssh', '#1d7a4d', '>_', 'SSH terminal', m.ssh),
    d.access.web && act('web', '#2f6fdb', 'WWW', d.vendor === 'mikrotik' ? 'Open WebFig' : 'Open web interface', m.web),
  ].filter(Boolean).join('');
  const links = linksOf(d.id);
  const conns = links.map(l => {
    const me = l.a.device === d.id ? l.a : l.b, ot = l.a.device === d.id ? l.b : l.a;
    const peer = IDX.dev.get(ot.device);
    const wl = l.medium === 'wireless' ? `<span class="wtag">Wi-Fi${l.ssid ? ' · ' + esc(l.ssid) : ''}</span> ` : '';
    return `<div class="conn" data-act="select" data-id="${l.id}"><span class="mono">${esc(me.port || '?')}</span><span>${wl}→ ${esc(peer?.name)} <span class="mono">${esc(ot.port || '?')}</span></span></div>`;
  }).join('');
  return `
    ${noIp ? '<div class="note">Set a management address in <a data-tab="settings">Settings</a> to enable WinBox / SSH / Web.</div>' : ''}
    <div class="sec"><div class="actions">${actions || '<p class="hint">No management methods enabled for this device. Turn them on in Settings.</p>'}</div></div>
    <div class="sec btns">
      <button class="btn sm" data-act="ping-one" ${noIp ? 'disabled' : ''}>Ping</button>
      <button class="btn sm" data-act="copy" data-text="${esc(d.ip)}" ${noIp ? 'disabled' : ''}>Copy address</button>
      ${d.access.ssh ? `<button class="btn sm" data-act="copy" data-text="${esc(m.ssh)}" ${noIp ? 'disabled' : ''}>Copy SSH command</button>` : ''}
    </div>
    <div class="sec"><div class="sec-h">Connections <span>${links.length}</span></div>
      ${hasWifi(d) ? `<div class="btns" style="margin-bottom:8px"><button class="btn sm" data-act="wifi-join">${WIRELESS_CLIENTS.has(d.type) ? 'Join Wi-Fi…' : 'Add wireless client…'}</button></div>` : ''}
      <div class="conn-list">${conns || '<p class="hint">No cables yet. Drag from the ● handle on this device to another device, or use the Ports tab.</p>'}</div>
    </div>
    ${d.notes ? `<div class="sec"><div class="sec-h">Notes</div><div class="note" style="white-space:pre-wrap">${esc(d.notes)}</div></div>` : ''}`;
}

function paneSettings(d) {
  const libs = allLibraries().map(lib => ({ lib, gear: lib.gear.filter(gr => gearVendor(lib, gr) === (d.vendor || '')) })).filter(x => x.gear.length);
  const cur = gearFor(d.vendor, d.model);
  const curKey = cur ? gearKey(cur.lib, cur.gear) : '';
  const textModel = `<input type="text" data-bind="model" value="${esc(d.model)}" placeholder="e.g. Dell R740">`;
  const models = libs.length
    ? `<select data-act="model">${opt('', 'Custom / other', curKey)}${libs.map(({ lib, gear }) =>
        `<optgroup label="${esc(lib.name)}">${gear.map(gr => opt(gearKey(lib, gr), gr.model, curKey)).join('')}</optgroup>`).join('')}</select>
       ${cur ? '' : `<div style="margin-top:6px">${textModel}</div>`}`
    : textModel;
  return `
    <div class="sec"><div class="sec-h">Device</div>
      <div class="field"><label>Name</label><input type="text" data-bind="name" value="${esc(d.name)}"></div>
      <div class="field"><label>Type</label><select data-bind="type">${Object.entries(TYPES).map(([k, t]) => opt(k, t.label, d.type)).join('')}</select></div>
      <div class="field"><label>Vendor</label><select data-bind="vendor">${Object.entries(vendorChoices([d.vendor])).map(([k, v]) => opt(k, v, d.vendor)).join('')}</select></div>
      <div class="field top"><label>Model</label><div>${models}</div></div>
      ${cur ? `<p class="hint">Picking a model replaces the port list with that model's ports.</p>` : ''}
    </div>
    <div class="sec"><div class="sec-h">Management</div>
      <div class="field"><label>Address</label><input type="text" data-bind="ip" value="${esc(d.ip)}" placeholder="192.168.88.1 or host.lan" spellcheck="false"></div>
      <div class="field"><label>Username</label><input type="text" data-bind="username" value="${esc(d.username)}" placeholder="admin" spellcheck="false"></div>
      <div class="field"><label class="check"><input type="checkbox" data-bind="access.winbox" ${d.access.winbox ? 'checked' : ''}>WinBox</label>
        <div class="row"><span class="hint" style="margin:0">port</span><input type="number" min="1" max="65535" data-bind="mgmt.winbox" data-type="int" value="${esc(d.mgmt.winbox)}"></div></div>
      <div class="field"><label class="check"><input type="checkbox" data-bind="access.ssh" ${d.access.ssh ? 'checked' : ''}>SSH</label>
        <div class="row"><span class="hint" style="margin:0">port</span><input type="number" min="1" max="65535" data-bind="mgmt.ssh" data-type="int" value="${esc(d.mgmt.ssh)}"></div></div>
      <div class="field"><label class="check"><input type="checkbox" data-bind="access.web" ${d.access.web ? 'checked' : ''}>Web</label>
        <div class="row"><select data-bind="mgmt.webScheme" style="width:84px">${opt('http', 'http', d.mgmt.webScheme)}${opt('https', 'https', d.mgmt.webScheme)}</select>
        <input type="number" min="1" max="65535" data-bind="mgmt.web" data-type="int" value="${esc(d.mgmt.web)}"></div></div>
      <p class="hint">Custom ports are used automatically — e.g. <code>ssh -p 2222</code> or WinBox <code>host:8299</code>. Passwords are never stored; WinBox and SSH ask for them (or use SSH keys).</p>
    </div>
    <div class="sec"><div class="sec-h">Notes</div><textarea data-bind="notes" rows="4" placeholder="Rack location, serial, VLANs…" style="font-family:inherit">${esc(d.notes)}</textarea></div>
    <div class="btns"><button class="btn" data-act="duplicate">Duplicate</button><button class="btn danger" data-act="delete-sel">Delete device</button></div>`;
}

function panePorts(d) {
  const use = portUse(d.id);
  const rows = d.ports.map(p => {
    const meta = portMeta(p);
    const name = `<td class="pn"><span class="kind ${esc(p.kind)}"></span>${esc(p.name)}${meta ? `<small class="pmeta">${esc(meta)}</small>` : ''}</td>`;
    if (p.kind === 'wifi') {
      const cl = linksOnPort(d.id, p.name);
      const peers = cl.map(c => `<a data-act="select" data-id="${c.link.id}">${esc(IDX.dev.get(c.peer.device)?.name)}</a>`).join(', ');
      return `<tr>${name}<td class="peer">${cl.length ? `${cl.length} wireless: ${peers}` : '<span class="free">no clients</span>'}</td>
        <td><button class="btn sm" data-act="port-connect" data-port="${esc(p.name)}" data-wireless="1">${hasWifiClient(d) ? 'Join' : 'Add client'}</button></td></tr>`;
    }
    const u = use.get(p.name);
    const peer = u && IDX.dev.get(u.peer.device);
    return `<tr>${name}
      <td class="peer">${u ? `→ <a data-act="select" data-id="${u.peer.device}">${esc(peer?.name)}</a> <span class="mono">${esc(u.peer.port || '?')}</span>` : '<span class="free">free</span>'}</td>
      <td>${u ? `<button class="btn sm" data-act="select" data-id="${u.link.id}" title="Edit cable">Edit</button> <button class="btn sm" data-act="unlink" data-id="${u.link.id}" title="Remove cable">✕</button>`
              : `<button class="btn sm" data-act="port-connect" data-port="${esc(p.name)}">Connect</button>`}</td></tr>`;
  }).join('');
  const unassigned = linksOf(d.id).filter(l => (l.a.device === d.id && !l.a.port) || (l.b.device === d.id && !l.b.port));
  const wired = d.ports.filter(p => p.kind !== 'wifi');
  const used = wired.filter(p => use.has(p.name)).length;
  return `
    <div class="sec"><div class="sec-h">Ports <span>${used}/${wired.length} cabled</span></div>
      ${d.ports.length ? `<p class="hint" style="margin-top:0">${esc(portSummary(d.ports))}</p>` : ''}
      ${unassigned.length ? `<div class="note">${unassigned.length} cable${unassigned.length > 1 ? 's are' : ' is'} attached without a port: ${unassigned.map(l => `<a data-act="select" data-id="${l.id}">${esc(IDX.dev.get(l.a.device === d.id ? l.b.device : l.a.device)?.name)}</a>`).join(', ')}</div>` : ''}
      ${d.ports.length ? `<table class="ports">${rows}</table>` : '<p class="hint">No ports defined.</p>'}
    </div>
    <div class="sec"><div class="sec-h">Edit ports</div>
      ${S.portEdit ? `
        <textarea id="portSpec" rows="8" spellcheck="false">${esc(d.ports.map(p => p.name).join('\n'))}</textarea>
        <p class="hint">One per line or comma-separated. Ranges work: <code>ether1-8</code>, <code>sfp-sfpplus1-4</code>. Ports you keep keep their speed and type. Cables on removed ports stay but lose their port.</p>
        <div class="btns"><button class="btn primary sm" data-act="ports-apply">Apply</button><button class="btn sm" data-act="ports-edit">Cancel</button></div>`
      : `<div class="btns"><button class="btn sm" data-act="ports-builder" title="Set port count, type, speed and PoE">Port builder…</button><button class="btn sm" data-act="ports-edit">Edit names…</button>
         <button class="btn sm" data-act="gear-from-device" title="Save this device's ports as reusable gear in your library">Save as custom gear…</button></div>`}
    </div>`;
}
const hasWifiClient = d => WIRELESS_CLIENTS.has(d.type);

function paneProvision(d) {
  const p = d.provision;
  const configured = !!S.settings.provision?.url;
  return `
    ${configured ? '' : '<div class="note">No provision server configured yet. Set one up in <a data-act="settings" data-section="prov">Settings → Provisioning</a> (it can run on this RB5009 as a container).</div>'}
    <div class="sec">
      <label class="check"><input type="checkbox" data-bind="provision.enabled" ${p.enabled ? 'checked' : ''}><b>Auto-provision this router</b></label>
      <p class="hint">The router polls the provision server and imports this config whenever it changes.</p>
      <label class="check"><input type="checkbox" data-bind="provision.setIdentity" ${p.setIdentity ? 'checked' : ''}>Set system identity to “${esc(d.name)}”</label>
      <label class="check"><input type="checkbox" data-bind="provision.portComments" ${p.portComments ? 'checked' : ''}>Comment interfaces with what they're cabled to</label>
    </div>
    <div class="sec"><div class="sec-h">Custom RouterOS config</div>
      <textarea data-bind="provision.script" rows="12" spellcheck="false" placeholder="/ip dns set servers=1.1.1.1,9.9.9.9 allow-remote-requests=yes
/system ntp client set enabled=yes servers=pool.ntp.org
/ip service set telnet disabled=yes">${esc(p.script)}</textarea>
      <p class="hint">Runs again on every change, so prefer idempotent commands (<code>set</code>, or guard <code>add</code> with <code>:if ([:len [find …]] = 0) do={…}</code>).</p>
    </div>
    <div class="sec btns">
      <button class="btn sm" data-act="prov-preview">Preview config</button>
      <button class="btn sm" data-act="prov-bootstrap" ${p.enabled ? '' : 'disabled title="Enable auto-provision first"'}>Router setup script</button>
      <button class="btn sm" data-act="sync-push" ${configured ? '' : 'disabled'}>Push to server</button>
      <button class="btn sm" data-act="launch" data-kind="provision-now" ${d.ip && p.enabled ? '' : 'disabled'} title="SSH in and run the provisioning script now">Apply now (SSH)</button>
    </div>
    <div class="sec"><div class="sec-h">Status on server <button class="btn sm" data-act="prov-refresh" ${configured ? '' : 'disabled'}>Refresh</button></div>
      <div id="provStatus"><p class="hint">${configured ? 'Loading…' : '—'}</p></div>
    </div>`;
}

async function refreshProvStatus(d, force) {
  const box = $('#provStatus');
  if (!box || !S.settings.provision?.url) return;
  if (force || !S.provStatus || Date.now() - S.provStatusAt > 10000) {
    try {
      S.provStatus = await api('GET', '/api/provision/status');
      S.provStatusAt = Date.now();
    } catch (e) {
      box.innerHTML = `<p class="hint" style="color:var(--danger)">${esc(e.message)}</p>`;
      return;
    }
  }
  const el = $('#provStatus');
  if (!el) return;
  const st = S.provStatus.devices?.[d.id];
  if (!st) {
    el.innerHTML = `<p class="hint">${d.provision.enabled ? 'Not on the server yet — push (or wait for auto-sync).' : 'Not provisioned.'}</p>`;
    return;
  }
  const badge = st.lastApplyStatus === 'error' ? '<span class="badge err">import failed</span>'
    : st.inSync ? '<span class="badge ok">in sync</span>'
    : st.lastSeen ? '<span class="badge warn">update pending</span>' : '<span class="badge">never checked in</span>';
  el.innerHTML = `<dl class="kv">
    <dt>State</dt><dd>${badge}</dd>
    <dt>Server version</dt><dd>${esc(st.version)}</dd>
    <dt>Applied</dt><dd>${esc(st.appliedVersion || '—')}</dd>
    <dt>Last check-in</dt><dd>${ago(st.lastSeen)}${st.address ? ' from ' + esc(st.address) : ''}</dd>
    <dt>Last apply</dt><dd>${st.lastApply ? ago(st.lastApply) + ' (' + esc(st.lastApplyStatus) + ')' : '—'}</dd>
  </dl>`;
}

function portOptions(dev, cur, exceptLink) {
  const use = portUse(dev.id, exceptLink);
  return opt('', '— not set —', cur) + dev.ports.map(p => {
    const meta = portMeta(p);
    const label = p.name + (meta ? ` · ${meta}` : '');
    if (p.kind === 'wifi') {
      const n = linksOnPort(dev.id, p.name).filter(c => c.link.id !== exceptLink).length;
      return opt(p.name, n ? `${label}  (${n} client${n > 1 ? 's' : ''})` : label, cur);
    }
    const u = use.get(p.name);
    const peer = u && IDX.dev.get(u.peer.device);
    return opt(p.name, u ? `${label}  (→ ${peer?.name || '?'})` : label, cur, u ? ' disabled' : '');
  }).join('');
}
const ssidOptions = () => [...new Set(S.topo.links.map(l => l.ssid).filter(Boolean))].sort().map(x => `<option value="${esc(x)}">`).join('');

function inspLink(l) {
  const A = IDX.dev.get(l.a.device), B = IDX.dev.get(l.b.device);
  const speeds = SPEEDS.includes(l.speed || '') ? SPEEDS : [...SPEEDS, l.speed];
  insp.innerHTML = `
  <div data-target="${l.id}">
    <div class="insp-head"><div class="t"><h3>Cable</h3><div class="s">${esc(A?.name)} ⇄ ${esc(B?.name)}</div></div></div>
    <div class="pane">
      <div class="sec"><div class="sec-h">Ends</div>
        <div class="field"><label><a class="mono" data-act="select" data-id="${A.id}" style="cursor:pointer;color:var(--accent)">${esc(A.name)}</a></label><select data-bind="a.port">${portOptions(A, l.a.port, l.id)}</select></div>
        <div class="field"><label><a class="mono" data-act="select" data-id="${B.id}" style="cursor:pointer;color:var(--accent)">${esc(B.name)}</a></label><select data-bind="b.port">${portOptions(B, l.b.port, l.id)}</select></div>
      </div>
      <div class="sec"><div class="sec-h">Cable</div>
        <div class="field"><label>Medium</label><select data-bind="medium">${Object.entries(MEDIA).map(([k, v]) => opt(k, v, l.medium)).join('')}</select></div>
        <div class="field"><label>Speed</label><select data-bind="speed">${speeds.map(s => opt(s, s || '—', l.speed)).join('')}</select></div>
        ${l.medium === 'wireless' ? `
        <div class="field"><label>SSID</label><input type="text" data-bind="ssid" value="${esc(l.ssid)}" list="ssidList" placeholder="e.g. Home, Guest" spellcheck="false"><datalist id="ssidList">${ssidOptions()}</datalist></div>
        <div class="field"><label>Band</label><select data-bind="band">${opt('', '—', l.band)}${WIFI_BANDS.filter(b => !b.includes('/')).map(b => opt(b, b, l.band)).join('')}</select></div>` : ''}
        <div class="field"><label>Label</label><input type="text" data-bind="label" value="${esc(l.label)}" placeholder="e.g. VLAN trunk, LACP 1"></div>
        <div class="field"><label></label><label class="check"><input type="checkbox" data-bind="down" ${l.down ? 'checked' : ''}>Disconnected / planned</label></div>
        <div class="field top"><label>Notes</label><textarea data-bind="notes" rows="3" style="font-family:inherit">${esc(l.notes)}</textarea></div>
      </div>
      <div class="btns"><button class="btn" data-act="link-swap">Swap ends</button><button class="btn danger" data-act="delete-sel">Delete cable</button></div>
    </div>
  </div>`;
}

function inspZone(z) {
  insp.innerHTML = `
  <div data-target="${z.id}">
    <div class="insp-head"><div class="t"><h3>Zone</h3><div class="s">Area / VLAN / site grouping</div></div></div>
    <div class="pane">
      <div class="field"><label>Label</label><input type="text" data-bind="label" value="${esc(z.label)}"></div>
      <div class="field"><label>Color</label><div class="swatches">${ZONE_COLORS.map(c => `<button class="swatch${c === z.color ? ' on' : ''}" style="background:${c}" data-act="zone-color" data-color="${c}" aria-label="${c}"></button>`).join('')}</div></div>
      <p class="hint">Moving a zone moves the devices inside it (hold <kbd>Alt</kbd> to move only the zone). Drag the corner to resize.</p>
      <div class="btns"><button class="btn danger" data-act="delete-sel">Delete zone</button></div>
    </div>
  </div>`;
}

/* ---- generic two-way binding for inspector inputs ---- */
insp.addEventListener('focusin', e => { if (e.target.closest('[data-bind]')) S.bindSnap = snapshot(); });
insp.addEventListener('input', e => onBind(e, false));
insp.addEventListener('change', e => onBind(e, true));

function onBind(e, final) {
  const el = e.target.closest('[data-bind]');
  if (!el) return;
  const target = el.closest('[data-target]')?.dataset.target;
  const obj = ent(target);
  if (!obj) return;
  const path = el.dataset.bind;
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.type === 'int') { v = parseInt(v, 10); if (isNaN(v)) return; }
  if (path === 'a.port' || path === 'b.port') v = v || null;
  const discrete = el.type === 'checkbox' || el.tagName === 'SELECT';
  if (discrete) {
    if (!final) return;
    pushUndo();
    setPath(obj, path, v);
    afterDiscrete(obj, path, v);
    changed();
    return;
  }
  setPath(obj, path, v);
  if (path === 'name') {
    if (target === '__topo') syncNameInput();
    else if ($('#inspName')) $('#inspName').textContent = v;
  }
  renderSoon();
  scheduleSave();
  if (final && S.bindSnap && S.bindSnap !== snapshot()) { pushUndo(S.bindSnap); S.bindSnap = snapshot(); }
}

function afterDiscrete(obj, path, v) {
  if (path === 'vendor' && v === 'mikrotik') {
    obj.access.winbox = true;
    if (!obj.username) obj.username = 'admin';
  }
  if (path === 'mgmt.webScheme') {
    if (v === 'https' && Number(obj.mgmt.web) === 80) obj.mgmt.web = 443;
    if (v === 'http' && Number(obj.mgmt.web) === 443) obj.mgmt.web = 80;
  }
  if (path === 'provision.enabled' && v && !obj.provision.key) obj.provision.key = randomKey();
}

function applyModel(d, key) {
  const f = key ? findGear(key) : null;
  pushUndo();
  if (f) {
    d.model = f.gear.model;
    d.vendor = gearVendor(f.lib, f.gear);
    if (TYPES[f.gear.type]) d.type = f.gear.type;
    setPorts(d, gearPorts(f.gear));
  } else d.model = '';
  changed();
}

/* ============================================================ actions (click delegation) */
document.addEventListener('click', async e => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn && insp.contains(tabBtn)) { S.tab = tabBtn.dataset.tab; S.portEdit = false; renderInspector(); return; }
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  const one = S.sel.size === 1 ? ent([...S.sel][0]) : null;
  switch (act) {
    case 'new': return newTopology();
    case 'import': return $('#fileInput').click();
    case 'export': return exportJson();
    case 'export-svg': return exportSvg();
    case 'undo': return undo();
    case 'redo': return redo();
    case 'zoom-in': return zoomCenter(1.2);
    case 'zoom-out': return zoomCenter(1 / 1.2);
    case 'zoom-reset': return zoomCenter(1 / S.view.k);
    case 'fit': return fitView();
    case 'settings': return settingsDialog(el.dataset.section);
    case 'sync-menu': return syncMenu(el);
    case 'sync-push': return syncPush();
    case 'select': {
      const id = el.dataset.id;
      setSel([id]);
      const o = ent(id);
      if (o && o.x != null) {
        const r = svg.getBoundingClientRect();
        const sx = o.x * S.view.k + S.view.x, sy = o.y * S.view.k + S.view.y;
        if (sx < 40 || sy < 40 || sx > r.width - 40 || sy > r.height - 40) centerOn(o);
      }
      return;
    }
    case 'launch': return one && launch(one, el.dataset.kind);
    case 'ping-one': {
      if (!one) return;
      el.textContent = 'Pinging…';
      const r = await api('POST', '/api/ping', { ids: [one.id] }).catch(err => ({ error: err.message }));
      const st = r.status?.[one.id];
      if (st) { S.status[one.id] = st; renderCanvas(); }
      el.textContent = st ? (st.up ? `Reply ${st.ms != null ? st.ms + ' ms' : ''}` : 'No reply') : 'Ping';
      const s = $('#inspStatus'); if (s) s.innerHTML = statusChip(one);
      return;
    }
    case 'copy': return copyText(el.dataset.text);
    case 'delete-sel': return deleteIds([...S.sel]);
    case 'duplicate': if (copySel()) paste(); return;
    case 'unlink': return deleteIds([el.dataset.id]);
    case 'port-connect': return connectDialog(one.id, null, el.dataset.port, { wireless: !!el.dataset.wireless });
    case 'wifi-join': return one && connectDialog(one.id, null, null, { wireless: true });
    case 'ports-edit': S.portEdit = !S.portEdit; return renderInspector();
    case 'ports-apply': {
      const old = new Map(one.ports.map(p => [p.name, p]));
      const ports = enrichPorts(expandPorts($('#portSpec').value).map(p => (old.has(p.name) ? clone(old.get(p.name)) : p)));
      S.portEdit = false;
      mutate(() => setPorts(one, ports));
      return;
    }
    case 'ports-builder': return one && devicePortsDialog(one);
    case 'gear-from-device': return one && gearBuilderDialog({ fromDevice: one });
    case 'gear-new': return gearBuilderDialog({});
    case 'library': return libraryDialog();
    case 'link-swap': return mutate(() => { const t = one.a; one.a = one.b; one.b = t; });
    case 'zone-color': return mutate(() => { one.color = el.dataset.color; });
    case 'align-h': case 'align-v': case 'distribute': return alignSel(act);
    case 'prov-preview': return provPreview(one);
    case 'prov-bootstrap': return provBootstrap(one);
    case 'prov-refresh': return refreshProvStatus(one, true);
  }
});
insp.addEventListener('change', e => {
  if (e.target.dataset.act === 'model') {
    const d = ent(e.target.closest('[data-target]').dataset.target);
    applyModel(d, e.target.value);
  }
});

async function launch(d, kind) {
  try {
    await flushSave();
    await api('POST', '/api/launch', { deviceId: d.id, kind });
    toast({ winbox: `Opening WinBox → ${d.name}`, ssh: `Opening SSH → ${d.name}`, web: `Opening ${d.name} in the browser`, 'provision-now': `Running provisioning on ${d.name}…` }[kind] || 'Launched');
  } catch (e) {
    toast(e.message, 'err');
  }
}

function alignSel(mode) {
  const ds = S.topo.devices.filter(d => S.sel.has(d.id));
  if (ds.length < 2) return;
  mutate(() => {
    if (mode === 'align-h') { const y = Math.round(ds.reduce((a, d) => a + d.y, 0) / ds.length / 10) * 10; ds.forEach(d => (d.y = y)); }
    if (mode === 'align-v') { const x = Math.round(ds.reduce((a, d) => a + d.x, 0) / ds.length / 10) * 10; ds.forEach(d => (d.x = x)); }
    if (mode === 'distribute') {
      const xs = ds.map(d => d.x), ys = ds.map(d => d.y);
      const horiz = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
      const k = horiz ? 'x' : 'y';
      ds.sort((a, b) => a[k] - b[k]);
      const a = ds[0][k], b = ds[ds.length - 1][k];
      ds.forEach((d, i) => (d[k] = Math.round(a + (b - a) * i / (ds.length - 1))));
    }
  });
}

/* ---- copy / paste ---- */
function copySel() {
  const devs = S.topo.devices.filter(d => S.sel.has(d.id));
  const ids = new Set(devs.map(d => d.id));
  const links = S.topo.links.filter(l => ids.has(l.a.device) && ids.has(l.b.device));
  const zones = S.topo.zones.filter(z => S.sel.has(z.id));
  if (!devs.length && !zones.length) return false;
  S.clipboard = clone({ devs, links, zones });
  return true;
}
function paste() {
  if (!S.clipboard) return;
  const c = clone(S.clipboard);
  const map = {};
  const newSel = [];
  mutate(() => {
    for (const d of c.devs) {
      map[d.id] = d.id = uid('d');
      d.x += 40; d.y += 40;
      d.name = uniqueName(d.name.replace(/-\d+$/, ''));
      d.provision.key = d.provision.enabled ? randomKey() : '';
      S.topo.devices.push(d);
      newSel.push(d.id);
    }
    for (const l of c.links) { l.id = uid('l'); l.a.device = map[l.a.device]; l.b.device = map[l.b.device]; S.topo.links.push(l); }
    for (const z of c.zones) { z.id = uid('z'); z.x += 40; z.y += 40; S.topo.zones.push(z); newSel.push(z.id); }
  }, false);
  S.clipboard = clone({ devs: c.devs, links: c.links, zones: c.zones });
  setSel(newSel);
}

/* ============================================================ modals */
function modal({ title, body, wide, buttons = [], onOpen }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-h"><h2>${esc(title)}</h2><button class="modal-x" aria-label="Close">×</button></div>
    <div class="modal-b">${body}</div>
    ${buttons.length ? `<div class="modal-f">${buttons.map((b, i) => `<button class="btn${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}" data-mb="${i}">${esc(b.label)}</button>`).join('')}</div>` : ''}
  </div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => {
    if ($('#modalRoot').lastElementChild !== back) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
      const p = buttons.findIndex(b => b.primary);
      if (p >= 0) { e.preventDefault(); e.stopPropagation(); back.querySelector(`[data-mb="${p}"]`).click(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
  back.querySelector('.modal-x').onclick = close;
  back.querySelectorAll('[data-mb]').forEach(btn => {
    btn.onclick = async () => {
      const b = buttons[Number(btn.dataset.mb)];
      if (!b.act) return close();
      const res = await b.act(back);
      if (res !== false) close();
    };
  });
  $('#modalRoot').appendChild(back);
  if (onOpen) onOpen(back);
  const f = back.querySelector('select, input, textarea, .btn.primary');
  if (f) f.focus();
  return { el: back, close };
}
const isModalOpen = () => !!$('#modalRoot').children.length;

function confirmDialog(title, msg, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    let done = false;
    const m = modal({ title, body: `<p style="margin:0">${msg}</p>`, buttons: [
      { label: 'Cancel', act: () => { done = true; res(false); } },
      { label: okLabel, primary: !danger, danger, act: () => { done = true; res(true); } }] });
    new MutationObserver((_, o) => { if (!m.el.isConnected) { o.disconnect(); if (!done) res(false); } }).observe($('#modalRoot'), { childList: true });
  });
}

function codeDialog(title, intro, code, filename) {
  modal({ title, wide: true, body: `${intro || ''}<pre class="code">${esc(code)}</pre>`, buttons: [
    ...(filename ? [{ label: 'Download', act: () => { download(filename, code, 'text/plain'); return false; } }] : []),
    { label: 'Close' },
    { label: 'Copy', primary: true, act: () => { copyText(code); return false; } }] });
}

function connectDialog(aId, bId, aPort = null, opts = {}) {
  const A = IDX.dev.get(aId);
  if (!A) return;
  let others = S.topo.devices.filter(d => d.id !== aId);
  if (opts.wireless) {
    // a client joins an AP; an AP radio picks a client
    const wifiOthers = others.filter(hasWifi);
    others = WIRELESS_CLIENTS.has(A.type) ? wifiOthers.filter(d => !WIRELESS_CLIENTS.has(d.type)) : wifiOthers.filter(d => WIRELESS_CLIENTS.has(d.type));
    if (!others.length) others = wifiOthers;
    others.sort((x, y) => (y.type === 'ap') - (x.type === 'ap') || x.name.localeCompare(y.name));
  } else others.sort((x, y) => x.name.localeCompare(y.name));
  if (!bId && !others.length) return toast(opts.wireless ? 'Add an access point (or another device with a Wi-Fi radio) first' : 'Add another device first', 'err');
  const body = `
    <div class="connect-grid">
      <div class="end"><b>${esc(A.name)}</b><select id="cA">${portOptions(A, aPort)}</select></div>
      <div class="mid">⇄</div>
      <div class="end">${bId ? `<b>${esc(IDX.dev.get(bId).name)}</b>` : `<select id="cBdev">${others.map(d => opt(d.id, d.name, '')).join('')}</select>`}<select id="cB"></select></div>
    </div>
    <div class="connect-grid" style="margin-top:14px">
      <div class="end"><span class="hint" style="margin:0">Medium</span><select id="cMed">${Object.entries(MEDIA).map(([k, v]) => opt(k, v, 'copper')).join('')}</select></div>
      <div></div>
      <div class="end"><span class="hint" style="margin:0">Speed</span><select id="cSpd">${SPEEDS.map(s => opt(s, s || '—', '')).join('')}</select></div>
    </div>
    <div class="connect-grid" id="cWifi" style="margin-top:14px" hidden>
      <div class="end"><span class="hint" style="margin:0">SSID</span><input type="text" id="cSsid" list="cSsidList" placeholder="e.g. Home" spellcheck="false"><datalist id="cSsidList">${ssidOptions()}</datalist></div>
      <div></div>
      <div class="end"><span class="hint" style="margin:0">Band</span><select id="cBand">${opt('', '—', '')}${WIFI_BANDS.filter(b => !b.includes('/')).map(b => opt(b, b, '')).join('')}</select></div>
    </div>
    <p class="hint" style="margin-top:12px" id="cHint"></p>`;
  const touched = { med: false, spd: false, band: false };
  modal({
    title: opts.wireless ? 'Wireless connection' : 'Connect cable', body,
    buttons: [{ label: 'Cancel' }, {
      label: 'Connect', primary: true, act: root => {
        const b = bId || $('#cBdev', root).value;
        const med = $('#cMed', root).value;
        const pa = $('#cA', root).value, pb = $('#cB', root).value;
        const same = S.topo.links.find(l => [[l.a, l.b], [l.b, l.a]].some(([x, y]) => x.device === aId && y.device === b && x.port === (pa || null) && y.port === (pb || null)));
        if (same && (pa || pb)) { toast(`${A.name} is already connected to ${IDX.dev.get(b).name} on ${pa || '?'} ⇄ ${pb || '?'}`, 'err'); return false; }
        const extra = med === 'wireless' ? { ssid: $('#cSsid', root).value.trim(), band: $('#cBand', root).value } : {};
        const l = addLink(aId, $('#cA', root).value, b, $('#cB', root).value, med, $('#cSpd', root).value, extra);
        toast(med === 'wireless' ? `${A.name} joined ${IDX.dev.get(b).name}${extra.ssid ? ' · ' + extra.ssid : ''}` : `Connected ${A.name} ${l.a.port || '?'} ⇄ ${IDX.dev.get(b).name} ${l.b.port || '?'}`);
      },
    }],
    onOpen: root => {
      const B = () => IDX.dev.get(bId || $('#cBdev', root).value);
      const firstWifi = (dev, pref) => {
        const w = dev.ports.filter(p => p.kind === 'wifi');
        return (pref && w.find(p => (p.band || '').includes(pref))) || w[0];
      };
      const refresh = () => {
        const dA = A, dB = B();
        const pa = $('#cA', root).value, pb = $('#cB', root).value;
        if (!touched.med) $('#cMed', root).value = mediumFor(dA, pa, dB, pb);
        const wl = $('#cMed', root).value === 'wireless';
        $('#cWifi', root).hidden = !wl;
        $('.modal-h h2', root).textContent = wl ? 'Wireless connection' : 'Connect cable';
        const poA = portObj(dA, pa), poB = portObj(dB, pb);
        if (!touched.spd) $('#cSpd', root).value = wl ? '' : minSpeed(poA?.speed, poB?.speed);
        if (wl && !touched.band) {
          const radio = [poB, poA].find(p => p?.kind === 'wifi' && p.band && !p.band.includes('/'));
          $('#cBand', root).value = radio ? radio.band : '';
        }
        $('#cHint', root).innerHTML = wl
          ? 'Wireless clients don\'t use up the radio — one AP radio can have many phones and laptops. Set the SSID to group them.'
          : 'Pick the physical ports for an accurate map. Ports already cabled are greyed out. The speed defaults to the slower of the two ports.';
      };
      const fillB = () => {
        const dB = B();
        const wantWl = opts.wireless || wirelessPair(A, dB);
        let pb = '';
        if (wantWl) {
          $('#cA', root).value = isWifiPort(A, $('#cA', root).value) ? $('#cA', root).value : (firstWifi(A, WIRELESS_CLIENTS.has(A.type) ? null : '5 GHz')?.name || '');
          pb = firstWifi(dB, WIRELESS_CLIENTS.has(dB.type) ? null : '5 GHz')?.name || '';
        }
        $('#cB', root).innerHTML = portOptions(dB, pb);
        if (!touched.med) $('#cMed', root).value = wantWl ? 'wireless' : 'copper';
        refresh();
      };
      $('#cMed', root).addEventListener('change', () => {
        touched.med = true;
        // switching between cable and Wi-Fi moves the ends to matching ports
        const wl = $('#cMed', root).value === 'wireless';
        for (const [sel, dev] of [['#cA', A], ['#cB', B()]]) {
          const el = $(sel, root);
          if (!wl && isWifiPort(dev, el.value)) el.value = '';
          if (wl && !isWifiPort(dev, el.value)) el.value = firstWifi(dev, WIRELESS_CLIENTS.has(dev.type) ? null : '5 GHz')?.name || '';
        }
        refresh();
      });
      $('#cSpd', root).addEventListener('change', () => (touched.spd = true));
      $('#cBand', root).addEventListener('change', () => (touched.band = true));
      $('#cA', root).addEventListener('change', refresh);
      $('#cB', root).addEventListener('change', refresh);
      if (!bId) $('#cBdev', root).addEventListener('change', fillB);
      fillB();
      setTimeout(() => (opts.wireless ? $('#cSsid', root) : aPort ? $('#cB', root) : $('#cA', root)).focus(), 0);
    },
  });
}

/* ---- provisioning dialogs ---- */
async function provPreview(d) {
  try {
    await flushSave();
    const r = await api('GET', '/api/provision/preview/' + d.id);
    codeDialog(`Config for ${d.name}`, `<p class="hint">Version <code>${esc(r.version)}</code> — this is exactly what the router will import.</p>`, r.config, `${d.name}.rsc`);
  } catch (e) { toast(e.message, 'err'); }
}
async function provBootstrap(d) {
  try {
    await flushSave();
    const r = await api('GET', '/api/provision/preview/' + d.id);
    const p = S.settings.provision || {};
    codeDialog(`Router setup — ${d.name}`, `
      <ol class="hint" style="font-size:12.5px;color:var(--text-2);padding-left:18px;margin-top:0">
        <li>Make sure the config is on the server (${p.autoSync ? 'auto-sync is on' : 'press <b>Push to server</b>'}).</li>
        <li>Open a terminal on <b>${esc(d.name)}</b> (WinBox → New Terminal, or SSH) and paste this once.</li>
        <li>The router checks every <code>${esc(p.interval || '5m')}</code> and after reboots. To apply immediately: <code>/system script run netcanvas-provision</code></li>
      </ol>
      ${p.deviceUrl || p.url ? '' : '<div class="note">No provision server URL set — edit <code>PROVISION-SERVER</code> below or configure it in Settings first.</div>'}`,
      r.bootstrap, `${d.name}-netcanvas-bootstrap.rsc`);
  } catch (e) { toast(e.message, 'err'); }
}

/* ---- settings ---- */
function settingsDialog(section = 'launch') {
  const draft = clone(S.settings);
  const sb = (path, type = 'text', ph = '', extra = '') => type === 'checkbox'
    ? `<input type="checkbox" data-sbind="${path}" ${getPath(draft, path) ? 'checked' : ''} ${extra}>`
    : `<input type="${type}" data-sbind="${path}" value="${esc(getPath(draft, path) ?? '')}" placeholder="${esc(ph)}" spellcheck="false" ${extra}>`;
  const env = S.env;
  const body = `
    <div class="settings-nav tabs" style="padding:0">
      <button class="tab" data-stab="launch">Launchers</button><button class="tab" data-stab="prov">Provisioning</button><button class="tab" data-stab="general">General</button>
    </div>
    <div data-spane="launch">
      <div class="sec"><div class="sec-h">WinBox</div>
        <p class="hint">Detected: ${env.winbox ? `<code>${esc(env.winbox)}</code>` : '<b style="color:var(--danger)">not found</b> — install WinBox 4 for Linux or set a command below.'}</p>
        <div class="field"><label>Custom command</label>${sb('winboxCommand', 'text', '/path/to/WinBox {address} {user}')}</div>
        <p class="hint">Leave empty to auto-detect. Placeholders: <code>{address}</code> (host or host:port), <code>{host}</code>, <code>{port}</code>, <code>{user}</code>. Wine example: <code>wine ~/winbox64.exe {address} {user}</code></p>
        <button class="btn sm" data-stest="winbox">Test WinBox</button>
      </div>
      <div class="sec"><div class="sec-h">SSH terminal</div>
        <p class="hint">Detected: ${env.terminal ? `<code>${esc(env.terminal)}</code>` : '<b style="color:var(--danger)">no terminal found</b>'}</p>
        <div class="field"><label>Custom command</label>${sb('terminalCommand', 'text', 'gnome-terminal --title {title} -- {cmd}')}</div>
        <p class="hint"><code>{cmd}</code> becomes the ssh command (with the device's SSH port and username). Uses your normal <code>~/.ssh/config</code> and keys.</p>
        <button class="btn sm" data-stest="terminal">Test terminal</button>
      </div>
    </div>
    <div data-spane="prov">
      <p class="hint" style="margin-top:0">A provision server stores the topology (so several laptops stay in sync) and hands each MikroTik its config. It's one Python file with no dependencies — run it as a container on your RB5009, or on any Linux box.</p>
      <div class="sec"><div class="sec-h">Server</div>
        <div class="field"><label>Server URL</label>${sb('provision.url', 'text', 'http://192.168.88.1:8088')}</div>
        <div class="field"><label>URL for routers</label>${sb('provision.deviceUrl', 'text', 'same as Server URL')}</div>
        <div class="field"><label>Admin token</label><div class="row">${sb('provision.token', 'text', 'shared secret')}<button class="btn sm" data-sgen="1">Generate</button></div></div>
        <div class="field"><label>Router check</label><div class="row">${sb('provision.interval', 'text', '5m', 'style="width:80px"')}<span class="hint" style="margin:0">how often routers poll</span></div></div>
        <label class="check">${sb('provision.autoSync', 'checkbox')}Auto-sync topology and configs with the server</label>
        <div class="btns" style="margin-top:10px"><button class="btn sm" data-sprov="test">Test connection</button><button class="btn sm" data-sprov="push">Push now</button><button class="btn sm" data-sprov="pull">Pull from server</button></div>
        <p class="hint" id="provTestOut"></p>
      </div>
      <div class="sec"><div class="sec-h">Host it on a MikroTik (RB5009 etc.)</div>
        <div class="field"><label>Storage</label><input type="text" id="suDisk" value="usb1" placeholder="usb1"></div>
        <div class="field"><label>Container IP</label><input type="text" id="suIp" value="172.20.0.2"></div>
        <div class="field"><label>Bridge/gateway</label><input type="text" id="suGw" value="172.20.0.1"></div>
        <div class="field"><label>Router LAN IP</label><input type="text" id="suLan" placeholder="192.168.88.1 (optional, adds dst-nat)"></div>
        <div class="field"><label>Port</label><input type="number" id="suPort" value="8088"></div>
        <div class="btns"><button class="btn sm primary" data-sprov="setup">Generate RouterOS script</button><a class="btn sm" href="/provision_server.py" download>Download provision_server.py</a></div>
        <p class="hint">Uses the token above. Or run it on any machine: <code>python3 provision_server.py --port 8088 --data ./data --token &lt;token&gt;</code></p>
      </div>
    </div>
    <div data-spane="general">
      <div class="sec"><div class="sec-h">Canvas</div>
        <label class="check">${sb('snapToGrid', 'checkbox')}Snap to grid</label>
        <label class="check">${sb('showPortLabels', 'checkbox')}Show port names on cables</label>
      </div>
      <div class="sec"><div class="sec-h">Status</div>
        <label class="check">${sb('statusPolling', 'checkbox')}Ping devices to show online/offline</label>
        <div class="field"><label>Every (sec)</label>${sb('statusInterval', 'number', '30', 'min="5" data-type="int" style="width:90px"')}</div>
      </div>
      <div class="sec"><div class="sec-h">Files</div>
        <dl class="kv"><dt>Topology</dt><dd>${esc(env.dataDir)}/topology.json</dd><dt>Backups</dt><dd>${esc(env.dataDir)}/backups/</dd><dt>Settings</dt><dd>${esc(env.settingsFile)}</dd><dt>Version</dt><dd>${esc(env.version)}</dd></dl>
      </div>
    </div>`;
  const save = async () => {
    const r = await api('PUT', '/api/settings', { settings: draft });
    S.settings = r.settings; S.env = r.env;
    renderCanvas(); renderInspector(); restartStatusTimer(); pollSync();
  };
  modal({
    title: 'Settings', wide: true, body,
    buttons: [{ label: 'Cancel' }, { label: 'Save', primary: true, act: async () => { try { await save(); toast('Settings saved'); } catch (e) { toast(e.message, 'err'); return false; } } }],
    onOpen: root => {
      const show = s => {
        $$('[data-stab]', root).forEach(b => b.classList.toggle('on', b.dataset.stab === s));
        $$('[data-spane]', root).forEach(p => (p.hidden = p.dataset.spane !== s));
      };
      show(section);
      root.addEventListener('click', async e => {
        const t = e.target;
        if (t.dataset.stab) show(t.dataset.stab);
        if (t.dataset.sgen) {
          const r = await api('POST', '/api/token', {});
          setPath(draft, 'provision.token', r.token);
          $('[data-sbind="provision.token"]', root).value = r.token;
        }
        if (t.dataset.stest) {
          try { await save(); await api('POST', '/api/launch/test', { kind: t.dataset.stest }); toast('Launched — did a window open?'); }
          catch (err) { toast(err.message, 'err'); }
        }
        if (t.dataset.sprov) {
          const out = $('#provTestOut', root);
          try {
            if (t.dataset.sprov === 'setup') {
              await save();
              const r = await api('POST', '/api/provision/setup-script', {
                disk: $('#suDisk', root).value, ip: $('#suIp', root).value, gateway: $('#suGw', root).value,
                lanIp: $('#suLan', root).value, port: $('#suPort', root).value });
              codeDialog('RouterOS: run the provision server in a container', '<p class="hint">Paste step by step into the router terminal. Read the comments — enabling container mode needs a physical button press once.</p>', r.script, 'netcanvas-container-setup.rsc');
              return;
            }
            await save();
            out.textContent = 'Working…';
            if (t.dataset.sprov === 'test') {
              const r = await api('POST', '/api/provision/test', {});
              out.innerHTML = r.ok ? `<span style="color:var(--ok)">Connected — server revision r${r.revision}, ${r.devices} provisioned device(s).</span>` : `<span style="color:var(--danger)">${esc(r.error)}</span>`;
            } else if (t.dataset.sprov === 'push') {
              await syncPush(); out.textContent = '';
            } else {
              await syncPull(); out.textContent = '';
            }
          } catch (err) { out.innerHTML = `<span style="color:var(--danger)">${esc(err.message)}</span>`; }
        }
      });
      root.addEventListener('input', e => {
        const el = e.target.closest('[data-sbind]');
        if (!el) return;
        let v = el.type === 'checkbox' ? el.checked : el.value;
        if (el.dataset.type === 'int') v = parseInt(v, 10) || 0;
        setPath(draft, el.dataset.sbind, v);
      });
    },
  });
}

/* ============================================================ sync */
function renderSyncPill() {
  const s = S.sync || {};
  const pill = $('#syncPill');
  let cls = '', txt = 'Local only', title = 'No provision server configured — click to set one up';
  if (s.configured) {
    if (s.conflict) { cls = 'conflict'; txt = 'Sync conflict'; title = s.lastError || 'Both sides changed'; }
    else if (s.lastError) { cls = 'err'; txt = 'Server offline'; title = s.lastError; }
    else if (s.dirty) { cls = 'pending'; txt = s.autoSync ? 'Syncing…' : 'Not pushed'; title = 'Local changes not on the server yet'; }
    else { cls = 'ok'; txt = `Synced · r${s.revision}`; title = s.lastSync ? 'Last sync ' + ago(s.lastSync) : ''; }
  }
  pill.className = 'sync-pill ' + cls;
  pill.title = title;
  pill.querySelector('.txt').textContent = txt;
}
async function pollSync() {
  try {
    const s = await api('GET', '/api/sync/state');
    S.sync = s;
    renderSyncPill();
    if (s.topoVersion !== S.topoVersion && !S.saving && !S.saveTimer && !S.dirtyLocal && !S.drag) {
      const r = await api('GET', '/api/topology');
      if (!S.saving && !S.saveTimer && !S.dirtyLocal) {
        pushUndo();
        S.topo = normalizeTopo(r.topology);
        S.topoVersion = r.topoVersion;
        reindex(); pruneSel(); renderCanvas(); renderInspector(); syncNameInput();
        toast('Topology updated from the provision server');
      }
    }
  } catch { /* offline backend; ignore */ }
}
async function syncPush(force = false) {
  try {
    await flushSave();
    const r = await api('POST', '/api/provision/push', { force });
    toast(`Pushed to server — revision r${r.revision}`, 'ok');
    S.provStatusAt = 0;
  } catch (e) {
    if (e.status === 409) conflictDialog();
    else toast(e.message, 'err');
  }
  pollSync();
}
async function syncPull() {
  try {
    await flushSave();
    const r = await api('POST', '/api/provision/pull', {});
    pushUndo();
    S.topo = normalizeTopo(r.topology);
    S.topoVersion = r.topoVersion;
    reindex(); pruneSel(); renderCanvas(); renderInspector(); syncNameInput();
    toast(`Pulled revision r${r.revision} from the server (previous version backed up)`, 'ok');
  } catch (e) { toast(e.message, 'err'); }
  pollSync();
}
function conflictDialog() {
  const s = S.sync;
  modal({
    title: 'Sync conflict',
    body: `<p style="margin-top:0">The provision server has changes (r${esc(s.serverRevision ?? '?')}) that this laptop hasn't seen, and this laptop also has unsynced changes.</p>
      <p class="hint">Using the server version keeps a backup of yours in the backups folder. Overwriting replaces the server's topology and router configs with yours.</p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Overwrite server', danger: true, act: () => syncPush(true) }, { label: 'Use server version', primary: true, act: () => syncPull() }],
  });
}
function syncMenu(anchor) {
  if (!S.sync.configured) return settingsDialog('prov');
  if (S.sync.conflict) return conflictDialog();
  const r = anchor.getBoundingClientRect();
  showCtx(r.left, r.bottom + 4, [
    ['Push to server', () => syncPush()],
    ['Pull from server', () => syncPull()],
    '-',
    ['Provisioning settings…', () => settingsDialog('prov')],
  ]);
}

/* ---- ping status ---- */
let statusTimer = null;
function restartStatusTimer() {
  clearTimeout(statusTimer);
  if (!S.settings.statusPolling) { S.status = {}; renderCanvas(); return; }
  const tick = async () => {
    const ids = S.topo.devices.filter(d => d.ip).map(d => d.id);
    if (ids.length && !document.hidden) {
      try {
        const r = await api('POST', '/api/ping', { ids });
        S.status = r.status || {};
        if (!S.drag) renderCanvas();
        const one = S.sel.size === 1 && IDX.dev.get([...S.sel][0]);
        const el = $('#inspStatus');
        if (one && el) el.innerHTML = statusChip(one);
      } catch { /* ignore */ }
    }
    statusTimer = setTimeout(tick, Math.max(5, Number(S.settings.statusInterval) || 30) * 1000);
  };
  statusTimer = setTimeout(tick, 1500);
}

/* ============================================================ import / export */
function stamp() { return new Date().toISOString().slice(0, 10).replace(/-/g, ''); }
function safeName() { return (S.topo.name || 'network').replace(/[^\w.-]+/g, '_').slice(0, 60); }
function exportJson() {
  download(`${safeName()}-${stamp()}.netcanvas.json`, JSON.stringify(S.topo, null, 2), 'application/json');
  toast('Exported topology (includes provisioning keys — keep it private)');
}
async function exportSvg() {
  const bb = contentBBox();
  if (!bb) return toast('Nothing to export yet', 'err');
  const pad = 30;
  const css = await (await fetch('canvas.css')).text();
  const vars = 'svg{--text:#1c2330;--text-2:#586274;--canvas:#ffffff;--accent:#1f5fd1;--panel:#ffffff;--border-strong:#c5cbd4}';
  const m = worldMarkup(true);
  const x = bb.x - pad, y = bb.y - pad, w = bb.w + pad * 2, h = bb.h + pad * 2;
  const out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w)}" height="${Math.round(h)}">
<style>${vars}${css}</style><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>
<g>${m.zones}</g><g>${m.links}</g><g>${m.devices}</g></svg>`;
  download(`${safeName()}-${stamp()}.svg`, out, 'image/svg+xml');
}
$('#fileInput').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let topo;
  try { topo = JSON.parse(await f.text()); } catch { return toast('That file is not valid JSON', 'err'); }
  if (topo.format && topo.format !== 'netcanvas') return toast('Not a NetCanvas topology file', 'err');
  const n = (topo.devices || []).length;
  if (!(await confirmDialog('Import topology', `Replace the current map with <b>${esc(topo.name || f.name)}</b> (${n} device${n === 1 ? '' : 's'}, ${(topo.links || []).length} cables)? The current map is backed up first.`, 'Import'))) return;
  await importTopology(topo, 'import');
  fitView();
  toast(`Imported ${n} devices`);
});
async function importTopology(topo, reason) {
  await flushSave();
  try {
    const r = await api('POST', '/api/import', { topology: normalizeTopo(topo), reason });
    pushUndo();
    S.topo = normalizeTopo(r.topology);
    S.topoVersion = r.topoVersion;
    S.sel.clear();
    reindex(); renderCanvas(); renderInspector(); syncNameInput();
  } catch (e) { toast('Import failed: ' + e.message, 'err'); }
}
async function newTopology() {
  if (S.topo.devices.length && !(await confirmDialog('New topology', 'Start an empty map? The current one is backed up first (and you can undo).', 'Start new'))) return;
  await importTopology({ format: 'netcanvas', version: 1, name: 'My network', devices: [], links: [], zones: [] }, 'new');
  fitView();
}

/* ============================================================ context menu */
const ctx = $('#ctxMenu');
function showCtx(x, y, items) {
  ctx.innerHTML = items.map((it, i) => (it === '-' ? '<hr>' : `<button data-ci="${i}" class="${it[2] || ''}">${esc(it[0])}${it[3] ? `<small>${esc(it[3])}</small>` : ''}</button>`)).join('');
  ctx.hidden = false;
  const w = ctx.offsetWidth, h = ctx.offsetHeight;
  ctx.style.left = Math.min(x, innerWidth - w - 8) + 'px';
  ctx.style.top = Math.min(y, innerHeight - h - 8) + 'px';
  ctx.onclick = e => { const b = e.target.closest('[data-ci]'); if (!b) return; hideCtx(); items[Number(b.dataset.ci)][1](); };
}
function hideCtx() { ctx.hidden = true; }
document.addEventListener('pointerdown', e => { if (!ctx.hidden && !ctx.contains(e.target)) hideCtx(); });
svg.addEventListener('contextmenu', e => {
  e.preventDefault();
  const el = e.target.closest('.dev, .link, .zone');
  const pt = toWorld(e);
  if (!el) {
    const items = [['Paste', () => paste(), '', 'Ctrl+V'], ['Fit to screen', fitView, '', 'F']];
    if (!S.clipboard) items.shift();
    return showCtx(e.clientX, e.clientY, items);
  }
  const id = el.dataset.id;
  if (!S.sel.has(id)) setSel([id]);
  const k = kindOf(id);
  if (k === 'dev') {
    const d = IDX.dev.get(id);
    const items = [];
    if (d.access.winbox) items.push(['Open in WinBox', () => launch(d, 'winbox')]);
    if (d.access.ssh) items.push(['SSH terminal', () => launch(d, 'ssh')]);
    if (d.access.web) items.push(['Open web interface', () => launch(d, 'web')]);
    if (d.ip) items.push(['Copy address', () => copyText(d.ip)]);
    if (items.length) items.push('-');
    items.push(['Connect cable…', () => connectDialog(d.id, null)]);
    if (hasWifi(d)) items.push([WIRELESS_CLIENTS.has(d.type) ? 'Join Wi-Fi…' : 'Add wireless client…', () => connectDialog(d.id, null, null, { wireless: true })]);
    items.push(['Settings', () => { S.tab = 'settings'; renderInspector(); }]);
    items.push(['Duplicate', () => { copySel(); paste(); }, '', 'Ctrl+D']);
    items.push(['Save as custom gear…', () => gearBuilderDialog({ fromDevice: d })]);
    items.push('-', ['Delete', () => deleteIds([...S.sel]), 'danger', 'Del']);
    showCtx(e.clientX, e.clientY, items);
  } else {
    showCtx(e.clientX, e.clientY, [['Delete', () => deleteIds([...S.sel]), 'danger', 'Del']]);
  }
  void pt;
});

/* ============================================================ toolbar, keys, search */
function setTool(t) {
  S.tool = t;
  $$('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  stage.classList.toggle('tool-connect', t === 'connect');
  stage.classList.toggle('tool-zone', t === 'zone');
}
$$('.tool').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));

const nameInput = $('#topoName');
function syncNameInput() { if (document.activeElement !== nameInput) nameInput.value = S.topo.name || ''; }
nameInput.addEventListener('focus', () => (S.bindSnap = snapshot()));
nameInput.addEventListener('input', () => { S.topo.name = nameInput.value; scheduleSave(); });
nameInput.addEventListener('change', () => { if (S.bindSnap !== snapshot()) pushUndo(S.bindSnap); if (!S.sel.size) renderInspector(); });
nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') nameInput.blur(); });

const search = $('#search');
search.addEventListener('input', () => {
  const q = search.value.trim().toLowerCase();
  S.matches = q ? new Set(S.topo.devices.filter(d => [d.name, d.ip, d.model, vendorLabel(d.vendor), d.notes].some(v => (v || '').toLowerCase().includes(q))).map(d => d.id)) : null;
  renderCanvas();
});
search.addEventListener('keydown', e => {
  if (e.key === 'Enter' && S.matches?.size) {
    const d = IDX.dev.get([...S.matches][0]);
    setSel([d.id]); centerOn(d);
  }
  if (e.key === 'Escape') { search.value = ''; S.matches = null; renderCanvas(); search.blur(); }
});

document.addEventListener('keydown', e => {
  if (isModalOpen()) return;
  const inField = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
  if (inField) { if (e.key === 'Escape') e.target.blur(); return; }
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && k === 'y') { e.preventDefault(); redo(); }
  else if (mod && k === 'a') { e.preventDefault(); setSel([...S.topo.devices.map(d => d.id), ...S.topo.zones.map(z => z.id)]); }
  else if (mod && k === 'c') { if (copySel()) toast(`Copied ${S.clipboard.devs.length} device(s)`); }
  else if (mod && k === 'v') { e.preventDefault(); paste(); }
  else if (mod && k === 'd') { e.preventDefault(); if (copySel()) paste(); }
  else if (mod && k === 's') { e.preventDefault(); saveNow().then(() => toast('Saved')); }
  else if (mod && k === 'f') { e.preventDefault(); search.focus(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { if (S.sel.size) { e.preventDefault(); deleteIds([...S.sel]); } }
  else if (e.key === 'Escape') { hideCtx(); setTool('select'); if (S.sel.size) setSel([]); }
  else if (!mod && k === 'v') setTool('select');
  else if (!mod && k === 'c') setTool('connect');
  else if (!mod && k === 'z') setTool('zone');
  else if (!mod && k === 'f') fitView();
  else if (!mod && (k === '+' || k === '=')) zoomCenter(1.2);
  else if (!mod && k === '-') zoomCenter(1 / 1.2);
  else if (e.key.startsWith('Arrow') && S.sel.size) {
    e.preventDefault();
    const step = e.shiftKey ? 50 : 10;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    mutate(() => { for (const id of S.sel) { const o = IDX.dev.get(id) || IDX.zone.get(id); if (o) { o.x += dx; o.y += dy; } } }, false);
  }
});

window.addEventListener('beforeunload', () => {
  if (!S.saveTimer && !S.dirtyLocal) return;
  fetch('/api/topology', { method: 'PUT', keepalive: true, body: JSON.stringify({ topology: S.topo }),
    headers: { 'X-NetCanvas': '1', 'Content-Type': 'application/json' } });
});
window.addEventListener('resize', applyView);

/* ============================================================ boot */
async function boot() {
  let data;
  try { data = await api('GET', '/api/bootstrap'); }
  catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font:14px system-ui">Cannot reach the NetCanvas backend: ${esc(e.message)}. Start it with <code>./netcanvas</code>.</div>`;
    return;
  }
  S.library = data.library || S.library;
  S.topo = normalizeTopo(data.topology);
  S.settings = data.settings;
  S.env = data.env;
  S.sync = data.sync;
  S.topoVersion = data.sync.topoVersion;
  reindex();
  renderPalette();
  syncNameInput();
  setTool('select');
  updateUndoButtons();
  renderCanvas();
  renderInspector();
  renderSyncPill();
  requestAnimationFrame(fitView);
  restartStatusTimer();
  setInterval(pollSync, 5000);
}
window.addEventListener('DOMContentLoaded', boot);
