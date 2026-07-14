"use strict";

const fs = require("fs");
const path = require("path");
const logger = require("./logger").child("config");

/**
 * Persistent plugin configuration.
 *
 * On an installed HCU plugin, the `/data` directory is mounted into the
 * container and survives plugin updates and restarts. When running the plugin
 * remotely from a developer machine, `./data` (relative to CWD) is used.
 *
 * The Miele OAuth client credentials (client ID / secret) and the user-issued
 * refresh / access tokens are kept here. They are written atomically.
 */

const DATA_DIR =
	process.env.DATA_DIR ||
	(fs.existsSync("/data") ? "/data" : path.join(process.cwd(), "data"));

const CONFIG_FILE = path.join(DATA_DIR, "config.json");

const DEFAULTS = Object.freeze({
	// OAuth2 client credentials issued by the Miele developer portal
	clientId: "",
	clientSecret: "",
	// VG (subsidiary) and language used by the API. Common: de-DE, en-GB.
	vg: "de-DE",
	// Polling interval used as a safety net in case the SSE stream drops.
	pollIntervalSec: 60,
	// SSE-based eventing is preferred; this can be turned off for debugging.
	useSse: true,
	// External LAN base URL for the OAuth redirect. The HCU exposes the
	// plugin's HTTP port directly to the LAN, so this is the same host the
	// browser uses to reach HCUweb plus the plugin port.
	publicBaseUrl: "",
	// Stored OAuth tokens. Refreshed on demand.
	tokens: null,
	// Per-deviceId display name overrides set by the user.
	friendlyNames: {},
	// Devices the user has explicitly disabled.
	disabledDevices: [],
	// Notification toggles.
	notifications: { programFinished: true, failure: true, doorOpen: true },
	// OTA update settings (see src/ota/). Auto + stable by default (OTA on).
	updates: { mode: "auto", channel: "stable", checkIntervalHours: 6 },
	// Anonymous technical telemetry (HPA). Opt-out: on by default. The endpoint
	// is an internal, non-configurable detail (see src/analytics/call-home.js).
	analytics: { enabled: true },
	// TCP port of the embedded HTTP server (OAuth callback + dashboard).
	// NOTE: on an installed HCU the externally reachable port is the one the
	// image EXPOSEs (8765); changing this only takes full effect together with a
	// matching image. See config-template description.
	httpPort: 8765,
});

/**
 * Normalises the HTTP port to a valid TCP port, defaulting to 8765.
 */
function normalizeHttpPort(v) {
	return clampInt(v, 1, 65535, 8765);
}

/**
 * Normalises the `updates` sub-config to valid values.
 */
function normalizeUpdates(u) {
	const src = u && typeof u === "object" ? u : {};
	return {
		// OTA is on by default: anything not explicitly "manual" is "auto".
		mode: src.mode === "manual" ? "manual" : "auto",
		channel: src.channel === "experimental" ? "experimental" : "stable",
		checkIntervalHours: clampInt(src.checkIntervalHours, 1, 168, 6),
	};
}

/**
 * Normalises the `analytics` sub-config to valid values.
 */
function normalizeAnalytics(a) {
	const src = a && typeof a === "object" ? a : {};
	// Opt-out: on unless explicitly disabled. No endpoint stored here.
	return { enabled: src.enabled !== false };
}

function clampInt(v, min, max, dflt) {
	const n = Number.parseInt(v, 10);
	if (!Number.isFinite(n)) return dflt;
	return Math.min(max, Math.max(min, n));
}

let cache = null;

function ensureDirSync() {
	try {
		fs.mkdirSync(DATA_DIR, { recursive: true });
	} catch (err) {
		logger.error("Failed to create data directory", { dir: DATA_DIR, err: String(err) });
	}
}

function load() {
	if (cache) return cache;
	ensureDirSync();
	try {
		if (fs.existsSync(CONFIG_FILE)) {
			const raw = fs.readFileSync(CONFIG_FILE, "utf8").replace(/^\uFEFF/, "");
			cache = { ...DEFAULTS, ...JSON.parse(raw) };
			cache.updates = normalizeUpdates(cache.updates);
			cache.analytics = normalizeAnalytics(cache.analytics);
			cache.httpPort = normalizeHttpPort(cache.httpPort);
			logger.info("Loaded persistent config", { file: CONFIG_FILE });
			return cache;
		}
	} catch (err) {
		logger.error("Failed to read config, falling back to defaults", { err: String(err) });
	}
	cache = { ...DEFAULTS, updates: normalizeUpdates(), analytics: normalizeAnalytics() };
	return cache;
}

function save() {
	if (!cache) return;
	ensureDirSync();
	const tmp = CONFIG_FILE + ".tmp";
	try {
		fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), "utf8");
		fs.renameSync(tmp, CONFIG_FILE);
		logger.debug("Saved persistent config");
	} catch (err) {
		logger.error("Failed to save config", { err: String(err) });
	}
}

function get() {
	return load();
}

function update(partial) {
	const cfg = load();
	Object.assign(cfg, partial);
	save();
	return cfg;
}

function isConfigured() {
	const cfg = load();
	return Boolean(
		cfg.clientId &&
			cfg.clientSecret &&
			cfg.tokens &&
			cfg.tokens.refresh_token,
	);
}

module.exports = {
	DATA_DIR,
	CONFIG_FILE,
	get,
	update,
	isConfigured,
	normalizeUpdates,
	normalizeAnalytics,
	normalizeHttpPort,
};
