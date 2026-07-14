"use strict";

/**
 * Tests for the OTA subsystem: semver, github parsing, installer guards,
 * loader.decideBundle branches, and the manager channel logic.
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const semver = require("../src/ota/semver");
const github = require("../src/ota/github");
const installer = require("../src/ota/installer");
const { decideBundle, MAX_BOOT_ATTEMPTS } = require("../src/bootstrap/loader");
const { OtaManager } = require("../src/ota/manager");

// ---------- semver ----------

test("isNewerWithBuild: build tail breaks ties and beats no-tail", () => {
	assert.equal(semver.isNewer("1.2.0", "1.1.9"), true);
	assert.equal(semver.isNewerWithBuild("1.2.0+exp.20260101T000000Z", "1.2.0"), true);
	assert.equal(
		semver.isNewerWithBuild("1.2.0+exp.20260102T000000Z", "1.2.0+exp.20260101T000000Z"),
		true,
	);
	assert.equal(
		semver.isNewerWithBuild("1.2.0+exp.20260101T000000Z", "1.2.0+exp.20260101T000000Z"),
		false,
	);
	assert.equal(semver.isAtLeast("1.4.7", "1.4.7"), true);
	assert.equal(semver.isAtLeast("1.4.6", "1.4.7"), false);
});

// ---------- github ----------

test("parseRelease extracts tag, prerelease flag and https assets only", () => {
	const rel = github.parseRelease({
		tag_name: "v1.2.0",
		html_url: "https://github.com/x/y/releases/tag/v1.2.0",
		prerelease: false,
		assets: [
			{ name: "ota-manifest.json", browser_download_url: "https://example.com/ota-manifest.json" },
			{ name: "evil.json", browser_download_url: "http://insecure/evil.json" },
		],
	});
	assert.equal(rel.tagName, "v1.2.0");
	assert.equal(rel.prerelease, false);
	assert.equal(rel.assets.length, 1, "http asset must be dropped");
});

test("fetchLatestPrerelease returns the first prerelease in the list", async () => {
	const stub = async () => ({
		ok: true,
		status: 200,
		json: async () => [
			{ tag_name: "v1.2.0", prerelease: false, assets: [] },
			{ tag_name: "experimental", prerelease: true, assets: [] },
		],
	});
	const rel = await github.fetchLatestPrerelease(stub);
	assert.equal(rel.tagName, "experimental");
	assert.equal(rel.prerelease, true);
});

test("findOtaAssets classifies manifest / bundle / sha256", () => {
	const set = github.findOtaAssets({
		assets: [
			{ name: "ota-manifest.json", url: "https://e/ota-manifest.json" },
			{ name: "hmip-hcu-miele-ota-1.2.0.json", url: "https://e/bundle.json" },
			{ name: "hmip-hcu-miele-ota-1.2.0.json.sha256", url: "https://e/bundle.sha256" },
		],
	});
	assert.ok(set.manifest && set.bundle && set.sha256);
});

// ---------- installer guards ----------

test("isSafeBundlePath blocks traversal and absolute paths", () => {
	assert.equal(installer.isSafeBundlePath("main.js"), true);
	assert.equal(installer.isSafeBundlePath("public/app.css"), true);
	assert.equal(installer.isSafeBundlePath("../etc/passwd"), false);
	assert.equal(installer.isSafeBundlePath("/abs"), false);
	assert.equal(installer.isSafeBundlePath("public/../secret"), false);
	assert.equal(installer.isSafeBundlePath("other/file.js"), false);
});

test("parseBundleFile rejects payloads without main.js", () => {
	const good = JSON.stringify({ version: "1.0.0", files: { "main.js": Buffer.from("x").toString("base64") } });
	const bad = JSON.stringify({ version: "1.0.0", files: { "public/x": Buffer.from("y").toString("base64") } });
	assert.ok(installer.parseBundleFile(good));
	assert.equal(installer.parseBundleFile(bad), null);
});

test("installBundle: sha mismatch aborts, happy path stages active/", async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-inst-"));
	const otaDir = path.join(tmp, "ota");
	const payload = JSON.stringify({
		format: "miele-ota-1",
		version: "1.3.0",
		files: { "main.js": Buffer.from("module.exports={main(){}}").toString("base64") },
	});
	const buf = Buffer.from(payload, "utf8");
	const sha = createHash("sha256").update(buf).digest("hex");
	const stubFetch = async () => ({
		ok: true,
		status: 200,
		arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
	});

	const bad = await installer.installBundle({
		otaDir,
		manifest: { assetUrl: "https://e/b.json", sha256: "0".repeat(64), version: "1.3.0", minCoreVersion: "1.0.0", bundleName: "b.json" },
		fetchImpl: stubFetch,
	});
	assert.equal(bad.ok, false);
	assert.equal(bad.reason, "sha-mismatch");

	const ok = await installer.installBundle({
		otaDir,
		manifest: { assetUrl: "https://e/b.json", sha256: sha, version: "1.3.0", minCoreVersion: "1.0.0", bundleName: "b.json" },
		fetchImpl: stubFetch,
	});
	assert.equal(ok.ok, true);
	const activeMain = path.join(otaDir, "active", "main.js");
	const activeManifest = JSON.parse(fs.readFileSync(path.join(otaDir, "active", "manifest.json"), "utf8"));
	assert.ok(fs.existsSync(activeMain));
	assert.ok(typeof activeManifest.mainSha256 === "string" && activeManifest.mainSha256.length === 64);
	fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------- loader.decideBundle ----------

const baseInput = {
	hasActive: true,
	manifestValid: true,
	shaMatch: true,
	hasMainSha: true,
	coreVersion: "1.2.0",
	activeVersion: "1.3.0",
	minCoreVersion: "1.2.0",
	bootAttempts: 0,
	quarantined: [],
};

test("decideBundle: no bundle → image", () => {
	const d = decideBundle({ ...baseInput, hasActive: false, activeVersion: null });
	assert.equal(d.target, "image");
	assert.equal(d.reason, "no-bundle");
});

test("decideBundle: sha mismatch → image + quarantine", () => {
	const d = decideBundle({ ...baseInput, shaMatch: false });
	assert.equal(d.target, "image");
	assert.equal(d.quarantine, true);
});

test("decideBundle: requires newer core → image, NO quarantine", () => {
	const d = decideBundle({ ...baseInput, coreVersion: "1.1.0", minCoreVersion: "1.4.0" });
	assert.equal(d.target, "image");
	assert.equal(d.reason, "requires-core");
	assert.equal(d.quarantine, false);
});

test("decideBundle: core supersedes staged OTA → image", () => {
	const d = decideBundle({ ...baseInput, coreVersion: "1.3.0", activeVersion: "1.3.0" });
	assert.equal(d.target, "image");
	assert.equal(d.reason, "core-supersedes");
});

test("decideBundle: crash loop → image + quarantine", () => {
	const d = decideBundle({ ...baseInput, bootAttempts: MAX_BOOT_ATTEMPTS });
	assert.equal(d.target, "image");
	assert.equal(d.reason, "crash-loop");
	assert.equal(d.quarantine, true);
});

test("decideBundle: healthy newer OTA → ota", () => {
	const d = decideBundle(baseInput);
	assert.equal(d.target, "ota");
});

test("decideBundle: missing mainSha256 (old payload) is not a mismatch", () => {
	const d = decideBundle({ ...baseInput, hasMainSha: false, shaMatch: false });
	assert.equal(d.target, "ota");
});

// ---------- manager channel selection ----------

function makeManager(channel, coreVersion, manifest, urls) {
	const bundleManifestUrl = "https://e/ota-manifest.json";
	const release = {
		tag_name: channel === "experimental" ? "experimental" : "v9.9.9",
		html_url: "https://e/rel",
		prerelease: channel === "experimental",
		assets: [{ name: "ota-manifest.json", browser_download_url: bundleManifestUrl }],
	};
	const fetchImpl = async (url) => {
		urls.push(url);
		if (url === github.LATEST_RELEASE_API) return { ok: true, status: 200, json: async () => release };
		if (url === github.RELEASES_API) return { ok: true, status: 200, json: async () => [release] };
		if (url === bundleManifestUrl) return { ok: true, status: 200, text: async () => JSON.stringify(manifest) };
		return { ok: false, status: 404, json: async () => null, text: async () => "" };
	};
	return new OtaManager({
		dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "ota-mgr-")),
		coreVersion,
		getConfig: () => ({ mode: "manual", channel, checkIntervalHours: 6 }),
		fetchImpl,
	});
}

test("manager: stable channel hits the latest-release endpoint", async () => {
	const urls = [];
	const mgr = makeManager("stable", "1.0.0", {
		version: "1.2.0", minCoreVersion: "1.0.0", sha256: "a".repeat(64), assetUrl: "https://e/b.json", bundleName: "b.json",
	}, urls);
	const status = await mgr.check();
	assert.ok(urls.includes(github.LATEST_RELEASE_API));
	assert.equal(status.reason, "update-available");
	assert.equal(status.latest.updateAvailable, true);
});

test("manager: experimental channel hits the releases list endpoint", async () => {
	const urls = [];
	const mgr = makeManager("experimental", "1.2.0", {
		version: "1.2.0+exp.20260101T000000Z", minCoreVersion: "1.0.0", sha256: "a".repeat(64), assetUrl: "https://e/b.json", bundleName: "b.json",
	}, urls);
	const status = await mgr.check();
	assert.ok(urls.includes(github.RELEASES_API));
	assert.equal(status.reason, "update-available");
});

test("manager: requiresCore is reported when minCoreVersion exceeds core", async () => {
	const urls = [];
	const mgr = makeManager("stable", "1.0.0", {
		version: "2.0.0", minCoreVersion: "2.0.0", sha256: "a".repeat(64), assetUrl: "https://e/b.json", bundleName: "b.json",
	}, urls);
	const status = await mgr.check();
	assert.equal(status.reason, "requires-core");
	assert.equal(status.latest.requiresCore, true);
	assert.equal(status.latest.updateAvailable, false);
});

test("manager: already-current when versions match", async () => {
	const urls = [];
	const mgr = makeManager("stable", "1.2.0", {
		version: "1.2.0", minCoreVersion: "1.0.0", sha256: "a".repeat(64), assetUrl: "https://e/b.json", bundleName: "b.json",
	}, urls);
	const status = await mgr.check();
	assert.equal(status.reason, "already-current");
});
