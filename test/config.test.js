"use strict";

/**
 * Tests for config value normalizers (pure helpers, no filesystem needed).
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");

const config = require("../src/config");

test("normalizeHttpPort clamps to a valid TCP port and defaults to 8765", () => {
	assert.equal(config.normalizeHttpPort(9000), 9000);
	assert.equal(config.normalizeHttpPort("8080"), 8080);
	assert.equal(config.normalizeHttpPort(0), 1); // clamped to min
	assert.equal(config.normalizeHttpPort(70000), 65535); // clamped to max
	assert.equal(config.normalizeHttpPort(undefined), 8765);
	assert.equal(config.normalizeHttpPort("nope"), 8765);
	assert.equal(config.normalizeHttpPort(8765), 8765);
});

test("normalizeUpdates defaults to auto/stable (OTA on) and respects manual", () => {
	assert.deepEqual(config.normalizeUpdates(undefined), { mode: "auto", channel: "stable", checkIntervalHours: 6 });
	assert.equal(config.normalizeUpdates({ mode: "manual" }).mode, "manual");
	assert.equal(config.normalizeUpdates({ channel: "experimental" }).channel, "experimental");
	assert.equal(config.normalizeUpdates({ checkIntervalHours: 999 }).checkIntervalHours, 168);
});

test("normalizeAnalytics is opt-out (on unless explicitly disabled) and stores no endpoint", () => {
	assert.deepEqual(config.normalizeAnalytics(undefined), { enabled: true });
	assert.deepEqual(config.normalizeAnalytics({ enabled: false }), { enabled: false });
	assert.deepEqual(config.normalizeAnalytics({ enabled: true, endpoint: "https://x" }), { enabled: true });
});
