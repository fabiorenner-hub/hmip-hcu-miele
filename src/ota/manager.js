"use strict";

/**
 * Orchestrates OTA checks and installs for both channels.
 *
 *   - `stable`       → latest non-prerelease GitHub release, compared by X.Y.Z.
 *   - `experimental` → newest prerelease, compared by X.Y.Z + build tail.
 *
 * The manager never blocks the plugin: all network work is best-effort and a
 * failed check simply leaves the current version in place. Installing stages a
 * new payload and requests a restart; the bootstrap loader decides at boot
 * whether to actually run it (crash-loop / core-supersedes guards).
 */

const path = require("node:path");

const { ENV_PREFIX } = require("../plugin-meta");
const semver = require("./semver");
const github = require("./github");
const { parseManifestJson } = require("./manifest");
const { installBundle } = require("./installer");
const state = require("./state");

const envVersionKey = `${ENV_PREFIX}_OTA_VERSION`;

class OtaManager {
	/**
	 * @param {object} opts
	 * @param {string} opts.dataDir
	 * @param {string} opts.coreVersion       version baked into the image
	 * @param {() => object} opts.getConfig    returns config.updates { mode, channel, checkIntervalHours }
	 * @param {() => Promise<void>|void} [opts.requestRestart]
	 * @param {Function} [opts.fetchImpl]
	 * @param {string} [opts.publicKeyPem]
	 * @param {(lvl:string,msg:string,meta?:object)=>void} [opts.logger]
	 */
	constructor(opts) {
		this.dataDir = opts.dataDir;
		this.otaDir = path.join(opts.dataDir, "ota");
		this.coreVersion = opts.coreVersion;
		this.getConfig = opts.getConfig;
		this.requestRestart = opts.requestRestart || (() => {});
		this.fetchImpl = opts.fetchImpl;
		this.publicKeyPem = opts.publicKeyPem;
		this.log = opts.logger || (() => {});
		this._timer = null;
		this._checking = false;
		this._last = { checkedAt: null, latest: null, reason: null };
	}

	getChannel() {
		const c = this.getConfig() || {};
		return c.channel === "experimental" ? "experimental" : "stable";
	}

	getMode() {
		const c = this.getConfig() || {};
		return c.mode === "auto" ? "auto" : "manual";
	}

	otaVersion() {
		const v = process.env[envVersionKey];
		return typeof v === "string" && v.length > 0 ? v : this.coreVersion;
	}

	async resolveRelease() {
		const channel = this.getChannel();
		const rel =
			channel === "experimental"
				? await github.fetchLatestPrerelease(this.fetchImpl || github.defaultFetch())
				: await github.fetchLatestRelease(this.fetchImpl || github.defaultFetch());
		if (!rel) return null;
		const assets = github.findOtaAssets(rel);
		if (!assets.manifest) return { release: rel, manifest: null };
		let manifest = null;
		try {
			const doFetch = this.fetchImpl || github.defaultFetch();
			const res = await doFetch(assets.manifest.url, { headers: { "User-Agent": "hcu-ota" } });
			if (res.ok) manifest = parseManifestJson(await res.text());
		} catch {
			manifest = null;
		}
		return { release: rel, manifest };
	}

	/**
	 * Non-mutating check. Returns a plain object suitable for `/api/ota/status`.
	 */
	async check() {
		if (this._checking) return this.getStatus();
		this._checking = true;
		try {
			const channel = this.getChannel();
			const resolved = await this.resolveRelease();
			this._last.checkedAt = new Date().toISOString();
			if (!resolved || !resolved.manifest) {
				this._last.latest = null;
				this._last.reason = resolved ? "no-ota-assets" : "unreachable";
				return this.getStatus();
			}
			const { manifest, release } = resolved;
			const current = this.otaVersion();
			const newer =
				channel === "experimental"
					? semver.isNewerWithBuild(manifest.version, current)
					: semver.isNewer(manifest.version, current);
			const requiresCore = !semver.isAtLeast(this.coreVersion, manifest.minCoreVersion);
			this._last.latest = {
				version: manifest.version,
				minCoreVersion: manifest.minCoreVersion,
				notes: manifest.notes || null,
				htmlUrl: release.htmlUrl,
				assetUrl: manifest.assetUrl,
				requiresCore,
				updateAvailable: newer && !requiresCore,
			};
			this._last.reason = !newer ? "already-current" : requiresCore ? "requires-core" : "update-available";
			if (this.getMode() === "auto" && newer && !requiresCore) {
				this.install().catch((err) => this.log("warn", "auto-install failed", { err: String(err) }));
			}
			return this.getStatus();
		} finally {
			this._checking = false;
		}
	}

	async install() {
		const resolved = await this.resolveRelease();
		if (!resolved || !resolved.manifest) return { ok: false, reason: "no-ota-assets" };
		const { manifest } = resolved;
		if (!semver.isAtLeast(this.coreVersion, manifest.minCoreVersion)) {
			return { ok: false, reason: "requires-core" };
		}
		const channel = this.getChannel();
		const newer =
			channel === "experimental"
				? semver.isNewerWithBuild(manifest.version, this.otaVersion())
				: semver.isNewer(manifest.version, this.otaVersion());
		if (!newer) return { ok: false, reason: "already-current" };

		this.log("info", "Installing OTA payload", { version: manifest.version, channel });
		const result = await installBundle({
			otaDir: this.otaDir,
			manifest,
			fetchImpl: this.fetchImpl,
			publicKeyPem: this.publicKeyPem,
		});
		if (result.ok) {
			const s = state.readState(this.otaDir);
			s.activeVersion = manifest.version;
			s.bootAttempts = 0;
			state.writeState(this.otaDir, s);
			this.log("info", "OTA payload staged, requesting restart", { version: manifest.version });
			await this.requestRestart();
		} else {
			this.log("warn", "OTA install failed", { reason: result.reason });
		}
		return result;
	}

	getStatus() {
		const s = state.readState(this.otaDir);
		return {
			channel: this.getChannel(),
			mode: this.getMode(),
			coreVersion: this.coreVersion,
			runningVersion: this.otaVersion(),
			otaActive: this.otaVersion() !== this.coreVersion,
			activeVersion: s.activeVersion,
			quarantined: s.quarantined,
			checkedAt: this._last.checkedAt,
			reason: this._last.reason,
			latest: this._last.latest,
		};
	}

	start() {
		if (this._timer) return;
		const cfg = this.getConfig() || {};
		const hours = Math.min(168, Math.max(1, cfg.checkIntervalHours || 6));
		// A first check shortly after boot, then on the configured interval.
		setTimeout(() => this.check().catch(() => {}), 90_000);
		this._timer = setInterval(() => this.check().catch(() => {}), hours * 3_600_000);
	}

	stop() {
		if (this._timer) {
			clearInterval(this._timer);
			this._timer = null;
		}
	}
}

module.exports = { OtaManager };
