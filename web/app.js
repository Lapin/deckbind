// deckbind: browser UI. Talks to the local server, which talks to the Deck.

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v === false || v == null) continue;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
};

const state = {
  status: null, apps: [], running: [], tables: null,
  appid: null, controller: null, config: null,
  setKey: null, layerKey: null, activeSource: null,
  openSettings: new Set(), busy: false,
};

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false; t.classList.toggle('err', isErr);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, isErr ? 6000 : 2200);
}

/* ---------- boot ---------- */
async function boot() {
  await bootInner();
}
async function bootInner() {
  try {
    state.status = await api('/api/status');
  } catch (e) {
    state.status = { ok: false, error: e.message };
  }
  renderStatus();
  if (!state.status.ok) { setTimeout(boot, 4000); return; }
  try {
    const [apps, tables] = await Promise.all([api('/api/apps'), api('/api/tables')]);
    state.apps = apps.apps; state.running = apps.running; state.tables = tables;
  } catch (e) { toast(e.message, true); return; }
  renderControllers();
  renderGameList();
  const params = new URLSearchParams(location.search);
  const want = Number(params.get('appid')) || state.running[0];
  if (want && state.apps.some((a) => a.appid === want)) selectGame(want);
}

function renderStatus() {
  const s = $('status');
  s.className = 'status ' + (state.status.ok ? 'ok' : 'err');
  const running = state.status.running?.[0];
  s.querySelector('.status-text').textContent = state.status.ok
    ? `Deck connected${running ? ` · ${running.name} is running` : ''}`
    : state.status.error || 'Deck not reachable';
}

function renderControllers() {
  const sel = $('controller-select');
  sel.innerHTML = '';
  for (const c of state.status.controllers) sel.append(el('option', { value: c.index, text: c.name }));
  if (!state.status.controllers.length) sel.append(el('option', { value: '', text: 'No controller' }));
  state.controller = state.status.controllers[0]?.index ?? null;
  sel.onchange = () => { state.controller = Number(sel.value); if (state.appid) loadConfig(); };
}

/* ---------- game picker ---------- */
function renderGameList(filter = '') {
  const list = $('game-list');
  list.innerHTML = '';
  const f = filter.trim().toLowerCase();
  for (const a of state.apps) {
    if (f && !a.name.toLowerCase().includes(f)) continue;
    const running = state.running.includes(a.appid);
    list.append(el('li', { role: 'option', class: running ? 'running' : '', 'aria-selected': a.appid === state.appid, onclick: () => { closeGamePop(); selectGame(a.appid); } },
      a.icon ? el('img', { src: a.icon, alt: '' }) : el('span', { class: 'game-icon' }),
      el('span', { text: a.name }),
      el('span', { class: 'sub', text: running ? 'Running now' : (a.shortcut ? 'Non-Steam' : '') })));
  }
  if (!list.children.length) list.append(el('li', { text: 'No installed game matches.' }));
}
function openGamePop() { $('game-pop').hidden = false; $('game-btn').setAttribute('aria-expanded', 'true'); $('game-search').value = ''; renderGameList(); $('game-search').focus(); }
function closeGamePop() { $('game-pop').hidden = true; $('game-btn').setAttribute('aria-expanded', 'false'); }
$('game-btn').onclick = () => ($('game-pop').hidden ? openGamePop() : closeGamePop());
$('game-search').oninput = (e) => renderGameList(e.target.value);
document.addEventListener('click', (e) => {
  if (!e.target.isConnected) return; // the click re-rendered its own target (tab, list item); not an outside click
  if (!$('game-picker').contains(e.target)) closeGamePop();
  if (!$('bind-pop').contains(e.target) && !e.target.closest('.chip')) closeBindPop();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeGamePop(); closeBindPop(); $('layout-modal').hidden = true; } });

async function selectGame(appid) {
  state.appid = appid;
  const a = state.apps.find((x) => x.appid === appid);
  $('game-label').textContent = a ? a.name : appid;
  const icon = $('game-icon');
  if (a?.icon) { icon.src = a.icon; icon.hidden = false; } else icon.hidden = true;
  history.replaceState(null, '', `?appid=${appid}`);
  await loadConfig();
}

