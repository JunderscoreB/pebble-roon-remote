## Project Overview

**Pebble Roon Remote** is a Pebble smartwatch application written in C with a PebbleKit JS companion (`src/pkjs/`) using `@rebble/clay` for configuration, paired with a lightweight Node.js Roon Bridge (`bridge/`, Node.js 24 Alpine Docker container) that communicates with a local Roon Core.

## Supported Platforms & SDK

The watchapp targets all 7 Pebble platforms listed in `package.json` (`sdkVersion: "3"`, `manifestVersion: 2`):
- `aplite` (Pebble Classic — 144×168 B&W, 24 KB RAM limit; keep heap usage tight)
- `basalt` (Pebble Time — 144×168 color)
- `chalk` (Pebble Time Round — 180×180 round color)
- `diorite` (Pebble 2 — 144×168 B&W)
- `emery` (Pebble Time 2 — 200×228 color, capacitive touch supported)
- `flint` (Pebble 2 Duo — 144×168 B&W)
- `gabbro` (Pebble Round 2 — 260×260 round color, capacitive touch supported)

Check the active installed Pebble SDK version locally with `pebble sdk list`. Alloy (embedded JavaScript) is not used; this project is a C + PebbleKit JS watchapp.

## Commands

```bash
# Check active Pebble SDK version
pebble sdk list

# Build the watchapp for all 7 platforms
pebble build

# Clean build artifacts
pebble clean

# Install the app on a specific emulator
pebble install --emulator emery

# Capture a screenshot of the running emulator
pebble screenshot --emulator emery --scale 6 --no-open screenshot.png

# Recover from a stuck or stale emulator state
pebble kill
pebble wipe

# Validate bridge JS syntax locally
node --check bridge/bridge-index.js

# Build and run the Docker bridge (default port 3000; override with PORT=...)
cd bridge && docker compose up -d --build
```

If you need more information on the `pebble` command or any sub-command, append `--help`.

## Verify Your Work

After every watchapp change, build, install on the emulator, visually inspect screenshots, and check logs. Do not stop at a successful build.

```bash
pebble build
pebble install --emulator emery --logs   # streams APP_LOG output; Ctrl-C once the app is up
pebble screenshot --emulator emery --scale 6 --no-open screenshot.png   # inspect screenshot.png
pebble emu-button click select                          # drive the app
pebble screenshot --emulator emery --scale 6 --no-open screenshot.png   # check the new state
```

`pebble logs --emulator emery` streams until Ctrl-C, so run it in a second terminal or in the background while interacting with the app, and stop it before moving on.

Only keep a connection open (`pebble logs`, `--logs`) while you actually need its output. On a physical watch (`--phone` / `--cloudpebble`), an open log stream keeps Bluetooth active and drains both watch and phone battery. Leave out `--logs` when you only need to install, and stop any log stream as soon as you have what you need.

If an emulator locks up or serves stale state, run `pebble kill` (and `pebble wipe` if needed) before retrying.

Repeat verification with `--emulator <platform>` across `targetPlatforms` in `package.json`. Round displays (`chalk`, `gabbro`), touch-capable displays (`emery`, `gabbro`), and smaller monochrome screens (`aplite`, `diorite`, `flint`) each need visual checks.

### Headless Environments

If running without a window server (headless Linux, Docker, CI), pass `--vnc` to **all commands that interact with the emulator** (installs, screenshots, button presses, and any `emu-*` commands):

```bash
pebble install --emulator basalt --vnc
pebble screenshot --emulator basalt --vnc --scale 6 --no-open screenshot.png
pebble emu-button --emulator basalt --vnc click select
```

## Project Structure

```
src/c/
  app_state.h        - Shared AppState struct, AppMessage keys, persist keys, module prototypes
  main.c             - Entry point, lifecycle, persistence, focus/Bluetooth/tick subscriptions
  comm.c             - AppMessage inbox/outbox handlers, connection check & watchdog
  input.c            - Button handlers, Watchface/Gesture Mode transitions, touch & wrist-flick input
  ui.c               - Layer layout, themes, fonts, marquee animation, volume overlay, error UI
  watchface.c/.h     - Watchface clock/date layout and inline Play/Pause indicator
src/pkjs/
  index.js           - PebbleKit JS bridge HTTP/HTTPS client, polling, AppMessage queue, Clay storage
  config.js          - Clay settings schema (Bridge Host/IP, Port, Use HTTPS, Watchface, UI, Timeouts)
  custom-clay.js     - Platform-aware Clay UI logic (touch vs. wrist-flick, Watchface sub-options)
bridge/
  bridge-index.js    - Express HTTP/HTTPS bridge server + Roon Core extension (`node-roon-api`)
  Dockerfile         - Node.js 24 Alpine container definition
  docker-compose.yml - Linux/NAS Compose file (`network_mode: "host"`, `PORT`, optional TLS mounts)
  docker-compose-win-mac.yml - Windows/macOS Compose file (`ROON_CORE_IP`, `PORT`, optional TLS mounts)
  package-roon_bridge.json   - Bridge npm dependencies
resources/           - App icons, dark/light Roon logos, Comfortaa-Bold clock font
package.json         - Pebble app manifest (`manifestVersion: 2`, `usesPermissions`, `messageKeys`, resources)
wscript              - Waf build script (bundles optional `dev_config.json` if present)
```

