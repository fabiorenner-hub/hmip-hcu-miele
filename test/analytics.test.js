"use strict";

/**
 * Tests for the opt-in call-home analytics module.
 *
 * Verifies the privacy guardrails: nothing is sent while disabled or without a
 * https endpoint, the payload carries no forbidden fields, and the installId
 * is stable across "restarts".
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

const { CallHome, loadInstallId } = require("../src/analytics/call-home");

function tmpDir() {
	return fs.mkdtempSync(path.join(os.tmpdir(), "analytics-"));
}

const samplePayload = () => ({
	version: "1.2.0",
	coreVersion: "1.2.0",
	channel: "stable",
	otaActive: false,
	locale: "de-DE",
	uptimeH: 1.5,
	counts: { appliances: 3, included: 2 },
});

test("CallHome does NOT send when disabled", async () => {
	const sent = [];
	const ch = new CallHome({
		dataDir: tmpDir(),
		getConfig: () => ({ enabled: false, endpoint: "https://collector.example/ping", intervalHours: 24 }),
		buildPayload: samplePayload,
		fetchImpl: async (u, i) => {
			sent.push({ u, i });
			return { ok: true, status: 204 };
		},
	});
	await ch.send();
	assert.equal(sent.length, 0);
});

test("CallHome does NOT send to a non-https endpoint", async () => {
	const sent = [];
	const ch = new CallHome({
		dataDir: tmpDir(),
		getConfig: () => ({ enabled: true, endpoint: "http://insecure.example/ping", intervalHours: 24 }),
		buildPayload: samplePayload,
		fetchImpl: async (u) => {
			sent.push(u);
			return { ok: true, status: 204 };
		},
	});
	await ch.send();
	assert.equal(sent.length, 0);
});

test("CallHome sends the preview payload when enabled with https", async () => {
	let body = null;
	const ch = new CallHome({
		dataDir: tmpDir(),
		getConfig: () => ({ enabled: true, endpoint: "https://collector.example/ping", intervalHours: 24 }),
		buildPayload: samplePayload,
		fetchImpl: async (u, i) => {
			body = JSON.parse(i.body);
			return { ok: true, status: 204 };
		},
	});
	await ch.send();
	assert.ok(body, "a request should have been sent");
	assert.equal(body.channel, "stable");
	assert.equal(body.counts.appliances, 3);
});

test("payload contains no forbidden (identifying) fields", async () => {
	const ch = new CallHome({
		dataDir: tmpDir(),
		getConfig: () => ({ enabled: true, endpoint: "https://c/e", intervalHours: 24 }),
		buildPayload: samplePayload,
	});
	const preview = await ch.preview();
	const json = JSON.stringify(preview).toLowerCase();
	for (const forbidden of ["token", "secret", "refresh_token", "fabnumber", "devicename", "latitude", "address"]) {
		assert.ok(!json.includes(forbidden), `payload must not contain "${forbidden}"`);
	}
	// It must carry an anonymous installId and the pluginId.
	assert.ok(typeof preview.installId === "string" && preview.installId.length >= 8);
	assert.equal(preview.pluginId, "de.example.miele.plugin");
});

test("installId is stable across restarts (persisted to /data)", async () => {
	const dir = tmpDir();
	const id1 = await loadInstallId(dir);
	const id2 = await loadInstallId(dir);
	assert.equal(id1, id2);
	// A fresh CallHome on the same dir sees the same id.
	const ch = new CallHome({ dataDir: dir, getConfig: () => ({ enabled: false }), buildPayload: samplePayload });
	const preview = await ch.preview();
	assert.equal(preview.installId, id1);
});