/* ---------- config ---------- */
async function loadConfig() {
  if (state.appid == null || state.controller == null) return;
  setBusy(true);
  try {
    state.config = await api(`/api/config?appid=${state.appid}&controller=${state.controller}`);
    if (!state.config.layout.sets.some((s) => s.key === state.setKey)) { state.setKey = state.config.layout.sets[0]?.key ?? null; state.layerKey = null; }
    render();
  } catch (e) {
    toast(e.message, true);
  } finally { setBusy(false); }
}

function setBusy(b) { state.busy = b; $('board').classList.toggle('busy', b); }

async function mutate(method, msg) {
  setBusy(true);
  try {
    state.config = await api('/api/mutate', { appid: state.appid, controller: state.controller, method, msg });
    render();
    toast('Applied on the Deck');
  } catch (e) {
    toast(e.message, true);
  } finally { setBusy(false); }
}

function currentGroups() {
  const set = state.config.layout.sets.find((s) => s.key === state.setKey);
  if (!set) return [];
  if (state.layerKey) { const layer = set.layers.find((l) => l.key === state.layerKey); return layer ? layer.groups : []; }
  return set.groups;
}

function ctxFor(group, extra = {}) {
  return {
    action_set_key: state.setKey,
    action_set_layer_key: state.layerKey || undefined,
    source_binding_key: group.source,
    source_mode: group.mode,
    modeid: group.modeid,
    mode_shift: !!group.mode_shift,
    ...extra,
  };
}

/* ---------- render ---------- */
function render() {
  const cfg = state.config;
  $('empty').hidden = true; $('board').hidden = false; $('layout-bar').hidden = false;
  $('layout-title').textContent = cfg.active?.title || cfg.layout.name;
  $('layout-kind').textContent = describeLayout(cfg.active?.url || cfg.layout.url, cfg.active?.official);

  const setSel = $('set-select');
  setSel.innerHTML = '';
  for (const s of cfg.layout.sets) {
    setSel.append(el('option', { value: JSON.stringify([s.key, null]), text: s.name }));
    for (const l of s.layers) setSel.append(el('option', { value: JSON.stringify([s.key, l.key]), text: `${s.name} › ${l.name}` }));
  }
  setSel.value = JSON.stringify([state.setKey, state.layerKey]);
  setSel.onchange = () => { [state.setKey, state.layerKey] = JSON.parse(setSel.value); render(); };

  const board = $('board');
  board.innerHTML = '';
  board.append(renderDeck());
  const groups = currentGroups();
  const bySource = Object.fromEntries(groups.map((g) => [g.source, g]));
  for (const src of [1, 2, 3, 4, 12, 13, 6, 7, 5, 10]) {
    const g = bySource[src];
    if (g) board.append(renderGroup(g));
  }
  litDeck(state.activeSource);
}

function describeLayout(url = '', official) {
  if (url.startsWith('template://')) return official ? 'Recommended template' : 'Template';
  if (url.startsWith('autosave://') || url.startsWith('usercloud://')) return 'Your personal layout for this game';
  if (url.startsWith('workshop://')) return 'Community layout';
  return '';
}

const SOURCE_TITLES = { 5: 'Buttons and grips', 4: 'Face buttons', 13: 'D-pad', 3: 'Left stick', 12: 'Right stick', 1: 'Left trackpad', 2: 'Right trackpad', 6: 'Left trigger', 7: 'Right trigger', 10: 'Gyro' };

