"use strict";

(function initFailSafeNetwork(globalObj) {
	function isTelemetryUrl(rawUrl) {
		var endpoint = globalObj.__FAILSAFE_ENDPOINT__ || "";
		if (!endpoint || !rawUrl) {
			return false;
		}
		var urlStr = typeof rawUrl === "string" ? rawUrl : (rawUrl.url || String(rawUrl));
		return urlStr.indexOf(endpoint) === 0 || urlStr.indexOf("/frontend/metrics") !== -1;
	}

	function extractUrl(arg) {
		if (!arg) return "";
		if (typeof arg === "string") return arg;
		if (typeof arg.url === "string") return arg.url;
		return String(arg);
	}

	function installNetworkTracker(state) {
		if (!state) {
			return;
		}

		// Wrap fetch
		if (typeof globalObj.fetch === "function") {
			var originalFetch = globalObj.fetch;
			globalObj.fetch = async function failsafeTrackedFetch() {
				var args = Array.prototype.slice.call(arguments);
				var reqUrl = extractUrl(args[0]);
				if (isTelemetryUrl(reqUrl)) {
					return originalFetch.apply(globalObj, args);
				}
				var started = performance.now();
				try {
					var response = await originalFetch.apply(globalObj, args);
					state.apiCalls.push({
						url: reqUrl,
						duration: performance.now() - started,
						status: response.status,
					});
					return response;
				} catch (err) {
					state.apiCalls.push({
						url: reqUrl,
						duration: performance.now() - started,
						status: 0,
					});
					throw err;
				}
			};
		}

		// Wrap XMLHttpRequest (covers Axios, jQuery, legacy apps)
		if (typeof globalObj.XMLHttpRequest === "function") {
			var XHRProto = globalObj.XMLHttpRequest.prototype;
			var origOpen = XHRProto.open;
			var origSend = XHRProto.send;

			XHRProto.open = function failsafeXHROpen(method, url) {
				this.__failsafe_url__ = extractUrl(url);
				return origOpen.apply(this, arguments);
			};

			XHRProto.send = function failsafeXHRSend() {
				var self = this;
				var reqUrl = self.__failsafe_url__ || "";
				if (isTelemetryUrl(reqUrl)) {
					return origSend.apply(self, arguments);
				}
				var started = performance.now();
				self.addEventListener("loadend", function () {
					state.apiCalls.push({
						url: reqUrl,
						duration: performance.now() - started,
						status: self.status || 0,
					});
				});
				return origSend.apply(self, arguments);
			};
		}
	}

	globalObj.__FAILSAFE_INSTALL_NETWORK__ = installNetworkTracker;
})(window);
