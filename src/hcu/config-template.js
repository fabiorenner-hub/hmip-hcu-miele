"use strict";

const config = require("../config");
const mapping = require("../miele/mapping");

/**
 * Build the ConfigTemplateResponse body for the HCU.
 *
 * The HCU renders this template as a form on the plugin's configuration page.
 * Every property has a `groupId` so that related fields are grouped together.
 *
 * The template is built dynamically: in addition to the static "account /
 * authorization / behaviour / notifications / info" groups it includes one
 * group *per known appliance* with two properties — an enable toggle and a
 * friendly-name override.
 *
 * Note about ordering: the HCU shows groups and properties sorted by `order`
 * ascending. We use 100-step increments so additions stay easy.
 */
function buildConfigTemplate(languageCode = "de", knownDevices = []) {
	const cfg = config.get();
	const lang = (languageCode || "de").toLowerCase().startsWith("de") ? "de" : "en";
	const t = TRANSLATIONS[lang];

	const groups = {
		account: { friendlyName: t.account, description: t.accountDesc, order: 100 },
		oauth: { friendlyName: t.oauth, description: t.oauthDesc, order: 200 },
		behaviour: { friendlyName: t.behaviour, description: t.behaviourDesc, order: 300 },
		notifications: { friendlyName: t.notifications, description: t.notificationsDesc, order: 400 },
		info: { friendlyName: t.info, description: t.infoDesc, order: 500 },
	};

	const properties = {
		clientId: {
			dataType: "STRING",
			friendlyName: t.clientId,
			description: t.clientIdDesc,
			groupId: "account",
			required: true,
			maximumLength: 200,
			currentValue: cfg.clientId || "",
			order: 110,
		},
		clientSecret: {
			dataType: "PASSWORD",
			friendlyName: t.clientSecret,
			description: t.clientSecretDesc,
			groupId: "account",
			required: true,
			maximumLength: 400,
			currentValue: cfg.clientSecret || "",
			order: 120,
		},
		vg: {
			dataType: "ENUM",
			friendlyName: t.vg,
			description: t.vgDesc,
			groupId: "account",
			values: [
				"de-DE",
				"en-GB",
				"en-US",
				"nl-NL",
				"fr-FR",
				"it-IT",
				"es-ES",
				"da-DK",
				"sv-SE",
				"nb-NO",
				"fi-FI",
				"pl-PL",
				"cs-CZ",
			],
			currentValue: cfg.vg || "de-DE",
			order: 130,
		},
		authorize: {
			dataType: "WEBLINK",
			friendlyName: t.authorize,
			description: t.authorizeDesc,
			groupId: "oauth",
			currentValue: buildAuthorizeUrl(cfg),
			defaultValue: t.authorizeHint,
			order: 210,
		},
		authStatus: {
			dataType: "READONLY",
			friendlyName: t.authStatus,
			groupId: "oauth",
			currentValue: buildAuthStatusText(cfg, t),
			order: 220,
		},
		redirectUri: {
			dataType: "READONLY",
			friendlyName: t.redirectUri,
			description: t.redirectUriDesc,
			groupId: "oauth",
			currentValue: buildRedirectUri(cfg),
			order: 225,
		},
		disconnect: {
			dataType: "BOOLEAN",
			friendlyName: t.disconnect,
			description: t.disconnectDesc,
			groupId: "oauth",
			currentValue: false,
			order: 230,
		},
		pollIntervalSec: {
			dataType: "INTEGER",
			friendlyName: t.poll,
			description: t.pollDesc,
			groupId: "behaviour",
			minimum: 15,
			maximum: 600,
			currentValue: cfg.pollIntervalSec || 60,
			order: 310,
		},
		useSse: {
			dataType: "BOOLEAN",
			friendlyName: t.sse,
			description: t.sseDesc,
			groupId: "behaviour",
			currentValue: cfg.useSse !== false,
			order: 320,
		},
		publicBaseUrl: {
			dataType: "STRING",
			friendlyName: t.publicBaseUrl,
			description: t.publicBaseUrlDesc,
			groupId: "behaviour",
			maximumLength: 300,
			pattern: "^(https?://.+)?$",
			currentValue: cfg.publicBaseUrl || "",
			order: 330,
		},
		httpPort: {
			dataType: "INTEGER",
			friendlyName: t.httpPort,
			description: t.httpPortDesc,
			groupId: "behaviour",
			minimum: 1,
			maximum: 65535,
			currentValue: cfg.httpPort || 8765,
			order: 340,
		},
		notifyProgramFinished: {
			dataType: "BOOLEAN",
			friendlyName: t.notifyProgramFinished,
			description: t.notifyProgramFinishedDesc,
			groupId: "notifications",
			currentValue: cfg.notifications?.programFinished !== false,
			order: 410,
		},
		notifyFailure: {
			dataType: "BOOLEAN",
			friendlyName: t.notifyFailure,
			description: t.notifyFailureDesc,
			groupId: "notifications",
			currentValue: cfg.notifications?.failure !== false,
			order: 420,
		},
		notifyDoorOpen: {
			dataType: "BOOLEAN",
			friendlyName: t.notifyDoorOpen,
			description: t.notifyDoorOpenDesc,
			groupId: "notifications",
			currentValue: cfg.notifications?.doorOpen !== false,
			order: 430,
		},
		dashboard: {
			dataType: "WEBLINK",
			friendlyName: t.dashboard,
			description: t.dashboardDesc,
			groupId: "info",
			currentValue: buildDashboardUrl(cfg),
			defaultValue: t.dashboardHint,
			order: 510,
		},
	};

	// Per-device groups (only when at least one appliance is known).
	const disabled = new Set(cfg.disabledDevices || []);
	const overrides = cfg.friendlyNames || {};
	const sortedDevices = [...knownDevices].sort((a, b) =>
		String(a.label || a.id).localeCompare(String(b.label || b.id)),
	);
	let order = 1000;
	for (const dev of sortedDevices) {
		const id = dev.id;
		const safe = sanitizePropKey(id);
		const groupKey = `device_${safe}`;
		const typeName = dev.typeName || mapping.TYPE_LABELS[dev.typeRaw] || t.unknownType;
		groups[groupKey] = {
			friendlyName: dev.label || id,
			description: `${typeName} · ${id}`,
			order,
		};
		properties[`device_${safe}_enabled`] = {
			dataType: "BOOLEAN",
			friendlyName: t.deviceEnabled,
			description: t.deviceEnabledDesc,
			groupId: groupKey,
			currentValue: !disabled.has(id),
			order: order + 1,
		};
		properties[`device_${safe}_label`] = {
			dataType: "STRING",
			friendlyName: t.deviceLabel,
			description: t.deviceLabelDesc,
			groupId: groupKey,
			maximumLength: 60,
			currentValue: overrides[id] || dev.defaultLabel || "",
			order: order + 2,
		};
		order += 100;
	}

	return { groups, properties };
}

