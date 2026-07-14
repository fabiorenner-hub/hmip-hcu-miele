"use strict";

/**
 * Integrity + optional authenticity checks for OTA payloads.
 *
 *   - sha256 must always match the manifest (mandatory).
 *   - Ed25519 signature is optional: no public key configured → no-op (true);
 *     key present but signature missing/broken → false.
 */

const { createHash, verify: edVerify } = require("node:crypto");

function sha256Hex(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

function sha256Matches(bytes, expected) {
	if (typeof expected !== "string") return false;
	return sha256Hex(bytes).toLowerCase() === expected.toLowerCase();
}

function verifySignature(bytes, signatureB64, publicKeyPem) {
	if (!publicKeyPem) return true;
	if (!signatureB64) return false;
	try {
		return edVerify(null, bytes, publicKeyPem, Buffer.from(signatureB64, "base64"));
	} catch {
		return false;
	}
}

module.exports = { sha256Hex, sha256Matches, verifySignature };
