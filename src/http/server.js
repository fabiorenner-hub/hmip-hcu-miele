"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const config = require("../config");
const oauth = require("../miele/oauth");
const loggerModule = require("../logger");
const logger = loggerModule.child("http");

/**
 * Embedded HTTP server.
 *
 * Endpoints:
 *   GET  /                  - tiny landing page with links
 *   GET  /dashboard         - debug dashboard (HTML)
 *   GET  /api/state         - JSON snapshot for the dashboard
 *   GET  /api/logs          - JSON log ring buffer
 *   POST /api/refresh-now   - kick off an immediate Miele refresh
 *   POST /api/test-message  - send a test push to the HmIP smartphone app
 *   GET  /api/ota/status    - OTA update status (channel, versions, latest)
 *   POST /api/ota/check     - trigger an OTA check now
 *   POST /api/ota/install   - install the latest OTA payload + restart
 *   GET  /api/analytics/preview - exact anonymous payload the plugin would send
 *   PUT  /api/config        - update the updates/analytics settings
 *   GET  /oauth/start       - redirect to Miele's authorize endpoint
 *   GET  /oauth/callback    - OAuth2 redirect_uri target
 */
function createServer({ pluginContext }) {
	const publicDir = path.join(__dirname, "..", "..", "public");

	const server = http.createServer(async (req, res) => {
		const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
		try {
			if (reqUrl.pathname === "/" || reqUrl.pathname === "/index.html") {
				return sendFile(res, path.join(publicDir, "index.html"), "text/html");
			}
			if (reqUrl.pathname === "/dashboard" || reqUrl.pathname === "/dashboard/") {
				return sendFile(res, path.join(publicDir, "dashboard.html"), "text/html");
			}
			if (reqUrl.pathname === "/api/state") {
				return sendJson(res, pluginContext.snapshot());
			}
			if (reqUrl.pathname === "/api/logs") {
				const limit = Number(reqUrl.searchParams.get("limit") || "200");
				return sendJson(res, { lines: loggerModule.recent(limit) });
			}
			if (reqUrl.pathname === "/oauth/start") {
				return handleOauthStart(req, res);
			}
			if (reqUrl.pathname === "/oauth/callback") {
				return handleOauthCallback(reqUrl, res);
			}
			if (reqUrl.pathname === "/api/refresh-now") {
				await pluginContext.refreshDevicesNow();
				return sendJson(res, { ok: true });
			}
			if (reqUrl.pathname === "/api/ota/status") {
				if (typeof pluginContext.otaStatus !== "function") {
					res.writeHead(503, { "content-type": "application/json" });
					return res.end(JSON.stringify({ error: { code: "OTA_UNAVAILABLE", message: "OTA not enabled" } }));
				}
				return sendJson(res, await pluginContext.otaStatus());
			}
			if (reqUrl.pathname === "/api/ota/check") {
				if (req.method !== "POST") {
					res.writeHead(405, { "content-type": "text/plain", allow: "POST" });
					return res.end("Method Not Allowed");
				}
				if (typeof pluginContext.otaCheck !== "function") {
					res.writeHead(503, { "content-type": "application/json" });
					return res.end(JSON.stringify({ error: { code: "OTA_UNAVAILABLE", message: "OTA not enabled" } }));
				}
				return sendJson(res, await pluginContext.otaCheck());
			}
			if (reqUrl.pathname === "/api/ota/install") {
				if (req.method !== "POST") {
					res.writeHead(405, { "content-type": "text/plain", allow: "POST" });
					return res.end("Method Not Allowed");
				}
				if (typeof pluginContext.otaInstall !== "function") {
					res.writeHead(503, { "content-type": "application/json" });
					return res.end(JSON.stringify({ error: { code: "OTA_UNAVAILABLE", message: "OTA not enabled" } }));
				}
				return sendJson(res, await pluginContext.otaInstall());
			}
			if (reqUrl.pathname === "/api/analytics/preview") {
				if (typeof pluginContext.analyticsPreview !== "function") {
					res.writeHead(503, { "content-type": "application/json" });
					return res.end(JSON.stringify({ error: { code: "ANALYTICS_UNAVAILABLE", message: "unavailable" } }));
				}
				return sendJson(res, await pluginContext.analyticsPreview());
			}
			if (reqUrl.pathname === "/api/config" && req.method === "PUT") {
				if (typeof pluginContext.updateSettings !== "function") {
					res.writeHead(503, { "content-type": "application/json" });
					return res.end(JSON.stringify({ error: { code: "UNAVAILABLE", message: "unavailable" } }));
				}
				const bodyText = await readBody(req);
				let parsed;
				try {
					parsed = JSON.parse(bodyText || "{}");
				} catch {
					res.writeHead(400, { "content-type": "application/json" });
					return res.end(JSON.stringify({ error: { code: "BAD_JSON", message: "invalid JSON body" } }));
				}
				return sendJson(res, await pluginContext.updateSettings(parsed));
			}
			if (reqUrl.pathname === "/api/test-message") {
				if (req.method !== "POST" && req.method !== "GET") {
					res.writeHead(405, { "content-type": "text/plain", allow: "GET, POST" });
					return res.end("Method Not Allowed");
				}
				if (typeof pluginContext.sendTestMessage !== "function") {
					res.writeHead(501, { "content-type": "text/plain" });
					return res.end("Test message hook not configured");
				}
				const id = pluginContext.sendTestMessage();
				return sendJson(res, { ok: true, userMessageId: id });
			}
			// Static assets fallthrough
			const candidate = path.join(publicDir, reqUrl.pathname.replace(/^\/+/, ""));
			if (candidate.startsWith(publicDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
				const ext = path.extname(candidate).slice(1);
				const ct = ({ html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" })[ext] || "application/octet-stream";
				return sendFile(res, candidate, ct);
			}
			res.writeHead(404, { "content-type": "text/plain" });
			res.end("Not Found");
		} catch (err) {
			logger.error("HTTP handler failed", { url: req.url, err: String(err) });
			res.writeHead(500, { "content-type": "text/plain" });
			res.end("Internal Server Error");
		}
	});

	function handleOauthStart(req, res) {
		const cfg = config.get();
		const baseUrl = (cfg.publicBaseUrl || `http://${req.headers.host}`).replace(/\/$/, "");
		const redirectUri = `${baseUrl}/oauth/callback`;
		try {
			const { url } = oauth.buildAuthorizationUrl(redirectUri);
			res.writeHead(302, { location: url });
			res.end();
		} catch (err) {
			res.writeHead(400, { "content-type": "text/plain" });
			res.end(`Cannot start OAuth flow: ${err.message}`);
		}
	}

	async function handleOauthCallback(reqUrl, res) {
		const code = reqUrl.searchParams.get("code");
		const state = reqUrl.searchParams.get("state");
		const error = reqUrl.searchParams.get("error");
		if (error) {
			res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
			return res.end(`<h1>OAuth error</h1><p>${escapeHtml(error)}</p>`);
		}
		if (!code || !state) {
			res.writeHead(400, { "content-type": "text/plain" });
			return res.end("Missing code/state");
		}
		try {
			await oauth.exchangeCodeForToken(code, state);
			pluginContext.onTokensUpdated();
			res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
			res.end(
				`<!doctype html><meta charset="utf-8"><title>Miele OK</title>` +
					`<body style="font-family:sans-serif;padding:2rem">` +
					`<h1>✓ Miele connected</h1>` +
					`<p>Authorization successful. You can close this window and return to HCUweb.</p>` +
					`<p>The plugin will now discover your appliances.</p>` +
					`</body>`,
			);
		} catch (err) {
			logger.error("OAuth code exchange failed", { err: String(err) });
			res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
			res.end(`<h1>OAuth error</h1><pre>${escapeHtml(err.message)}</pre>`);
		}
	}

	return server;
}

function readBody(req, maxBytes = 64 * 1024) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on("data", (c) => {
			size += c.length;
			if (size > maxBytes) {
				reject(new Error("request body too large"));
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

function sendJson(res, payload) {
	res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify(payload, null, 2));
}

function sendFile(res, filePath, contentType) {
	fs.readFile(filePath, (err, data) => {
		if (err) {
			res.writeHead(404, { "content-type": "text/plain" });
			return res.end("Not Found");
		}
		res.writeHead(200, { "content-type": `${contentType}; charset=utf-8` });
		res.end(data);
	});
}

function escapeHtml(s) {
	return String(s)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

module.exports = { createServer };