/**
 * Inverse of the per-device key building done above. Returns a
 * `{ deviceId, kind }` tuple for property keys produced by
 * `buildConfigTemplate`, or `null` for unrelated keys.
 *
 * Because we sanitize the fabNumber, we need a lookup table keyed by the
 * sanitized form. The caller passes the list of currently known device ids.
 */
function parseDeviceProperty(propKey, knownIds) {
	if (typeof propKey !== "string") return null;
	const m = /^device_([A-Za-z0-9_]+)_(enabled|label)$/.exec(propKey);
	if (!m) return null;
	const safe = m[1];
	const kind = m[2];
	for (const id of knownIds) {
		if (sanitizePropKey(id) === safe) return { deviceId: id, kind };
	}
	return null;
}

function sanitizePropKey(id) {
	return String(id).replace(/[^A-Za-z0-9]/g, "_");
}

function buildAuthorizeUrl(cfg) {
	const base = cfg.publicBaseUrl?.trim();
	if (!base) return "";
	return `${base.replace(/\/$/, "")}/oauth/start`;
}

function buildRedirectUri(cfg) {
	const base = cfg.publicBaseUrl?.trim();
	if (!base) return "";
	return `${base.replace(/\/$/, "")}/oauth/callback`;
}

function buildDashboardUrl(cfg) {
	const base = cfg.publicBaseUrl?.trim();
	if (!base) return "";
	return base.replace(/\/$/, "") + "/dashboard";
}

