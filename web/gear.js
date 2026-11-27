/* NetCanvas gear builder and library manager.
   Custom gear and imported libraries are saved in <dataDir>/library.json via /api/library. */
'use strict';

async function saveLibrary() {
  try {
    const r = await api('PUT', '/api/library', { library: S.library });
    S.library = r.library;
  } catch (e) {
    toast('Saving the library failed: ' + e.message, 'err');
    throw e;
  }
  renderPalette();
  if (S.sel.size === 1) renderInspector();
}

function ensureUserLib() {
  if (!S.library.libraries.length) S.library.libraries.push({ id: 'my-gear', name: 'My gear', gear: [] });
  return S.library.libraries[0];
}

/* Turn whatever the user typed into a vendor key, e.g. "Cisco" -> cisco, "Juniper Networks" -> juniper-networks. */
function resolveVendor(text) {
  const t = String(text || '').trim();
  if (!t) return { vendor: '', vendorName: '' };
  for (const [k, v] of Object.entries(vendorChoices())) {
    if (k && (k.toLowerCase() === t.toLowerCase() || String(v).toLowerCase() === t.toLowerCase())) return { vendor: k, vendorName: VENDORS[k] ? '' : v };
  }
  return { vendor: slug(t), vendorName: t };
}

const PRESETS = {
  'Router · 5 port': [pg(1, 'wan', '', 'rj45', '1G'), pg(4, 'lan', 1, 'rj45', '1G')],
  'Switch · 8 port': [pg(8, 'port', 1, 'rj45', '1G')],
  'Switch · 24 + 4 SFP': [pg(24, 'port', 1, 'rj45', '1G'), pg(4, 'port', 25, 'sfp', '1G')],
  'PoE · 48 + 4 SFP+': [pg(48, 'port', 1, 'rj45', '1G', 'out+'), pg(4, 'port', 49, 'sfp+', '10G')],
  'Fiber · 16 SFP+': [pg(16, 'sfp+', 1, 'sfp+', '10G')],
  'Wi-Fi AP': [pg(1, 'eth0', '', 'rj45', '1G', 'in'), ...wifiRadios('Wi-Fi 6 (ax)', '2.4 GHz', '5 GHz')],
  'Phone / laptop': [pg(1, 'wlan0', '', 'wifi', '', '2.4/5 GHz', 'Wi-Fi 6 (ax)')],
};
const DEFAULT_PREFIX = { rj45: 'port', combo: 'port', sfp: 'sfp', 'sfp+': 'sfp+', sfp28: 'sfp28-', 'qsfp+': 'qsfp', qsfp28: 'qsfp28-', wifi: 'wifi' };

/* The port-group editor shared by "custom gear" and "edit this device's ports". */
function groupsEditorHtml() {
  return `
    <div class="sec"><div class="sec-h">Ports <span class="row" style="gap:4px">${Object.keys(PRESETS).map(k => `<button class="chip" data-preset="${esc(k)}" title="Start from this layout">${esc(k)}</button>`).join('')}</span></div>
      <table class="groups">
        <thead><tr><th>Count</th><th>Type</th><th>Speed / Wi-Fi</th><th>PoE / band</th><th>Name</th><th>From #</th><th></th></tr></thead>
        <tbody id="gbRows"></tbody>
      </table>
      <div class="btns" style="margin-top:8px"><button class="btn sm" data-gadd="rj45">+ Copper ports</button><button class="btn sm" data-gadd="sfp+">+ SFP / fiber</button><button class="btn sm" data-gadd="wifi">+ Wi-Fi radio</button></div>
      <div class="gb-preview" id="gbPreview"></div>
    </div>`;
}

