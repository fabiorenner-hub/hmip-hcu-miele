// Builds an OTA payload for a channel: `stable` (default) or `experimental`.
//
//   node scripts/build-ota.mjs stable
//   node scripts/build-ota.mjs experimental
//
// Output (written to AB/ota/, which is git-ignored):
//   - <bundleName>            single-file JSON payload (main.js + public/* as b64)
//   - <bundleName>.sha256     hex digest of the payload
//   - ota-manifest[-exp].json validated manifest referencing the payload
//
// Stable:       version = X.Y.Z            tag = v<X.Y.Z>
// Experimental: version = X.Y.Z+exp.<utc>  tag = experimental (rolling)

import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const channel = (process.argv[2] || "stable").toLowerCase() === "experimental" ? "experimental" : "stable";

const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const GITHUB_REPO = "fabiorenner-hub/hmip-hcu-miele";
const BUNDLE_FORMAT = "miele-ota-1";
const baseVersion = pkg.version;
// The minimum image (core) version able to RUN an OTA payload. This is the
// first release that shipped the bootstrap loader — NOT the payload's own
// version (otherwise OTA could never update an older core).
const MIN_CORE_VERSION = "1.3.0";

function utcStamp() {
	return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

const version = channel === "experimental" ? `${baseVersion}+exp.${utcStamp()}` : baseVersion;
const tag = channel === "experimental" ? "experimental" : `v${baseVersion}`;
const bundleName =
	channel === "experimental"
		? `hmip-hcu-miele-ota-exp.json`
		: `hmip-hcu-miele-ota-${baseVersion}.json`;
const manifestName = channel === "experimental" ? "ota-manifest-exp.json" : "ota-manifest.json";

const outDir = path.join(root, "AB", "ota");
await mkdir(outDir, { recursive: true });

// 1) Bundle src/index.js into a single self-contained CJS main.js.
const bundleResult = await build({
	entryPoints: [path.join(root, "src", "index.js")],
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node18",
	write: false,
	logLevel: "warning",
});
const mainJs = Buffer.from(bundleResult.outputFiles[0].contents);

// 2) Collect public/* as base64.
const files = { "main.js": mainJs.toString("base64") };
async function walk(dir, relBase) {
	for (const entry of await readdir(dir)) {
		const abs = path.join(dir, entry);
		const rel = `${relBase}/${entry}`;
		const s = await stat(abs);
		if (s.isDirectory()) await walk(abs, rel);
		else files[rel] = (await readFile(abs)).toString("base64");
	}
}
await walk(path.join(root, "public"), "public");

// 3) Serialize the payload and hash it.
const payload = JSON.stringify({ format: BUNDLE_FORMAT, version, files });
const sha256 = createHash("sha256").update(payload).digest("hex");
await writeFile(path.join(outDir, bundleName), payload, "utf8");
await writeFile(path.join(outDir, `${bundleName}.sha256`), `${sha256}  ${bundleName}\n`, "utf8");

// 4) Manifest referencing the release asset URL.
const assetUrl = `https://github.com/${GITHUB_REPO}/releases/download/${tag}/${bundleName}`;
const manifest = {
	version,
	minCoreVersion: MIN_CORE_VERSION,
	sha256,
	assetUrl,
	bundleName,
	notes: `${channel} OTA build of ${version}`,
};
await writeFile(path.join(outDir, manifestName), JSON.stringify(manifest, null, 2), "utf8");

console.log(`[build-ota] channel=${channel} version=${version} tag=${tag}`);
console.log(`[build-ota] wrote ${path.relative(root, path.join(outDir, bundleName))} (${mainJs.length} B main.js, sha256 ${sha256.slice(0, 12)}…)`);
console.log(`[build-ota] wrote ${path.relative(root, path.join(outDir, manifestName))}`);
