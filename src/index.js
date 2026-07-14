"use strict";

const { v4: uuidv4 } = require("uuid");

const config = require("./config");
const logger = require("./logger");
const log = logger.child("plugin");

const HcuClient = require("./hcu/client");
const { buildConfigTemplate, parseDeviceProperty } = require("./hcu/config-template");
const oauth = require("./miele/oauth");
const mieleApi = require("./miele/api");
const mapping = require("./miele/mapping");
const { Notifier } = require("./notifications");
const { createServer: createHttpServer } = require("./http/server");
const { OtaManager } = require("./ota/manager");
const { CallHome } = require("./analytics/call-home");
const pluginMeta = require("./plugin-meta");

const CORE_VERSION = process.env[`${pluginMeta.ENV_PREFIX}_VERSION`] || require("../package.json").version;

/**
 * Plugin orchestrator.
 *
 * Lifecycle:
 *   1. Read CLI args (or env defaults). Fail fast if neither is present.
 *   2. Open an HTTP server for the OAuth callback and the debug dashboard.
 *      That listens immediately because the user needs the link before any
 *      Miele communication is possible.
 *   3. Connect to the HCU. Send PluginStateResponse(READY|CONFIG_REQUIRED).
 *   4. If the plugin is configured & authorized, fetch all Miele appliances
 *      and emit them via DiscoverResponse / StatusResponse on demand.
 *   5. Subscribe to Miele's SSE stream (or poll) and forward state updates as
 *      StatusEvents to the HCU.
 *
 * The orchestrator keeps an in-memory `state` map (deviceId -> last known
 * appliance JSON) used by the debug dashboard and to debounce identical
 * updates.
 */
class Plugin {
	constructor({ pluginId, host, authtokenFile }) {
		this.pluginId = pluginId;
		this.appliances = new Map(); // deviceId -> last raw Miele device object
		this.includedDevices = new Set();
		this.eventStream = null;
		this.pollTimer = null;
		// Cache of the last emitted feature signature per device, used to
		// deduplicate StatusEvents on noisy SSE streams.
		this._lastSignatures = new Map();

		this.hcu = new HcuClient({ pluginId, host, authtokenFile });
		this.hcu.on("open", () => this._onHcuOpen());
		this.hcu.on("message", (m) => this._onHcuMessage(m));

		this.notifier = new Notifier({ hcu: this.hcu, pluginId });
		this._startedAt = Date.now();

		this.ota = new OtaManager({
			dataDir: config.DATA_DIR,
			coreVersion: CORE_VERSION,
			getConfig: () => config.get().updates,
			requestRestart: () => this._requestRestart(),
			logger: (lvl, msg, meta) => (log[lvl] ? log[lvl](msg, meta) : log.info(msg, meta)),
		});

		this.callHome = new CallHome({
			dataDir: config.DATA_DIR,
			pluginId: pluginMeta.PLUGIN_ID,
			getConfig: () => config.get().analytics,
			getCoreVersion: () => CORE_VERSION,
			getOtaVersion: () => this.ota.otaVersion(),
			getLang: () => config.get().vg || "de",
			getArch: () => process.arch,
			getBuildId: () => process.env[`${pluginMeta.ENV_PREFIX}_BUILD_ID`] || null,
			logger: (lvl, msg) => (log[lvl] ? log[lvl](msg) : log.info(msg)),
		});

		this.http = createHttpServer({
			pluginContext: {
				snapshot: () => this.snapshot(),
				refreshDevicesNow: () => this.refreshDevicesNow(),
				onTokensUpdated: () => this._onTokensUpdated(),
				sendTestMessage: () => this.notifier.emitTest("Plugin Test"),
				otaStatus: () => this.ota.getStatus(),
				otaCheck: () => this.ota.check(),
				otaInstall: () => this.ota.install(),
				analyticsPreview: () => this.callHome.preview(),
				updateSettings: (body) => this._updateSettings(body),
			},
		});
	}