function renderGroup(g) {
  const card = el('section', { class: 'group' + (state.activeSource === g.source ? ' active' : ''), style: `grid-area: s${g.source}`, 'data-source': g.source,
    onmouseenter: () => litDeck(g.source), onmouseleave: () => litDeck(state.activeSource), onclick: () => { state.activeSource = g.source; document.querySelectorAll('.group.active').forEach((c) => c.classList.remove('active')); card.classList.add('active'); } });

  const modeSel = el('select', { 'aria-label': `${SOURCE_TITLES[g.source] || g.sourceLabel} behaviour` });
  const opts = [...g.modeOptions];
  if (g.mode != null && !opts.some((o) => o.mode === g.mode)) opts.unshift({ mode: g.mode, label: g.modeLabel });
  if (g.mode == null) opts.unshift({ mode: -1, label: 'Off' });
  if (g.source === 10 && g.mode != null) opts.push({ mode: 0, label: 'Off' });
  for (const o of opts) modeSel.append(el('option', { value: o.mode, text: o.label }));
  modeSel.value = g.mode == null ? -1 : g.mode;
  modeSel.onchange = () => {
    const m = Number(modeSel.value);
    if (m < 0) return;
    mutate('SetControllerSourceMode', ctxFor(g, { change_mode: true, new_mode: m }));
  };

  const settingsOpen = state.openSettings.has(g.source);
  const head = el('div', { class: 'group-head' },
    el('span', { class: 'group-title', text: SOURCE_TITLES[g.source] || g.sourceLabel }),
    el('label', { class: 'picker native' }, modeSel),
    g.settings.length ? el('button', { class: 'icon-btn', 'aria-expanded': settingsOpen, text: 'Settings', onclick: (e) => { e.stopPropagation(); settingsOpen ? state.openSettings.delete(g.source) : state.openSettings.add(g.source); render(); } }) : null);
  card.append(head);

  const inputs = el('div', { class: 'inputs' });
  if (!g.inputs.length) inputs.append(el('div', { class: 'input-row' }, el('span', { class: 'input-name', text: g.mode == null ? 'Turn on to bind' : 'No bindable inputs in this mode' })));
  for (const inp of g.inputs) inputs.append(renderInput(g, inp));
  card.append(inputs);

  if (settingsOpen) card.append(renderSettings(g.settings, (key, value) => mutate('SetControllerSourceMode', ctxFor(g, { new_setting: { key, int_value: value } }))));
  return card;
}

const INPUT_NAMES = { LeftGrip: 'L5', LeftGrip_Upper: 'L4', RightGrip: 'R5', RightGrip_Upper: 'R4', LeftBumper: 'L1', RightBumper: 'R1', Start: 'Start', Select: 'Select', ActionSetAlwaysOn: 'Always on', Dpad_N: 'Up', Dpad_S: 'Down', Dpad_E: 'Right', Dpad_W: 'Left', Dpad_NE: 'Up-right', Dpad_NW: 'Up-left', Dpad_SE: 'Down-right', Dpad_SW: 'Down-left', Touch: 'Touch', Click: 'Click', Edge: 'Outer edge', DoubleTap: 'Double tap', TriggerAnalog: 'Analog' };
const TRIGGER_NAMES = { Click: 'Full pull', Edge: 'Soft pull' };
function inputTitle(inp, g) {
  if (g && (g.source === 6 || g.source === 7) && TRIGGER_NAMES[inp.id]) return TRIGGER_NAMES[inp.id];
  if (INPUT_NAMES[inp.id]) return INPUT_NAMES[inp.id];
  return inp.label.replace(/^Button_/, '').replace(/_/g, ' ');
}

function renderInput(g, inp) {
  const row = el('div', { class: 'input-row', 'data-input': `${g.source}:${inp.id}` }, el('span', { class: 'input-name', text: inputTitle(inp, g) }));
  const acts = el('div', { class: 'acts' });
  if (!inp.activators.length) {
    acts.append(el('div', { class: 'act' }, addChip('Bind', () => openBindPop(g, inp, 0, 0, null))));
  }
  inp.activators.forEach((a) => {
    const line = el('div', { class: 'act' });
    if (inp.activators.length > 1 || a.activation !== 1) line.append(activationSelect(g, inp, a));
    a.bindings.forEach((b) => line.append(bindingChip(g, inp, a, b)));
    line.append(addChip('+', () => openBindPop(g, inp, a.index, a.bindings.length, null), 'Add another command to this press'));
    if (inp.activators.length === 1 && a.activation === 1) line.append(activationSelect(g, inp, a));
    acts.append(line);
    if (state.openSettings.has(`${g.source}:${inp.key}:${a.index}`)) {
      acts.append(renderSettings(a.settings, (key, value) => mutate('SetControllerInputActivator', ctxFor(g, { input_key: inp.key, activator_index: a.index, new_setting: { key, int_value: value } })), true));
    }
  });
  row.append(acts);
  return row;
}

