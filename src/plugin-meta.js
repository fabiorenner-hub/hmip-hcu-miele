"use strict";

/**
 * The single place that holds project-specific identifiers. Everything else
 * (OTA, analytics, build scripts) reads from here instead of hard-coding.
 *
 * NOTE: this repo is plain CommonJS (no TypeScript build), so this is the JS
 * equivalent of the reference `src/plugin/pluginMeta.ts`.
 */

// The plugin id must match the one the image ships in its metadata LABEL and
// uses for the HCU handshake. This plugin has shipped as de.example.miele.plugin
// since 1.0.0, so we keep it (identity beats the family-namespace guideline).
const PLUGIN_ID = "de.example.miele.plugin";
const GITHUB_REPO = "fabiorenner-hub/hmip-hcu-miele"; // owner/repo
const ENV_PREFIX = "MIELE"; // env vars: MIELE_DATA_DIR, MIELE_OTA_ACTIVE, ...
const DASHBOARD_PORT = 8765; // existing HTTP/OAuth port; unique vs the port registry

module.exports = { PLUGIN_ID, GITHUB_REPO, ENV_PREFIX, DASHBOARD_PORT };
