> 🇬🇧 English | [🇩🇪 Deutsch](README.de.md)

<p align="center">
  <img src="icon.svg" alt="hmip-hcu-miele icon" width="128" height="128"/>
</p>

# HMIP HCU Plugin: Miele

📦 **[Download hmip-hcu-miele-1.3.0.tar.gz](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases/latest/download/hmip-hcu-miele-1.3.0.tar.gz)** — install via HCUweb → *Developer mode → Plugins → Install from file*.

GitHub: <https://github.com/fabiorenner-hub/hmip-hcu-miele>

A Homematic IP HCU plugin that integrates Miele appliances (oven, dishwasher,
washer, dryer, fridge, coffee machine, etc.) with the Homematic IP system via
the Miele 3rd-Party Cloud API. Includes a configuration page and an HTML
debug dashboard.

## Support

If this plugin is useful to you, please consider a small donation — it helps
me keep the lights on while building more HCU plugins:
[Donate via PayPal](https://www.paypal.com/donate/?hosted_button_id=JPZRATUUHRT5C).

## Install on your HCU

1. Download `hmip-hcu-miele-<version>.tar.gz` from the
   [Releases](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases).
2. In HCUweb open *Developer mode → Install plugin* and upload the tar.gz.
3. Open the Miele plugin's settings page in HCUweb.
4. Paste your **Client ID** and **Client Secret** (from
   [developer.miele.com](https://developer.miele.com)).
5. Set **Public base URL** to `https://hcu1-XXXX.local:8765` (the address that's
   reachable from your phone/PC).
6. Save, click *Authorize with Miele*, complete the consent screen.
7. Your appliances appear in the HCU inbox.

## Automatic updates (OTA)

From 1.3.0 the plugin can update itself over the air, so you don't have to
rebuild and re-upload the image for every new version.

- **On by default** on the **stable** channel. New stable releases are picked up
  automatically and installed with a restart.
- The **Updates** panel in the debug dashboard shows the current version, the
  latest available version and a live progress bar during install. You can also
  switch to the **experimental** channel or set the mode to manual there.
- Updates are safe: the image always ships a bootstrap loader that verifies the
  downloaded payload (SHA-256), protects against crash loops and automatically
  rolls back to the built-in image version if a payload fails to start.
- A brand-new appliance still needs a one-time manual install of the `.tar.gz`
  (the HCU has no auto-installer); after that, updates are automatic.

## Build it yourself

```powershell
./build.ps1   # Windows
```

```bash
chmod +x build.sh
./build.sh    # macOS / Linux
```

## Configuration reference

| Field                         | Description                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| Client ID / Client Secret     | Issued at developer.miele.com.                                                           |
| Subsidiary (VG)               | Locale used by the Miele API. Default `de-DE`.                                           |
| Public base URL               | The plugin's HTTP server URL reachable on your LAN; basis for the OAuth redirect URI.    |
| Redirect URI                  | Shown read-only once the base URL is set. Use exactly this value in the Miele portal.    |
| Polling interval (s)          | Safety-net polling when the SSE stream is not available (15..600 s).                     |
| Use realtime events (SSE)     | Subscribe to Miele's event stream for instant updates.                                   |
| Notify on program finished    | Send a push message when an appliance finishes its current program.                      |
| Notify on failures            | Send a push message when an appliance reports a failure.                                 |
| Notify on open door           | Send a push message when a running appliance reports the door is left open.              |
| Per-device: Active            | Hide an appliance from the HCU side without unlinking it from Miele.                     |
| Per-device: Display name      | Override the device label shown in HCUweb and the smartphone app.                        |
| Disconnect Miele account      | Set to true and save to wipe stored tokens.                                              |

## Limitations

- Miele appliances do not expose a permanent local API today, so an internet
  connection to Miele's cloud is required.
- The set of accepted actions changes depending on appliance state. The
  plugin reports failures back via `ControlResponse.error`.
- Localised state strings (program names, etc.) come from Miele and depend
  on the configured `vg`.

## Author

Issued by **Fabio Renner**.

### Third-party components

- Uses the official [Miele 3rd-Party Cloud API](https://www.miele.com/developer/) under OAuth2.
- Miele and all appliance brand names are trademarks of Miele & Cie. KG; this plugin is not affiliated with or endorsed by Miele.
- Built against the [Homematic IP Connect API 1.0.1](https://github.com/homematicip/connect-api) by eQ-3.

## License

Apache-2.0