function activationSelect(g, inp, a) {
  const sel = el('select', { class: 'act-type' + (a.activation !== 1 ? ' nondefault' : ''), 'aria-label': 'Press type', title: 'Press type. Use the options entry to fine-tune it.' });
  for (const t of state.tables.activations) sel.append(el('option', { value: t.value, text: t.label }));
  sel.append(el('option', { value: 'options', text: state.openSettings.has(`${g.source}:${inp.key}:${a.index}`) ? 'Hide options…' : 'Options…' }));
  if (inp.activators.length < 4) sel.append(el('option', { value: 'add', text: 'Add another press type…' }));
  sel.append(el('option', { value: 'remove', text: 'Remove this press' }));
  sel.value = String(a.activation);
  sel.onclick = (e) => e.stopPropagation();
  sel.onchange = () => {
    const v = sel.value;
    if (v === 'options') { const k = `${g.source}:${inp.key}:${a.index}`; state.openSettings.has(k) ? state.openSettings.delete(k) : state.openSettings.add(k); render(); return; }
    if (v === 'remove') { mutate('SetControllerInputActivator', ctxFor(g, { input_key: inp.key, activator_index: a.index })); return; }
    if (v === 'add') { sel.value = String(a.activation); openBindPop(g, inp, inp.activators.length, 0, null, true, sel); return; }
    mutate('SetControllerInputActivator', ctxFor(g, { input_key: inp.key, activator_index: a.index, new_activation: Number(v) }));
  };
  return sel;
}

const KIND_MARK = { gamepad: 'PAD', keyboard: 'KEY', mouse: 'MSE', action: 'ACT', game: 'GAME', modeshift: 'MODE', none: '', other: '' };
function bindingChip(g, inp, a, b) {
  return el('button', { class: 'chip' + (b.kind !== 'none' ? ' bound' : ''), onclick: (e) => { e.stopPropagation(); openBindPop(g, inp, a.index, b.index, b, false, e.currentTarget); } },
    KIND_MARK[b.kind] ? el('span', { class: 'k', text: KIND_MARK[b.kind] }) : null,
    el('span', { text: b.label }));
}
function addChip(label, onclick, title) {
  return el('button', { class: 'chip add' + (label === '+' ? ' mini' : ''), title, onclick: (e) => { e.stopPropagation(); onclick(e); } }, label);
}

function renderSettings(settings, onChange, compact = false) {
  const wrap = el('div', { class: 'settings' + (compact ? ' act-settings' : '') });
  let section = null;
  for (const s of settings) {
    if (s.section && s.section !== section) { section = s.section; wrap.append(el('div', { class: 'settings-section', text: section.replace(/([a-z])([A-Z])/g, '$1 $2') })); }
    const ctl = el('div', { class: 'setting-ctl' });
    if (s.toggle) {
      const sw = el('button', { class: 'switch', role: 'switch', 'aria-checked': String(!!s.value), 'aria-label': s.label, onclick: () => onChange(s.key, s.value ? 0 : 1) });
      ctl.append(sw);
    } else if (s.choices) {
      const sel = el('select', { 'aria-label': s.label });
      for (const c of s.choices) sel.append(el('option', { value: c.value, text: c.label }));
      sel.value = String(s.value);
      sel.onchange = () => onChange(s.key, Number(sel.value));
      ctl.append(sel);
    } else {
      const val = el('span', { class: 'val', text: `${s.value}${s.suffix}` });
      const range = el('input', { type: 'range', min: s.min, max: Math.max(s.max, s.min + 1), value: s.value, 'aria-label': s.label });
      range.oninput = () => { val.textContent = `${range.value}${s.suffix}`; };
      range.onchange = () => onChange(s.key, Number(range.value));
      ctl.append(range, val);
    }
    wrap.append(el('div', { class: 'setting', onclick: (e) => e.stopPropagation() },
      el('div', {}, el('span', { class: 'setting-label', text: s.label }), s.description ? el('span', { class: 'setting-desc', text: s.description }) : null), ctl));
  }
  return wrap;
}

