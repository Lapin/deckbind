// Functions in this file are serialised and executed INSIDE Steam's JS context on the
// Deck (see DeckClient.call). They must be self-contained: no imports, no closures.

// Grab Steam's webpack require and the Steam Input tables module (94254 in the
// build this was written against). We locate it by shape, not by id, so it survives
// rebuilds where module ids move.
export function steamInput() {
  if (window.__deckbindTables) return window.__deckbindTables;
  let req;
  window.webpackChunksteamui.push([[Symbol()], {}, (r) => { req = r; }]);
  let mod = null;
  for (const id of Object.keys(req.m)) {
    let ex;
    try { ex = req(id); } catch { continue; }
    if (ex && typeof ex === 'object' && Array.isArray(ex.HL) && Array.isArray(ex.bu) && Array.isArray(ex.wn) && ex.jg && ex.Sv) { mod = ex; break; }
  }
  if (!mod) throw new Error('Could not find the Steam Input tables module; Steam may have updated');
  const L = (s) => { try { return LocalizationManager.LocalizeString(s); } catch { return s; } };
  const isToken = (s) => typeof s === 'string' && s.startsWith('#');
  const label = (token) => { const v = L(token); return isToken(v) ? null : v; };
  window.__deckbindTables = { mod, L, label, isToken };
  return window.__deckbindTables;
}

export async function getStatus() {
  const controllers = ControllerStore.GetControllers().map((c) => ({
    index: c.nControllerIndex, type: c.eControllerType, name: c.strName,
  }));
  const running = (SteamUIStore.RunningApps || []).map((r) => ({ appid: r.appid, name: r.display_name }));
  return { ok: true, controllers, running };
}

export async function listApps() {
  const apps = [];
  for (const a of appStore.allApps) {
    const pcd = (a.per_client_data || []).find((p) => p.clientid === '0') || (a.per_client_data || [])[0];
    const installed = !!(pcd && pcd.installed);
    if (!installed) continue;
    apps.push({
      appid: a.appid,
      name: a.display_name,
      lastPlayed: a.rt_last_time_played || 0,
      icon: a.icon_hash ? `https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/${a.appid}/${a.icon_hash}.jpg` : null,
      shortcut: a.app_type === 1073741824,
    });
  }
  apps.sort((x, y) => y.lastPlayed - x.lastPlayed || x.name.localeCompare(y.name));
  const running = (SteamUIStore.RunningApps || []).map((r) => r.appid);
  return { apps, running };
}

export async function getTables() {
  const { mod: p, L, label } = steamInput();
  const ix = (id) => label('#ControllerBinding_' + id) || id;
  const sources = {};
  for (const [k, v] of Object.entries(p.Dd)) if (v) sources[k] = { label: label(v.id + '_Title') || label(v.id) || v.id, ...Object.fromEntries(Object.entries(v).filter(([kk]) => kk !== 'id')) };
  const modes = {};
  for (const [k, v] of Object.entries(p.k$)) modes[k] = label(v.id + '_Title') || label(v.id) || v.id;
  const modesPerSource = {};
  for (const [k, v] of Object.entries(p.Sv)) modesPerSource[k] = v;
  const inputs = {};
  for (const [k, v] of Object.entries(p.SW)) if (v) inputs[k] = { id: v.id, label: ix(v.id), dupe: !!v.dupe };
  const activations = p.wn.map((a) => ({ value: a.value, id: a.id, label: label('#ControllerBinding_ActivatorDropDown_' + a.id) || a.id, description: label('#ControllerBinding_ActivatorDropDown_' + a.id + '_Description') }));
  const gamepad = p.HL.map((e) => ({ key: e.key, label: label(e.id) || e.id, button: !!e.button }));
  const keyboard = p.bu.map((e) => ({ key: e.key, label: label(e.id) || e.rawValue || e.id, raw: e.rawValue, alpha: !!e.alpha }));
  const mouse = p.Q7.map((e) => ({ key: e.key, label: label(e.id) || e.id, wheel: !!e.wheel, button: !!e.button }));
  const actions = p.X9.map((e) => ({ key: e.key, label: label(e.id) || e.id, set: !!e.set, util: !!e.util, mouse: !!e.mouse }));
  const noneAction = (p.X9.find((e) => /ActionKey_None$/.test(e.id)) || {}).key ?? 43;
  return { sources, modes, modesPerSource, inputs, activations, gamepad, keyboard, mouse, actions, noneAction,
    bindingTypes: { none: 0, key: 1, mouse: 2, gamepad: 3, wheel: 4, modeshift: 5, gameAction: 6, controllerAction: 7 } };
}

