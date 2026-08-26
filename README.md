# deckbind

Edit your Steam Deck's controller layouts from a browser on your PC, live, while the game is running. See every button, stick, and trigger you touch light up as you play.

![deckbind editing Balatro's layout, with the live Deck schematic in the middle](docs/screenshot.jpg)

No more thumbing through the Steam menu one binding at a time. Pick a game, see every input on the Deck, change what it does, and the change applies on the Deck instantly. Switch between templates, your own layouts, and community layouts from the same page.

**Status:** works for me. Built against SteamOS in August 2026. It drives Steam's own layout-editor code inside the Steam client, which is undocumented, so a Steam update can break it. Nothing is installed on the Deck, and nothing is written outside Steam's normal layout storage.

## What it does

- Shows the layout Steam is using for any installed game (Steam and non-Steam).
- Rebinds any input to a gamepad button, keyboard key, mouse button or wheel, or a Steam action.
- Changes what a stick, trackpad, D-pad, trigger, or the gyro does (joystick, mouse, D-pad, scroll wheel, flick stick, and so on).
- Press types (regular, long, double, start, release, soft, analog, chord), several commands on one press, and press options (toggle, hold repeat, delays).
- Group settings: deadzones, sensitivity, curves, rotation, haptics, and the rest.
- Action sets and layers.
- Switches the active layout between templates, your personal layouts, and community layouts.
- Live input: with SSH enabled on the Deck, every button, stick, trackpad, and trigger you touch lights up on the schematic and on its row, while you play. Steam is not involved; the tool reads the controller's raw HID reports on the Deck over SSH.

Not yet: creating action sets and layers, radial and touch menus, mode shifts.

## Install

You need three things: Decky Loader on the Deck with its remote debugging switch on, Node.js on your PC, and this repository.

### 1. On the Steam Deck

1. Install [Decky Loader](https://decky.xyz/) if you don't have it (Desktop Mode, run the installer, back to Gaming Mode).
2. Press the **Quick Access** button (the `…` button), open the Decky tab (plug icon), open its **Settings** (gear), and turn on **Allow Remote CEF Debugging**.
3. Stay in Gaming Mode. The tool talks to the Gaming Mode UI.

That's all for editing. For **live input** (optional), also enable SSH:

1. Switch to Desktop Mode, open **Konsole** (app menu > System).
2. Run `passwd` if you have never set a password for the `deck` user, then:

   ```sh
   sudo systemctl enable --now sshd
   ```

3. Switch back to Gaming Mode.

### 2. On your PC

1. Install [Node.js](https://nodejs.org/) 22 or newer (Windows, macOS, or Linux).
2. Get the code:

   ```sh
   git clone https://github.com/Lapin/deckbind.git
   cd deckbind
   ```

   (or download the ZIP from GitHub and unpack it.)
3. Start it:

   ```sh
   node server/index.js
   ```

4. Open <http://localhost:3210> in your browser.

By default it looks for the Deck at `steamdeck.local:8081`. If your Deck has a different hostname, or name lookup is slow on your network, pass its IP address (Settings > Internet on the Deck shows it):

```sh
node server/index.js --deck 192.168.1.50:8081
```

If live input is enabled on the Deck, also copy an SSH key over once so the tool can log in without a password (run this on the PC, answer with the Deck's password):

```sh
ssh-keygen -t ed25519 -f ~/.ssh/deck_ed25519
ssh-copy-id -i ~/.ssh/deck_ed25519.pub deck@steamdeck.local
```

The server looks for `~/.ssh/deck_ed25519` and connects as `deck@<deck host>`; override with `--ssh user@host` and `--ssh-key path`. On Windows, `ssh-keygen` and `ssh` ship with Windows 10 and 11; `ssh-copy-id` does not, so append the contents of `deck_ed25519.pub` to `/home/deck/.ssh/authorized_keys` on the Deck by hand.

Other options: `--port 3210` changes the local web port. Environment variables `DECK_HOST`, `DECK_SSH`, `DECK_SSH_KEY`, and `PORT` do the same as the flags.

## Use

1. Pick the game at the top right. The game currently running on the Deck is preselected.
2. Each card is one part of the Deck. Hover a card and it lights up on the schematic; click a part of the schematic to jump to its card.
3. The dropdown on a card changes what that part does. **Settings** opens its deadzones, sensitivity, and other options.
4. Click a binding chip to change it; use **+** to stack another command on the same press; the press-type dropdown changes regular to long, double, and so on, adds another press type, or removes one. **Options…** in that dropdown fine-tunes the press.
5. **Change layout** switches between your layouts, templates, and community layouts. **Action set** switches sets and layers.

Every change is applied on the Deck as you make it. There is no save button because Steam saves on every edit, same as its own editor.

## How it works

Steam's Gaming Mode UI is a web app running in CEF. Decky exposes its DevTools protocol on the network. `server/deck.js` connects to the `SharedJSContext` target over that protocol and evaluates small functions inside Steam (`server/steam.js`). Those functions call the same store Steam's layout editor uses (`controllerConfiguratorStore`), so every edit takes exactly the path a button press in the Steam UI would. The browser UI (`web/`) talks only to the local server. No dependencies beyond Node.

Live input bypasses Steam entirely: `deck/inputstream.py` is sent to the Deck over SSH each time the page opens, reads `/dev/hidraw` for the built-in controller (the community-documented 64-byte report), and the server relays it to the page as server-sent events.

`spike/NOTES.md` has the reverse-engineering notes: which Steam calls exist, message shapes, and the enum tables. `spike/cef.mjs` is a one-line helper for running JavaScript inside Steam on the Deck.

## Safety notes

- The server binds to `127.0.0.1` only. Anyone on your Wi-Fi can already reach the Deck's debug port once you enable it in Decky, which is Decky's design, not this tool's; turn it off when you are done if that bothers you.
- Editing an official template makes Steam create a personal copy for that game, exactly as it does when you edit in the Steam UI. Use **Change layout** to go back to the template.
- If Steam updates and something breaks, the failure mode is an error toast, not a corrupted layout: nothing is written except through Steam's own editor calls.

## License

MIT
