"use strict";

/**
 * Lightweight smoke tests for the Miele→HmIP mapping.
 *
 * Run with `npm test`. No external test framework — uses node:assert.
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");

const mapping = require("../src/miele/mapping");

const SAMPLE_OVEN = {
	ident: {
		type: { value_raw: 12, value_localized: "Oven" },
		deviceName: "Oven kitchen",
		deviceIdentLabel: { fabNumber: "000123456789", techType: "H7860BP" },
		xkmIdentLabel: { releaseVersion: "31.06" },
	},
	state: {
		status: { value_raw: 5, value_localized: "In use" },
		temperature: [{ value_raw: 18000, value_localized: 180.0, unit: "Celsius" }],
		targetTemperature: [{ value_raw: 20000, value_localized: 200.0, unit: "Celsius" }],
		ProgramID: { value_raw: 1, value_localized: "Top heat" },
	},
};

const SAMPLE_FRIDGE_OFFLINE = {
	ident: {
		type: { value_raw: 19, value_localized: "Fridge" },
		deviceIdentLabel: { fabNumber: "000987654321" },
	},
	state: {},
};

test("buildPluginDevice maps an active oven correctly", () => {
	const dev = mapping.buildPluginDevice(SAMPLE_OVEN);
	assert.equal(dev.deviceId, "000123456789");
	assert.equal(dev.friendlyName, "Oven kitchen");
	const switchFeature = dev.features.find((f) => f.type === "switchState");
	assert.ok(switchFeature && switchFeature.on === true, "should be running");
	const temp = dev.features.find((f) => f.type === "actualTemperature");
	assert.ok(temp);
	assert.equal(temp.actualTemperature, 180.0);
	const setpoint = dev.features.find((f) => f.type === "setPointTemperature");
	assert.ok(setpoint);
	assert.equal(setpoint.setPointTemperature, 200.0);
});

test("buildPluginDevice marks an offline appliance as unreach", () => {
	const dev = mapping.buildPluginDevice(SAMPLE_FRIDGE_OFFLINE);
	const m = dev.features.find((f) => f.type === "maintenance");
	assert.ok(m && m.unreach === true);
});

test("buildPluginDevice falls back to localized type label for the friendly name", () => {
	const noName = JSON.parse(JSON.stringify(SAMPLE_OVEN));
	delete noName.ident.deviceName;
	const dev = mapping.buildPluginDevice(noName);
	assert.equal(dev.friendlyName, "Oven");
});

test("friendlyName overrides take precedence", () => {
	const dev = mapping.buildPluginDevice(SAMPLE_OVEN, {
		friendlyNames: { "000123456789": "Family oven" },
	});
	assert.equal(dev.friendlyName, "Family oven");
});

test("missing temperature values are not exposed", () => {
	const noTemp = JSON.parse(JSON.stringify(SAMPLE_OVEN));
	noTemp.state.temperature = [{ value_raw: -32768, value_localized: null, unit: "Celsius" }];
	const dev = mapping.buildPluginDevice(noTemp);
	assert.ok(!dev.features.some((f) => f.type === "actualTemperature"));
});


// ---- new tests for extractStateInfo / featureSignature ----

const SAMPLE_DISHWASHER_RUNNING = {
	ident: {
		type: { value_raw: 7, value_localized: "Dishwasher" },
		deviceIdentLabel: { fabNumber: "000DW001" },
	},
	state: {
		status: { value_raw: 5, value_localized: "Läuft" },
		ProgramID: { value_raw: 28, value_localized: "Auto" },
		programPhase: { value_raw: 1799, value_localized: "Reinigen" },
		remainingTime: [1, 23],
		elapsedTime: [0, 12],
		signalDoor: false,
		signalFailure: false,
	},
};

const SAMPLE_DISHWASHER_FINISHED = {
	ident: {
		type: { value_raw: 7, value_localized: "Dishwasher" },
		deviceIdentLabel: { fabNumber: "000DW001" },
	},
	state: {
		status: { value_raw: 7, value_localized: "Programmende" },
		ProgramID: { value_raw: 28, value_localized: "Auto" },
		remainingTime: [0, 0],
		elapsedTime: [1, 35],
	},
};

test("extractStateInfo decodes program, phase, times, temperatures", () => {
	const info = mapping.extractStateInfo(SAMPLE_DISHWASHER_RUNNING);
	assert.equal(info.programName, "Auto");
	assert.equal(info.programPhaseName, "Reinigen");
	assert.equal(info.remainingTimeMin, 83);
	assert.equal(info.elapsedTimeMin, 12);
	assert.equal(info.isRunning, true);
	assert.equal(info.isFinished, false);
	assert.equal(info.signalDoor, false);
	assert.equal(info.statusName, "running");
});

test("extractStateInfo flags finished status correctly", () => {
	const info = mapping.extractStateInfo(SAMPLE_DISHWASHER_FINISHED);
	assert.equal(info.isFinished, true);
	assert.equal(info.isRunning, false);
	assert.equal(info.remainingTimeMin, 0);
	assert.equal(info.statusName, "ending");
});

test("featureSignature is stable for identical features and changes on diff", () => {
	const a = [
		{ type: "switchState", on: true },
		{ type: "actualTemperature", actualTemperature: 21.5 },
	];
	const b = [
		{ type: "actualTemperature", actualTemperature: 21.5 },
		{ type: "switchState", on: true },
	];
	const c = [
		{ type: "switchState", on: false },
		{ type: "actualTemperature", actualTemperature: 21.5 },
	];
	assert.equal(mapping.featureSignature(a), mapping.featureSignature(b));
	assert.notEqual(mapping.featureSignature(a), mapping.featureSignature(c));
});

test("buildPluginDevice exposes all temperature zones in order (first = primary)", () => {
	const fridge = {
		ident: {
			type: { value_raw: 21, value_localized: "Fridge-Freezer" },
			deviceIdentLabel: { fabNumber: "000FF001" },
		},
		state: {
			status: { value_raw: 5 },
			temperature: [
				{ value_raw: 400, value_localized: 4.0, unit: "Celsius" },
				{ value_raw: -1800, value_localized: -18.0, unit: "Celsius" },
			],
		},
	};
	const dev = mapping.buildPluginDevice(fridge);
	const t = dev.features.find((f) => f.type === "actualTemperature");
	assert.equal(t.actualTemperature, 4.0);
	const info = mapping.extractStateInfo(fridge);
	assert.deepEqual(info.actualTemperatures, [4.0, -18.0]);
});

test("buildPluginDevice emits onTime feature when remainingTime is positive", () => {
	const dev = mapping.buildPluginDevice(SAMPLE_DISHWASHER_RUNNING);
	const onTime = dev.features.find((f) => f.type === "onTime");
	assert.ok(onTime, "should expose onTime feature");
	// 83 min * 60 = 4980 seconds, well under 16383 cap
	assert.equal(onTime.onTime, 83 * 60);
});
