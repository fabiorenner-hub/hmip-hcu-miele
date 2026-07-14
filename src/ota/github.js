"use strict";

/**
 * GitHub Releases access for the OTA subsystem.
 *
 * `fetchImpl` defaults to the global `fetch` (Node 18+). It is injectable so
 * tests can pass a stub. All network access is best-effort: any error yields
 * `null` and the caller simply keeps the current version.
 */

const { GITHUB_REPO } = require("../plugin-meta");

const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=20`;

function parseRelease(j) {
	if (j === null || typeof j !== "object") return null;
	const o = j;
	const tagName = typeof o.tag_name === "string" ? o.tag_name : null;
	if (tagName === null) return null;
	const htmlUrl =
		typeof o.html_url === "string" ? o.html_url : `https://github.com/${GITHUB_REPO}/releases`;
	const prerelease = o.prerelease === true;
	const assets = [];
	for (const a of Array.isArray(o.assets) ? o.assets : []) {
		const name = typeof a.name === "string" ? a.name : null;
		const url = typeof a.browser_download_url === "string" ? a.browser_download_url : null;
		if (name && url && url.startsWith("https://")) assets.push({ name, url });
	}
	return { tagName, htmlUrl, assets, prerelease };
}

function defaultFetch() {
	if (typeof globalThis.fetch !== "function") {
		throw new Error("global fetch is not available (Node 18+ required)");
	}
	return globalThis.fetch.bind(globalThis);
}

async function getJson(fetchImpl, url) {
	try {
		const r = await fetchImpl(url, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "hcu-ota" },
		});
		if (!r.ok) return null;
		return await r.json();
	} catch {
		return null;
	}
}

async function fetchLatestRelease(fetchImpl = defaultFetch()) {
	const j = await getJson(fetchImpl, LATEST_RELEASE_API);
	return j ? parseRelease(j) : null;
}

async function fetchLatestPrerelease(fetchImpl = defaultFetch()) {
	const j = await getJson(fetchImpl, RELEASES_API);
	if (!Array.isArray(j)) return null;
	for (const item of j) {
		const rel = parseRelease(item);
		if (rel && rel.prerelease) return rel;
	}
	return null;
}

function findOtaAssets(rel) {
	let manifest = null;
	let bundle = null;
	let sha256 = null;
	for (const a of rel.assets) {
		const n = a.name.toLowerCase();
		if (/^ota-manifest.*\.json$/u.test(n)) manifest = a;
		else if (n.endsWith(".sha256")) sha256 = a;
		else if (/^.*-ota-.*\.json$/u.test(n)) bundle = a;
	}
	return { manifest, bundle, sha256 };
}

module.exports = {
	LATEST_RELEASE_API,
	RELEASES_API,
	parseRelease,
	fetchLatestRelease,
	fetchLatestPrerelease,
	findOtaAssets,
	defaultFetch,
};
