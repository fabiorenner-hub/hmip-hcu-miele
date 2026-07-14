"use strict";

/**
 * Downloads, verifies and installs an OTA payload.
 *
 * Payload = a single JSON file:
 *   { format, version, files: { "main.js": <b64>, "public/...": <b64>, ... } }
 *
 * Flow:
 *   download → sha256 == manifest.sha256 (mandatory)
 *            → optional Ed25519 signature
 *            → parse bundle (path-traversal guard: only `main.js` + `public/`)
 *            → write staging/
 *            → write staging/manifest.json incl. mainSha256 (hash of the
 *              unpacked main.js — the loader checks exactly this)
 *            → atomically swap active/ via rename.
 * On any failure the existing active/ is left untouched.
 */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const { sha256Hex, sha256Matches, verifySignature } = require("./verify");

const BUNDLE_FORMAT = "miele-ota-1";

/** Only `main.js` and files under `public/` are allowed. No traversal. */
function isSafeBundlePath(p) {
	if (typeof p !== "string" || p.length === 0) return false;
	if (p.includes("\\") || p.includes("..")) return false;
	if (p.startsWith("/")) return false;
	if (p === "main.js") return true;
	return p.startsWith("public/") && !p.endsWith("/");
}

function parseBundleFile(jsonText) {
	let obj;
	try {
		obj = JSON.parse(jsonText);
	} catch {
		return null;
	}
	if (!obj || typeof obj !== "object") return null;
	if (typeof obj.version !== "string") return null;
	if (!obj.files || typeof obj.files !== "object") return null;
	const files = {};
	for (const [rel, b64] of Object.entries(obj.files)) {
		if (!isSafeBundlePath(rel)) return null;
		if (typeof b64 !== "string") return null;
		files[rel] = Buffer.from(b64, "base64");
	}
	if (!files["main.js"]) return null;
	return { version: obj.version, format: obj.format, files };
}

async function rmrf(dir) {
	await fsp.rm(dir, { recursive: true, force: true });
}

/**
 * @param {object} opts
 * @param {string} opts.otaDir            <dataDir>/ota
 * @param {object} opts.manifest          validated manifest
 * @param {Function} [opts.fetchImpl]     defaults to global fetch
 * @param {string} [opts.publicKeyPem]    optional Ed25519 pubkey (PEM)
 * @returns {Promise<{ ok: boolean, reason?: string, version?: string }>}
 */
async function installBundle({ otaDir, manifest, fetchImpl, publicKeyPem }) {
	const doFetch = fetchImpl || (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
	if (!doFetch) return { ok: false, reason: "no-fetch" };

	const stagingDir = path.join(otaDir, "staging");
	const activeDir = path.join(otaDir, "active");

	let bytes;
	try {
		const res = await doFetch(manifest.assetUrl, { headers: { "User-Agent": "hcu-ota" } });
		if (!res.ok) return { ok: false, reason: `download-${res.status}` };
		bytes = Buffer.from(await res.arrayBuffer());
	} catch {
		return { ok: false, reason: "download-failed" };
	}

	if (!sha256Matches(bytes, manifest.sha256)) return { ok: false, reason: "sha-mismatch" };
	if (!verifySignature(bytes, manifest.signature, publicKeyPem)) {
		return { ok: false, reason: "verify-failed" };
	}

	const bundle = parseBundleFile(bytes.toString("utf8"));
	if (!bundle) return { ok: false, reason: "bundle-invalid" };

	try {
		await rmrf(stagingDir);
		await fsp.mkdir(stagingDir, { recursive: true });
		for (const [rel, buf] of Object.entries(bundle.files)) {
			const dest = path.join(stagingDir, rel);
			// Defense in depth: ensure the resolved path stays inside staging.
			if (!dest.startsWith(stagingDir + path.sep) && dest !== path.join(stagingDir, "main.js")) {
				return { ok: false, reason: "path-escape" };
			}
			await fsp.mkdir(path.dirname(dest), { recursive: true });
			await fsp.writeFile(dest, buf);
		}
		const mainSha256 = sha256Hex(bundle.files["main.js"]);
		const stagedManifest = { ...manifest, mainSha256 };
		await fsp.writeFile(
			path.join(stagingDir, "manifest.json"),
			JSON.stringify(stagedManifest, null, 2),
			"utf8",
		);

		// Atomic-ish swap: move current active aside, promote staging, drop old.
		const backupDir = path.join(otaDir, `active.old-${Date.now()}`);
		if (fs.existsSync(activeDir)) await fsp.rename(activeDir, backupDir);
		await fsp.rename(stagingDir, activeDir);
		await rmrf(backupDir);

		return { ok: true, version: manifest.version };
	} catch (err) {
		await rmrf(stagingDir).catch(() => {});
		return { ok: false, reason: `install-failed:${err && err.message}` };
	}
}

module.exports = { BUNDLE_FORMAT, isSafeBundlePath, parseBundleFile, installBundle };