/* ---------- binding picker ---------- */
const bindCtx = { g: null, inp: null, activator: 0, binding: 0, existing: null, newActivator: false, tab: 'gamepad', activation: 5 };
function openBindPop(g, inp, activatorIndex, bindingIndex, existing, newActivator = false, anchor = null) {
  Object.assign(bindCtx, { g, inp, activator: activatorIndex, binding: bindingIndex, existing, newActivator });
  if (existing && existing.kind !== 'none' && existing.kind !== 'other') bindCtx.tab = existing.kind === 'action' ? 'actions' : existing.kind;
  const pop = $('bind-pop');
  pop.hidden = false;
  const a = anchor || (window.event && window.event.currentTarget) || document.activeElement;
  const r = a && a.getBoundingClientRect ? a.getBoundingClientRect() : { left: 100, bottom: 100 };
  const left = Math.min(r.left + window.scrollX, document.documentElement.clientWidth + window.scrollX - 336);
  pop.style.left = `${Math.max(8, left)}px`;
  pop.style.top = `${r.bottom + window.scrollY + 6}px`;
  $('bind-search').value = '';
  renderBindPop();
  $('bind-search').focus();
}
function closeBindPop() { $('bind-pop').hidden = true; }

const TABS = [['gamepad', 'Gamepad'], ['keyboard', 'Keyboard'], ['mouse', 'Mouse'], ['actions', 'Actions']];
function renderBindPop() {
  const tabs = $('bind-tabs');
  tabs.innerHTML = '';
  for (const [id, label] of TABS) tabs.append(el('button', { role: 'tab', 'aria-selected': bindCtx.tab === id, text: label, onclick: () => { bindCtx.tab = id; renderBindPop(); } }));
  const list = $('bind-list');
  list.innerHTML = '';
  const f = $('bind-search').value.trim().toLowerCase();
  const t = state.tables;
  const items = bindCtx.tab === 'gamepad' ? t.gamepad.map((x) => ({ label: x.label, binding: { type: 3, gamepad_button: { button: x.key } } }))
    : bindCtx.tab === 'keyboard' ? t.keyboard.map((x) => ({ label: x.label, binding: { type: 1, keyboard_key: { key: x.key } } }))
    : bindCtx.tab === 'mouse' ? t.mouse.map((x) => ({ label: x.label, binding: x.wheel ? { type: 4, mouse_wheel: { button: x.key } } : { type: 2, mouse_button: { button: x.key } } }))
    : t.actions.filter((x) => !x.set && !x.mouse).map((x) => ({ label: x.label, binding: { type: 7, controller_action: { action: x.key } } }));
  for (const it of items) {
    if (f && !it.label.toLowerCase().includes(f)) continue;
    list.append(el('li', { role: 'option', text: it.label, onclick: () => chooseBinding(it.binding) }));
  }
  const foot = $('bind-foot');
  foot.innerHTML = '';
  if (bindCtx.newActivator) {
    const sel = el('select', { 'aria-label': 'Press type for the new command' });
    for (const t of state.tables.activations) sel.append(el('option', { value: t.value, text: t.label }));
    sel.value = String(bindCtx.activation);
    sel.onchange = () => { bindCtx.activation = Number(sel.value); };
    foot.append(el('span', { class: 'sub', text: 'New press type:' }), sel);
  }
  if (bindCtx.existing && bindCtx.existing.kind !== 'none') {
    foot.append(el('span', { class: 'sub', text: `Now: ${bindCtx.existing.label}` }));
    foot.append(el('button', { class: 'btn ghost danger', text: 'Remove', onclick: removeBinding }));
  }
}
$('bind-search').oninput = renderBindPop;

async function chooseBinding(binding) {
  const { g, inp, activator, binding: bi, newActivator } = bindCtx;
  closeBindPop();
  if (newActivator) {
    await mutate('AddPress', ctxFor(g, { input_key: inp.key, new_binding: binding, new_activation: bindCtx.activation || 5 }));
    return;
  }
  await mutate('SetControllerInputBinding', ctxFor(g, { input_key: inp.key, activator_index: activator, binding_index: bi, new_binding: binding }));
}

