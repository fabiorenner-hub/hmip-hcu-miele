"use strict";

/**
 * Maps Miele appliances (as returned by the 3rd Party API /devices endpoint)
 * to plugin device descriptors that can be sent to the HCU.
 *
 * Miele uses a "generic appliance model": every device returns the same
 * superset of fields. Most are null/-32768 for capabilities the actual
 * appliance does not support. We pick the relevant subset and map it to a
 * Homematic IP plugin device.
 */

const SENTINEL_MISSING = -32768;

// Miele Status enum (subset). Names are intentionally aligned with what the
// Miele app shows, so we can reuse them in user-facing messages.
const STATUS_NAMES = {
	1: "off",
	2: "on", // standby/idle but powered
	3: "programmed",
	4: "waiting_to_start",
	5: "running",
	6: "paused",
	7: "ending",
	8: "failure",
	9: "abort",
	10: "idle",
	11: "rinse_hold",
	12: "service",
	13: "supercooling",
	14: "superheating",
	15: "superfreezing",
	16: "supercooling_superfreezing",
	17: "manual",
	18: "autostart",
	144: "default",
	145: "locked",
	146: "supercooling_off",
	147: "superheating_off",
	148: "superfreezing_off",
	255: "not_connected",
};

const ACTIVE_STATUS = new Set([2, 3, 4, 5, 11, 12, 13, 14, 15, 16, 17, 18]);
// Status values that explicitly mean "the program just finished", used to
// trigger user notifications.
const FINISHED_STATUS = new Set([7]); // "ending" — Miele uses this when the cycle is done.

const TYPE_LABELS = {
	1: "Washing Machine",
	2: "Tumble Dryer",
	7: "Dishwasher",
	12: "Oven",
	13: "Oven Microwave",
	14: "Hob Highlight",
	15: "Steam Oven",
	16: "Microwave",
	17: "Coffee System",
	18: "Hood",
	19: "Fridge",
	20: "Freezer",
	21: "Fridge-Freezer",
	23: "Vacuum Cleaner",
	24: "Washer Dryer",
	25: "Dish Warmer",
	27: "Hob Induction",
	31: "Steam Oven Combination",
	32: "Wine Cabinet",
	33: "Wine Conditioning Unit",
	34: "Wine Storage Conditioning Unit",
	39: "Double Oven",
	40: "Double Steam Oven",
	41: "Double Steam Oven Combination",
	42: "Double Microwave",
	43: "Double Microwave Oven",
	45: "Steam Oven Microwave Combination",
	48: "Vacuum Drawer",
	67: "Dialogoven",
	68: "Wine Cabinet Freezer Combination",
	69: "Hob With Vapour Extraction",
};

function statusName(state) {
	const raw = state?.status?.value_raw;
	if (typeof raw !== "number") return "unknown";
	return STATUS_NAMES[raw] || `unknown_${raw}`;
}

function isActive(state) {
	const raw = state?.status?.value_raw;
	return typeof raw === "number" && ACTIVE_STATUS.has(raw);
}

function isFinished(state) {
	const raw = state?.status?.value_raw;
	return typeof raw === "number" && FINISHED_STATUS.has(raw);
}

function valueOrNull(v) {
	if (v === null || v === undefined) return null;
	if (v === SENTINEL_MISSING) return null;
	return v;
}

/**
 * Returns all temperature zones (oven top/bottom, fridge/freezer pairs, ...)
 * as an array of numeric °C values. Empty array means "not supported".
 */
function pickTemperatureZones(state, key) {
	if (!state || !state[key]) return [];
	const arr = Array.isArray(state[key]) ? state[key] : [state[key]];
	const out = [];
	for (const item of arr) {
		const localized = valueOrNull(item?.value_localized);
		if (typeof localized === "number") {
			out.push(Math.round(localized * 10) / 10);
			continue;
		}
		const raw = valueOrNull(item?.value_raw);
		if (typeof raw === "number") {
			out.push(Math.round(raw / 10) / 10); // 1/100 °C → 0.1 °C resolution
		}
	}
	return out;
}

function pickTemperature(state, key) {
	const zones = pickTemperatureZones(state, key);
	return zones.length > 0 ? zones[0] : null;
}

/**
 * Returns the friendly device label, applying user overrides if present.
 */
function deviceLabel(miele, overrides = {}) {
	const id = miele.ident?.deviceIdentLabel?.fabNumber || "miele";
	if (overrides[id]) return overrides[id];
	const name = miele.ident?.deviceName?.trim();
	if (name) return name;
	const typeLabel =
		miele.ident?.type?.value_localized ||
		TYPE_LABELS[miele.ident?.type?.value_raw] ||
		"Miele Appliance";
	return typeLabel;
}