	async start() {
		// Precedence: HTTP_PORT env (set by the image) > persisted config > default.
		// The env override exists so the container's mapped port always wins on
		// the HCU regardless of a stale config value.
		this._envPortForced = Boolean(process.env.HTTP_PORT);
		const httpPort = Number(process.env.HTTP_PORT || config.get().httpPort || pluginMeta.DASHBOARD_PORT);
		this._httpPort = httpPort;
		this.http.listen(httpPort, () => log.info(`HTTP server listening on :${httpPort}`));

		await this.hcu.start();

		// We reached a running state cleanly → tell the OTA loader this build is
		// healthy, and start the background update + analytics loops.
		if (typeof global.__otaMarkHealthy === "function") {
			try {
				global.__otaMarkHealthy();
			} catch {
				/* ignore */
			}
		}
		this.ota.start();
		this.callHome.start();
	}

	/**
	 * Re-bind the embedded HTTP server to a new port at runtime.
	 *
	 * No-op if the port is unchanged or if the image forces the port via the
	 * HTTP_PORT env var (the container's mapped port must win on the HCU).
	 */
	_applyHttpPort(port) {
		if (this._envPortForced) {
			log.warn("HTTP port change ignored: HTTP_PORT env var forces the port", { forced: this._httpPort });
			return;
		}
		if (!port || port === this._httpPort) return;
		log.info("Re-binding HTTP server", { from: this._httpPort, to: port });
		this.http.close((err) => {
			if (err) log.warn("Error closing HTTP server before re-bind", { err: String(err) });
			try {
				this.http.listen(port, () => {
					this._httpPort = port;
					log.info(`HTTP server now listening on :${port}`);
				});
			} catch (e) {
				log.error("Failed to re-bind HTTP server", { port, err: String(e) });
			}
		});
	}

	/**
	 * Update the `updates` / `analytics` sub-config from the dashboard.
	 * Returns the normalised, persisted values (no secrets involved here).
	 */
	_updateSettings(body) {
		const partial = {};
		const cur = config.get();
		if (body && typeof body === "object") {
			// Merge with current values so partial dashboard updates don't wipe
			// fields the UI doesn't send (e.g. the analytics secret).
			if (body.updates !== undefined) {
				partial.updates = config.normalizeUpdates({ ...(cur.updates || {}), ...body.updates });
			}
			if (body.analytics !== undefined) {
				partial.analytics = config.normalizeAnalytics({ ...(cur.analytics || {}), ...body.analytics });
			}
		}
		const cfg = config.update(partial);
		// Restart the analytics loop so a new interval / enabled flag takes effect.
		this.callHome.stop();
		this.callHome.start();
		return { ok: true, updates: cfg.updates, analytics: cfg.analytics };
	}

	/**
	 * Ask the container runtime to restart us so the OTA loader picks up a
	 * freshly staged payload. Docker's restart policy brings the process back.
	 */
	_requestRestart() {
		log.info("Restart requested (OTA); exiting so the container restarts");
		setTimeout(() => process.exit(0), 750);
	}

	_onHcuOpen() {
		const friendly = { de: "Miele Hausgeräte", en: "Miele Appliances" };
		if (config.isConfigured()) {
			this.hcu.sendPluginReady(uuidv4(), friendly);
			// Trigger an initial discovery soon after connect.
			this.refreshDevicesNow().catch((err) => log.error("Initial refresh failed", { err: String(err) }));
			this._startEventLoop();
		} else {
			this.hcu.sendPluginConfigRequired(uuidv4(), friendly);
		}
	}

	_onHcuMessage(msg) {
		switch (msg?.type) {
			case "PLUGIN_STATE_REQUEST":
				return this._handlePluginStateRequest(msg);
			case "CONFIG_TEMPLATE_REQUEST":
				return this._handleConfigTemplateRequest(msg);
			case "CONFIG_UPDATE_REQUEST":
				return this._handleConfigUpdateRequest(msg);
			case "DISCOVER_REQUEST":
				return this._handleDiscoverRequest(msg);
			case "INCLUSION_EVENT":
				return this._handleInclusionEvent(msg);
			case "EXCLUSION_EVENT":
				return this._handleExclusionEvent(msg);
			case "STATUS_REQUEST":
				return this._handleStatusRequest(msg);
			case "CONTROL_REQUEST":
				return this._handleControlRequest(msg);
			case "USER_MESSAGE_ACK_EVENT":
				return this._handleUserMessageAck(msg);
			case "CREATE_USER_MESSAGE_RESPONSE":
				return this._handleCreateUserMessageResponse(msg);
			default:
				log.debug("Unhandled message", { type: msg?.type });
		}
	}

