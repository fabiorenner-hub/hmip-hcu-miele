"use strict";

/**
 * Opt-in, anonymous call-home analytics.
 *
 * Privacy guardrails (family ethos — the plugin is otherwise cloud-scoped but
 * NEVER phones home about usage unless the user explicitly enables it):
 *   - Default OFF. Only sends when analytics.enabled === true AND a https
 *     endpoint is configured.
 *   - No PII, no tokens, no coordinates/addresses, no device names.
 *   - A random, durable, anonymous installId (UUID, created once under
 *     <dataDir>/analytics-id).
 *   - Only aggregated, non-identifying counters.
 *   - HTTPS-only, best-effort, fail-silent, never blocks.
 *   - The UI can preview the exact payload (full transparency).
 */

const fsp = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const { PLUGIN_ID } = require("../plugin-meta");

async function loadInstallId(dataDir) {
	const p = path.join(dataDir, "analytics-id");
	try {
		const v = (await fsp.readFile(p, "utf8")).trim();
		if (v.length >= 8) return v;
	} catch {
		/* new install */
	}
	const id = randomUUID();
	try {
		await fsp.mkdir(dataDir, { recursive: true });
		await fsp.writeFile(p, `${id}\n`, "utf8");
	} catch {
		/* ignore */
	}
	return id;
}

class CallHome {
	/**
	 * @param {object} deps
	 * @param {string} deps.dataDir
	 * @param {() => { enabled: boolean, endpoint?: string, intervalHours: number }} deps.getConfig
	 * @param {() => object} deps.buildPayload    aggregate, non-identifying fields
	 * @param {Function} [deps.fetchImpl]
	 * @param {(lvl:'info'|'warn', msg:string)=>void} [deps.logger]
	 */
	constructor(deps) {
		this.deps = deps;
		this.timer = null;
		this.idPromise = null;
		this._fetch =
			deps.fetchImpl ||
			((u, i) => globalThis.fetch(u, i));
	}

	/** Exactly the payload the UI also shows (transparency). */
	async preview() {
		if (!this.idPromise) this.idPromise = loadInstallId(this.deps.dataDir);
		const installId = await this.idPromise;
		return {
			installId,
			pluginId: PLUGIN_ID,
			ts: new Date().toISOString(),
			...this.deps.buildPayload(),
		};
	}

	async send() {
		const cfg = this.deps.getConfig();
		if (!cfg || !cfg.enabled || !cfg.endpoint || !cfg.endpoint.startsWith("https://")) return;
		try {
			const body = JSON.stringify(await this.preview());
			const res = await this._fetch(cfg.endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body,
			});
			if (this.deps.logger) this.deps.logger("info", `analytics ping ${res.status}`);
		} catch {
			/* fail-silent */
		}
	}

	start() {
		if (this.timer) return;
		const cfg = this.deps.getConfig() || {};
		const h = Math.max(1, cfg.intervalHours || 24);
		this.timer = setInterval(() => {
			this.send().catch(() => undefined);
		}, h * 3_600_000);
		setTimeout(() => {
			this.send().catch(() => undefined);
		}, 60_000); // one ping ~1 min after boot
	}

	stop() {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}
}

module.exports = { CallHome, loadInstallId };