function wireGroupsEditor(root, groups, onChange = () => {}) {
  const rows = $('#gbRows', root);
  const render = () => {
    rows.innerHTML = groups.map((gr, i) => {
      const wifi = gr.form === 'wifi';
      return `<tr data-i="${i}">
        <td><input type="number" min="1" max="512" data-k="n" value="${esc(gr.n)}" aria-label="Count"></td>
        <td><select data-k="form" aria-label="Port type">${Object.entries(FORMS).map(([k, f]) => opt(k, f.label, gr.form)).join('')}</select></td>
        <td>${wifi ? `<select data-k="std" aria-label="Wi-Fi standard">${WIFI_STDS.map(x => opt(x, x || '—', gr.std)).join('')}</select>`
                   : `<select data-k="speed" aria-label="Speed">${(SPEEDS.includes(gr.speed || '') ? SPEEDS : [...SPEEDS, gr.speed]).map(x => opt(x, x || '—', gr.speed)).join('')}</select>`}</td>
        <td>${wifi ? `<select data-k="band" aria-label="Band">${opt('', '—', gr.band)}${WIFI_BANDS.map(x => opt(x, x, gr.band)).join('')}</select>`
                   : `<select data-k="poe" aria-label="PoE">${Object.entries(POE).map(([k, v]) => opt(k, v, gr.poe)).join('')}</select>`}</td>
        <td><input type="text" data-k="prefix" value="${esc(gr.prefix)}" spellcheck="false" aria-label="Name prefix" placeholder="port"></td>
        <td><input type="text" data-k="start" value="${esc(gr.start)}" spellcheck="false" aria-label="First number" placeholder="${gr.n > 1 ? '1' : 'none'}"></td>
        <td class="gb-x"><button class="btn sm" data-gdel="${i}" title="Remove these ports" aria-label="Remove">✕</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="7" class="hint">No ports yet. Add some below or start from a preset.</td></tr>';
    preview();
  };
  const preview = () => {
    const ports = expandGroups(groups);
    const wanted = groups.reduce((a, gr) => a + (parseInt(gr.n, 10) || 0), 0);
    const names = ports.map(p => `<span class="pchip ${esc(p.kind)}" title="${esc(portMeta(p))}">${esc(p.name)}</span>`);
    $('#gbPreview', root).innerHTML = ports.length
      ? `<div class="gb-sum"><b>${ports.length} port${ports.length === 1 ? '' : 's'}</b> · ${esc(portSummary(ports))}</div>
         ${wanted > ports.length ? `<div class="gb-warn">${wanted - ports.length} port name${wanted - ports.length === 1 ? ' is' : 's are'} duplicated and skipped. Change the name or start number.</div>` : ''}
         <div class="pchips">${names.slice(0, 120).join('')}${names.length > 120 ? ` <span class="hint">+${names.length - 120} more</span>` : ''}</div>`
      : '';
    onChange(ports);
  };
  const nextStart = (prefix, except) => {
    let max = 0;
    for (const gr of groups) if (gr !== except && gr.prefix === prefix && gr.start !== '') max = Math.max(max, Number(gr.start) + Number(gr.n) - 1);
    return max + 1;
  };
  rows.addEventListener('input', e => {
    const tr = e.target.closest('tr[data-i]');
    const k = e.target.dataset.k;
    if (!tr || !k) return;
    const gr = groups[Number(tr.dataset.i)];
    gr[k] = k === 'n' ? Math.max(1, Math.min(512, parseInt(e.target.value, 10) || 1)) : e.target.value;
    if (k === 'form') {
      // a default name follows the type (port1… -> sfp+1…); a name the user typed is kept
      if (!gr.prefix || Object.values(DEFAULT_PREFIX).includes(gr.prefix)) {
        gr.prefix = DEFAULT_PREFIX[gr.form];
        if (gr.start !== '') gr.start = String(nextStart(gr.prefix, gr));
      }
      gr.speed = FORMS[gr.form].speed;
      if (gr.form === 'wifi') { gr.poe = ''; gr.band = gr.band || '5 GHz'; gr.std = gr.std || 'Wi-Fi 6 (ax)'; } else { gr.band = ''; gr.std = ''; }
      return render();
    }
    if (e.target.tagName === 'SELECT') return render();
    preview();
  });
  root.addEventListener('click', e => {
    const t = e.target.closest('[data-gadd],[data-gdel],[data-preset]');
    if (!t) return;
    if (t.dataset.gdel != null) groups.splice(Number(t.dataset.gdel), 1);
    if (t.dataset.preset) groups.splice(0, groups.length, ...clone(PRESETS[t.dataset.preset]));
    if (t.dataset.gadd) {
      const form = t.dataset.gadd, prefix = DEFAULT_PREFIX[form];
      const n = form === 'wifi' ? 1 : form === 'rj45' ? 8 : 2;
      groups.push(form === 'wifi' ? pg(1, prefix, String(nextStart(prefix)), 'wifi', '', '5 GHz', 'Wi-Fi 6 (ax)')
                                  : pg(n, prefix, String(nextStart(prefix)), form, FORMS[form].speed));
    }
    render();
  });
  render();
}

/* Create or edit a piece of custom gear.
   opts: { edit: {libId, gearId} } | { fromDevice: dev } | { copyOf: {lib, gear} } | {} */
function gearBuilderDialog(opts = {}) {
  const libs = S.library.libraries;
  let src = null, libId = opts.libId || libs[0]?.id || 'my-gear';
  if (opts.edit) {
    const lib = libs.find(l => l.id === opts.edit.libId);
    src = lib && lib.gear.find(x => x.id === opts.edit.gearId);
    if (!src) return toast('That gear no longer exists', 'err');
    libId = lib.id;
  }
  const dev = opts.fromDevice;
  const base = src ? clone(src)
    : dev ? { model: dev.model || dev.name, short: '', type: dev.type, vendor: dev.vendor, ports: clone(dev.ports), notes: '' }
    : opts.copyOf ? { ...clone(opts.copyOf.gear), vendor: gearVendor(opts.copyOf.lib, opts.copyOf.gear), model: opts.copyOf.gear.model + ' (custom)', ports: gearPorts(opts.copyOf.gear) }
    : { model: '', short: '', type: 'switch', vendor: '', groups: clone(PRESETS['Switch · 8 port']), notes: '' };
  const groups = base.groups && !dev && !opts.copyOf ? clone(base.groups) : compressPorts(base.ports || gearPorts(base));
  const vendorText = base.vendor ? (base.vendorName || vendorLabel(base.vendor)) : '';
  const body = `
    <div class="gb-head">
      <div class="field"><label>Vendor</label><input type="text" id="gbVendor" value="${esc(vendorText)}" list="gbVendors" placeholder="e.g. Ubiquiti, Juniper" spellcheck="false">
        <datalist id="gbVendors">${Object.entries(vendorChoices()).filter(([k]) => k).map(([, v]) => `<option value="${esc(v)}">`).join('')}</datalist></div>
      <div class="field"><label>Model</label><input type="text" id="gbModel" value="${esc(base.model)}" placeholder="e.g. EX2300-24P" spellcheck="false"></div>
      <div class="field"><label>Short label</label><input type="text" id="gbShort" value="${esc(base.short)}" placeholder="shown on the map, e.g. EX2300" spellcheck="false"></div>
      <div class="field"><label>Device type</label><select id="gbType">${Object.entries(TYPES).map(([k, t]) => opt(k, t.label, base.type)).join('')}</select></div>
      <div class="field"><label>Library</label><select id="gbLib">${(libs.length ? libs : [{ id: 'my-gear', name: 'My gear' }]).map(l => opt(l.id, l.name, libId)).join('')}${opt('__new', '+ New library…', '')}</select></div>
    </div>
    ${groupsEditorHtml()}
    <div class="sec"><div class="sec-h">Notes</div><textarea id="gbNotes" rows="2" placeholder="e.g. port 9 is WAN" style="font-family:inherit;min-height:52px">${esc(base.notes || '')}</textarea></div>
    ${dev ? `<label class="check"><input type="checkbox" id="gbLink" checked>Also update <b>${esc(dev.name)}</b> to use this gear (vendor, model, type and ports)</label>` : ''}`;
  let ports = [];
  const save = async (root, addToMap) => {
    const model = $('#gbModel', root).value.trim();
    if (!model) { toast('Give the gear a model name', 'err'); $('#gbModel', root).focus(); return false; }
    if (!ports.length) { toast('Add at least one port', 'err'); return false; }
    let lid = $('#gbLib', root).value;
    if (lid === '__new') {
      const name = prompt('Name of the new library', 'My gear');
      if (!name) return false;
      lid = uid('lib');
      S.library.libraries.push({ id: lid, name: name.trim().slice(0, 120), gear: [] });
    }
    if (!S.library.libraries.some(l => l.id === lid)) { ensureUserLib(); lid = S.library.libraries[0].id; }
    const { vendor, vendorName } = resolveVendor($('#gbVendor', root).value);
    const item = { id: src?.id || uid('g'), model, short: $('#gbShort', root).value.trim(), type: $('#gbType', root).value,
      vendor, vendorName, notes: $('#gbNotes', root).value, groups: clone(groups), ports: clone(ports) };
    const target = S.library.libraries.find(l => l.id === lid);
    if (src) {
      // editing: it may also have moved to another library
      for (const l of S.library.libraries) l.gear = l.gear.filter(x => x.id !== src.id);
    }
    const dup = target.gear.find(x => x.model === model && x.vendor === vendor);
    if (dup && !(await confirmDialog('Replace gear?', `<b>${esc(target.name)}</b> already has <b>${esc(model)}</b>. Replace it?`, 'Replace'))) return false;
    target.gear = target.gear.filter(x => !(x.model === model && x.vendor === vendor));
    target.gear.push(item);
    target.gear.sort((a, b) => a.model.localeCompare(b.model));
    S.palLib = lid; localStorage.setItem('nc.palLib', lid);
    try { await saveLibrary(); } catch { return false; }
    if (dev && $('#gbLink', root)?.checked) {
      mutate(() => { dev.vendor = vendor; dev.model = model; if (TYPES[item.type]) dev.type = item.type; setPorts(dev, gearPorts(item)); });
    }
    if (addToMap) {
      const c = viewCenterWorld();
      addDeviceAt(item.type, lid + '::' + item.id, c.x, c.y);
    }
    toast(`${src ? 'Updated' : 'Saved'} ${model} in ${target.name}`);
    opts.onSaved?.();
  };
  modal({
    title: src ? `Edit gear — ${src.model}` : dev ? `Save ${dev.name} as custom gear` : 'Custom gear', wide: true, body,
    buttons: [{ label: 'Cancel' },
      ...(!src && !dev ? [{ label: 'Save & add to map', act: root => save(root, true) }] : []),
      { label: src ? 'Save changes' : 'Save gear', primary: true, act: root => save(root, false) }],
    onOpen: root => {
      wireGroupsEditor(root, groups, p => (ports = p));
      setTimeout(() => (base.model ? $('#gbShort', root) : $('#gbVendor', root)).focus(), 0);
    },
  });
}

/* Edit an existing device's ports with the group editor. */
function devicePortsDialog(dev) {
  const groups = compressPorts(dev.ports);
  let ports = [];
  const cabled = new Set(linksOf(dev.id).flatMap(l => [l.a, l.b]).filter(e => e.device === dev.id && e.port).map(e => e.port));
  modal({
    title: `Ports — ${dev.name}`, wide: true,
    body: `${groupsEditorHtml()}<p class="hint" id="gbLost"></p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Apply', primary: true, act: () => {
      if (!ports.length && dev.ports.length && !confirm('Remove all ports from this device?')) return false;
      mutate(() => setPorts(dev, ports));
      toast(`${dev.name}: ${ports.length} ports`);
    } }],
    onOpen: root => wireGroupsEditor(root, groups, p => {
      ports = p;
      const names = new Set(p.map(x => x.name));
      const lost = [...cabled].filter(n => !names.has(n));
      const el = $('#gbLost', root);
      if (el) el.innerHTML = lost.length ? `<span style="color:var(--warn)">Cables on ${lost.map(esc).join(', ')} will lose their port (the cables stay).</span>` : 'Ports with the same name keep their cables.';
    }),
  });
}

