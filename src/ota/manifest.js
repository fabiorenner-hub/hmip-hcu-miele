"use strict";

/**
 * OTA manifest shape + validation.
 *
 * The reference uses Zod; this repo has no Zod dependency, so we validate the
 * same schema with plain checks and return `null` on any mismatch (identical
 * behaviour to `safeParse().success ? data : null`).
 */

const SEMVER_RE = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u;
const SHA256_RE = /^[0-9a-f]{64}$/iu;

function isNonEmptyString(v) {
	return typeof v === "string" && v.length > 0;
}

function validateManifest(obj) {
	if (obj === null || typeof obj !== "object") return null;
	const {
		version,
		minCoreVersion,
		sha256,
		assetUrl,
		bundleName,
		signature,
		notes,
	} = obj;

	if (!isNonEmptyString(version) || !SEMVER_RE.test(version)) return null;
	if (!isNonEmptyString(minCoreVersion) || !SEMVER_RE.test(minCoreVersion)) return null;
	if (!isNonEmptyString(sha256) || !SHA256_RE.test(sha256)) return null;
	if (!isNonEmptyString(assetUrl) || !assetUrl.startsWith("https://")) return null;
	if (!isNonEmptyString(bundleName)) return null;
	if (signature !== undefined && !isNonEmptyString(signature)) return null;
	if (notes !== undefined && typeof notes !== "string") return null;

	const out = { version, minCoreVersion, sha256, assetUrl, bundleName };
	if (signature !== undefined) out.signature = signature;
	if (notes !== undefined) out.notes = notes;
	return out;
}

function parseManifestJson(json) {
	try {
		return validateManifest(JSON.parse(json));
	} catch {
		return null;
	}
}

module.exports = { validateManifest, parseManifestJson, SEMVER_RE, SHA256_RE };