/**
 * Extracts a flat, plugin-internal projection of the Miele state object.
 * This is what we use everywhere outside of the raw API: snapshot, diffing,
 * notifications, dashboard. It is *not* shipped over the Connect API verbatim.
 */
function extractStateInfo(miele) {
	const state = miele.state || {};
	return {
		statusRaw: state?.status?.value_raw ?? null,
		statusName: statusName(state),
		statusLocalized: state?.status?.value_localized || null,
		programIdRaw: state?.ProgramID?.value_raw ?? null,
		programName: state?.ProgramID?.value_localized || null,
		programPhaseRaw: state?.programPhase?.value_raw ?? null,
		programPhaseName: state?.programPhase?.value_localized || null,
		programTypeRaw: state?.programType?.value_raw ?? null,
		programTypeName: state?.programType?.value_localized || null,
		remainingTimeMin: timeArrayToMinutes(state?.remainingTime),
		elapsedTimeMin: timeArrayToMinutes(state?.elapsedTime),
		startTimeMin: timeArrayToMinutes(state?.startTime),
		actualTemperatures: pickTemperatureZones(state, "temperature"),
		targetTemperatures: pickTemperatureZones(state, "targetTemperature"),
		signalFailure: state?.signalFailure === true,
		signalDoor: state?.signalDoor === true,
		signalInfo: state?.signalInfo === true,
		isRunning: isActive(state),
		isFinished: isFinished(state),
	};
}

function timeArrayToMinutes(value) {
	if (!Array.isArray(value) || value.length < 2) return null;
	const [h, m] = value;
	if (typeof h !== "number" || typeof m !== "number") return null;
	if (h === 0 && m === 0) return 0;
	return h * 60 + m;
}

/**
 * Build a Homematic IP plugin device descriptor for a given Miele appliance.
 * Currently mapped:
 *   - SwitchState (on if appliance is currently doing something)
 *   - ActualTemperature (oven, fridge, freezer, wine cabinet, ...)
 *   - SetPointTemperature when a target temperature is reported
 *   - Maintenance (unreach when the appliance is offline; sabotage on failure)
 *   - OnTime (used as "remaining program runtime in seconds" if known)
 */
function buildPluginDevice(miele, options = {}) {
	const id = miele.ident?.deviceIdentLabel?.fabNumber;
	if (!id) return null;
	const overrides = options.friendlyNames || {};
	const features = [];
	const info = extractStateInfo(miele);

	features.push({ type: "switchState", on: info.isRunning });

	if (info.actualTemperatures.length > 0) {
		features.push({ type: "actualTemperature", actualTemperature: info.actualTemperatures[0] });
	}
	if (info.targetTemperatures.length > 0) {
		features.push({ type: "setPointTemperature", setPointTemperature: info.targetTemperatures[0] });
	}

	if (typeof info.remainingTimeMin === "number" && info.remainingTimeMin > 0) {
		// HmIP OnTime is in seconds and capped at 16383.
		const seconds = Math.min(info.remainingTimeMin * 60, 16383);
		features.push({ type: "onTime", onTime: seconds });
	}

	const unreach =
		!miele.state ||
		Object.keys(miele.state || {}).length === 0 ||
		info.statusRaw === 255;
	features.push({
		type: "maintenance",
		unreach,
		lowBat: false,
		sabotage: info.signalFailure,
	});

	return {
		deviceId: id,
		deviceType: "SWITCH",
		modelType:
			miele.ident?.deviceIdentLabel?.techType ||
			miele.ident?.type?.value_localized ||
			"Miele",
		firmwareVersion: miele.ident?.xkmIdentLabel?.releaseVersion || "unknown",
		friendlyName: deviceLabel(miele, overrides),
		features,
	};
}

/**
 * Apply the same logic to produce a partial feature update suitable for a
 * StatusEvent (sent on push updates). We always emit the full set of
 * supported features here for safety.
 */
function buildFeatureUpdate(miele, options = {}) {
	const dev = buildPluginDevice(miele, options);
	if (!dev) return null;
	return { deviceId: dev.deviceId, features: dev.features };
}

/**
 * Stable signature used to deduplicate StatusEvents: we only resend if the
 * relevant feature values actually changed.
 */
function featureSignature(features) {
	if (!Array.isArray(features)) return "";
	const sorted = [...features]
		.map((f) => ({ ...f }))
		.sort((a, b) => String(a.type).localeCompare(String(b.type)));
	return JSON.stringify(sorted);
}

module.exports = {
	buildPluginDevice,
	buildFeatureUpdate,
	deviceLabel,
	extractStateInfo,
	featureSignature,
	isActive,
	isFinished,
	statusName,
	TYPE_LABELS,
	STATUS_NAMES,
};