async function removeBinding() {
  const { g, inp, activator, binding: bi } = bindCtx;
  closeBindPop();
  // Same message with no new_binding removes the command (what Steam's "Delete extra command" sends).
  await mutate('SetControllerInputBinding', ctxFor(g, { input_key: inp.key, activator_index: activator, binding_index: bi }));
}

/* ---------- layout picker ---------- */
$('change-layout').onclick = async () => {
  const modal = $('layout-modal');
  const list = $('layout-list');
  list.innerHTML = '';
  list.append(el('li', { text: 'Loading layouts from the Deck…' }));
  modal.hidden = false;
  try {
    const configs = await api(`/api/configs?appid=${state.appid}&controller=${state.controller}`);
    list.innerHTML = '';
    const groups = [['Your layouts', (c) => c.url.startsWith('usercloud://') || c.url.startsWith('autosave://')], ['Templates', (c) => c.url.startsWith('template://')], ['Community', (c) => c.url.startsWith('workshop://')], ['Other', () => true]];
    const seen = new Set();
    for (const [title, test] of groups) {
      const items = configs.filter((c) => !seen.has(c) && test(c));
      if (!items.length) continue;
      items.forEach((c) => seen.add(c));
      list.append(el('li', { class: 'layout-group', text: title }));
      for (const c of items) {
        const personal = (u) => /^(usercloud|autosave):\/\//.test(u || '');
        const activeUrl = state.config.active?.url || '';
        const current = c.url === activeUrl || c.selected || (personal(c.url) && personal(activeUrl));
        list.append(el('li', {},
          el('div', {}, el('span', { class: 'lt', text: c.title }), c.official ? el('span', { class: 'tag', text: 'Recommended' }) : null, current ? el('span', { class: 'tag muted', text: 'In use' }) : null,
            el('div', { class: 'ld', text: (c.description || '').startsWith('#') ? '' : (c.description || '') })),
          el('button', { class: 'btn' + (current ? ' ghost' : ' primary'), text: current ? 'In use' : 'Use this layout', disabled: current, onclick: async () => {
            modal.hidden = true; setBusy(true);
            try { state.config = await api('/api/apply', { appid: state.appid, controller: state.controller, url: c.url }); render(); toast(`Now using “${c.title}”`); }
            catch (e) { toast(e.message, true); } finally { setBusy(false); }
          } })));
      }
    }
  } catch (e) { list.innerHTML = ''; list.append(el('li', { text: e.message })); }
};
$('layout-close').onclick = () => { $('layout-modal').hidden = true; };
$('layout-modal').onclick = (e) => { if (e.target === $('layout-modal')) $('layout-modal').hidden = true; };

