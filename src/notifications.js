"use strict";

const { v4: uuidv4 } = require("uuid");

const config = require("./config");
const mapping = require("./miele/mapping");
const logger = require("./logger").child("notify");

/**
 * Builds and dispatches user messages to the Homematic IP smartphone app
 * based on appliance state transitions.
 *
 * Currently supported triggers:
 *   - program finished   ("running" → "ending"/"idle"/"on")
 *   - new failure        (signalFailure transitioned false → true)
 *   - door left open     (signalDoor transitioned false → true while running)
 *
 * Each notification has a deterministic id. The HCU replaces messages with
 * the same id, so repeated transitions don't pile up.
 */
class Notifier {
	constructor({ hcu, pluginId, send }) {
		this.hcu = hcu;
		this.pluginId = pluginId;
		this._send = send || ((msg) => hcu.send(msg));
		// Per-deviceId remembered "last info" snapshot for diffing.
		this._lastInfo = new Map();
		// Per-deviceId map of currently-shown messageIds, so we can clean them
		// up explicitly when the underlying condition clears.
		this._activeMessages = new Map();
	}

	/**
	 * Inspect a raw Miele appliance object, compare it with the previous one
	 * for the same device, and dispatch any user messages.
	 *
	 * Returns `true` if at least one message was emitted.
	 */
	onApplianceUpdated(miele) {
		const id = miele?.ident?.deviceIdentLabel?.fabNumber;
		if (!id) return false;
		const cfg = config.get();
		const notifyCfg = cfg.notifications || DEFAULT_NOTIFY_CFG;

		const info = mapping.extractStateInfo(miele);
		const prev = this._lastInfo.get(id) || null;
		this._lastInfo.set(id, info);
		if (!prev) return false; // skip the very first observation per session

		let dispatched = false;
		const friendly = mapping.deviceLabel(miele, cfg.friendlyNames || {});

		if (notifyCfg.programFinished && this._isFinishedTransition(prev, info)) {
			this._emitFinished(id, friendly, info);
			dispatched = true;
		}
		if (notifyCfg.failure && !prev.signalFailure && info.signalFailure) {
			this._emitFailure(id, friendly, info);
			dispatched = true;
		}
		if (notifyCfg.doorOpen && !prev.signalDoor && info.signalDoor && info.isRunning) {
			this._emitDoorOpen(id, friendly, info);
			dispatched = true;
		}
		return dispatched;
	}

	/**
	 * Public hook so the dashboard / API can trigger a test message.
	 */
	emitTest(deviceLabel = "Miele Test") {
		const id = "miele.test." + uuidv4();
		this._sendCreate({
			id,
			category: "INFO",
			behavior: "DISMISSIBLE",
			title: { de: "Miele Test", en: "Miele Test" },
			message: {
				de: `${deviceLabel}: Dies ist eine Testnachricht aus dem Plugin.`,
				en: `${deviceLabel}: This is a test message from the plugin.`,
			},
		});
		return id;
	}

	/**
	 * Forward UserMessageAcknowledgementEvents from the HCU. We use them to
	 * forget remembered message ids so the next failure can re-trigger a fresh
	 * notification.
	 */
	onAck(userMessageId) {
		for (const [deviceId, ids] of this._activeMessages.entries()) {
			for (const k of Object.keys(ids)) {
				if (ids[k] === userMessageId) {
					delete ids[k];
					if (Object.keys(ids).length === 0) this._activeMessages.delete(deviceId);
					logger.debug("User acked message", { deviceId, kind: k, userMessageId });
					return;
				}
			}
		}
	}

	// ---------- private helpers ----------

	_isFinishedTransition(prev, info) {
		if (!prev.isRunning) return false;
		if (info.isRunning) return false;
		if (info.statusRaw === 255) return false; // went offline, not finished
		// Whitelist of "program reached its end" target states. Notably we do
		// NOT count failure/abort here — those are handled by the failure path.
		const allowed = new Set([1, 2, 7, 10]); // off / on (idle) / ending / idle
		if (info.statusRaw == null) return false;
		return allowed.has(info.statusRaw);
	}

	_emitFinished(deviceId, friendly, info) {
		const messageId = `miele.${deviceId}.finished`;
		this._rememberMessage(deviceId, "finished", messageId);
		const programNote = info.programName ? ` (${info.programName})` : "";
		this._sendCreate({
			id: messageId,
			category: "INFO",
			behavior: "ACKNOWLEDGEABLE_BY_OK",
			title: { de: "Miele: Programm fertig", en: "Miele: Program finished" },
			message: {
				de: `${friendly}${programNote} ist fertig.`,
				en: `${friendly}${programNote} has finished.`,
			},
		});
	}

	_emitFailure(deviceId, friendly, info) {
		const messageId = `miele.${deviceId}.failure`;
		this._rememberMessage(deviceId, "failure", messageId);
		const note = info.statusLocalized ? ` (${info.statusLocalized})` : "";
		this._sendCreate({
			id: messageId,
			category: "ERROR",
			behavior: "ACKNOWLEDGEABLE_BY_OK",
			title: { de: "Miele: Störung", en: "Miele: Failure" },
			message: {
				de: `${friendly} meldet eine Störung${note}.`,
				en: `${friendly} reports a failure${note}.`,
			},
		});
	}

	_emitDoorOpen(deviceId, friendly) {
		const messageId = `miele.${deviceId}.door`;
		this._rememberMessage(deviceId, "door", messageId);
		this._sendCreate({
			id: messageId,
			category: "WARN",
			behavior: "DISMISSIBLE",
			title: { de: "Miele: Tür offen", en: "Miele: Door open" },
			message: {
				de: `${friendly}: Bitte Tür schließen.`,
				en: `${friendly}: Please close the door.`,
			},
		});
	}

	_rememberMessage(deviceId, kind, messageId) {
		if (!this._activeMessages.has(deviceId)) this._activeMessages.set(deviceId, {});
		this._activeMessages.get(deviceId)[kind] = messageId;
	}

	_sendCreate({ id, title, message, category, behavior }) {
		const payload = {
			id: uuidv4(),
			pluginId: this.pluginId,
			type: "CREATE_USER_MESSAGE_REQUEST",
			body: {
				userMessageId: id,
				messageCategory: category,
				behaviorType: behavior,
				title,
				message,
				timestamp: Date.now(),
			},
		};
		logger.info("Dispatching user message", {
			id,
			category,
			behavior,
		});
		this._send(payload);
	}
}

const DEFAULT_NOTIFY_CFG = Object.freeze({
	programFinished: true,
	failure: true,
	doorOpen: true,
});

module.exports = { Notifier, DEFAULT_NOTIFY_CFG };
