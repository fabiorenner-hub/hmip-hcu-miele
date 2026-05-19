"use strict";

/**
 * Tiny leveled logger used across the plugin.
 *
 * Logs are written to stdout/stderr (the HCU collects them per-plugin if
 * `logsEnabled` is true in the metadata label). A ring buffer of recent log
 * lines is also kept in memory and exposed by the debug dashboard.
 */

const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50 };

const RING_SIZE = 500;
const ring = [];

function envLevel() {
	const v = (process.env.LOG_LEVEL || "info").toLowerCase();
	return LEVELS[v] ?? LEVELS.info;
}

let currentLevel = envLevel();

function setLevel(level) {
	const lvl = typeof level === "string" ? LEVELS[level.toLowerCase()] : level;
	if (typeof lvl === "number") currentLevel = lvl;
}

function fmt(level, scope, msg, meta) {
	const ts = new Date().toISOString();
	const tag = scope ? `[${scope}]` : "";
	const base = `${ts} ${level.toUpperCase()} ${tag} ${msg}`;
	if (meta && Object.keys(meta).length > 0) {
		try {
			return `${base} ${JSON.stringify(meta)}`;
		} catch {
			return base;
		}
	}
	return base;
}

function pushRing(level, scope, msg, meta) {
	ring.push({ ts: Date.now(), level, scope, msg, meta: meta || null });
	if (ring.length > RING_SIZE) ring.shift();
}

function emit(levelName, scope, msg, meta) {
	if (LEVELS[levelName] < currentLevel) return;
	const line = fmt(levelName, scope, msg, meta);
	pushRing(levelName, scope, msg, meta);
	if (levelName === "error" || levelName === "warn") {
		console.error(line);
	} else {
		console.log(line);
	}
}

function child(scope) {
	return {
		trace: (m, meta) => emit("trace", scope, m, meta),
		debug: (m, meta) => emit("debug", scope, m, meta),
		info: (m, meta) => emit("info", scope, m, meta),
		warn: (m, meta) => emit("warn", scope, m, meta),
		error: (m, meta) => emit("error", scope, m, meta),
	};
}

function recent(limit = 200) {
	const n = Math.max(1, Math.min(RING_SIZE, limit));
	return ring.slice(-n);
}

module.exports = {
	setLevel,
	child,
	recent,
};
