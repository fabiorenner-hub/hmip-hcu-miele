"use strict";

/**
 * Tests for the HPA (HCU Plugin Analytics) call-home client.
 *
 * Verifies protocol conformance (schema/event/installId/versions, 4096-byte
 * limit, 204 handling), the fixed internal endpoint, opt-out behaviour, and the
 * privacy guardrails (no PII, no endpoint leakage in the payload).
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

const { CallHome, loadInstallId, readState, INSTALL_ID_RE, MAX_BODY, ENDPOINT } = require("../src/analytics/call-home");

function tmpDir() {
	return fs.mkdtempSync(path.join(os.tmpdir(), "hpa-"));
}

function makeClient(dir, cfg, fetchImpl, over = {}) {
	return new CallHome({
		dataDir: dir,
		pluginId: "de.example.miele.plugin",
		getConfig: () => cfg,
		getCoreVersion: () => "1.3.0",
		getOtaVersion: () => "1.3.0",
		getLang: () => "de-DE",
		getArch: () => "arm64",
		getBuildId: () => null,
		fetchImpl,
		...over,
	});
}

test("the endpoint is a fixed internal https URL (not from config)", () => {
	assert.ok(ENDPOINT.startsWith("https://"));
	assert.ok(ENDPOINT.endsWith("ingest.php"));
});

test("installId is 64 lowercase hex, stable, and migrates legacy values", async () => {
	const dir = tmpDir();
	fs.writeFileSync(path.join(dir, "analytics-id"), "550e8400-e29b-41d4-a716-446655440000\n");
	const id1 = await loadInstallId(dir);
	assert.match(id1, INSTALL_ID_RE);
	const id2 = await loadInstallId(dir);
	assert.equal(id1, id2, "must be stable across reads/restarts");
});

test("opt-out: sends by default when config is empty", async () => {
	let hit = false;
	const c = makeClient(tmpDir(), {}, async () => { hit = true; return { status: 204 }; });
	const r = await c.send("start");
	assert.equal(hit, true);
	assert.equal(r.status, 204);
});

test("does NOT send when explicitly disabled", async () => {
	const sent = [];
	const c = makeClient(tmpDir(), { enabled: false }, async (u, i) => { sent.push(i); return { status: 204 }; });
	const r = await c.send("start");
	assert.equal(r.skipped, true);
	assert.equal(sent.length, 0);
});

test("payload conforms to the schema and carries no forbidden fields or endpoint", async () => {
	const c = makeClient(tmpDir(), { enabled: true }, async () => ({ status: 204 }));
	const p = await c.buildPayload("start");
	assert.equal(p.schema, 1);
	assert.equal(p.event, "start");
	assert.match(p.installId, INSTALL_ID_RE);
	assert.equal(p.pluginId, "de.example.miele.plugin");
	assert.equal(p.coreVersion, "1.3.0");
	assert.equal(p.otaVersion, "1.3.0");
	assert.equal(p.arch, "arm64");
	assert.equal(p.lang, "de-DE");
	const json = JSON.stringify(p).toLowerCase();
	for (const forbidden of ["token", "secret", "sgtin", "fabnumber", "devicename", "address", "latitude", "counts", "uptime", "endpoint", "ingest.php", "http"]) {
		assert.ok(!json.includes(forbidden), `payload must not contain "${forbidden}"`);
	}
	assert.ok(Buffer.byteLength(JSON.stringify(p), "utf8") <= MAX_BODY);
});

test("send posts JSON to the internal endpoint, no secret header, 204 = success", async () => {
	let captured = null;
	const c = makeClient(tmpDir(), { enabled: true }, async (u, i) => { captured = { u, i }; return { status: 204 }; });
	const r = await c.send("start");
	assert.equal(r.status, 204);
	assert.equal(captured.u, ENDPOINT);
	assert.equal(captured.i.method, "POST");
	assert.equal(captured.i.headers["Content-Type"], "application/json");
	assert.equal(captured.i.headers["X-HPA-Ping-Secret"], undefined);
	const st = readState(c.dataDir);
	assert.equal(st.lastTelemetryEvent, "start");
	assert.equal(st.lastReportedVersion, "1.3.0");
	assert.ok(st.lastTelemetrySuccess);
});

test("400 is reported as status and does not update success state", async () => {
	const c = makeClient(tmpDir(), { enabled: true }, async () => ({ status: 400 }));
	const r = await c.send("start");
	assert.equal(r.status, 400);
	const st = readState(c.dataDir);
	assert.equal(st.lastTelemetrySuccess, null);
	assert.ok(st.lastTelemetryAttempt);
});

test("reportStartup sends 'start' first, 'update' when the version changed", async () => {
	const dir = tmpDir();
	const events = [];
	const c = makeClient(dir, { enabled: true }, async (u, i) => { events.push(JSON.parse(i.body).event); return { status: 204 }; });
	await c.reportStartup();
	assert.equal(events[0], "start");
	const c2 = new CallHome({
		dataDir: dir,
		pluginId: "de.example.miele.plugin",
		getConfig: () => ({ enabled: true }),
		getCoreVersion: () => "1.4.0",
		getOtaVersion: () => "1.4.0",
		fetchImpl: async (u, i) => { events.push(JSON.parse(i.body).event); return { status: 204 }; },
	});
	await c2.reportStartup();
	assert.equal(events[1], "update");
});

test("heartbeat send records lastHeartbeatAt", async () => {
	const c = makeClient(tmpDir(), { enabled: true }, async () => ({ status: 204 }));
	await c.send("heartbeat");
	const st = readState(c.dataDir);
	assert.ok(st.lastHeartbeatAt);
	assert.equal(st.lastTelemetryEvent, "heartbeat");
});