## Architecture & Important Invariants

1. **Manifest v2 Permissions (`package.json`):** This app uses `"manifestVersion": 2` with `"usesPermissions": ["LocalNetwork", "Internet"]`. Keep both permissions declared so PebbleKit JS can reach both local LAN IPs (`.local`, RFC1918, Tailscale) and user-configured HTTPS reverse proxy domains.
2. **Clay-Only vs. Watch Message Keys:** `bridge_ip`, `bridge_port`, and `bridge_https` are stored only in PKJS `localStorage` and are **not** sent to C over AppMessage. All watch-side settings must stay synchronized between `package.json` (`messageKeys`), `src/c/app_state.h` (`KEY_*`), `src/c/comm.c`, `src/pkjs/config.js`, and `src/pkjs/index.js`.
3. **Bridge Networking & Active-Zone Selection:**
   - The bridge listens on `process.env.PORT` (default `3000`) and optionally enables native HTTPS when `SSL_CERT_PATH` and `SSL_KEY_PATH` (plus optional `SSL_CA_PATH`) are set.
   - `GET /launch` jumps to the first actively playing Roon zone in alphabetical order (triggered on app open, waking from Watchface Mode into Control Mode, or reconnecting). `GET /status` preserves the currently selected zone during active use.
   - Keep `bridge_port` blank-safe in `src/pkjs/index.js` so reverse proxies on standard port `80`/`443` work without appending `:3000`.
4. **Aplite Memory Budget:** `aplite` has a strict 24 KB RAM limit; always check the `APLITE APP MEMORY USAGE` report from `pebble build` after modifying C code or resources.

## SDK Documentation

The official Pebble SDK documentation is available at https://developer.repebble.com.

- **Agent Index:** https://developer.repebble.com/llms.txt — machine-readable index of every documentation page with summaries, SDK versions, and platforms. Use this to discover relevant guides.
- **API Symbol Index:** https://developer.repebble.com/api-index.json — structured C/SDK symbol index for verifying exact function signatures, types, and platform availability.
- **Markdown Pages:** Append `.md` to any documentation URL (replacing the trailing `/` or `/index.html`) to fetch clean Markdown without HTML navigation clutter, e.g. `https://developer.repebble.com/guides/events-and-services/buttons.md`. Prefer `.md` when fetching docs.
- **AI Agents Guide:** https://developer.repebble.com/guides/ai-agents/ (`https://developer.repebble.com/guides/ai-agents.md`)
- **Official Pebble Agent Skill:** https://github.com/coredevices/pebble-watchface-agent-skill

Key Entry Points:
- https://developer.repebble.com/guides/events-and-services/buttons.md — Button handling
- https://developer.repebble.com/guides/user-interfaces/layers.md — UI foundations
- https://developer.repebble.com/guides/communication/using-pebblekit-js.md — PebbleKit JS & AppMessage

## Emulator Button Control

Control emulator buttons programmatically with `pebble emu-button`:

```bash
# Click a button (press and release)
pebble emu-button click select

# Long press (e.g., Play/Pause or Next/Previous track)
pebble emu-button click select --duration 800
pebble emu-button click up --duration 600

# Repeat clicks (e.g., double-click Select for Pause All, or adjust volume)
pebble emu-button click select --repeat 2 --interval 150
pebble emu-button click up --repeat 3 --interval 150
```

**Actions:** `click` (press & release, optional `--duration`), `push` (hold down), `release` (release all)  
**Buttons:** `back`, `up`, `select`, `down`

## AI Interaction & Code Review Guidelines

- Cross-check Pebble C APIs against the live SDK headers, `https://developer.repebble.com/api-index.json`, and `https://developer.repebble.com/llms.txt` (`.md` docs) rather than guessing function signatures or platform macros.
- After UI changes, inspect `pebble screenshot --emulator <platform> --scale 6 --no-open screenshot.png` and verify alignment, clipping, contrast (both Dark and Light themes), and Watchface vs. Control Mode layouts on both rectangular and round displays.
- When changing bridge or PKJS networking behavior, verify both HTTP and HTTPS URL construction (including blank ports, custom ports, and subpaths) as well as CORS headers.
- Do not commit `dev_config.json`, temporary screenshots, or `build/` outputs.
