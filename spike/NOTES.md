# Spike notes: remote-editing Steam Deck controller layouts

Date: 2026-08-26. Deck at <deck-ip>, Decky Loader installed, "Allow Remote CEF Debugging" on.

## Transport
- Decky forwards Steam's CEF debugger to `http://<deck>:8081` (port 8080 is localhost-only on the Deck).
- `GET /json` lists targets; the one to use is titled `SharedJSContext` (the Steam UI's main JS context).
- Chrome DevTools Protocol over its `webSocketDebuggerUrl`, `Runtime.evaluate` with `awaitPromise` + `returnByValue`.
- `spike/cef.mjs "<js>"` is a helper for this (env `DECK_HOST`, `TIMEOUT_MS`).

## Globals inside SharedJSContext
- `SteamClient.Input.*` - low level, protobuf-in/out.
- `controllerConfiguratorStore` - the MobX store Steam's own layout editor uses. Wraps the protobuf. Use this.
- `ControllerStore.GetControllers()` - controller list. Built-in Deck controller was `nControllerIndex: 15`, `eControllerType: 4`.
- `appStore.allApps` - find appid by `display_name`. Balatro = 2379780.
- `LocalizationManager.LocalizeString('#token')` - resolve UI strings.
- `window.webpackChunksteamui.push([[Symbol()],{},r=>req=r])` - grab webpack require; `req.m` has 2560 modules, `req(id)` loads one. Module 94254 = Steam Input enums/tables (exports `HL` gamepad buttons, `bu` keyboard keys, `Q7` mouse).

## Reading a layout
```js
controllerConfiguratorStore.EnsureEditingConfiguration(appid, controllerIndex);
await controllerConfiguratorStore.m_updatingEditingConfigurationPromise;
const cfg = controllerConfiguratorStore.EditingConfiguration;
// cfg = { binding_handle, display_name, description, controller_type, controller_style,
//         sets: [{ key:'Default', display_name, layers:[...], source_bindings:[{ key:<source>, active_group:<group> }] }],
//         modes: [<group>...], url }
// group = { mode, modeid, source, mode_shift, settings:[{key,int_value,...}],
//           inputs:[{ key:<input>, activators:[{ activation, bindings:[binding], settings:[...] }] }] }
// binding = { type, gamepad_button:{button} | keyboard_key:{key} | mouse_button:{button} | mouse_wheel:{button}
//             | controller_action:{...}, key_binding_data:{ keys_bound_utf8, friendly_name_utf8, icon_data } }
```
Active config metadata: `await SteamClient.Input.GetConfigForAppAndController(appid, idx)` -> `{Title, URL, publishedFileID, bOfficial, ...}`.
List available configs: `controllerConfiguratorStore.QueryConfigsForApp(appid, idx)` then `GetConfigsForApp / GetTemplateConfigsForApp / GetUserConfigsForApp / GetOfficialConfigsForApp`.
Switch active config: `controllerConfiguratorStore.SetActiveConfigForApp(appid, idx, config, ?)`.

## Writing (the pattern Steam's UI uses)
```js
const msg = { action_set_key:'Default', action_set_layer_key: undefined,
              source_binding_key: 4 /*ABXY*/, source_mode: 3 /*FourButtons*/, modeid: 0,
              input_key: 9 /*Y*/, activator_index: 0, binding_index: 0, mode_shift: false,
              new_binding: { type: 3, gamepad_button: { button: 3 /*A*/ } } };
s.SetActiveInputBinding(msg);
s.SetControllerInputBinding(appid, msg);
await s.m_updatingEditingConfigurationPromise;
s.SaveEditingConfiguration(appid);
s.EnsureEditingConfiguration(appid, idx);   // reload
```
Verified 2026-08-26: editing the official "Gamepad" template for Balatro produced a personal
`autosave:///home/deck/.local/share/Steam/steamapps/common/Steam Controller Configs/<user>/config/2379780/controller_neptune.vdf`
and it became the active config immediately (no Steam restart).

Other setters (same store, same `appid, msg` signature):
- `SetControllerSourceMode(appid, {action_set_key, action_set_layer_key, source_binding_key, modeid, mode_shift, change_mode:true, new_mode})` - change what a stick/pad/gyro does.
- same with `new_setting:{key, int_value}` or `{key, long_value}` - group settings (deadzone, sensitivity...).
- `SetControllerInputActivator(appid, {..., input_key, activator_index, new_activation, new_setting})` - press types.
- `SetControllerInputActivatorEnabled(appid, {..., activator_index, enabled})`.
- `SetControllerActionSet(appid, {action_set_key, action_set_layer_key, new_display_name})` - add/rename sets and layers.
- `SetControllerModeShiftBinding`, `DuplicateControllerSourceMode`, `SwapControllerConfigurationSourceModes`.
- `ExportEditingConfiguration(appid, title, description, exportType, ...)`.

## Live input
- `SteamClient.Input.RegisterForControllerInputMessages((controllerIndex, button, pressed, x, y) => ...)` digital.
- `EnableControllerAnalogInputMessages(true)` + `RegisterForControllerAnalogInputMessages(cb)` analog.
- `RegisterForUIVisualization(cb) + StartUIVisualization(idx, modeid)` - per-group stick visualiser (what the deadzone screen uses).
- RESULT (2026-08-26, Balatro in foreground, several 1-3 minute captures with the user pressing buttons):
  - `RegisterForControllerInputMessages` / `RegisterForControllerAnalogInputMessages`: 0 events in SharedJSContext and in the Big Picture window context. Steam only routes these to its UI when the UI has focus.
  - `RegisterForUIVisualization` + `StartUIVisualization(15, 3)`: streams ~19 samples/s continuously but values stayed flat (x 927-1017, y 163-217, out 0/0) while the game ran. Not usable as an in-game input monitor.
  - Raw device feed (`RegisterForNotifyButtonStateChanged` / `AxesStateChanged` on the Input service client, module 22523 `f_`): 0 events. It is only fed during the controller "device support flow" (`ControllerStore.StartControllerSupportFlow`), which is the Test Device Inputs screen; that flow disables Steam/QAM buttons and takes the controller away from the game, so it is a test-mode tool, not a play-while-testing monitor.
  - Conclusion: live input while playing needs a Deck-side reader of the controller's raw HID reports (`/dev/hidraw*`, as SDGyroDSU and ayufan's steam-deck-tools do), served over the LAN by a small daemon (Decky plugin backend or an SSH-launched script). Unverified in this spike; SSH was off on the Deck.

