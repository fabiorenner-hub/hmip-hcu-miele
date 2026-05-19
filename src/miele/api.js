"use strict";

const https = require("https");
const { URL } = require("url");
const { EventEmitter } = require("events");

const oauth = require("./oauth");
const logger = require("../logger").child("miele.api");

const API_BASE = process.env.MIELE_API_BASE || "https://api.mcs3.miele.com";
const API_VERSION = "/v1";

/**
 * REST helper that automatically attaches the bearer token and refreshes once
 * on 401. The body, if any, is JSON.
 */
async function request(method, pathname, { body, query, accept = "application/json" } = {}) {
	const token = await oauth.getAccessToken();
	const url = new URL(API_BASE + API_VERSION + pathname);
	if (query) {
		for (const [k, v] of Object.entries(query)) {
			if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
		}
	}
	const payload = body ? JSON.stringify(body) : null;
	const headers = {
		authorization: `Bearer ${token}`,
		accept,
	};
	if (payload) {
		headers["content-type"] = "application/json";
		headers["content-length"] = Buffer.byteLength(payload);
	}

	logger.debug("→ HTTP request", { method, url: url.toString() });

	return new Promise((resolve, reject) => {
		const req = https.request(
			{
				method,
				host: url.host,
				path: url.pathname + url.search,
				headers,
				timeout: 30_000,
			},
			(res) => {
				const chunks = [];
				res.on("data", (c) => chunks.push(c));
				res.on("end", async () => {
					const text = Buffer.concat(chunks).toString("utf8");
					if (res.statusCode === 204) return resolve(null);
					if (res.statusCode === 401 && !req.__retried) {
						logger.warn("Got 401, refreshing token and retrying once");
						try {
							await oauth.refreshAccessToken();
							req.__retried = true;
							const retried = await request(method, pathname, { body, query, accept });
							return resolve(retried);
						} catch (err) {
							return reject(err);
						}
					}
					if (res.statusCode >= 200 && res.statusCode < 300) {
						if (!text) return resolve(null);
						try {
							return resolve(JSON.parse(text));
						} catch {
							return resolve(text);
						}
					}
					reject(new Error(`Miele API ${method} ${pathname} returned ${res.statusCode}: ${text}`));
				});
			},
		);
		req.on("error", reject);
		req.on("timeout", () => req.destroy(new Error("Miele API request timed out")));
		if (payload) req.write(payload);
		req.end();
	});
}

async function getDevices() {
	return request("GET", "/devices");
}

async function getDevice(deviceId) {
	return request("GET", `/devices/${encodeURIComponent(deviceId)}`);
}

async function getDeviceState(deviceId) {
	return request("GET", `/devices/${encodeURIComponent(deviceId)}/state`);
}

async function getDeviceActions(deviceId) {
	return request("GET", `/devices/${encodeURIComponent(deviceId)}/actions`);
}

async function executeDeviceAction(deviceId, action) {
	return request("PUT", `/devices/${encodeURIComponent(deviceId)}/actions`, { body: action });
}

/**
 * Subscribes to the Server-Sent Events stream that delivers IDENT/ACTION/PING
 * events for all devices on the authorized account.
 *
 * Emits:
 *   - 'event' with { type, deviceId|null, data } for IDENT/ACTION
 *   - 'open'  on successful connection
 *   - 'close' on connection close
 *   - 'error' on connection errors (auto reconnects)
 */
class MieleEventStream extends EventEmitter {
	constructor() {
		super();
		this._req = null;
		this._stopped = false;
		this._backoffMs = 5_000;
		this._buffer = "";
	}

	async start() {
		this._stopped = false;
		await this._connect();
	}

	stop() {
		this._stopped = true;
		try {
			if (this._req) this._req.destroy();
		} catch {
			/* ignore */
		}
	}

	async _connect() {
		if (this._stopped) return;
		let token;
		try {
			token = await oauth.getAccessToken();
		} catch (err) {
			this.emit("error", err);
			return this._scheduleReconnect();
		}
		const url = new URL(`${API_BASE}${API_VERSION}/devices/all/events`);
		const req = https.request(
			{
				method: "GET",
				host: url.host,
				path: url.pathname + url.search,
				headers: {
					authorization: `Bearer ${token}`,
					accept: "text/event-stream",
					"accept-language": "en-US",
				},
				// SSE connections should not have a hard timeout. Heartbeats keep them alive.
				timeout: 0,
			},
			(res) => {
				if (res.statusCode !== 200) {
					const chunks = [];
					res.on("data", (c) => chunks.push(c));
					res.on("end", () => {
						const txt = Buffer.concat(chunks).toString("utf8");
						this.emit("error", new Error(`SSE handshake failed ${res.statusCode}: ${txt}`));
						this._scheduleReconnect();
					});
					return;
				}
				this._backoffMs = 5_000;
				this.emit("open");
				logger.info("SSE event stream opened");
				res.setEncoding("utf8");
				res.on("data", (chunk) => this._onSseChunk(chunk));
				res.on("end", () => {
					logger.warn("SSE stream ended");
					this.emit("close");
					this._scheduleReconnect();
				});
			},
		);
		req.on("error", (err) => {
			logger.warn("SSE request error", { err: String(err) });
			this.emit("error", err);
			this._scheduleReconnect();
		});
		this._req = req;
		req.end();
	}

	_scheduleReconnect() {
		if (this._stopped) return;
		const delay = Math.min(this._backoffMs, 60_000);
		this._backoffMs = Math.min(this._backoffMs * 2, 60_000);
		logger.info(`Reconnecting SSE stream in ${delay} ms`);
		setTimeout(() => this._connect().catch(() => {}), delay);
	}

	_onSseChunk(chunk) {
		this._buffer += chunk;
		let idx;
		// Events are separated by blank lines.
		while ((idx = this._buffer.indexOf("\n\n")) >= 0) {
			const raw = this._buffer.slice(0, idx);
			this._buffer = this._buffer.slice(idx + 2);
			this._dispatchEvent(raw);
		}
	}

	_dispatchEvent(raw) {
		const lines = raw.split("\n");
		let type = null;
		const dataLines = [];
		for (const line of lines) {
			if (line.startsWith("event:")) type = line.slice(6).trim();
			else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
		}
		if (!type) return;
		let data = null;
		const joined = dataLines.join("\n");
		if (joined) {
			try {
				data = JSON.parse(joined);
			} catch {
				data = joined;
			}
		}
		if (type === "ping") return; // heartbeat
		this.emit("event", { type, data });
	}
}

module.exports = {
	getDevices,
	getDevice,
	getDeviceState,
	getDeviceActions,
	executeDeviceAction,
	MieleEventStream,
};
