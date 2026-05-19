# Miele Plugin für die Homematic IP Home Control Unit

[🇩🇪 Deutsch](#deutsch) · [🇬🇧 English](#english)

---

## Deutsch

Ein Plugin für die [Homematic IP Connect API](https://github.com/homematicip/connect-api), das Miele Hausgeräte (Waschmaschine, Trockner, Geschirrspüler, Backofen, Kühlschrank, Kaffeemaschine …) in die Homematic IP HCU integriert. Inspiriert von der [astrandb/miele](https://github.com/astrandb/miele) Home Assistant Integration.

Das Plugin läuft als Container direkt auf der HCU. Die Kommunikation mit den Geräten erfolgt über Mieles offizielle **3rd Party API** (OAuth2 + REST + Server-Sent Events) — eine aktive Internetverbindung ist daher zwingend erforderlich. Alle Geräte, die in der Miele App erscheinen, werden unterstützt.

### Funktionen

- 🔐 **OAuth2 mit PKCE** direkt im eingebauten HTTP-Server. Kein manuelles Token-Handling.
- 🔄 **Echtzeit-Updates** über Mieles SSE-Stream, mit Polling-Fallback.
- 🧰 **Umfangreiche Konfigurationsseite** in HCUweb (Client ID, Client Secret, Locale, Polling, öffentliche Basis-URL, Trennen-Button …).
- 📲 **Push-Benachrichtigungen** in die Homematic IP App: „Programm fertig", neue Störung, Tür länger offen — pro Kategorie ein-/ausschaltbar.
- 🛠 **Pro-Gerät-Konfiguration**: jedes Gerät kann einzeln aktiviert/deaktiviert und mit einem eigenen Anzeigenamen versehen werden.
- 🖥 **HTML-Debug-Dashboard** mit Live-Status, Restzeit, Programmname, allen Temperaturzonen, Roh-JSON, letzten Logzeilen und Test-Push-Knopf.
- 🔁 **Bidirektional**: Status lesen und Geräte ein-/ausschalten (sofern Miele es zulässt).
- 🌍 **Mehrsprachig** (Deutsch / Englisch).
- 💾 **Persistente Daten** im `/data`-Verzeichnis der HCU (überlebt Plugin-Updates).
- 🔇 **Status-Event-Deduplikation**: identische Updates werden nicht mehrfach an die HCU geschickt.

### Was wird gemappt

Jedes Miele-Gerät wird als ein HmIP-Plugin-Device mit folgenden Features bereitgestellt:

| Miele-Feld | HmIP-Feature |
|---|---|
| `state.status` (running/idle) | `switchState` |
| `state.temperature` | `actualTemperature` |
| `state.targetTemperature` | `setPointTemperature` |
| `state.remainingTime` (>0) | `onTime` (in Sekunden) |
| online/offline / Störung | `maintenance.unreach` / `maintenance.sabotage` |

`switchState` ist auch schreibbar: einschalten sendet `powerOn`, ausschalten `powerOff` an die Miele-API. Ob das Gerät die Aktion akzeptiert, hängt vom aktuellen Zustand ab — die „Mobile Steuerung" muss am Gerät aktiviert sein.

### Voraussetzungen

1. Eine HCU mit Firmware **1.4.7+** und aktiviertem Entwicklermodus.
2. Ein Miele-Konto mit mindestens einem verbundenen Gerät (siehe https://www.miele.com).
3. **Miele 3rd Party API Zugangsdaten** (Client ID + Client Secret) aus dem [Miele Entwicklerportal](https://developer.miele.com). Im Portal als Redirect-URI hinterlegen:

   ```
   https://hcu1-XXXX.local:8765/oauth/callback
   ```

   (`hcu1-XXXX` durch das SGTIN-Suffix der eigenen HCU ersetzen, ggf. den Port anpassen, wenn `HTTP_PORT` geändert wurde.)

### Lokale Entwicklung

```bash
npm install
node src/index.js de.example.miele.plugin hcu1-XXXX.local ./authtoken.txt
```

Anschließend `http://localhost:8765/` im Browser öffnen. Nach dem Speichern von Client ID / Client Secret auf der Plugin-Seite in HCUweb auf der Landing Page auf *Bei Miele anmelden* klicken, um den OAuth-Flow abzuschließen.

Wie `authtoken.txt` erzeugt und Plugins remote betrieben werden, ist in der [HCU Connect API Dokumentation](https://github.com/homematicip/connect-api/releases/latest) beschrieben.

### Build und Installation auf der HCU

```bash
# 1. ARM64-Image bauen (Docker BuildKit muss aktiv sein).
docker build --platform=linux/arm64 -t miele-plugin:1.1.0 .

# 2. Image speichern und gzippen — Ablage immer im AB/-Ordner.
docker save miele-plugin:1.1.0 | gzip > AB/hmip-hcu-miele-1.1.0.tar.gz
```

In HCUweb → Entwicklermodus → *Plugin installieren* das tar.gz hochladen. Danach:

1. Plugin-Einstellungsseite in HCUweb öffnen.
2. **Client ID** und **Client Secret** eintragen.
3. **Öffentliche Basis-URL** auf `https://hcu1-XXXX.local:8765` setzen (die Adresse, die im LAN erreichbar ist).
4. Speichern.
5. *Bei Miele anmelden* anklicken und den Consent-Screen abschließen.
6. Geräte erscheinen in der Inbox der HCU und können eingebunden werden.

### Konfigurations-Referenz

| Feld | Beschreibung |
|---|---|
| `Client ID` / `Client Secret` | Aus dem Miele-Entwicklerportal. |
| `Vertriebsgesellschaft (VG)` | Sprach-/Länderkennung der Miele API. Default `de-DE`. |
| `Öffentliche Basis-URL` | LAN-erreichbare URL des Plugins, Basis für die Redirect-URI. |
| `Redirect-URI` | Wird angezeigt, sobald die Basis-URL gesetzt ist. Genau diese URL im Miele-Entwicklerportal hinterlegen. |
| `Polling-Intervall (s)` | Fallback-Polling wenn SSE nicht verfügbar (15–600 s). |
| `Echtzeit-Events (SSE)` | Server-Sent-Events für sofortige Updates abonnieren. |
| `Benachrichtigung wenn Programm fertig` | Push-Nachricht senden, wenn ein Gerät sein Programm beendet. |
| `Benachrichtigung bei Störungen` | Push-Nachricht senden, wenn ein Gerät eine Störung meldet. |
| `Benachrichtigung bei offener Tür` | Push-Nachricht senden, wenn ein laufendes Gerät die Tür meldet. |
| Pro-Gerät: `Aktiv` | Gerät aus der HCU-Sicht deaktivieren, ohne es bei Miele zu entkoppeln. |
| Pro-Gerät: `Anzeigename` | Überschreibt den im HCUweb / der App angezeigten Namen. |
| `Miele-Konto trennen` | Auf true setzen und speichern, um alle Tokens zu löschen. |

### Debug-Dashboard

`https://hcu1-XXXX.local:8765/dashboard` öffnen (oder die hinterlegte Basis-URL). Das Dashboard zeigt:

- Plugin-Status (konfiguriert? Token-Ablauf? SSE aktiv? aktive Push-Trigger)
- Jedes Gerät mit `switchState`, Programmname und Phase, Restzeit, Laufzeit, allen Temperaturzonen, Soll-Werten, Pills für *eingebunden / deaktiviert / Störung / Tür offen*
- Komplettes Roh-JSON pro Gerät hinter einem Toggle
- Letzte 200 Logzeilen, farblich nach Level
- *Test-Push senden*-Knopf, um die Verbindung zur Homematic IP App zu prüfen
- Auto-Refresh-Schalter (5 s)

### Einschränkungen

- Miele bietet aktuell keine permanente lokale API, eine Internetverbindung zur Miele-Cloud ist Pflicht.
- Welche Aktionen ein Gerät akzeptiert, hängt vom aktuellen Zustand ab. Fehler werden über `ControlResponse.error` zurückgemeldet.
- Lokalisierte Strings (Programmnamen, Phasen) liefert Miele direkt und richten sich nach der konfigurierten `vg`.

### Lizenz

Apache-2.0. Details siehe `LICENSE`.

---

## English

A plugin for the [Homematic IP Connect API](https://github.com/homematicip/connect-api) that integrates Miele appliances (washer, dryer, dishwasher, oven, fridge, coffee machine, ...) with the Homematic IP HCU. Inspired by the [astrandb/miele](https://github.com/astrandb/miele) Home Assistant integration.

The plugin runs locally on the HCU as a container. Communication with Miele appliances is done through Miele's official **3rd Party API** (OAuth2 + REST + Server-Sent Events), so an internet connection is required. Any appliance that appears in the Miele app is supported.

### Features

- 🔐 **OAuth2 with PKCE** built into the plugin's embedded HTTP server. No copy-pasting tokens.
- 🔄 **Realtime updates** via Miele's Server-Sent Events stream, with polling fallback.
- 🧰 **Rich configuration page** in HCUweb (Client ID, Client Secret, locale, polling, public base URL, disconnect button, ...).
- 📲 **Push notifications** to the Homematic IP smartphone app: "program finished", new failure, door left open — per-category toggle.
- 🛠 **Per-device configuration**: each appliance can be enabled/disabled individually and given a custom display name.
- 🖥 **HTML debug dashboard** with live state, remaining time, program name, all temperature zones, raw JSON, recent log lines and a test-push button.
- 🔁 **Bidirectional control**: read appliance state and switch them on/off (where Miele allows it).
- 🌍 **Localised** in German and English.
- 💾 **Persistent state** in the HCU's `/data` directory (preserved across plugin updates).
- 🔇 **Status-event deduplication**: identical updates are not re-sent to the HCU.

### What gets mapped

Each Miele appliance is exposed as a single HmIP plugin device with these features:

| Miele field | HmIP feature |
|---|---|
| `state.status` (running/idle) | `switchState` |
| `state.temperature` | `actualTemperature` |
| `state.targetTemperature` | `setPointTemperature` |
| `state.remainingTime` (>0) | `onTime` (seconds) |
| online/offline / failure | `maintenance.unreach` / `maintenance.sabotage` |

`switchState` is also writable: turning a device on sends `powerOn`, turning it off sends `powerOff`. Whether the appliance accepts these actions depends on its current state — Miele's "Mobile Control" must be enabled on the appliance.

### Prerequisites

1. An HCU running firmware **1.4.7+** with developer mode enabled.
2. A Miele user account with at least one connected appliance (see https://www.miele.com).
3. **Miele 3rd Party API credentials** (Client ID + Client Secret) from [developer.miele.com](https://developer.miele.com). Configure the redirect URI as:

   ```
   https://hcu1-XXXX.local:8765/oauth/callback
   ```

   (Replace `hcu1-XXXX` with your HCU's SGTIN suffix and adjust the port if you change `HTTP_PORT`.)

### Running locally during development

```bash
npm install
node src/index.js de.example.miele.plugin hcu1-XXXX.local ./authtoken.txt
```

Then open `http://localhost:8765/` in your browser. After saving Client ID / Client Secret on the plugin page in HCUweb, click *Authorize with Miele* on the landing page to complete the OAuth flow.

How to obtain `authtoken.txt` and run plugins remotely is described in the [HCU Connect API docs](https://github.com/homematicip/connect-api/releases/latest).

### Building and installing on the HCU

```bash
# 1. Build the ARM64 image. Make sure Docker BuildKit is enabled.
docker build --platform=linux/arm64 -t miele-plugin:1.1.0 .

# 2. Save and gzip the image — keep release artifacts under AB/.
docker save miele-plugin:1.1.0 | gzip > AB/hmip-hcu-miele-1.1.0.tar.gz
```

Open HCUweb → developer mode → *Install plugin* and upload the tar.gz. After installation:

1. Open the Miele plugin's settings page in HCUweb.
2. Paste your **Client ID** and **Client Secret**.
3. Set **Public base URL** to `https://hcu1-XXXX.local:8765` (the address that's reachable from your phone/PC).
4. Save.
5. Click *Authorize with Miele*, complete the consent screen.
6. Your appliances will appear in the HCU inbox. Include them.

### Configuration reference

| Field | Description |
|---|---|
| `Client ID` / `Client Secret` | Issued at developer.miele.com. |
| `Subsidiary (VG)` | Locale used by the Miele API. Default `de-DE`. |
| `Public base URL` | The plugin's HTTP server URL reachable on your LAN; basis for the OAuth redirect URI. |
| `Redirect URI` | Shown read-only once the base URL is set. Use exactly this value in the Miele developer portal. |
| `Polling interval (s)` | Safety-net polling when the SSE stream is not available (15–600 s). |
| `Use realtime events (SSE)` | Subscribe to Miele's event stream for instant updates. |
| `Notify when a program is finished` | Send a push message when an appliance finishes its current program. |
| `Notify on failures` | Send a push message when an appliance reports a failure. |
| `Notify on open door` | Send a push message when a running appliance reports the door is left open. |
| Per-device: `Active` | Hide an appliance from the HCU side without unlinking it from Miele. |
| Per-device: `Display name` | Override the device label shown in HCUweb and the smartphone app. |
| `Disconnect Miele account` | Set to true and save to wipe stored tokens. |

### Debug dashboard

Open `https://hcu1-XXXX.local:8765/dashboard` (or whatever you set as the public base URL). The dashboard shows:

- Plugin status (configured? token expiry? SSE on? active push triggers)
- Each appliance with its current `switchState`, program name and phase, remaining time, elapsed time, all temperature zones, target values, and pills for *included / disabled / failure / door open*
- The full raw Miele JSON behind a foldable section
- The last 200 log lines, color-coded by level
- *Send test push* button to verify the Homematic IP app pipeline
- Auto-refresh toggle (every 5 s)

### Limitations

- Miele appliances do not expose a permanent local API today, so an internet connection to Miele's cloud is required.
- The set of accepted actions changes depending on appliance state. The plugin reports failures back via `ControlResponse.error`.
- Localised state strings (program names, etc.) come from Miele and depend on the configured `vg`.

### License

Apache-2.0. See `LICENSE` for details.