## Enums (resolved from Steam's bundle, build Chrome/126 era, 2026-08)
Binding type: None 0, Key 1, MouseButton 2, Gamepad 3, Mousewheel 4, Modeshift 5, GameAction 6, ControllerAction 7.

Source (source_binding_key): None 0, LeftTrackpad 1, RightTrackpad 2, LeftJoystick 3, ABXY 4, Switch 5, LeftTrigger 6, RightTrigger 7, LeftBumper 8, RightBumper 9, Gyro 10, CenterTrackpad 11, RightJoystick 12, Dpad 13, Key 14, LeftGyro 16, CapJoystickRight 17, CapJoystickLeft 18.

Mode (group.mode / source_mode / new_mode): None 0, Dpad 1, Buttons 2, FourButtons 3, AbsoluteMouse 4, (6 = joystick move, seen on sticks), JoystickMouse 7, JoystickCamera 8, ScrollWheel 9, Trigger 10, TouchMenu 11, MouseJoystick 12, MouseRegion 13, Switches 16, FlickStick 17, 2DScrollwheel 18, Hotbar 19, GyroToMouse 22, GyroToJoystickCamera 23, GyroToJoystickDeflection 24, GyroToCameraAngles 25, JoystickToCameraAngles 26, FlickStickToCameraAngles 27, TrackPadToCameraAngles 28.

Gamepad output buttons (gamepad_button.button): LeftTrigger 1, RightTrigger 2, A 3, B 4, Y 5, X 6, LeftBumper 7, RightBumper 8, LeftStickClick 9, RightStickClick 10, Start 11, Select 12, DPadUp 14, DPadDown 15, DPadLeft 16, DPadRight 17, LeftStick Up/Down/Left/Right 18-21, RightStick Up/Down/Left/Right 22-25.

Keyboard keys: USB HID usage ids (A=4 ... Z=29, 1=30 ... 0=39, Enter 40, Esc 41, Backspace 42, Tab 43, ...). 110 entries in module 94254 `bu`.
Mouse: Left 0, Right 1, Middle 2, Back 3, Forward 4, ScrollUp 5, ScrollDown 6.

