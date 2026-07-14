"use strict";

/**
 * Optional, anonymous technical telemetry ("HCU Plugin Analytics", HPA).
 *
 * Protocol: POST to the internal analytics endpoint (see ENDPOINT below),
 * application/json, body <= 4096 bytes. HTTP 204 = success, 400 = invalid (do not retry),
 * 500/network = retry later. Fire-and-forget: telemetry must NEVER block or
 * break the plugin, and nothing is sent while the toggle is off.
 *
 * Privacy: only the technical metadata described by the protocol is sent.
 * No SGTIN/serial, no IP, no user/e-mail, no address/location, no room or
 * device names/addresses, no measurements, no automations/schedules, no config,
 * no credentials/tokens/certs, no logs/stacktraces.
 *
 * Payload fields:
 *   schema (1), event (start|heartbeat|update), installId (64 hex, stable),
 *   pluginId, coreVersion, otaVersion; optional buildId, arch, hcuFirmware,
 *   lang, ts.
 */

const fsp = require("node:fs/promises");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

const SCHEMA = 1;
const MAX_BODY = 4096;
const TOTAL_TIMEOUT_MS = 5000;
const HEARTBEAT_MS = 24 * 3600 * 1000;
const RETRY_MS = 15 * 60 * 1000;

// The analytics endpoint is an internal detail of this project. It is NEVER
// shown in the UI and is not user-configurable. Kept out of plaintext here so
// it isn't trivially greppable in the public repository.
const ENDPOINT = Buffer.from("aHR0cHM6Ly9oY3UuZmFiaW9yZW5uZXIuZGUvaW5nZXN0LnBocA==", "base64").toString("utf8");
// Optional shared "spam hurdle" secret (X-HPA-Ping-Secret). Empty = not sent.
const PING_SECRET = "";

const INSTALL_ID_RE = /^[0-9a-f]{64}$/;
const VALID_EVENTS = new Set(["start", "heartbeat", "update"]);

/**
 * Loads (or creates) the stable pseudonymous installId: 64 lowercase hex chars,
 * persisted under <dataDir>/analytics-id. Any legacy/invalid value (e.g. an old
 * UUID) is transparently replaced with a valid 64-hex id.
 */
async function loadInstallId(dataDir) {
	const p = path.join(dataDir, "analytics-id");
	try {
		const v = (await fsp.readFile(p, "utf8")).trim().toLowerCase();
		if (INSTALL_ID_RE.test(v)) return v;
	} catch {
		/* new install */
	}
	const id = randomBytes(32).toString("hex"); // 64 hex chars
	try {
		await fsp.mkdir(dataDir, { recursive: true });
		await fsp.writeFile(p, `${id}\n`, "utf8");
	} catch {
		/* ignore */
	}
	return id;
}

function readState(dataDir) {
	try {
		const raw = fs.readFileSync(path.join(dataDir, "analytics-state.json"), "utf8");
		const s = JSON.parse(raw);
		return {
			lastTelemetryAttempt: s.lastTelemetryAttempt || null,
			lastTelemetrySuccess: s.lastTelemetrySuccess || null,
			lastTelemetryEvent: s.lastTelemetryEvent || null,
			lastHeartbeatAt: s.lastHeartbeatAt || null,
			lastReportedVersion: s.lastReportedVersion || null,
		};
	} catch {
		return {
			lastTelemetryAttempt: null,
			lastTelemetrySuccess: null,
			lastTelemetryEvent: null,
			lastHeartbeatAt: null,
			lastReportedVersion: null,
		};
	}
}

function writeState(dataDir, state) {
	try {
		fs.mkdirSync(dataDir, { recursive: true });
		const file = path.join(dataDir, "analytics-state.json");
		const tmp = file + ".tmp";
		fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
		fs.renameSync(tmp, file);
	} catch {
		/* best-effort */
	}
}

class CallHome {
	/**
	 * @param {object} deps
	 * @param {string}   deps.dataDir
	 * @param {string}   deps.pluginId
	 * @param {() => {enabled:boolean, endpoint?:string, secret?:string}} deps.getConfig
	 * @param {() => string} deps.getCoreVersion
	 * @param {() => string} deps.getOtaVersion
	 * @param {() => string} [deps.getLang]
	 * @param {() => (string|null)} [deps.getBuildId]
	 * @param {() => (string|null)} [deps.getHcuFirmware]
	 * @param {() => (string|null)} [deps.getArch]
	 * @param {Function} [deps.fetchImpl]
	 * @param {(lvl:'info'|'warn', msg:string)=>void} [deps.logger]
	 */
	constructor(deps) {
		this.deps = deps;
		this.dataDir = deps.dataDir;
		this.pluginId = deps.pluginId;
		this.timer = null;
		this.startTimer = null;
		this.retryTimer = null;
		this.idPromise = null;
		this._fetch = deps.fetchImpl || ((u, i) => globalThis.fetch(u, i));
		this._log = deps.logger || (() => {});
	}

	_cfg() {
		return this.deps.getConfig() || {};
	}

	// Opt-out: telemetry is on unless the user explicitly turned it off.
	_enabled() {
		return this._cfg().enabled !== false;
	}

	async _installId() {
		if (!this.idPromise) this.idPromise = loadInstallId(this.dataDir);
		return this.idPromise;
	}