	_handlePluginStateRequest(msg) {
		if (config.isConfigured()) this.hcu.sendPluginReady(msg.id);
		else this.hcu.sendPluginConfigRequired(msg.id);
	}

	_handleConfigTemplateRequest(msg) {
		const lang = msg?.body?.languageCode || "de";
		const knownDevices = this._collectKnownDevices();
		const tpl = buildConfigTemplate(lang, knownDevices);
		this.hcu.sendResponse(msg, "CONFIG_TEMPLATE_RESPONSE", tpl);
	}

	_collectKnownDevices() {
		const cfg = config.get();
		const overrides = cfg.friendlyNames || {};
		const list = [];
		for (const [id, miele] of this.appliances.entries()) {
			const defaultLabel = mapping.deviceLabel(miele, {});
			list.push({
				id,
				label: overrides[id] || defaultLabel,
				defaultLabel,
				typeRaw: miele.ident?.type?.value_raw,
				typeName: miele.ident?.type?.value_localized || mapping.TYPE_LABELS[miele.ident?.type?.value_raw],
			});
		}
		return list;
	}

	_handleConfigUpdateRequest(msg) {
		const props = msg?.body?.properties || {};
		const cfgBefore = config.get();
		const partial = {};

		if (typeof props.clientId === "string") partial.clientId = props.clientId.trim();
		if (typeof props.clientSecret === "string" && props.clientSecret.length > 0) {
			partial.clientSecret = props.clientSecret;
		}
		if (typeof props.vg === "string") partial.vg = props.vg;
		if (typeof props.publicBaseUrl === "string") partial.publicBaseUrl = props.publicBaseUrl.trim();
		if (typeof props.pollIntervalSec === "number") partial.pollIntervalSec = props.pollIntervalSec;
		if (typeof props.useSse === "boolean") partial.useSse = props.useSse;
		if (props.httpPort !== undefined) partial.httpPort = config.normalizeHttpPort(props.httpPort);
		if (props.disconnect === true) {
			partial.tokens = null;
			oauth.clearTokens();
		}

		// Notification toggles.
		const notifications = { ...(cfgBefore.notifications || {}) };
		let notifTouched = false;
		if (typeof props.notifyProgramFinished === "boolean") {
			notifications.programFinished = props.notifyProgramFinished;
			notifTouched = true;
		}
		if (typeof props.notifyFailure === "boolean") {
			notifications.failure = props.notifyFailure;
			notifTouched = true;
		}
		if (typeof props.notifyDoorOpen === "boolean") {
			notifications.doorOpen = props.notifyDoorOpen;
			notifTouched = true;
		}
		if (notifTouched) partial.notifications = notifications;

		// Per-device toggles + label overrides.
		const knownIds = [...this.appliances.keys()];
		const friendlyNames = { ...(cfgBefore.friendlyNames || {}) };
		const disabledSet = new Set(cfgBefore.disabledDevices || []);
		let deviceTouched = false;
		for (const [propKey, value] of Object.entries(props)) {
			const parsed = parseDeviceProperty(propKey, knownIds);
			if (!parsed) continue;
			deviceTouched = true;
			if (parsed.kind === "enabled") {
				if (value === false) disabledSet.add(parsed.deviceId);
				else if (value === true) disabledSet.delete(parsed.deviceId);
			} else if (parsed.kind === "label") {
				const label = typeof value === "string" ? value.trim() : "";
				if (label) friendlyNames[parsed.deviceId] = label;
				else delete friendlyNames[parsed.deviceId];
			}
		}
		if (deviceTouched) {
			partial.friendlyNames = friendlyNames;
			partial.disabledDevices = [...disabledSet];
		}

		config.update(partial);

		// Apply a changed HTTP port by re-binding the server (unless the image
		// forces the port via the HTTP_PORT env var).
		if (partial.httpPort !== undefined) this._applyHttpPort(partial.httpPort);

		const ready = config.isConfigured();
		const messageBody = {
			status: ready ? "APPLIED" : "PENDING",
			message: ready
				? "Configuration applied."
				: "Configuration saved. Please follow the authorization link to connect your Miele account.",
		};
		this.hcu.sendResponse(msg, "CONFIG_UPDATE_RESPONSE", messageBody);

		if (ready) {
			this.hcu.sendPluginReady(uuidv4());
			this.refreshDevicesNow().catch((err) => log.error("Refresh after config failed", { err: String(err) }));
			this._startEventLoop();
		} else {
			this.hcu.sendPluginConfigRequired(uuidv4());
			this._stopEventLoop();
		}
	}

