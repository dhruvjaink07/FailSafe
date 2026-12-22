"use strict";

(function initFailSafeVitals(globalObj) {
	function installVitalsTracker(state) {
		if (!state || typeof PerformanceObserver !== "function") {
			return;
		}

		try {
			// Track LCP (Largest Contentful Paint)
			var lcpObserver = new PerformanceObserver(function (list) {
				var entries = list.getEntries();
				if (entries.length > 0 && !state.lcpFinal) {
					var last = entries[entries.length - 1];
					var lcp = last.renderTime || last.loadTime || last.startTime || 0;
					state.lcp = Math.max(state.lcp || 0, lcp);
				}
			});
			lcpObserver.observe({ type: "largest-contentful-paint", buffered: true });
		} catch (_) {}

		try {
			// Track CLS (Cumulative Layout Shift) with session windowing
			var clsObserver = new PerformanceObserver(function (list) {
				list.getEntries().forEach(function (entry) {
					if (!entry.hadRecentInput) {
						var now = entry.startTime || 0;
						if (!state.clsLastTimestamp || now - state.clsLastTimestamp > 1000 || state.clsSessionValue > 5) {
							state.clsSessionValue = 0;
						}
						state.clsSessionValue = (state.clsSessionValue || 0) + (entry.value || 0);
						state.clsLastTimestamp = now;
						state.cls = Math.max(state.cls || 0, state.clsSessionValue);
					}
				});
			});
			clsObserver.observe({ type: "layout-shift", buffered: true });
		} catch (_) {}

		try {
			// Track INP via standard "event" entry type (durationThreshold: 40ms)
			var inpObserver = new PerformanceObserver(function (list) {
				list.getEntries().forEach(function (entry) {
					if (entry.duration > (state.inp || 0)) {
						state.inp = entry.duration;
					}
				});
			});
			inpObserver.observe({ type: "event", buffered: true, durationThreshold: 40 });
		} catch (_) {}

		try {
			// Track Long Tasks (>50ms main thread blocks)
			var ltObserver = new PerformanceObserver(function (list) {
				state.longTasks = (state.longTasks || 0) + list.getEntries().length;
			});
			ltObserver.observe({ type: "longtask", buffered: true });
		} catch (_) {}
	}

	globalObj.__FAILSAFE_INSTALL_VITALS__ = installVitalsTracker;
})(window);