Input keys seen (input.key, per group): Dpad/Switch style groups: up 1, right 3, down 5, left 7; ABXY group: Y 9, B 10, X 11, A 12; joystick click 13; Switch group: select 51, start 52, L1 53, R1 54, L4/L5/R4/R5 = 55-58 (order to confirm).
Activation: 1 = FullPress (regular), 2 seen on right-stick joystick output. Others (Double/Long/Start/Release/Soft/Analog) to map.

Live-input button ids (RegisterForControllerInputMessages `button`): A 0, B 1, X 2, Y 3, DpadUp 4, Right 5, Down 6, Left 7, Menu 8, View 9, LeftPad U/D/L/R 10-13, LeftPadAnalog 14, RightPad 15-19, LeftStick U/D/L/R 20-23, LeftStickAnalog 24, LeftStickClick 25, LTriggerAnalog 26, RTriggerAnalog 27, LTrigger 28, RTrigger 29, LShoulder 30, RShoulder 31, LBack 32, RBack 33, Guide 34, Select 35, Start 36, LPadClick 37, LPadTouch 38, RPadClick 39, RPadTouch 40, RStickClick 41, RStickTouch 42, LStickTouch 43, LBackUpper 44, RBackUpper 45.

## Risks
- All of this is undocumented internal Steam UI API; a Steam client update can rename anything.
- Requires Decky (or manual CEF enable + port forward) on the Deck.

## Learned while building v1 (2026-08-26)
- Remove a binding: send the SetControllerInputBinding message WITHOUT `new_binding` (same action_set/source/input/activator/binding indices). `new_binding:{type:0}` does nothing.
- Remove a press type (activator): SetControllerInputActivator without `new_activation`. Index is clamped: asking for a non-existent index removes the last one, so check the index first.
- Activator settings (`new_setting` on SetControllerInputActivator) throw inside Steam's store unless `SetActiveInputActivator(activatorObj, tables.av[activation], source, controllerType)` was called first. Group settings via SetControllerSourceMode do not need that.
- Extra command on an existing press: SetControllerInputBinding with `binding_index = bindings.length` works.
- Adding a SECOND press type on an input (captured from Steam's editor 2026-08-27): first `SetControllerInputActivator` with `activator_index: -1` (no new_activation) appends an empty activator; then `SetControllerInputBinding` at `activator_index = activators.length - 1`; then `new_activation` to set the press type. "Delete extra command" = SetControllerInputBinding at that activator/binding with no `new_binding`. Earlier note (superseded): Steam's UI sends SetControllerInputBinding with `activator_index = activators.length` and a placeholder `new_binding:{type:7, controller_action:{action:43}}` ("Add Command"), but sent from our side Steam clamps the index and replaces activator 0. A hook on `SetEditingConfigurationValue` (`window.__deckbindLog`) is in place to capture what the Steam UI really sends.
- SetActiveConfigForApp(appid, controllerIndex, url, false) takes the layout URL (template://, usercloud://, workshop://), not the object.
- The Switch group (source 5, mode 16) lists every switch input Steam knows; filter with `SW[key].caps_filter & controller.unCapabilities` and drop `dupe` inputs that are unbound.
- Steam Input tables module: locate by shape (exports HL, bu, wn, jg, Sv arrays/objects), not by webpack id.
- `steamdeck.local` resolves in ~5 s from Node (mDNS through getaddrinfo); resolve once and cache the IP.

## Live input, solved (2026-08-27)
- SSH enabled on the Deck (`sudo systemctl enable --now sshd`), key in `~/.ssh/deck_ed25519` on the Mac.
- Built-in controller = USB 28DE:1205, three hidraw interfaces; `input2` (/dev/hidraw3 here) streams 64-byte reports (`01 00 09 40 ...`), readable by the `deck` user (ACL) while Steam is running.
- `deck/inputstream.py` parses buttons (bytes 8-14), pads (16-23), triggers (44-47), sticks (48-55), pad pressure (56-59). Server relays via SSE `/api/input`.
- `SharedJSContext` and `controllerConfiguratorStore` also exist in Desktop Mode's Steam client, so status/config calls work there too.
- Gotcha behind the "second press type" bug: an activator with no bindings is discarded by SaveEditingConfiguration/reload. So `activator_index:-1` (append) and the first SetControllerInputBinding on the new index must happen before any save. Implemented as the server-side `AddPress` compound operation.