/* ---------- deck schematic ---------- */
function renderDeck() {
  const wrap = el('div', { class: 'deck-wrap' });
  wrap.innerHTML = `
  <svg viewBox="0 0 460 236" role="img" aria-label="Steam Deck schematic">
    <rect class="deck-body" x="4" y="22" width="452" height="208" rx="40"/>
    <rect x="132" y="42" width="196" height="132" rx="5" style="fill:#0d0f12;stroke:#2a2f37"/>
    <g data-part="6"><rect class="deck-part" x="30" y="4" width="76" height="12" rx="6"/><text class="deck-label" x="68" y="13" style="font-size:8px">L2</text></g>
    <g data-part="7"><rect class="deck-part" x="354" y="4" width="76" height="12" rx="6"/><text class="deck-label" x="392" y="13" style="font-size:8px">R2</text></g>
    <g data-part="5">
      <rect class="deck-part" x="30" y="19" width="76" height="9" rx="4"/><text class="deck-label" x="68" y="26" style="font-size:7px">L1</text>
      <rect class="deck-part" x="354" y="19" width="76" height="9" rx="4"/><text class="deck-label" x="392" y="26" style="font-size:7px">R1</text>
      <rect class="deck-part" x="116" y="60" width="12" height="7" rx="3"/><rect class="deck-part" x="332" y="60" width="12" height="7" rx="3"/>
      <rect class="deck-part" x="12" y="196" width="26" height="10" rx="4"/><text class="deck-label" x="25" y="204" style="font-size:7px">L4·L5</text>
      <rect class="deck-part" x="422" y="196" width="26" height="10" rx="4"/><text class="deck-label" x="435" y="204" style="font-size:7px">R4·R5</text>
    </g>
    <g data-part="3"><circle class="deck-part" cx="72" cy="78" r="24"/><circle class="deck-part" cx="72" cy="78" r="12"/><text class="deck-label" x="72" y="114">L STICK</text></g>
    <g data-part="12"><circle class="deck-part" cx="388" cy="78" r="24"/><circle class="deck-part" cx="388" cy="78" r="12"/><text class="deck-label" x="388" y="114">R STICK</text></g>
    <g data-part="13"><path class="deck-part" d="M28 148 h12 v-12 h14 v12 h12 v14 h-12 v12 h-14 v-12 h-12z"/><rect class="deck-part dpad-dir" data-btn="DUP" x="41" y="137" width="12" height="11" rx="2"/><rect class="deck-part dpad-dir" data-btn="DDOWN" x="41" y="162" width="12" height="11" rx="2"/><rect class="deck-part dpad-dir" data-btn="DLEFT" x="29" y="149" width="11" height="12" rx="2"/><rect class="deck-part dpad-dir" data-btn="DRIGHT" x="54" y="149" width="11" height="12" rx="2"/><text class="deck-label" x="47" y="188">D-PAD</text></g>
    <g data-part="4"><circle class="deck-part" data-btn="Y" cx="413" cy="136" r="7"/><circle class="deck-part" data-btn="X" cx="397" cy="152" r="7"/><circle class="deck-part" data-btn="B" cx="429" cy="152" r="7"/><circle class="deck-part" data-btn="A" cx="413" cy="168" r="7"/><text class="deck-label" x="413" y="188">A B X Y</text></g>
    <g data-part="1"><rect class="deck-part" x="72" y="128" width="50" height="50" rx="9"/><text class="deck-label" x="97" y="192">L PAD</text></g>
    <g data-part="2"><rect class="deck-part" x="338" y="128" width="50" height="50" rx="9"/><text class="deck-label" x="363" y="192">R PAD</text></g>
    <g data-part="10"><rect class="deck-part" x="180" y="200" width="100" height="14" rx="7"/><text class="deck-label" x="230" y="210">GYRO</text></g>
  </svg>
  <span class="hint" id="deck-hint">Hover a section to see where it lives on the Deck</span>`;
  const svg = wrap.querySelector('svg');
  // live overlays
  const ns = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  svg.append(mk('circle', { id: 'live-ls', class: 'live-dot', cx: 72, cy: 78, r: 5 }), mk('circle', { id: 'live-rs', class: 'live-dot', cx: 388, cy: 78, r: 5 }),
    mk('circle', { id: 'live-lp', class: 'live-dot pad', cx: 97, cy: 153, r: 4 }), mk('circle', { id: 'live-rp', class: 'live-dot pad', cx: 363, cy: 153, r: 4 }),
    mk('rect', { id: 'live-lt', class: 'live-bar', x: 30, y: 4, width: 0, height: 12, rx: 6 }), mk('rect', { id: 'live-rt', class: 'live-bar', x: 354, y: 4, width: 0, height: 12, rx: 6 }));
  wrap.querySelectorAll('[data-part]').forEach((p) => {
    p.style.cursor = 'pointer';
    p.addEventListener('click', () => {
      const src = Number(p.dataset.part);
      state.activeSource = src;
      const card = document.querySelector(`.group[data-source="${src}"]`);
      if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.click(); }
    });
  });
  // mark bound parts
  const groups = currentGroups();
  for (const g of groups) {
    const bound = g.inputs.some((i) => i.activators.some((a) => a.bindings.some((b) => b.kind !== 'none')));
    wrap.querySelectorAll(`[data-part="${g.source}"] .deck-part`).forEach((n) => n.classList.toggle('bound', bound));
  }
  return wrap;
}
function litDeck(source) {
  document.querySelectorAll('.deck-part.lit').forEach((n) => n.classList.remove('lit'));
  if (source != null) document.querySelectorAll(`[data-part="${source}"] .deck-part`).forEach((n) => n.classList.add('lit'));
}