// Build a browser-friendly view of the layout Steam is currently editing for app+controller.
export async function getConfig(appid, controllerIndex) {
  const { mod: p, L, label } = steamInput();
  const s = controllerConfiguratorStore;
  s.EnsureEditingConfiguration(appid, controllerIndex);
  await s.m_updatingEditingConfigurationPromise;
  if (!s.EditingConfiguration) { await new Promise((r) => setTimeout(r, 500)); }
  const cfg = s.EditingConfiguration;
  if (!cfg) throw new Error('Steam did not return a layout for this game. Try opening the game once on the Deck.');
  const ctrl = ControllerStore.GetController(controllerIndex);
  const ctrlType = ctrl ? ctrl.eControllerType : 4;
  const caps = ctrl && ctrl.unCapabilities != null ? BigInt(ctrl.unCapabilities) : null;
  const inputAvailable = (key) => {
    const e = p.SW[key];
    if (!e) return true;
    if (e.caps_filter != null && caps != null) { try { if ((caps & BigInt(e.caps_filter)) === 0n) return false; } catch {} }
    return true;
  };
  const ix = (id) => label('#ControllerBinding_' + id) || id;
  const desc = (id) => label('#ControllerBinding_' + id + '_Description');
  const val = (id) => label('#ControllerSettingValue_' + id) || id;
  const gp = Object.fromEntries(p.HL.map((e) => [e.key, label(e.id) || e.id]));
  const kb = Object.fromEntries(p.bu.map((e) => [e.key, label(e.id) || e.rawValue || e.id]));
  const ms = Object.fromEntries(p.Q7.map((e) => [e.key, label(e.id) || e.id]));
  const act = Object.fromEntries(p.X9.map((e) => [e.key, label(e.id) || e.id]));

  const resolveSettings = (settings, table) => {
    let r;
    try { r = p.X(settings, table, undefined, ctrlType); } catch { r = null; }
    if (!r) return [];
    return r.map((e) => {
      const isToggle = !!e.toggle || (!e.choices && e.int_min === 0 && e.int_max === 0);
      return {
        key: e.key, id: e.id, label: ix(e.id), description: desc(e.id), section: e.sectionId || null,
        value: e.int_value, min: e.int_min, max: e.int_max, def: e.int_default,
        suffix: e.valueSuffixToken ? (label(e.valueSuffixToken) || '') : '',
        toggle: isToggle,
        choices: e.choices ? e.choices.map((c) => ({ value: c.value, label: val(c.id) })) : null,
      };
    });
  };

  const bindingLabel = (b) => {
    if (!b) return { label: 'Nothing', kind: 'none' };
    switch (b.type) {
      case 3: return { label: gp[b.gamepad_button?.button] ?? `Gamepad ${b.gamepad_button?.button}`, kind: 'gamepad' };
      case 1: return { label: kb[b.keyboard_key?.key] ?? `Key ${b.keyboard_key?.key}`, kind: 'keyboard' };
      case 2: return { label: ms[b.mouse_button?.button] ?? `Mouse ${b.mouse_button?.button}`, kind: 'mouse' };
      case 4: return { label: ms[b.mouse_wheel?.button] ?? `Wheel ${b.mouse_wheel?.button}`, kind: 'mouse' };
      case 7: { const a = b.controller_action || {}; return { label: act[a.action] ?? (b.key_binding_data?.keys_bound_utf8 || 'Action'), kind: 'action' }; }
      case 5: return { label: b.key_binding_data?.keys_bound_utf8 || 'Mode shift', kind: 'modeshift' };
      case 6: return { label: b.key_binding_data?.friendly_name_utf8 || b.key_binding_data?.keys_bound_utf8 || 'Game action', kind: 'game' };
      case 0: return { label: 'Nothing', kind: 'none' };
      default: return { label: b.key_binding_data?.keys_bound_utf8 || `Type ${b.type}`, kind: 'other' };
    }
  };

  const groupView = (sb) => {
    const g = sb.active_group;
    const src = p.Dd[sb.key];
    const sourceLabel = src ? (label(src.id + '_Title') || label(src.id) || String(sb.key)) : String(sb.key);
    if (!g) return { source: sb.key, sourceLabel, mode: null, modeLabel: 'Not set', modeid: null, inputs: [], settings: [], modeOptions: modeOptionsFor(sb.key) };
    return {
      source: sb.key, sourceLabel, mode: g.mode, modeid: g.modeid, mode_shift: !!g.mode_shift,
      modeLabel: p.k$[g.mode] ? (label(p.k$[g.mode].id + '_Title') || label(p.k$[g.mode].id) || String(g.mode)) : String(g.mode),
      friendlyName: g.friendlyname || '',
      inputs: g.inputs.filter((inp) => inputAvailable(inp.key) && (inp.activators.length > 0 || !(p.SW[inp.key] && p.SW[inp.key].dupe && g.mode === 16))).map((inp) => ({
        key: inp.key,
        id: p.SW[inp.key] ? p.SW[inp.key].id : String(inp.key),
        label: p.SW[inp.key] ? ix(p.SW[inp.key].id) : `Input ${inp.key}`,
        activators: inp.activators.map((a, ai) => ({
          index: ai, activation: a.activation,
          activationLabel: label('#ControllerBinding_ActivatorDropDown_' + ((p.VD[a.activation] || {}).id || '')) || String(a.activation),
          bindings: a.bindings.map((b, bi) => ({ index: bi, ...bindingLabel(b), raw: b })),
          settings: resolveSettings(a.settings, p.av[a.activation]),
        })),
      })),
      settings: resolveSettings(g.settings, p.jg[g.mode]),
      modeOptions: modeOptionsFor(sb.key),
    };
  };
  const modeOptionsFor = (source) => (p.Sv[source] || []).filter((m) => p.k$[m]).map((m) => ({ mode: m, label: label(p.k$[m].id + '_Title') || label(p.k$[m].id) || String(m) }));

  let active = null;
  try { active = await SteamClient.Input.GetConfigForAppAndController(appid, controllerIndex); } catch {}
  const app = appStore.allApps.find((a) => a.appid === appid);
  return {
    appid, appName: app ? app.display_name : String(appid), controllerIndex, controllerType: ctrlType,
    active: active ? { title: active.Title, description: active.Description, url: active.URL, official: !!active.bOfficial, publishedFileID: active.publishedFileID } : null,
    layout: {
      name: cfg.display_name, description: cfg.description, url: cfg.url,
      sets: cfg.sets.map((set) => ({
        key: set.key, name: set.display_name || set.key,
        groups: (set.source_bindings || []).map(groupView),
        layers: (set.layers || []).map((layer) => ({ key: layer.key, name: layer.display_name || layer.key, groups: (layer.source_bindings || []).map(groupView) })),
      })),
    },
  };
}

