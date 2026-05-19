"use strict";

/**
 * Tests for the Notifier — uses an in-memory `send` stub instead of a real
 * HCU WebSocket, and stubs config() to make notification toggles predictable.
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");

const config = require("../src/config");
const { Notifier } = require("../src/notifications");

function buildAppliance({ status, programName = "Auto", signalFailure = false, signalDoor = false } = {}) {
	return {
		ident: {
			type: { value_raw: 7, value_localized: "Dishwasher" },
			deviceIdentLabel: { fabNumber: "000DW001" },
			deviceName: "Dishwasher",
		},
		state: {
			status: { value_raw: status, value_localized: "n/a" },
			ProgramID: { value_raw: 28, value_localized: programName },
			signalFailure,
			signalDoor,
		},
	};
}

function withConfig(notifications, body) {
	const orig = config.get;
	config.get = () => ({
		notifications,
		friendlyNames: {},
		disabledDevices: [],
	});
	try {
		body();
	} finally {
		config.get = orig;
	}
}

test("Notifier ignores the very first observation per device", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		const dispatched = n.onApplianceUpdated(buildAppliance({ status: 5 }));
		assert.equal(dispatched, false);
		assert.equal(sent.length, 0);
	});
});

test("Notifier emits a 'finished' message on running -> ending transition", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		n.onApplianceUpdated(buildAppliance({ status: 5 })); // running, baseline
		n.onApplianceUpdated(buildAppliance({ status: 7 })); // ending
		const finished = sent.find((m) => m.body.userMessageId.endsWith(".finished"));
		assert.ok(finished, "expected finished message");
		assert.equal(finished.type, "CREATE_USER_MESSAGE_REQUEST");
		assert.equal(finished.body.messageCategory, "INFO");
		assert.match(finished.body.message.de, /fertig/i);
	});
});

test("Notifier respects programFinished=false", () => {
	withConfig({ programFinished: false, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		n.onApplianceUpdated(buildAppliance({ status: 5 }));
		n.onApplianceUpdated(buildAppliance({ status: 7 }));
		assert.equal(sent.filter((m) => m.body.userMessageId.endsWith(".finished")).length, 0);
	});
});

test("Notifier emits a failure message on signalFailure transition", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		n.onApplianceUpdated(buildAppliance({ status: 5, signalFailure: false }));
		n.onApplianceUpdated(buildAppliance({ status: 8, signalFailure: true }));
		const fail = sent.find((m) => m.body.userMessageId.endsWith(".failure"));
		assert.ok(fail);
		assert.equal(fail.body.messageCategory, "ERROR");
	});
});

test("Notifier ignores transition into status 255 (offline) as 'finished'", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		n.onApplianceUpdated(buildAppliance({ status: 5 }));
		n.onApplianceUpdated(buildAppliance({ status: 255 }));
		assert.equal(sent.filter((m) => m.body.userMessageId.endsWith(".finished")).length, 0);
	});
});

test("Notifier emits a door-open message on door transition while running", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		n.onApplianceUpdated(buildAppliance({ status: 5, signalDoor: false }));
		n.onApplianceUpdated(buildAppliance({ status: 5, signalDoor: true }));
		const door = sent.find((m) => m.body.userMessageId.endsWith(".door"));
		assert.ok(door);
		assert.equal(door.body.messageCategory, "WARN");
	});
});

test("Notifier emitTest uses unique ids and dispatches a single message", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		const id1 = n.emitTest("Geschirrspüler");
		const id2 = n.emitTest("Geschirrspüler");
		assert.notEqual(id1, id2);
		assert.equal(sent.length, 2);
		assert.equal(sent[0].type, "CREATE_USER_MESSAGE_REQUEST");
	});
});

test("Notifier.onAck forgets the corresponding remembered messageId", () => {
	withConfig({ programFinished: true, failure: true, doorOpen: true }, () => {
		const sent = [];
		const n = new Notifier({ pluginId: "p", send: (m) => sent.push(m) });
		n.onApplianceUpdated(buildAppliance({ status: 5 }));
		n.onApplianceUpdated(buildAppliance({ status: 7 }));
		const finishedId = sent.find((m) => m.body.userMessageId.endsWith(".finished")).body.userMessageId;
		// internal map should remember it
		assert.ok(n._activeMessages.get("000DW001"));
		n.onAck(finishedId);
		assert.equal(n._activeMessages.get("000DW001"), undefined);
	});
});
