# Miele Plugin for the Homematic IP Home Control Unit

A plugin for the [Homematic IP Connect API](https://github.com/homematicip/connect-api) that integrates Miele appliances (washer, dryer, dishwasher, oven, fridge, coffee machine, ...) with the Homematic IP HCU. Inspired by the [astrandb/miele](https://github.com/astrandb/miele) Home Assistant integration.

The plugin runs locally on the HCU as a container. Communication with Miele appliances is done through Miele's official **3rd Party API** (OAuth2 + REST + Server-Sent Events), so an internet connection is required. Any appliance that appears in the Miele app is supported.

## Features

- 🔐 **OAuth2 with PKCE** flow built into the plugin's embedded HTTP server. No copy-pasting tokens.
- 🔄 **Realtime updates** via Miele's Server-Sent Events stream, with a polling fallback.
- 🧰 **Rich configuration page** in HCUweb (Client ID, Client Secret, locale, polling, public base URL, disconnect button, ...).
- 🛠 **Built-in HTML debug dashboard** with live appliance state, raw JSON, recent log lines and an auto-refresh toggle.
- 🔁 **Bidirectional control**: read appliance state and switch them on/off (where Miele allows it).
- 🌍 **Localised** in German and English.
- 💾 **Persistent state** in the HCU's `/data` directory (preserved across plugin updates).

## What gets mapped

Each Miele appliance is exposed as a single HmIP plugin device with these features:

| Miele field | HmIP feature |
|---|---|
| `state.status` (running/idle) | `switchState` |
| `state.temperature` | `actualTemperature` |
| `state.targetTemperature` | `setPointTemperature` |
| online/offline | `maintenance.unreach` |

`switchState` is also writable: turning a device on sends `powerOn`, turning it off sends `powerOff` to Miele's API. Whether the appliance accepts these actions depends on its current state — Miele's "Mobile Control" must be enabled on the appliance.

## Project layout

```
.
├── Dockerfile              # ARM64 image for installation on the HCU
├── package.json
├── public/
│   ├── index.html          # landing page
│   └── dashboard.html      # debug dashboard
├── src/
│   ├── index.js            # entrypoint / orchestrator
│   ├── config.js           # persistent /data config
│   ├── logger.js           # leveled logger + ring buffer
│   ├── hcu/
│   │   ├── client.js       # WebSocket client to the HCU Connect API
│   │   └── config-template.js
│   ├── http/
│   │   └── server.js       # OAuth callback + dashboard
│   └── miele/
│       ├── oauth.js        # PKCE flow + token refresh
│       ├── api.js          # REST + SSE client
│       └── mapping.js      # Miele → HmIP feature mapping
└── README.md
```

## Prerequisites

1. An HCU running firmware **1.4.7+** with developer mode enabled.
2. A Miele user account with at least one connected appliance (see https://www.miele.com).
3. **Miele 3rd Party API credentials** (Client ID + Client Secret) from [developer.miele.com](https://developer.miele.com). Configure the redirect URI as:

   ```
   https://hcu1-XXXX.local:8765/oauth/callback
   ```

   (Replace `hcu1-XXXX` with your HCU's SGTIN suffix and adjust the port if you change `HTTP_PORT`.)

## Running locally during development

```bash
npm install
node src/index.js de.example.miele.plugin hcu1-XXXX.local ./authtoken.txt
```

Then open `http://localhost:8765/` in your browser. After saving Client ID / Client Secret on the plugin page in HCUweb, click *Authorize with Miele* on the landing page to complete the OAuth flow.

How to obtain `authtoken.txt` and run plugins remotely is described in the [HCU Connect API docs](https://github.com/homematicip/connect-api/releases/latest).

## Building and installing on the HCU

```bash
# 1. Build the ARM64 image. Make sure Docker BuildKit is enabled.
docker build --platform=linux/arm64 -t miele-plugin:1.0.0 .

# 2. Save and gzip the image.
docker save miele-plugin:1.0.0 | gzip > miele-plugin-1.0.0.tar.gz
```

Open HCUweb → developer mode → *Install plugin* and upload `miele-plugin-1.0.0.tar.gz`. After installation:

1. Open the Miele plugin's settings page in HCUweb.
2. Paste your **Client ID** and **Client Secret**.
3. Set **Public base URL** to `https://hcu1-XXXX.local:8765` (the address that's reachable from your phone/PC).
4. Save.
5. Click *Authorize with Miele*, complete the consent screen.
6. Your appliances will appear in the HCU inbox. Include them.

## Configuration reference

| Field | Description |
|---|---|
| `Client ID` / `Client Secret` | Issued at developer.miele.com. |
| `Subsidiary (VG)` | Locale used by the Miele API. Default `de-DE`. |
| `Public base URL` | The plugin's HTTP server URL reachable on your LAN. Used as the base for the OAuth redirect URI. |
| `Polling interval (s)` | Safety-net polling when the SSE stream is not available (15–600 s). |
| `Use realtime events (SSE)` | Subscribe to Miele's event stream for instant updates. |
| `Disconnect Miele account` | Set to true and save to wipe stored tokens. |

## Debug dashboard

Open `https://hcu1-XXXX.local:8765/dashboard` (or whatever you set as the public base URL). The dashboard shows:

- Plugin status (configured? token expiry? SSE on?)
- Each discovered appliance with its current `switchState` / temperature / `included` flag
- The full raw Miele JSON behind a foldable section
- The last 200 log lines, color-coded by level
- Auto-refresh toggle (every 5 s)

## Limitations

- Miele appliances do not expose a permanent local API today, so an internet connection to Miele's cloud is required.
- The set of accepted actions changes depending on appliance state. The plugin reports failures back via `ControlResponse.error`.
- Localised state strings (program names, etc.) come from Miele and depend on the configured `vg`.

## License

Apache-2.0. See `LICENSE` for details.
