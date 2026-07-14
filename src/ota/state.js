"use strict";

/**
 * Persistent OTA runtime state under `<dataDir>/ota/state.json`.
 *
 * Shape: { activeVersion, bootAttempts, lastGoodAt, quarantined[] }.
 * All writes are atomic (temp file + rename).
 */

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_STATE = Object.freeze({
	activeVersion: null,
	bootAttempts: 0,
	lastGoodAt: null,
	quarantined: [],
});

function statePath(otaDir) {
	return path.join(otaDir, "state.json");
}

function readState(otaDir) {
	try {
		const raw = fs.readFileSync(statePath(otaDir), "utf8");
		const parsed = JSON.parse(raw);
		return {
			activeVersion: typeof parsed.activeVersion === "string" ? parsed.activeVersion : null,
			bootAttempts: Number.isInteger(parsed.bootAttempts) ? parsed.bootAttempts : 0,
			lastGoodAt: typeof parsed.lastGoodAt === "string" ? parsed.lastGoodAt : null,
			quarantined: Array.isArray(parsed.quarantined)
				? parsed.quarantined.filter((v) => typeof v === "string")
				: [],
		};
	} catch {
		return { ...DEFAULT_STATE, quarantined: [] };
	}
}

function writeState(otaDir, state) {
	try {
		fs.mkdirSync(otaDir, { recursive: true });
		const tmp = statePath(otaDir) + ".tmp";
		fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
		fs.renameSync(tmp, statePath(otaDir));
	} catch {
		/* best-effort; never crash the plugin over state persistence */
	}
}

function quarantine(otaDir, version) {
	const state = readState(otaDir);
	if (version && !state.quarantined.includes(version)) {
		state.quarantined.push(version);
	}
	writeState(otaDir, state);
	return state;
}

module.exports = { DEFAULT_STATE, statePath, readState, writeState, quarantine };
