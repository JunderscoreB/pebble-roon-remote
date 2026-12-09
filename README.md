# Pebble Roon Remote

![Banner](https://roon-community-uploads.s3.amazonaws.com/original/3X/1/8/18a68b9c52c9cd1d4eecbc934e78ec0501a325d6.jpeg)

Control your Roon music endpoints directly from your wrist. This app works with the Pebble web services and connects to your local Roon Core via a lightweight bridge extension.

### ⌚ Features
* **Customizable Track/Volume Controls:** Map your Up/Down buttons to instantly control volume (with a seamless quick-flash UI overlay) or change tracks.
* **Advanced Touch Support:** Capacitive touch support for Pebble Time 2 and Pebble Round 2. Tap anywhere to Play/Pause, touch and hold to Pause All, hold and swipe for volume control, or use multi-directional swipes to change tracks and zones. Includes a safety toggle to disable touch.
* **Smart Zone Selection:** Automatically jumps to the first actively playing Roon endpoint (alphabetically if multiple zones are playing) whenever you open the app or enter Control Mode, and lets you view and cycle through zones with rapid, debounced updates.
* **Live Metadata:** See Artist, Track, and Zone Name in real-time.
* **UI Customization:** Choose your preferred font size and toggle marquee scrolling for long track names.
* **Smart Timeouts:** Preserve battery with customizable idle and disconnect timeouts that automatically exit the app or return to Watchface Mode when inactive.
* **Watchface Mode:** Mimics the companion watchface with an inline Play/Pause clock indicator so you can see the time and playback status at a glance while preventing accidental touches.
* **Flexible Networking & HTTPS:** Supports custom bridge ports, HTTPS via reverse proxy or native Docker TLS (compatible with Gravel on GrapheneOS), and modern Pebble SDK manifest v2 permissions.
* **Low Latency:** Optimized for instant feedback using the PebbleDict API and optimistic UI rendering for Play/Pause and Volume controls.

### 🚀 [Download Latest Version](https://github.com/JunderscoreB/pebble-roon-remote/releases/latest)
### 💬 [Join the Roon Community Discussion](https://community.roonlabs.com/t/pebble-smartwatch-app-and-corresponding-roon-extension/313874)

---

### How to Install

#### 1. Install the Bridge
This app requires a lightweight server to talk to Roon.

1. Download the `bridge` folder from this repository to your computer or NAS (works perfectly on setups like a QNAP NAS).
2. **Using Docker (Recommended, Node.js 24 Alpine):** Open a terminal in the `bridge` folder and start the server with a single command:
    ```bash
    docker compose up -d --build
    ```
3. **Running Natively (Alternative):** If you prefer not to use Docker, ensure you have Node.js (v20+ / v24 LTS recommended) and Git installed on your machine. Open a terminal in the `bridge` folder, run `npm install`, and then start it with `npm start`.
4. Enable the extension in your Roon Settings (**Settings** -> **Extensions**).

#### 2. Install the Watch App
You can install the app directly from the Rebble App Store or manually sideload it.

**Option A: App Store (Recommended)**
* Simply click here from your smartphone to install directly to your watch: **[Download from Pebble App Store](https://apps.repebble.com/roon-remote-for-pebble_696edc515cd4fc0009ce6f5c)**

**Option B: Sideloading (Alternative)**
1. Download the `.pbw` file from the [Releases Page](https://github.com/JunderscoreB/pebble-roon-remote/releases).
2. Open the file on your phone. If you have the Pebble App installed, it will prompt you to load the app package onto your watch.

#### 3. Configure
1. Open the **Pebble App** (or **Gravel**) on your smartphone and go to the **Apps** tab.
2. Find **Roon Remote** in the list and tap the **Settings** (gear) icon.
3. Enter your **Bridge Host / IP**, **Bridge Port** (leave blank for standard port 80/443 behind a reverse proxy), and toggle **Use HTTPS** if needed.
4. Choose your desired UI settings (Font Size, Scroll) and Timeouts, then tap **Save to Watch**.

#### Custom Port & HTTPS (Optional)
* **Custom Port:** Port `3000` is used by default. To avoid conflicts with services like Grafana, set the `PORT` environment variable before starting Docker (or edit `PORT` in `docker-compose.yml`):
  ```bash
  PORT=3780 docker compose up -d --build
  ```
  Then enter the same port under **Bridge Port** in the watchapp settings.
* **HTTPS via Reverse Proxy (Recommended for Gravel / GrapheneOS):** Place your preferred reverse proxy (Caddy, Nginx Proxy Manager, Traefik, or Tailscale Serve) with a trusted TLS certificate in front of the bridge (pointing to `http://localhost:<PORT>`). In the watchapp settings, enter your domain under **Bridge Host / IP**, leave **Bridge Port** blank (or enter `443`), and enable **Use HTTPS**.
* **Native HTTPS in Docker:** You can also terminate TLS directly in the bridge by mounting a certificate and private key and setting `SSL_CERT_PATH` and `SSL_KEY_PATH` (plus optional `SSL_CA_PATH`) in `docker-compose.yml` (commented examples are included in both Compose files). Note that Android/GrapheneOS requires a certificate trusted by the device (e.g., Let's Encrypt or an installed local CA).

---

### 🕹️ Controls

**Touchscreen Gestures (Pebble Time 2 / Round 2):**
* **Tap Screen:** Play / Pause (or dismiss the Volume overlay when shown).
* **Touch & Hold (600ms) & Release:** Pause All Zones.
* **Hold (400ms) & Drag Up / Down:** Adjust Volume (then swipe up/down while the Volume overlay is shown for follow-up steps).
* **Swipe Left / Right:** Next / Previous Track.
* **Swipe Up / Down:** Next / Previous Zone.
* **Tap Top-Left `<` (or Second Wrist Flick in Watchface Mode):** Exit Gesture Mode back to the idle Watchface.

**Hardware Buttons:**
* **Select (Short Press):** Toggle between **Track Mode** and **Zone Mode**.
* **Select (Long Press):** Play / Pause.
* **Select (Double Click):** Pause All Zones.
* **Up / Down (Short Press):** Adjust Volume (displays a dedicated visual overlay).
* **Up / Down (Long Press):** Previous / Next Track.
* **Up / Down (Zone Mode):** Cycle through available Roon Zones.

> **Pro Tip for App Timeouts:** For the best experience, assign Roon Remote to a **Quick Launch** button or button-combo on your watch (Watch Settings -> Quick Launch). When the inactivity timeout triggers, the app will gracefully exit directly to your watchface instead of the Pebble app menu!

---

### 🛠 For Developers

To test this watchapp locally without hardcoding your Roon Bridge IP address into the source code:

1. Copy the `dev_config.example.json` file in the root directory and rename it to `dev_config.json`.
2. Update the `"ip"` field inside `dev_config.json` with your bridge's IP address.
3. Run `pebble build`. Webpack will automatically bundle this IP into your build!

> **Note:** `dev_config.json` is safely ignored by Git so your local network details will remain private. Legacy platforms such as the original architecture (Aplite platform) will fall back gracefully to monochromatic rendering layouts using target native definitions like `GColorWhite` and `GColorBlack`.

#### 🤖 Building with AI Agents
This repository follows the official [RePebble Building with AI Agents Guide](https://developer.repebble.com/guides/ai-agents/) and includes preconfigured project instruction files for AI coding assistants (such as Claude Code, Cursor, Codex, and Antigravity):

* **Project Instructions:** [AGENTS.md](AGENTS.md) (shared instructions for build, emulator, screenshot verification, architecture, and SDK constraints), [CLAUDE.md](CLAUDE.md) (`@AGENTS.md`), and [.cursor/rules/pebble.mdc](.cursor/rules/pebble.mdc) (always-applied Cursor rule).
* **Pebble Docs for Agents:** Agents should consult the machine-readable documentation index at [developer.repebble.com/llms.txt](https://developer.repebble.com/llms.txt), the C API index at [developer.repebble.com/api-index.json](https://developer.repebble.com/api-index.json), and append `.md` to any guide URL (e.g., `https://developer.repebble.com/guides/events-and-services/buttons.md`) to read clean Markdown documentation.
* **Official Pebble Agent Skill:** For bootstrapping or extending workflows, you can also install Core Devices' official [pebble-watchface-agent-skill](https://github.com/coredevices/pebble-watchface-agent-skill).
* **AI-Assisted Development Disclosure:** Portions of this codebase (including bridge and watchapp optimizations) were developed and refined with the assistance of generative AI coding tools and verified using the Pebble SDK (`pebble build`, emulator testing, and hardware verification).
