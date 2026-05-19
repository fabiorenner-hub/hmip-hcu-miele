"use strict";

const https = require("https");
const { URL, URLSearchParams } = require("url");
const crypto = require("crypto");

const config = require("../config");
const logger = require("../logger").child("miele.oauth");

/**
 * Miele OAuth2 endpoints.
 *
 * Miele announced a new OIDC-based provider:
 *   https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/...
 * The legacy provider is still active for now:
 *   https://api.mcs3.miele.com/thirdparty/...
 *
 * Both are kept here, switchable via env. The legacy URLs are the default
 * because most existing client credentials are still issued for them.
 */
const PROVIDERS = {
	legacy: {
		auth: "https://api.mcs3.miele.com/thirdparty/login",
		token: "https://api.mcs3.miele.com/thirdparty/token",
	},
	oidc: {
		auth: "https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/auth",
		token: "https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/token",
	},
};

function selectedProvider() {
	const p = (process.env.MIELE_OAUTH_PROVIDER || "legacy").toLowerCase();
	return PROVIDERS[p] || PROVIDERS.legacy;
}

const pendingFlows = new Map(); // state -> { codeVerifier, redirectUri, createdAt }

function base64url(buf) {
	return Buffer.from(buf)
		.toString("base64")
		.replace(/=+$/g, "")
		.replace(/\+/g, "-")
		.replace(/\//g, "_");
}

function generateCodeVerifier() {
	return base64url(crypto.randomBytes(48));
}

function codeChallengeFor(verifier) {
	return base64url(crypto.createHash("sha256").update(verifier).digest());
}

/**
 * Build the URL the user should be redirected to in order to grant access.
 * Stores the corresponding PKCE verifier in memory keyed by `state`.
 */
function buildAuthorizationUrl(redirectUri) {
	const cfg = config.get();
	if (!cfg.clientId) {
		throw new Error("Miele clientId is not configured");
	}
	const provider = selectedProvider();
	const state = base64url(crypto.randomBytes(16));
	const codeVerifier = generateCodeVerifier();
	const codeChallenge = codeChallengeFor(codeVerifier);
	pendingFlows.set(state, {
		codeVerifier,
		redirectUri,
		createdAt: Date.now(),
	});
	// Drop very old pending flows
	for (const [k, v] of pendingFlows.entries()) {
		if (Date.now() - v.createdAt > 15 * 60 * 1000) pendingFlows.delete(k);
	}
	const params = new URLSearchParams({
		response_type: "code",
		client_id: cfg.clientId,
		redirect_uri: redirectUri,
		state,
		// VG / locale parameter - legacy API uses `vg`, OIDC uses `vg` too.
		vg: cfg.vg || "de-DE",
		code_challenge: codeChallenge,
		code_challenge_method: "S256",
	});
	const url = `${provider.auth}?${params.toString()}`;
	logger.info("Built authorization URL", { provider: provider.auth, state });
	return { url, state };
}

function postForm(urlString, form) {
	return new Promise((resolve, reject) => {
		const url = new URL(urlString);
		const body = form instanceof URLSearchParams ? form.toString() : new URLSearchParams(form).toString();
		const req = https.request(
			{
				method: "POST",
				host: url.host,
				path: url.pathname + url.search,
				headers: {
					"content-type": "application/x-www-form-urlencoded",
					"content-length": Buffer.byteLength(body),
					accept: "application/json",
				},
				timeout: 30_000,
			},
			(res) => {
				const chunks = [];
				res.on("data", (c) => chunks.push(c));
				res.on("end", () => {
					const text = Buffer.concat(chunks).toString("utf8");
					if (res.statusCode >= 200 && res.statusCode < 300) {
						try {
							resolve(JSON.parse(text));
						} catch (err) {
							reject(new Error(`Invalid JSON response: ${err.message}: ${text}`));
						}
					} else {
						reject(new Error(`Token endpoint ${res.statusCode}: ${text}`));
					}
				});
			},
		);
		req.on("error", reject);
		req.on("timeout", () => req.destroy(new Error("token request timed out")));
		req.write(body);
		req.end();
	});
}

async function exchangeCodeForToken(code, state) {
	const flow = pendingFlows.get(state);
	if (!flow) {
		throw new Error("Unknown or expired OAuth state");
	}
	pendingFlows.delete(state);
	const cfg = config.get();
	const provider = selectedProvider();
	const tokens = await postForm(provider.token, {
		grant_type: "authorization_code",
		client_id: cfg.clientId,
		client_secret: cfg.clientSecret,
		code,
		redirect_uri: flow.redirectUri,
		code_verifier: flow.codeVerifier,
	});
	persistTokens(tokens);
	logger.info("Authorization successful, tokens persisted");
	return tokens;
}

function persistTokens(tokens) {
	const enriched = { ...tokens };
	if (typeof enriched.expires_in === "number") {
		enriched.obtained_at = Math.floor(Date.now() / 1000);
		enriched.expires_at = enriched.obtained_at + enriched.expires_in;
	}
	config.update({ tokens: enriched });
}

async function refreshAccessToken() {
	const cfg = config.get();
	if (!cfg.tokens || !cfg.tokens.refresh_token) {
		throw new Error("No refresh token available - run authorization flow first");
	}
	const provider = selectedProvider();
	const tokens = await postForm(provider.token, {
		grant_type: "refresh_token",
		client_id: cfg.clientId,
		client_secret: cfg.clientSecret,
		refresh_token: cfg.tokens.refresh_token,
	});
	// Some providers do not return a new refresh_token. Keep the old one.
	if (!tokens.refresh_token) tokens.refresh_token = cfg.tokens.refresh_token;
	persistTokens(tokens);
	logger.info("Refreshed access token");
	return tokens;
}

/**
 * Returns a valid access token. Refreshes proactively if the current token is
 * within 60 seconds of expiry.
 */
async function getAccessToken() {
	const cfg = config.get();
	const t = cfg.tokens;
	if (!t || !t.access_token) {
		throw new Error("Plugin is not authorized with Miele yet");
	}
	const now = Math.floor(Date.now() / 1000);
	if (t.expires_at && t.expires_at - now < 60) {
		await refreshAccessToken();
		return config.get().tokens.access_token;
	}
	return t.access_token;
}

function clearTokens() {
	config.update({ tokens: null });
}

module.exports = {
	buildAuthorizationUrl,
	exchangeCodeForToken,
	refreshAccessToken,
	getAccessToken,
	clearTokens,
};