	async _handleDiscoverRequest(msg) {
		try {
			await this.refreshDevicesNow();
			const devices = [];
			const cfg = config.get();
			const disabled = new Set(cfg.disabledDevices || []);
			for (const miele of this.appliances.values()) {
				const dev = mapping.buildPluginDevice(miele, { friendlyNames: cfg.friendlyNames });
				if (!dev) continue;
				if (disabled.has(dev.deviceId)) continue;
				devices.push(dev);
			}
			this.hcu.sendResponse(msg, "DISCOVER_RESPONSE", { success: true, devices });
		} catch (err) {
			log.error("Discovery failed", { err: String(err) });
			this.hcu.sendResponse(msg, "DISCOVER_RESPONSE", {
				success: false,
				error: { code: "DISCOVERY_FAILED", message: err.message },
			});
		}
	}

	_handleInclusionEvent(msg) {
		const ids = msg?.body?.deviceIds || [];
		for (const id of ids) this.includedDevices.add(id);
		// Emit a fresh status for the included devices.
		const devices = [];
		const cfg = config.get();
		const disabled = new Set(cfg.disabledDevices || []);
		for (const id of ids) {
			if (disabled.has(id)) continue;
			const miele = this.appliances.get(id);
			if (!miele) continue;
			const dev = mapping.buildPluginDevice(miele, { friendlyNames: cfg.friendlyNames });
			if (dev) devices.push(dev);
		}
		this.hcu.sendUnsolicited("STATUS_RESPONSE", { success: true, devices });
	}

	_handleExclusionEvent(msg) {
		const ids = msg?.body?.deviceIds || [];
		for (const id of ids) {
			this.includedDevices.delete(id);
			this._lastSignatures.delete(id);
		}
	}

	_handleStatusRequest(msg) {
		const ids = msg?.body?.deviceIds;
		const cfg = config.get();
		const disabled = new Set(cfg.disabledDevices || []);
		const devices = [];
		const list = ids && ids.length ? ids : [...this.appliances.keys()];
		for (const id of list) {
			if (disabled.has(id)) continue;
			const miele = this.appliances.get(id);
			if (!miele) continue;
			const dev = mapping.buildPluginDevice(miele, { friendlyNames: cfg.friendlyNames });
			if (dev) devices.push(dev);
		}
		this.hcu.sendResponse(msg, "STATUS_RESPONSE", { success: true, devices });
	}

	_handleUserMessageAck(msg) {
		const id = msg?.body?.userMessageId;
		if (id) this.notifier.onAck(id);
	}

	_handleCreateUserMessageResponse(msg) {
		const body = msg?.body || {};
		if (body.success === false) {
			log.warn("CreateUserMessage rejected", { error: body.error });
		} else {
			log.debug("CreateUserMessage acknowledged by HCU", { id: msg.id });
		}
	}

	async _handleControlRequest(msg) {
		const deviceId = msg?.body?.deviceId;
		const features = msg?.body?.features || [];
		log.info("Control request", { deviceId, features });
		try {
			if (!this.appliances.has(deviceId)) {
				throw new Error(`Unknown device: ${deviceId}`);
			}
			const switchFeature = features.find((f) => f.type === "switchState");
			if (switchFeature) {
				// powerOn (true) <-> powerOff (true) on Miele's API.
				const action = switchFeature.on ? { powerOn: true } : { powerOff: true };
				await mieleApi.executeDeviceAction(deviceId, action);
			}
			const setpoint = features.find((f) => f.type === "setPointTemperature");
			if (setpoint && typeof setpoint.setPointTemperature === "number") {
				await mieleApi.executeDeviceAction(deviceId, {
					targetTemperature: [{ zone: 1, value: setpoint.setPointTemperature }],
				});
			}
			this.hcu.sendResponse(msg, "CONTROL_RESPONSE", { deviceId, success: true });
			// Pull a fresh state right away so the HCU sees the new values quickly.
			this.refreshDeviceState(deviceId).catch(() => {});
		} catch (err) {
			log.error("Control request failed", { deviceId, err: String(err) });
			this.hcu.sendResponse(msg, "CONTROL_RESPONSE", {
				deviceId,
				success: false,
				error: { code: "CONTROL_FAILED", message: err.message },
			});
		}
	}