// Apply one change through the same store methods Steam's own editor uses, save, and reload.
export async function mutate(appid, controllerIndex, method, msg) {
  const allowed = ['SetControllerInputBinding', 'SetControllerSourceMode', 'SetControllerInputActivator', 'SetControllerInputActivatorEnabled', 'SetControllerActionSet', 'SetControllerMiscSettings', 'AddPress'];
  if (!allowed.includes(method)) throw new Error('Unknown edit type ' + method);
  const s = controllerConfiguratorStore;
  s.EnsureEditingConfiguration(appid, controllerIndex);
  await s.m_updatingEditingConfigurationPromise;
  if (method === 'AddPress') {
    // Steam appends an empty press type (activator_index -1), binds it, and only then saves;
    // an empty press type does not survive a save, so the two steps must happen together.
    const { new_binding, new_activation, ...ctx } = msg;
    if (!new_binding) throw new Error('AddPress needs new_binding');
    const countActs = () => {
      const cfg = s.EditingConfiguration;
      const set = cfg && cfg.sets.find((x) => x.key === ctx.action_set_key);
      const holder = set && (ctx.action_set_layer_key ? set.layers.find((l) => l.key === ctx.action_set_layer_key) : set);
      const sb = holder && (holder.source_bindings || []).find((b) => b.key === ctx.source_binding_key);
      const inp = sb && sb.active_group && sb.active_group.inputs.find((i) => i.key === ctx.input_key);
      return inp ? inp.activators.length : 0;
    };
    const before = countActs();
    s.SetControllerInputActivator(appid, { ...ctx, activator_index: -1 });
    await s.m_updatingEditingConfigurationPromise;
    const after = countActs();
    const idx = after > before ? after - 1 : before;
    const bindMsg = { ...ctx, activator_index: idx, binding_index: 0, new_binding };
    s.SetActiveInputBinding(bindMsg);
    s.SetControllerInputBinding(appid, bindMsg);
    await s.m_updatingEditingConfigurationPromise;
    if (new_activation != null && new_activation !== 1) {
      s.SetControllerInputActivator(appid, { ...ctx, activator_index: idx, new_activation });
      await s.m_updatingEditingConfigurationPromise;
    }
    s.SaveEditingConfiguration(appid);
    await new Promise((r) => setTimeout(r, 400));
    s.EnsureEditingConfiguration(appid, controllerIndex);
    await s.m_updatingEditingConfigurationPromise;
    return true;
  }
  if (method === 'SetControllerInputBinding') s.SetActiveInputBinding(msg);
  if (method === 'SetControllerInputActivator' && msg.new_setting) {
    // Steam's store resolves activator settings against the "active" activator; mirror what its UI does.
    const { mod: p } = steamInput();
    const cfg = s.EditingConfiguration;
    const set = cfg && cfg.sets.find((x) => x.key === msg.action_set_key);
    const holder = set && (msg.action_set_layer_key ? set.layers.find((l) => l.key === msg.action_set_layer_key) : set);
    const sb = holder && (holder.source_bindings || []).find((b) => b.key === msg.source_binding_key);
    const inp = sb && sb.active_group && sb.active_group.inputs.find((i) => i.key === msg.input_key);
    const act = inp && inp.activators[msg.activator_index];
    if (!act) throw new Error('That press type no longer exists; reload and try again.');
    const ctrl = ControllerStore.GetController(controllerIndex);
    s.SetActiveInputActivator(act, p.av[act.activation], msg.source_binding_key, ctrl ? ctrl.eControllerType : 4);
  }
  s[method](appid, msg);
  await s.m_updatingEditingConfigurationPromise;
  s.SaveEditingConfiguration(appid);
  await new Promise((r) => setTimeout(r, 400));
  s.EnsureEditingConfiguration(appid, controllerIndex);
  await s.m_updatingEditingConfigurationPromise;
  return true;
}