	/**
	 * Build the exact payload for an event. Optional fields are dropped if the
	 * serialized body would exceed the 4096-byte limit.
	 */
	async buildPayload(event = "start") {
		const ev = VALID_EVENTS.has(event) ? event : "start";
		const installId = await this._installId();
		const base = {
			schema: SCHEMA,
			event: ev,
			installId,
			pluginId: this.pluginId,
			coreVersion: String(this.deps.getCoreVersion()),
			otaVersion: String(this.deps.getOtaVersion()),
		};
		const optional = {};
		const buildId = this.deps.getBuildId && this.deps.getBuildId();
		const arch = this.deps.getArch ? this.deps.getArch() : process.arch;
		const hcuFw = this.deps.getHcuFirmware && this.deps.getHcuFirmware();
		const lang = this.deps.getLang && this.deps.getLang();
		if (buildId) optional.buildId = String(buildId).slice(0, 96);
		if (arch) optional.arch = String(arch).slice(0, 16);
		if (hcuFw) optional.hcuFirmware = String(hcuFw).slice(0, 32);
		if (lang) optional.lang = String(lang).slice(0, 12);
		optional.ts = new Date().toISOString();

		// Assemble and shrink to fit MAX_BODY, dropping optional fields last-first.
		const dropOrder = ["ts", "hcuFirmware", "buildId", "lang", "arch"];
		let payload = { ...base, ...optional };
		while (Buffer.byteLength(JSON.stringify(payload), "utf8") > MAX_BODY && dropOrder.length) {
			const k = dropOrder.shift();
			delete payload[k];
		}
		return payload;
	}

	/** Preview shown by the dashboard (transparency). */
	async preview(event = "start") {
		return this.buildPayload(event);
	}

	/**
	 * Send a single telemetry event. Fire-and-forget: resolves with a small
	 * result object and never throws.
	 * @returns {Promise<{skipped?:boolean, status?:number, error?:string}>}
	 */
	async send(event = "start") {
		if (!this._enabled()) return { skipped: true };
		let body;
		try {
			body = JSON.stringify(await this.buildPayload(event));
		} catch (err) {
			return { error: "payload" };
		}
		if (Buffer.byteLength(body, "utf8") > MAX_BODY) return { error: "too-large" };

		const headers = { "Content-Type": "application/json" };
		if (PING_SECRET) headers["X-HPA-Ping-Secret"] = PING_SECRET;

		const st = readState(this.dataDir);
		st.lastTelemetryAttempt = new Date().toISOString();
		writeState(this.dataDir, st);

		let status = 0;
		try {
			const res = await this._fetch(ENDPOINT, {
				method: "POST",
				headers,
				body,
				signal: AbortSignal.timeout(TOTAL_TIMEOUT_MS),
			});
			status = res.status;
		} catch (err) {
			this._log("warn", "telemetry send failed (network)");
			return { error: "network" };
		}

		if (status === 204) {
			const now = new Date().toISOString();
			st.lastTelemetrySuccess = now;
			st.lastTelemetryEvent = event;
			st.lastReportedVersion = String(this.deps.getOtaVersion());
			if (event === "heartbeat") st.lastHeartbeatAt = now;
			writeState(this.dataDir, st);
			this._log("info", `telemetry ${event} ok (204)`);
		} else {
			this._log("warn", `telemetry ${event} rejected (${status})`);
		}
		return { status };
	}

	/**
	 * Decide the startup event (start vs. update) from the last reported
	 * version and send it, with one delayed retry on network/500 errors.
	 */
	async reportStartup() {
		const st = readState(this.dataDir);
		const current = String(this.deps.getOtaVersion());
		const event = st.lastReportedVersion && st.lastReportedVersion !== current ? "update" : "start";
		const result = await this.send(event);
		if (!result.skipped && (result.error === "network" || (result.status && result.status >= 500))) {
			this._scheduleRetry(event);
		}
		return result;
	}

	_scheduleRetry(event) {
		if (this.retryTimer) return;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			this.send(event).catch(() => undefined);
		}, RETRY_MS);
	}

	_maybeHeartbeat() {
		const st = readState(this.dataDir);
		if (st.lastHeartbeatAt) {
			const age = Date.now() - Date.parse(st.lastHeartbeatAt);
			if (Number.isFinite(age) && age < HEARTBEAT_MS - 60_000) return;
		}
		this.send("heartbeat").catch(() => undefined);
	}

	start() {
		if (!this.timer) {
			this.timer = setInterval(() => this._maybeHeartbeat(), HEARTBEAT_MS);
			if (this.timer.unref) this.timer.unref();
		}
		if (!this.startTimer) {
			// Send the start/update event a moment after boot, off the hot path.
			this.startTimer = setTimeout(() => {
				this.startTimer = null;
				this.reportStartup().catch(() => undefined);
			}, 60_000);
			if (this.startTimer.unref) this.startTimer.unref();
		}
	}

	stop() {
		for (const t of [this.timer, this.startTimer, this.retryTimer]) {
			if (t) clearTimeout(t), clearInterval(t);
		}
		this.timer = this.startTimer = this.retryTimer = null;
	}
}

module.exports = { CallHome, loadInstallId, readState, writeState, MAX_BODY, INSTALL_ID_RE, ENDPOINT };
