"use strict";

const fs = require("fs/promises");
const WebSocket = require("ws");
const { v4: uuidv4 } = require("uuid");
const { EventEmitter } = require("events");

const logger = require("../logger").child("hcu");

/**
 * Thin wrapper around the WebSocket connection to the HCU's Connect API.
 *
 * Responsibilities:
 *   - establish and re-establish the connection
 *   - parse incoming PluginMessages and emit them as events
 *   - provide convenience send helpers
 *
 * The class is transport-only. All business logic (state mapping, config
 * handling, etc.) is implemented by the caller.
 */
class HcuClient extends EventEmitter {
	constructor({ pluginId, host, authtokenFile, hmipSystemEvents = true }) {
		super();
		this.pluginId = pluginId;
		this.host = host;
		this.authtokenFile = authtokenFile;
		this.hmipSystemEvents = hmipSystemEvents;
		this._ws = null;
		this._stopped = false;
		this._reconnectMs = 2_000;
	}

	async start() {
		this._stopped = false;
		await this._connect();
	}

	stop() {
		this._stopped = true;
		try {
			this._ws?.close();
		} catch {
			/* ignore */
		}
	}

	async _connect() {
		if (this._stopped) return;
		let token;
		try {
			token = (await fs.readFile(this.authtokenFile, "utf8")).trim();
		} catch (err) {
			logger.error("Failed to read auth token, retrying", { file: this.authtokenFile, err: String(err) });
			return this._scheduleReconnect();
		}
		const url = `wss://${this.host}:9001`;
		const headers = {
			authtoken: token,
			"plugin-id": this.pluginId,
		};
		if (this.hmipSystemEvents) headers["hmip-system-events"] = "true";

		logger.info("Connecting to HCU WebSocket", { url });
		const ws = new WebSocket(url, { rejectUnauthorized: false, headers });

		ws.on("open", () => {
			this._reconnectMs = 2_000;
			logger.info("WebSocket connected");
			this.emit("open");
		});
		ws.on("message", (raw) => {
			let msg;
			try {
				msg = JSON.parse(raw.toString("utf8"));
			} catch (err) {
				logger.warn("Failed to parse incoming message", { err: String(err) });
				return;
			}
			logger.debug("← incoming", { type: msg.type, id: msg.id });
			this.emit("message", msg);
		});
		ws.on("close", (code, reason) => {
			logger.warn("WebSocket closed", { code, reason: reason?.toString?.() });
			this.emit("close", { code });
			this._scheduleReconnect();
		});
		ws.on("error", (err) => {
			logger.warn("WebSocket error", { err: String(err) });
			this.emit("error", err);
		});
		this._ws = ws;
	}

	_scheduleReconnect() {
		if (this._stopped) return;
		const delay = Math.min(this._reconnectMs, 30_000);
		this._reconnectMs = Math.min(this._reconnectMs * 2, 30_000);
		setTimeout(() => this._connect().catch(() => {}), delay);
	}

	send(message) {
		if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
			logger.debug("Skipping send: socket not open", { type: message?.type });
			return;
		}
		const payload = { pluginId: this.pluginId, ...message };
		this._ws.send(JSON.stringify(payload));
		logger.debug("→ outgoing", { type: payload.type, id: payload.id });
	}

	sendResponse(toRequest, type, body) {
		this.send({ id: toRequest.id, type, body: body || {} });
	}

	sendUnsolicited(type, body) {
		this.send({ id: uuidv4(), type, body: body || {} });
	}

	sendPluginReady(messageId, friendlyName) {
		const body = { pluginReadinessStatus: "READY" };
		if (friendlyName) body.friendlyName = friendlyName;
		this.send({ id: messageId || uuidv4(), type: "PLUGIN_STATE_RESPONSE", body });
	}

	sendPluginConfigRequired(messageId, friendlyName) {
		const body = { pluginReadinessStatus: "CONFIG_REQUIRED" };
		if (friendlyName) body.friendlyName = friendlyName;
		this.send({ id: messageId || uuidv4(), type: "PLUGIN_STATE_RESPONSE", body });
	}

	sendPluginError(messageId, friendlyName) {
		const body = { pluginReadinessStatus: "ERROR" };
		if (friendlyName) body.friendlyName = friendlyName;
		this.send({ id: messageId || uuidv4(), type: "PLUGIN_STATE_RESPONSE", body });
	}
}

module.exports = HcuClient;
