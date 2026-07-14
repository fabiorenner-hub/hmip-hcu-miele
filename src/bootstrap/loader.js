"use strict";

/**
 * OTA bootstrap loader — the Docker CMD entrypoint.
 *
 * This file is IMAGE-only and never OTA-updatable. To avoid a broken OTA
 * payload taking the loader down with it, it imports ONLY Node builtins — no
 * app code, no node_modules. The tiny bits of semver logic it needs are
 * inlined below.
 *
 * Decision order (see decideBundle): no bundle → image; invalid/sha-mismatch →
 * image + quarantine; requires newer core → image (no quarantine);
 * core-supersedes (a fresh image ≥ the staged OTA) → image; crash-loop (≥3
 * boot attempts) → image + quarantine; otherwise → run the OTA payload.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ENV_PREFIX = "MIELE";
const MAX_BOOT_ATTEMPTS = 3;

// ---- inlined semver (no app imports) ----
function parseSemver(v) {
	const core = String(v || "").trim().replace(/^v/i, "").split(/[-+]/)[0] || "";
	const p = core.split(".");
	const n = (s) => {
		const x = Number.parseInt(s || "0", 10);
		return Number.isFinite(x) && x >= 0 ? x : 0;
	};
	return [n(p[0]), n(p[1]), n(p[2])];
}
function compareSemver(a, b) {
	const pa = parseSemver(a);
	const pb = parseSemver(b);
	for (let i = 0; i < 3; i += 1) {
		if (pa[i] > pb[i]) return 1;
		if (pa[i] < pb[i]) return -1;
	}
	return 0;
}
function buildTail(v) {
	const s = String(v || "");
	const i = s.indexOf("+");
	return i >= 0 ? s.slice(i + 1) : "";
}
function isNewerWithBuild(a, b) {
	const c = compareSemver(a, b);
	if (c !== 0) return c > 0;
	const ta = buildTail(a);
	const tb = buildTail(b);
	if (ta === tb) return false;
	return ta > tb;
}

function dataDir() {
	const env = process.env[`${ENV_PREFIX}_DATA_DIR`];
	if (env) return env;
	if (fs.existsSync("/data")) return "/data";
	return path.join(process.cwd(), "data");
}

function readJsonSafe(file) {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

function readState(otaDir) {
	const s = readJsonSafe(path.join(otaDir, "state.json")) || {};
	return {
		activeVersion: typeof s.activeVersion === "string" ? s.activeVersion : null,
		bootAttempts: Number.isInteger(s.bootAttempts) ? s.bootAttempts : 0,
		lastGoodAt: typeof s.lastGoodAt === "string" ? s.lastGoodAt : null,
		quarantined: Array.isArray(s.quarantined) ? s.quarantined.filter((v) => typeof v === "string") : [],
	};
}

function writeState(otaDir, state) {
	try {
		fs.mkdirSync(otaDir, { recursive: true });
		const tmp = path.join(otaDir, "state.json.tmp");
		fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
		fs.renameSync(tmp, path.join(otaDir, "state.json"));
	} catch {
		/* ignore */
	}
}

/**
 * Pure decision function. Exported for tests.
 *
 * @param {object} i
 * @param {boolean} i.hasActive
 * @param {boolean} i.manifestValid
 * @param {boolean} i.shaMatch          active/main.js hash == manifest.mainSha256
 * @param {boolean} i.hasMainSha        manifest carried a mainSha256 (old payloads may not)
 * @param {string}  i.coreVersion
 * @param {string}  i.activeVersion
 * @param {string}  i.minCoreVersion
 * @param {number}  i.bootAttempts
 * @param {string[]} i.quarantined
 * @returns {{ target: 'ota'|'image', reason: string, quarantine: boolean }}
 */
function decideBundle(i) {
	if (!i.hasActive || !i.activeVersion) {
		return { target: "image", reason: "no-bundle", quarantine: false };
	}
	if (i.quarantined && i.quarantined.includes(i.activeVersion)) {
		return { target: "image", reason: "quarantined", quarantine: false };
	}
	if (!i.manifestValid) {
		return { target: "image", reason: "manifest-invalid", quarantine: true };
	}
	// Only treat as a mismatch when the manifest actually carried mainSha256.
	if (i.hasMainSha && !i.shaMatch) {
		return { target: "image", reason: "sha-mismatch", quarantine: true };
	}
	if (compareSemver(i.coreVersion, i.minCoreVersion) < 0) {
		// Needs a newer core image; not the payload's fault → do not quarantine.
		return { target: "image", reason: "requires-core", quarantine: false };
	}
	// A freshly installed image whose version is >= the staged OTA supersedes it.
	if (!isNewerWithBuild(i.activeVersion, i.coreVersion)) {
		return { target: "image", reason: "core-supersedes", quarantine: false };
	}
	if (i.bootAttempts >= MAX_BOOT_ATTEMPTS) {
		return { target: "image", reason: "crash-loop", quarantine: true };
	}
	return { target: "ota", reason: "ota", quarantine: false };
}