	async refreshDevicesNow() {
		if (!config.isConfigured()) return;
		log.debug("Refreshing all devices from Miele cloud");
		const all = await mieleApi.getDevices();
		const ids = new Set();
		for (const [id, miele] of Object.entries(all || {})) {
			ids.add(id);
			this.appliances.set(id, miele);
			this._afterApplianceUpdated(id);
		}
		// Drop devices that disappeared.
		for (const id of [...this.appliances.keys()]) {
			if (!ids.has(id)) {
				this.appliances.delete(id);
				this._lastSignatures.delete(id);
			}
		}
	}

	async refreshDeviceState(deviceId) {
		try {
			const state = await mieleApi.getDeviceState(deviceId);
			const cur = this.appliances.get(deviceId) || { ident: { deviceIdentLabel: { fabNumber: deviceId } } };
			cur.state = state;
			this.appliances.set(deviceId, cur);
			this._afterApplianceUpdated(deviceId);
		} catch (err) {
			log.warn("refreshDeviceState failed", { deviceId, err: String(err) });
		}
	}

	/**
	 * Called whenever the locally cached appliance object for `deviceId`
	 * was just replaced or mutated. Runs notifier diff and (if the device
	 * was already included by the user) emits a deduplicated StatusEvent.
	 */
	_afterApplianceUpdated(deviceId) {
		const miele = this.appliances.get(deviceId);
		if (!miele) return;
		try {
			this.notifier.onApplianceUpdated(miele);
		} catch (err) {
			log.warn("Notifier failed", { deviceId, err: String(err) });
		}
		if (this.includedDevices.has(deviceId)) {
			this._emitStatusEvent(deviceId);
		}
	}

	_emitStatusEvent(deviceId) {
		const miele = this.appliances.get(deviceId);
		if (!miele) return;
		const cfg = config.get();
		if (cfg.disabledDevices?.includes(deviceId)) return;
		const update = mapping.buildFeatureUpdate(miele, { friendlyNames: cfg.friendlyNames });
		if (!update) return;
		const sig = mapping.featureSignature(update.features);
		if (this._lastSignatures.get(deviceId) === sig) return; // nothing actually changed
		this._lastSignatures.set(deviceId, sig);
		this.hcu.sendUnsolicited("STATUS_EVENT", update);
	}

	_startEventLoop() {
		this._stopEventLoop();
		const cfg = config.get();
		if (cfg.useSse !== false) {
			this.eventStream = new mieleApi.MieleEventStream();
			this.eventStream.on("event", ({ type, data }) => this._onMieleEvent(type, data));
			this.eventStream.on("error", (err) => log.warn("Miele event stream error", { err: String(err) }));
			this.eventStream.start().catch((err) => log.error("Failed to start SSE", { err: String(err) }));
		}
		const intervalSec = Math.max(15, cfg.pollIntervalSec || 60);
		this.pollTimer = setInterval(() => {
			this.refreshDevicesNow().catch((err) => log.warn("Poll failed", { err: String(err) }));
		}, intervalSec * 1_000);
	}

	_stopEventLoop() {
		if (this.eventStream) {
			try {
				this.eventStream.stop();
			} catch {
				/* ignore */
			}
			this.eventStream = null;
		}
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
	}

	_onMieleEvent(type, data) {
		if (!data || typeof data !== "object") return;
		// The "all devices" SSE stream returns objects keyed by fabNumber.
		for (const [id, payload] of Object.entries(data)) {
			const cur = this.appliances.get(id) || { ident: { deviceIdentLabel: { fabNumber: id } } };
			if (type === "ident" || type === "devices") {
				Object.assign(cur, payload);
			} else if (type === "actions") {
				cur.actions = payload;
				this.appliances.set(id, cur);
				continue; // actions don't change features we map
			} else {
				cur.state = { ...(cur.state || {}), ...(payload?.state || payload || {}) };
			}
			this.appliances.set(id, cur);
			this._afterApplianceUpdated(id);
		}
	}

