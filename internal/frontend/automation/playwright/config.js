"use strict";

function normalizeTargetUrls(value) {
	if (!Array.isArray(value)) {
		return [];
	}
	return value
		.map((item) => (typeof item === "string" ? item.trim() : ""))
		.filter((item) => item.length > 0);
}

const DEFAULT_ACTIONS = [
	"wait:1000",
	"scroll:mid",
	"wait:600",
	"scroll:bottom",
	"wait:600",
	"scroll:top",
	"interact:auto",
	"wait:1000",
];

function buildDefaultScenario() {
	return {
		name: "default",
		pages: [{ path: "/", actions: DEFAULT_ACTIONS }],
		phases: {
			baselineMs: 6000,
			injectingMs: 15000,
			recoveryMs: 8000,
		},
		chaos: {
			enabled: true,
			networkDelayMs: 700,
			failureRate: 0.15,
			cpuSlowdownRate: 4,
			// Empty array means "match all non-telemetry target requests" inside runner.js.
			targetUrls: [],
		},
	};
}

module.exports = {
	DEFAULT_ACTIONS,
	buildDefaultScenario,
	normalizeTargetUrls,
};