/* ---------- library manager ---------- */
function exportLibrary(lib) {
  const out = {
    format: 'netcanvas-library', version: 1, name: lib.name, vendor: lib.vendor || '',
    gear: lib.gear.map(gr => {
      const ports = gearPorts(gr);
      return { model: gr.model, short: gr.short || '', type: gr.type, vendor: gearVendor(lib, gr), vendorName: gr.vendorName || vendorLabel(gearVendor(lib, gr)),
        notes: gr.notes || '', groups: gr.groups ? clone(gr.groups) : compressPorts(ports), ports };
    }),
  };
  download(`${slug(lib.name)}.netcanvas-library.json`, JSON.stringify(out, null, 2), 'application/json');
}

function parseLibraryFile(data, fileName) {
  let libs = [];
  if (Array.isArray(data)) libs = [{ name: fileName.replace(/\..*$/, ''), gear: data }];
  else if (data && Array.isArray(data.libraries)) libs = data.libraries;
  else if (data && Array.isArray(data.gear)) libs = [data];
  else throw new Error('No gear found. Expected {"name": …, "gear": [ … ]}');
  return libs.map(L => {
    const vendorDefault = L.vendor || '';
    const gear = [];
    for (const raw of L.gear || []) {
      if (!raw || typeof raw !== 'object' || !raw.model) continue;
      const ports = Array.isArray(raw.ports) && raw.ports.length
        ? enrichPorts(raw.ports.filter(p => p && p.name).map(p => typeof p === 'string' ? { name: p } : { ...p, name: String(p.name) }))
        : Array.isArray(raw.groups) ? expandGroups(raw.groups)
        : typeof raw.ports === 'string' ? enrichPorts(expandPorts(raw.ports)) : [];
      const v = raw.vendor ? resolveVendor(raw.vendorName || raw.vendor) : resolveVendor(L.vendorName || vendorDefault);
      gear.push({ id: uid('g'), model: String(raw.model).slice(0, 120), short: String(raw.short || '').slice(0, 40),
        type: TYPES[raw.type] ? raw.type : 'generic', vendor: raw.vendor && VENDORS[raw.vendor] ? raw.vendor : v.vendor,
        vendorName: raw.vendor && VENDORS[raw.vendor] ? '' : v.vendorName, notes: String(raw.notes || ''),
        groups: Array.isArray(raw.groups) ? raw.groups : compressPorts(ports), ports });
    }
    return { id: uid('lib'), name: String(L.name || 'Imported').slice(0, 120), gear };
  }).filter(L => L.gear.length);
}