function inspectActive(otaDir) {
	const activeDir = path.join(otaDir, "active");
	const mainFile = path.join(activeDir, "main.js");
	const manifest = readJsonSafe(path.join(activeDir, "manifest.json"));
	const hasActive = fs.existsSync(mainFile) && manifest !== null;
	let shaMatch = false;
	let hasMainSha = false;
	if (hasActive && typeof manifest.mainSha256 === "string") {
		hasMainSha = true;
		try {
			const bytes = fs.readFileSync(mainFile);
			const hex = crypto.createHash("sha256").update(bytes).digest("hex");
			shaMatch = hex.toLowerCase() === manifest.mainSha256.toLowerCase();
		} catch {
			shaMatch = false;
		}
	}
	return { activeDir, mainFile, manifest, hasActive, shaMatch, hasMainSha };
}

function coreVersion() {
	return process.env[`${ENV_PREFIX}_VERSION`] || "0.0.0";
}

function runLoader() {
	const dir = dataDir();
	const otaDir = path.join(dir, "ota");
	const state = readState(otaDir);
	const info = inspectActive(otaDir);
	const manifest = info.manifest || {};

	const decision = decideBundle({
		hasActive: info.hasActive,
		manifestValid: info.hasActive && typeof manifest.version === "string" && typeof manifest.minCoreVersion === "string",
		shaMatch: info.shaMatch,
		hasMainSha: info.hasMainSha,
		coreVersion: coreVersion(),
		activeVersion: typeof manifest.version === "string" ? manifest.version : state.activeVersion,
		minCoreVersion: typeof manifest.minCoreVersion === "string" ? manifest.minCoreVersion : "0.0.0",
		bootAttempts: state.bootAttempts,
		quarantined: state.quarantined,
	});

	if (decision.quarantine && manifest.version) {
		if (!state.quarantined.includes(manifest.version)) state.quarantined.push(manifest.version);
	}

	// Health marker: the started payload calls this after a clean boot.
	global.__otaMarkHealthy = () => {
		const s = readState(otaDir);
		s.bootAttempts = 0;
		s.lastGoodAt = new Date().toISOString();
		writeState(otaDir, s);
	};

	if (decision.target === "ota") {
		state.bootAttempts += 1;
		writeState(otaDir, state);
		// Let the running app report the OTA payload version (not the image).
		process.env[`${ENV_PREFIX}_OTA_VERSION`] = manifest.version;
		console.log(`[loader] running OTA bundle ${manifest.version} (attempt ${state.bootAttempts})`);
		try {
			const mod = require(info.mainFile);
			return invokeMain(mod, "ota");
		} catch (err) {
			console.error("[loader] OTA bundle failed to start, quarantining and falling back to image", err);
			if (manifest.version && !state.quarantined.includes(manifest.version)) {
				state.quarantined.push(manifest.version);
			}
			writeState(otaDir, state);
			return runImage();
		}
	}

	if (decision.quarantine) writeState(otaDir, state);
	console.log(`[loader] running image bundle (reason: ${decision.reason})`);
	return runImage();
}

function runImage() {
	// eslint-disable-next-line global-require
	const mod = require(path.join(__dirname, "..", "index.js"));
	return invokeMain(mod, "image");
}

function invokeMain(mod, which) {
	const main = mod && (mod.main || (mod.default && mod.default.main));
	if (typeof main !== "function") {
		throw new Error(`[loader] ${which} entry does not export a main() function`);
	}
	return Promise.resolve()
		.then(() => main())
		.catch((err) => {
			console.error(`[loader] ${which} main() rejected`, err);
			process.exitCode = 1;
		});
}

// Global robustness (per steering): never let an unhandled rejection kill boot.
process.on("unhandledRejection", (reason) => {
	console.error("[loader] unhandledRejection", reason);
});
process.on("uncaughtException", (err) => {
	console.error("[loader] uncaughtException", err);
});

if (require.main === module) {
	runLoader();
}

module.exports = { decideBundle, runLoader, MAX_BOOT_ATTEMPTS };
