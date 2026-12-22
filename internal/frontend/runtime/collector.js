"use strict";

(function initFailSafeCollector(globalObj) {
  if (globalObj.__FAILSAFE_COLLECTOR_INSTALLED__) {
    return;
  }
  globalObj.__FAILSAFE_COLLECTOR_INSTALLED__ = true;

  var senderFactory = globalObj.__FAILSAFE_CREATE_SENDER__;
  if (typeof senderFactory !== "function") {
    return;
  }

  var sender = senderFactory({
    endpoint: globalObj.__FAILSAFE_ENDPOINT__ || "http://localhost:8000/frontend/metrics",
    batchSize: 5,
    flushIntervalMs: 2000,
  });

  function getExperimentId() {
    return globalObj.__FAILSAFE_EXPERIMENT_ID__ || "exp-live-1";
  }

  function getPhase() {
    return globalObj.__FAILSAFE_PHASE__ || "baseline";
  }

  // Single mutable object so bootstrap listeners never hold a stale reference on SPA nav.
  var state = {
    page: location.pathname || "/",
    lcp: 0,
    cls: 0,
    inp: 0,
    longTasks: 0,
    errors: 0,
    unhandledRejections: 0,
    apiCalls: [],
    clsSessionValue: 0,
    clsLastTimestamp: 0,
    lcpFinal: false,
  };

  function resetPageState() {
    state.page = location.pathname || "/";
    state.lcp = 0;
    state.cls = 0;
    state.inp = 0;
    state.longTasks = 0;
    state.errors = 0;
    state.unhandledRejections = 0;
    state.apiCalls = [];
    state.clsSessionValue = 0;
    state.clsLastTimestamp = 0;
    state.lcpFinal = false;
  }

  var bootstrapped = false;
  if (typeof globalObj.__FAILSAFE_BOOTSTRAP_RUNTIME__ === "function") {
    globalObj.__FAILSAFE_BOOTSTRAP_RUNTIME__(state);
    bootstrapped = true;
  }

  // Only install inline observers when bootstrap.js was not loaded (prevents 2x double-counting).
  if (!bootstrapped) {
    try {
      var perfObserver = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          if (entry.entryType === "largest-contentful-paint" && !state.lcpFinal) {
            state.lcp = entry.startTime;
          }
          if (entry.entryType === "layout-shift" && !entry.hadRecentInput) {
            var now = entry.startTime;
            if (now - state.clsLastTimestamp > 1000 || state.clsSessionValue > 5) {
              state.clsSessionValue = 0;
            }
            state.clsSessionValue += entry.value;
            state.clsLastTimestamp = now;
            state.cls = Math.max(state.cls, state.clsSessionValue);
          }
          if (entry.entryType === "longtask") {
            state.longTasks += 1;
          }
        });
      });
      perfObserver.observe({
        entryTypes: ["largest-contentful-paint", "layout-shift", "longtask"],
      });
    } catch (_) {}

    try {
      var inpObserver = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          if (entry.duration > state.inp) {
            state.inp = entry.duration;
          }
        });
      });
      inpObserver.observe({ type: "event", buffered: true, durationThreshold: 40 });
    } catch (_) {}

    globalObj.addEventListener("error", function () {
      state.errors += 1;
    });

    globalObj.addEventListener("unhandledrejection", function () {
      state.unhandledRejections += 1;
    });
  }

  // Allow Playwright runner to report pageerror events (including early/cross-origin failures).
  globalObj.__FAILSAFE_RECORD_ERROR__ = function () {
    state.errors += 1;
  };

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      state.lcpFinal = true;
    }
  });

  function buildPayload() {
    return {
      experiment_id: getExperimentId(),
      phase: getPhase(),
      page: state.page,
      metrics: {
        lcp: Math.round(state.lcp),
        cls: Number(state.cls.toFixed(4)),
        inp: Math.round(state.inp),
        long_tasks: state.longTasks,
        errors: state.errors,
        unhandled_rejections: state.unhandledRejections,
      },
      api_calls: state.apiCalls.slice(),
      timestamp: Date.now(),
    };
  }

  function flush() {
    sender.enqueue(buildPayload());
    state.longTasks = 0;
    state.errors = 0;
    state.unhandledRejections = 0;
    state.apiCalls = [];
  }

  var originalPushState = history.pushState;
  history.pushState = function failsafePushState() {
    flush();
    var res = originalPushState.apply(history, arguments);
    resetPageState();
    return res;
  };

  var originalReplaceState = history.replaceState;
  history.replaceState = function failsafeReplaceState() {
    flush();
    var res = originalReplaceState.apply(history, arguments);
    resetPageState();
    return res;
  };

  globalObj.addEventListener("popstate", function () {
    flush();
    resetPageState();
  });

  globalObj.__FAILSAFE_FLUSH__ = function failsafeForceFlush() {
    flush();
    return sender.flush();
  };

  setInterval(flush, 2000);
})(window);