function buildAuthStatusText(cfg, t) {
	if (!cfg.tokens) return t.authStatusNone;
	if (cfg.tokens.expires_at) {
		const left = cfg.tokens.expires_at - Math.floor(Date.now() / 1000);
		if (left > 0) return `${t.authStatusOk} (${Math.round(left / 60)} min)`;
	}
	return cfg.tokens.refresh_token ? t.authStatusRefresh : t.authStatusNone;
}

const TRANSLATIONS = {
	en: {
		account: "Miele Account",
		accountDesc: "Credentials issued at developer.miele.com.",
		oauth: "Authorization",
		oauthDesc: "Link the plugin to your Miele account using OAuth2.",
		behaviour: "Behaviour",
		behaviourDesc: "Polling and event subscription settings.",
		notifications: "Notifications",
		notificationsDesc: "Push messages sent to the Homematic IP smartphone app.",
		info: "Diagnostics",
		infoDesc: "Built-in dashboard and helpful links.",
		clientId: "Client ID",
		clientIdDesc: "OAuth2 client identifier from the Miele developer portal.",
		clientSecret: "Client secret",
		clientSecretDesc: "OAuth2 client secret. Stored encrypted in /data on the HCU.",
		vg: "Subsidiary (VG)",
		vgDesc: "Country / language identifier used by the Miele API.",
		authorize: "Authorize with Miele",
		authorizeDesc: "Open this link, sign in to your Miele account and grant access.",
		authorizeHint: "Set the public base URL below first, then click the link.",
		authStatus: "Authorization status",
		authStatusNone: "Not authorized — click the authorization link.",
		authStatusOk: "Token valid",
		authStatusRefresh: "Refresh token stored",
		redirectUri: "Redirect URI",
		redirectUriDesc: "Configure this exact URL as the redirect URI of your Miele OAuth client.",
		disconnect: "Disconnect Miele account",
		disconnectDesc: "Set to true and save to clear all stored Miele tokens.",
		poll: "Polling interval (s)",
		pollDesc: "Fallback polling interval if the SSE event stream is unavailable.",
		sse: "Use realtime events (SSE)",
		sseDesc: "Subscribe to Miele's Server-Sent Events stream for instant updates.",
		publicBaseUrl: "Public base URL",
		publicBaseUrlDesc: "Reachable URL of this plugin in your LAN, e.g. https://hcu1-XXXX.local:8765",
		httpPort: "HTTP port",
		httpPortDesc:
			"Port of the built-in HTTP server (OAuth callback + dashboard). Default 8765. Takes effect after a restart. Note: on the HCU the externally reachable port is fixed by the plugin image; if you change it, also update the public base URL above and the redirect URI in the Miele portal accordingly.",
		notifyProgramFinished: "Notify when a program is finished",
		notifyProgramFinishedDesc: "Send a push message when an appliance finishes its current program.",
		notifyFailure: "Notify on failures",
		notifyFailureDesc: "Send a push message when an appliance reports a failure.",
		notifyDoorOpen: "Notify on open door",
		notifyDoorOpenDesc: "Send a push message when an appliance reports the door is left open while running.",
		dashboard: "Open debug dashboard",
		dashboardDesc: "HTML dashboard exposing live device data and recent log lines.",
		dashboardHint: "Set the public base URL above first.",
		deviceEnabled: "Active",
		deviceEnabledDesc: "Whether this appliance is exposed to Homematic IP.",
		deviceLabel: "Display name",
		deviceLabelDesc: "Override the device label shown in HCUweb and the smartphone app. Leave empty for default.",
		unknownType: "Unknown type",
	},
	de: {
		account: "Miele Konto",
		accountDesc: "Zugangsdaten aus dem Miele Entwicklerportal (developer.miele.com).",
		oauth: "Autorisierung",
		oauthDesc: "Plugin per OAuth2 mit dem Miele Konto verbinden.",
		behaviour: "Verhalten",
		behaviourDesc: "Einstellungen für Polling und Event Stream.",
		notifications: "Benachrichtigungen",
		notificationsDesc: "Push-Nachrichten in die Homematic IP App.",
		info: "Diagnose",
		infoDesc: "Eingebautes Dashboard und hilfreiche Links.",
		clientId: "Client ID",
		clientIdDesc: "OAuth2 Client-ID aus dem Miele Entwicklerportal.",
		clientSecret: "Client Secret",
		clientSecretDesc: "OAuth2 Client Secret. Wird verschlüsselt im /data Verzeichnis der HCU gespeichert.",
		vg: "Vertriebsgesellschaft (VG)",
		vgDesc: "Sprach- und Länderkennung der Miele API.",
		authorize: "Bei Miele anmelden",
		authorizeDesc: "Diesen Link öffnen, beim Miele Konto anmelden und Zugriff erlauben.",
		authorizeHint: "Bitte zuerst die öffentliche Basis-URL unten setzen.",
		authStatus: "Status der Autorisierung",
		authStatusNone: "Noch nicht autorisiert – Anmeldelink öffnen.",
		authStatusOk: "Token gültig",
		authStatusRefresh: "Refresh-Token vorhanden",
		redirectUri: "Redirect-URI",
		redirectUriDesc: "Genau diese URL im Miele Entwicklerportal als Redirect-URI hinterlegen.",
		disconnect: "Miele Konto trennen",
		disconnectDesc: "Auf true setzen und speichern, um alle Miele-Tokens zu löschen.",
		poll: "Polling-Intervall (s)",
		pollDesc: "Fallback-Intervall, falls der Event-Stream nicht verfügbar ist.",
		sse: "Echtzeit-Events (SSE)",
		sseDesc: "Mieles Server-Sent-Events Stream für sofortige Updates abonnieren.",
		publicBaseUrl: "Öffentliche Basis-URL",
		publicBaseUrlDesc: "Erreichbare URL des Plugins im LAN, z. B. https://hcu1-XXXX.local:8765",
		httpPort: "HTTP-Port",
		httpPortDesc:
			"Port des eingebauten HTTP-Servers (OAuth-Callback + Dashboard). Standard 8765. Wird nach einem Neustart aktiv. Hinweis: Auf der HCU ist der von außen erreichbare Port durch das Plugin-Image festgelegt; bei Änderung bitte auch die öffentliche Basis-URL oben und die Redirect-URI im Miele-Portal entsprechend anpassen.",
		notifyProgramFinished: "Benachrichtigung wenn Programm fertig",
		notifyProgramFinishedDesc: "Push-Nachricht senden, wenn ein Gerät sein Programm beendet.",
		notifyFailure: "Benachrichtigung bei Störungen",
		notifyFailureDesc: "Push-Nachricht senden, wenn ein Gerät eine Störung meldet.",
		notifyDoorOpen: "Benachrichtigung bei offener Tür",
		notifyDoorOpenDesc: "Push-Nachricht senden, wenn ein laufendes Gerät meldet, dass die Tür offen ist.",
		dashboard: "Debug-Dashboard öffnen",
		dashboardDesc: "HTML-Dashboard mit Live-Daten und den letzten Log-Zeilen.",
		dashboardHint: "Bitte zuerst die öffentliche Basis-URL oben setzen.",
		deviceEnabled: "Aktiv",
		deviceEnabledDesc: "Ob dieses Gerät an Homematic IP gemeldet wird.",
		deviceLabel: "Anzeigename",
		deviceLabelDesc: "Überschreibt den im HCUweb / in der App angezeigten Gerätenamen. Leer = Standard.",
		unknownType: "Unbekannter Typ",
	},
};

module.exports = { buildConfigTemplate, parseDeviceProperty };