/* ---------- live input from the Deck ---------- */
const LIVE_MAP = {
  A: [4, 'Button_A', '4:A'], B: [4, 'Button_B', '4:B'], X: [4, 'Button_X', '4:X'], Y: [4, 'Button_Y', '4:Y'],
  DUP: [13, 'Dpad_N'], DDOWN: [13, 'Dpad_S'], DLEFT: [13, 'Dpad_W'], DRIGHT: [13, 'Dpad_E'],
  L1: [5, 'LeftBumper'], R1: [5, 'RightBumper'], L4: [5, 'LeftGrip_Upper'], L5: [5, 'LeftGrip'], R4: [5, 'RightGrip_Upper'], R5: [5, 'RightGrip'],
  START: [5, 'Start'], SELECT: [5, 'Select'], L2: [6, 'Click'], R2: [7, 'Click'], L3: [3, 'Click'], R3: [12, 'Click'],
  LPADCLICK: [1, 'Click'], RPADCLICK: [2, 'Click'], LPADTOUCH: [1, 'Touch'], RPADTOUCH: [2, 'Touch'], LSTICKTOUCH: [3, 'Touch'], RSTICKTOUCH: [12, 'Touch'],
};
const SVG_PARTS = { A: 4, B: 4, X: 4, Y: 4, DUP: 13, DDOWN: 13, DLEFT: 13, DRIGHT: 13, L1: 5, R1: 5, L4: 5, L5: 5, R4: 5, R5: 5, START: 5, SELECT: 5, L2: 6, R2: 7, L3: 3, R3: 12, LPADCLICK: 1, RPADCLICK: 2 };
let live = null;
function startLive() {
  if (live || !state.status?.live) return;
  live = new EventSource('/api/input');
  const hint = () => $('deck-hint');
  live.onopen = () => { if (hint()) { hint().textContent = 'Live: press anything on the Deck'; hint().classList.add('live'); } };
  live.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (d.error) { if (hint()) { hint().textContent = d.error; hint().classList.remove('live'); } live.close(); live = null; return; }
    if (d.device) return;
    applyLive(d);
  };
  live.onerror = () => { if (hint()) { hint().textContent = 'Live input paused, reconnecting…'; hint().classList.remove('live'); } };
}
const pressed = new Set();
function applyLive(d) {
  const now = new Set(d.b);
  for (const b of pressed) if (!now.has(b)) setPressed(b, false);
  for (const b of now) if (!pressed.has(b)) setPressed(b, true);
  pressed.clear(); now.forEach((b) => pressed.add(b));
  const put = (id, cx, cy, x, y, scale) => { const n = $(id); if (!n) return; n.setAttribute('cx', cx + (x / 32767) * scale); n.setAttribute('cy', cy - (y / 32767) * scale); };
  put('live-ls', 72, 78, d.ls[0], d.ls[1], 14); put('live-rs', 388, 78, d.rs[0], d.rs[1], 14);
  const pad = (id, cx, cy, x, y, on) => { const n = $(id); if (!n) return; n.style.opacity = on ? 1 : 0; n.setAttribute('cx', cx + (x / 32767) * 22); n.setAttribute('cy', cy - (y / 32767) * 22); };
  pad('live-lp', 97, 153, d.lp[0], d.lp[1], now.has('LPADTOUCH')); pad('live-rp', 363, 153, d.rp[0], d.rp[1], now.has('RPADTOUCH'));
  const bar = (id, v) => { const n = $(id); if (n) n.setAttribute('width', Math.round((v / 32767) * 76)); };
  bar('live-lt', d.lt); bar('live-rt', d.rt);
}
function setPressed(b, on) {
  const m = LIVE_MAP[b];
  if (m) document.querySelectorAll(`.input-row[data-input="${m[0]}:${m[1]}"]`).forEach((r) => r.classList.toggle('pressed', on));
  const own = document.querySelectorAll(`.deck-part[data-btn="${b}"]`);
  if (own.length) { own.forEach((n) => n.classList.toggle('pressed', on)); return; }
  const part = SVG_PARTS[b];
  if (part != null) document.querySelectorAll(`[data-part="${part}"] .deck-part:not([data-btn])`).forEach((n) => n.classList.toggle('pressed', on));
}

boot().then(startLive);