function libraryDialog() {
  let cur = S.palLib || 'mikrotik';
  let m;
  const draw = () => {
    const root = m.el;
    const libs = allLibraries();
    if (!libs.some(l => l.id === cur)) cur = libs[0].id;
    const hidden = hiddenLibs();
    const lib = libs.find(l => l.id === cur);
    const own = !lib.builtin;
    $('.modal-b', root).innerHTML = `
      <div class="lib-wrap">
        <div class="lib-list">
          ${libs.map(l => `<div class="lib-row${l.id === cur ? ' on' : ''}" data-lib="${esc(l.id)}">
            <input type="checkbox" data-libshow="${esc(l.id)}" ${hidden.has(l.id) ? '' : 'checked'} title="Show in the palette" aria-label="Show ${esc(l.name)} in the palette">
            <span class="grow">${esc(l.name)}<small>${l.gear.length} model${l.gear.length === 1 ? '' : 's'}${l.builtin ? ' · built-in' : ''}</small></span></div>`).join('')}
          <div class="btns" style="margin-top:10px"><button class="btn sm" data-lact="import">Import…</button><button class="btn sm" data-lact="newlib">New library</button></div>
          <p class="hint">Import a <code>.netcanvas-library.json</code> file someone shared, or export one to share yours.</p>
        </div>
        <div class="lib-main">
          <div class="row" style="margin-bottom:10px">
            ${own ? `<input type="text" id="libName" value="${esc(lib.name)}" aria-label="Library name" style="font-weight:600">` : `<h3 class="grow" style="margin:0;font-size:14px">${esc(lib.name)}</h3>`}
            <button class="btn sm" data-lact="export">Export</button>
            ${own ? `<button class="btn sm" data-lact="newgear">+ Gear</button><button class="btn sm danger" data-lact="dellib">Delete</button>` : ''}
          </div>
          ${lib.builtin ? '<p class="hint" style="margin-top:0">Built-in models can\'t be changed. Use <b>Customize</b> to save your own copy (for example with an extra module or a different port layout).</p>' : ''}
          <div class="lib-gear">${lib.gear.map(gr => `
            <div class="lib-item">
              <svg viewBox="-32 -25 64 50" aria-hidden="true">${iconSvg(TYPES[gr.type] ? gr.type : 'generic')}</svg>
              <div class="grow"><b>${esc(gr.model)}</b><small>${esc([TYPES[gr.type]?.label, vendorLabel(gearVendor(lib, gr))].filter(Boolean).join(' · '))} — ${esc(portSummary(gearPorts(gr)))}</small></div>
              <button class="btn sm" data-gact="add" data-gid="${esc(gr.id)}" title="Add to the map">Add</button>
              ${own ? `<button class="btn sm" data-gact="edit" data-gid="${esc(gr.id)}">Edit</button><button class="btn sm" data-gact="dup" data-gid="${esc(gr.id)}" title="Duplicate">⧉</button><button class="btn sm" data-gact="del" data-gid="${esc(gr.id)}" title="Delete" aria-label="Delete">✕</button>`
                    : `<button class="btn sm" data-gact="copy" data-gid="${esc(gr.id)}">Customize</button>`}
            </div>`).join('') || '<p class="hint">No gear yet. Click <b>+ Gear</b> to build one.</p>'}</div>
        </div>
      </div>`;
  };
  m = modal({ title: 'Gear libraries', wide: true, body: '', buttons: [{ label: 'Close', primary: true }] });
  draw();
  const root = m.el;
  root.addEventListener('change', async e => {
    const id = e.target.dataset.libshow;
    if (id) {
      const h = hiddenLibs();
      e.target.checked ? h.delete(id) : h.add(id);
      S.library.hidden = [...h];
      await saveLibrary().catch(() => {});
      draw();
    }
    if (e.target.id === 'libName') {
      const lib = S.library.libraries.find(l => l.id === cur);
      if (lib && e.target.value.trim()) { lib.name = e.target.value.trim(); await saveLibrary().catch(() => {}); draw(); }
    }
  });
  root.addEventListener('click', async e => {
    const row = e.target.closest('[data-lib]');
    if (row && !e.target.dataset.libshow) { cur = row.dataset.lib; return draw(); }
    const la = e.target.closest('[data-lact]')?.dataset.lact;
    const ga = e.target.closest('[data-gact]');
    const lib = allLibraries().find(l => l.id === cur);
    if (la === 'export') return exportLibrary(lib);
    if (la === 'newlib') {
      const name = prompt('Name of the new library', 'My gear');
      if (!name) return;
      const L = { id: uid('lib'), name: name.trim().slice(0, 120), gear: [] };
      S.library.libraries.push(L);
      cur = L.id;
      await saveLibrary().catch(() => {});
      return draw();
    }
    if (la === 'newgear') return gearBuilderDialog({ onSaved: draw, libId: cur });
    if (la === 'dellib') {
      if (!(await confirmDialog('Delete library', `Delete <b>${esc(lib.name)}</b> and its ${lib.gear.length} model(s)? Devices already on the map keep their ports.`, 'Delete', true))) return;
      S.library.libraries = S.library.libraries.filter(l => l.id !== cur);
      await saveLibrary().catch(() => {});
      return draw();
    }
    if (la === 'import') {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,application/json';
      inp.onchange = async () => {
        const f = inp.files[0];
        if (!f) return;
        try {
          const libs = parseLibraryFile(JSON.parse(await f.text()), f.name);
          if (!libs.length) return toast('That file has no usable gear', 'err');
          const names = new Set(allLibraries().map(l => l.name));
          for (const L of libs) { let n = L.name, i = 2; while (names.has(n)) n = `${L.name} (${i++})`; L.name = n; names.add(n); }
          S.library.libraries.push(...libs);
          await saveLibrary();
          cur = libs[0].id;
          toast(`Imported ${libs.reduce((a, L) => a + L.gear.length, 0)} model(s) into ${libs.map(L => L.name).join(', ')}`);
          draw();
        } catch (err) { toast('Import failed: ' + err.message, 'err'); }
      };
      inp.click();
      return;
    }
    if (ga) {
      const gr = lib.gear.find(x => x.id === ga.dataset.gid);
      if (!gr) return;
      const act = ga.dataset.gact;
      if (act === 'add') { const c = viewCenterWorld(); addDeviceAt(gr.type, gearKey(lib, gr), c.x, c.y); m.close(); return; }
      if (act === 'edit') return gearBuilderDialog({ edit: { libId: lib.id, gearId: gr.id }, onSaved: draw });
      if (act === 'copy') return gearBuilderDialog({ copyOf: { lib, gear: gr }, onSaved: draw });
      if (act === 'dup') {
        const c = { ...clone(gr), id: uid('g'), model: gr.model + ' copy' };
        lib.gear.push(c);
        await saveLibrary().catch(() => {});
        return draw();
      }
      if (act === 'del') {
        if (!(await confirmDialog('Delete gear', `Delete <b>${esc(gr.model)}</b> from ${esc(lib.name)}? Devices already on the map keep their ports.`, 'Delete', true))) return;
        lib.gear = lib.gear.filter(x => x.id !== gr.id);
        await saveLibrary().catch(() => {});
        return draw();
      }
    }
  });
}
