# Changelog

All notable changes to this project are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## 1.3.1

- Maintenance: internal robustness improvements and refinements to the
  over-the-air update handling.

## 1.3.0

- **Automatic over-the-air updates (OTA).** The plugin can now update itself
  from GitHub releases. On by default on the **stable** channel; an
  **experimental** channel and a manual mode are available in the dashboard.
- **Bootstrap loader** that boots either the built-in image or a staged OTA
  payload, with SHA-256 verification, crash-loop protection and automatic
  rollback to the image if a payload fails to start.
- **Live update panel** in the debug dashboard: current vs. latest version,
  channel/mode switches, and a progress bar with a proper installing → restarting
  → done flow (no more "failed to fetch" while the plugin restarts).

## 1.2.2

- Docs polish: README rewritten cleanly in UTF-8 to fix mojibake on the GitHub
  repo page.

## 1.2.1

- Plugin icon shown in HCUweb (image label), cleaner description.

## 1.2.0

- Plugin icon, GitHub link and donation hint added to the plugin metadata,
  README and HCU description.

## 1.1.0

- Program/remaining-time mapping, push notifications (program finished, failure,
  door open), per-device configuration, and status-event deduplication.

## 1.0.0

- Initial release: Miele appliances via the Miele 3rd-Party Cloud API, OAuth2,
  configuration page and HTML debug dashboard.