	_onTokensUpdated() {
		log.info("OAuth tokens updated by HTTP layer");
		this.hcu.sendPluginReady(uuidv4());
		this.refreshDevicesNow().catch((err) => log.error("Refresh after auth failed", { err: String(err) }));
		this._startEventLoop();
	}

	snapshot() {
		const cfg = config.get();
		const disabled = new Set(cfg.disabledDevices || []);
		const devices = [];
		for (const [id, miele] of this.appliances.entries()) {
			const dev = mapping.buildPluginDevice(miele, { friendlyNames: cfg.friendlyNames });
			const info = mapping.extractStateInfo(miele);
			devices.push({
				id,
				included: this.includedDevices.has(id),
				disabled: disabled.has(id),
				type: miele.ident?.type?.value_localized || mapping.TYPE_LABELS[miele.ident?.type?.value_raw] || "Unknown",
				techType: miele.ident?.deviceIdentLabel?.techType || null,
				friendlyName: dev?.friendlyName || id,
				features: dev?.features || [],
				statusName: info.statusName,
				statusLocalized: info.statusLocalized,
				programName: info.programName,
				programPhaseName: info.programPhaseName,
				remainingTimeMin: info.remainingTimeMin,
				elapsedTimeMin: info.elapsedTimeMin,
				startTimeMin: info.startTimeMin,
				actualTemperatures: info.actualTemperatures,
				targetTemperatures: info.targetTemperatures,
				signalDoor: info.signalDoor,
				signalFailure: info.signalFailure,
				signalInfo: info.signalInfo,
				isRunning: info.isRunning,
				state: miele.state || null,
				lastUpdated: Date.now(),
			});
		}
		return {
			plugin: {
				id: this.pluginId,
				configured: config.isConfigured(),
				vg: cfg.vg,
				useSse: cfg.useSse !== false,
				pollIntervalSec: cfg.pollIntervalSec || 60,
				httpPort: this._httpPort || cfg.httpPort || 8765,
				notifications: cfg.notifications || {},
				updates: cfg.updates || {},
				analytics: { enabled: cfg.analytics?.enabled !== false },
				tokenExpiresIn:
					cfg.tokens?.expires_at && cfg.tokens.expires_at - Math.floor(Date.now() / 1000),
			},
			devices,
		};
	}
}

function parseArgs() {
	const args = process.argv.slice(2);
	const pluginId = args[0] || process.env.PLUGIN_ID;
	const host = args[1] || process.env.HCU_HOST || "host.containers.internal";
	const authtokenFile = args[2] || process.env.TOKEN_FILE || "/TOKEN";
	if (!pluginId) {
		console.error("Usage: node src/index.js <plugin-id> <hcu-host> <authtoken-file>");
		console.error("Or set PLUGIN_ID, HCU_HOST and TOKEN_FILE env variables.");
		process.exit(1);
	}
	return { pluginId, host, authtokenFile };
}

/**
 * Entry point. Exported so the OTA bootstrap loader (src/bootstrap/loader.js)
 * can invoke it, and also runnable directly for local development.
 */
async function main() {
	const { pluginId, host, authtokenFile } = parseArgs();
	logger.setLevel(process.env.LOG_LEVEL || "info");
	log.info("Starting Miele HCU plugin", { pluginId, host, version: CORE_VERSION });
	const plugin = new Plugin({ pluginId, host, authtokenFile });
	await plugin.start();

	process.on("SIGINT", () => {
		log.info("SIGINT received, shutting down");
		plugin.hcu.stop();
		process.exit(0);
	});
	process.on("SIGTERM", () => {
		log.info("SIGTERM received, shutting down");
		plugin.hcu.stop();
		process.exit(0);
	});
	return plugin;
}

// Global robustness (per steering): log, never crash the process.
process.on("unhandledRejection", (reason) => {
	log.error("unhandledRejection", { err: String(reason && reason.stack ? reason.stack : reason) });
});
process.on("uncaughtException", (err) => {
	log.error("uncaughtException", { err: String(err && err.stack ? err.stack : err) });
});

// Only auto-run when invoked directly (`node src/index.js`). When required by
// the loader, the loader calls main() itself.
if (require.main === module) {
	main().catch((err) => {
		log.error("Fatal error", { err: String((err && err.stack) || err) });
		process.exit(1);
	});
}

module.exports = { Plugin, main, CORE_VERSION };