export async function listConfigs(appid, controllerIndex) {
  const s = controllerConfiguratorStore;
  s.QueryConfigsForApp(appid, controllerIndex);
  for (let i = 0; i < 80 && s.m_bConfigQueryInFlight; i++) await new Promise((r) => setTimeout(r, 100));
  let list = [];
  try { list = s.GetConfigsForApp(appid, controllerIndex) || []; } catch { list = (s.m_mapAppConfigs.get(appid)) || []; }
  if (!Array.isArray(list)) list = [];
  const ctrl = ControllerStore.GetController(controllerIndex);
  const ctrlType = ctrl ? ctrl.eControllerType : null;
  if (ctrlType != null) list = list.filter((c) => c.nControllerType === ctrlType);
  return list.map((c) => ({
    title: c.Title, description: c.Description, url: c.URL, official: !!c.bOfficial, recommended: !!c.bRecommended,
    publishedFileID: c.publishedFileID, accountID: c.accountID, selected: !!c.bSelected, controllerType: c.nControllerType,
    usesGamepad: !!c.bUsesGamepad, usesKeyboard: !!c.bUsesKeyboard, usesMouse: !!c.bUsesMouse, timeUpdated: c.timeUpdated,
    raw: c,
  }));
}

export async function applyConfig(appid, controllerIndex, url) {
  const s = controllerConfiguratorStore;
  if (typeof url !== 'string' || !url) throw new Error('Missing layout url');
  s.SetActiveConfigForApp(appid, controllerIndex, url, false);
  await new Promise((r) => setTimeout(r, 800));
  s.ClearSelectedConfigCache && s.ClearSelectedConfigCache();
  s.EnsureEditingConfiguration(appid, controllerIndex);
  await s.m_updatingEditingConfigurationPromise;
  return true;
}
