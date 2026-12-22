"use strict";

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { buildDefaultScenario, DEFAULT_ACTIONS, normalizeTargetUrls } = require("./config");
const ScenarioLoader = require("../../chaos/scenarios");

const BASE_URL = process.env.BASE_URL || "https://example.com";
const EXPERIMENT_ID = process.env.EXPERIMENT_ID || "exp-live-1";
const FRONTEND_METRICS_ENDPOINT =
  process.env.FAILSAFE_FRONTEND_ENDPOINT || "http://localhost:8000/frontend/metrics";
const CONTROLLER_BASE_URL =
  process.env.FAILSAFE_CONTROLLER_URL || "http://localhost:8000";
const PW_HEADLESS = String(process.env.PW_HEADLESS || "false").toLowerCase() === "true";
const SCENARIO_NAME = (process.env.FAILSAFE_SCENARIO || "").trim();
const MAX_PAGES = Math.max(1, Math.min(10, Number(process.env.FAILSAFE_MAX_PAGES || 3)));
const VIEWPORT_PROFILES = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};
const REQUESTED_VIEWPORTS = (process.env.FAILSAFE_VIEWPORTS || "desktop")
  .split(",")
  .map((v) => v.trim().toLowerCase())
  .filter((v) => VIEWPORT_PROFILES[v]);
const VIEWPORTS = REQUESTED_VIEWPORTS.length > 0 ? REQUESTED_VIEWPORTS : ["desktop"];

const senderScript = fs.readFileSync(path.join(__dirname, "../../transport/sender.js"), "utf-8");
const vitalsScript = fs.readFileSync(path.join(__dirname, "../../runtime/vitals.js"), "utf-8");
const errorsScript = fs.readFileSync(path.join(__dirname, "../../runtime/errors.js"), "utf-8");
const networkScript = fs.readFileSync(path.join(__dirname, "../../runtime/network.js"), "utf-8");
const bootstrapScript = fs.readFileSync(path.join(__dirname, "../../runtime/bootstrap.js"), "utf-8");
const collectorScript = fs.readFileSync(path.join(__dirname, "../../runtime/collector.js"), "utf-8");

function logAudit(event, details = {}) {
  console.log(`[failsafe-audit] ${JSON.stringify({ ts: new Date().toISOString(), exp: EXPERIMENT_ID, event, ...details })}`);
}

function firstNonEmpty() {
  for (const value of arguments) {
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return "";
}

function isTelemetryOrControllerUrl(rawUrl, metricsEndpoint, controllerBaseUrl) {
  if (!rawUrl) return false;
  if (rawUrl.includes("/frontend/metrics") || rawUrl.includes("/experiments/frontend/")) {
    return true;
  }
  try {
    const reqOrigin = new URL(rawUrl).origin;
    if (metricsEndpoint && reqOrigin === new URL(metricsEndpoint).origin && rawUrl.startsWith(metricsEndpoint)) {
      return true;
    }
    if (controllerBaseUrl && rawUrl.startsWith(controllerBaseUrl)) {
      return true;
    }
  } catch (_) {}
  return false;
}

async function fetchExperimentFrontendConfig(controllerBaseUrl, experimentId) {
  const url = new URL("/experiments/frontend/status", controllerBaseUrl);
  url.searchParams.set("id", experimentId);

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`experiment fetch failed (${response.status})`);
  }

  const body = await response.json();
  const experiment = body && body.experiment ? body.experiment : body;
  if (!experiment || typeof experiment !== "object") return null;

  const frontendRun = experiment.frontend_run || experiment.frontendRun;
  if (!frontendRun || typeof frontendRun !== "object") return null;

  const baseUrl = firstNonEmpty(frontendRun.base_url, frontendRun.baseUrl);
  const metricsEndpoint = firstNonEmpty(frontendRun.metrics_endpoint, frontendRun.metricsEndpoint);
  const targetUrls = normalizeTargetUrls(frontendRun.target_urls || frontendRun.targetUrls);

  if (!baseUrl && !metricsEndpoint && targetUrls.length === 0) return null;
  return { baseUrl, metricsEndpoint, targetUrls };
}

async function loadScenario() {
  if (!SCENARIO_NAME) return buildDefaultScenario();
  try {
    const loader = new ScenarioLoader();
    const loaded = await loader.load(SCENARIO_NAME);
    logAudit("scenario_loaded", { name: SCENARIO_NAME, pages: loaded.pages.length });
    return loaded;
  } catch (err) {
    logAudit("scenario_load_failed", { name: SCENARIO_NAME, message: err.message });
    return buildDefaultScenario();
  }
}

async function resolveRuntimeConfig() {
  const scenario = await loadScenario();
  let experimentConfig = null;
  const rawEnvTargetUrls = normalizeTargetUrls((process.env.FAILSAFE_TARGET_URLS || "").split(","));

  if (!process.env.BASE_URL || !process.env.FAILSAFE_FRONTEND_ENDPOINT) {
    try {
      experimentConfig = await fetchExperimentFrontendConfig(CONTROLLER_BASE_URL, EXPERIMENT_ID);
    } catch (err) {
      console.warn(`Failed to load experiment config: ${err.message}`);
    }
  }

  const baseUrl = process.env.BASE_URL || (experimentConfig && experimentConfig.baseUrl) || BASE_URL;
  const frontendMetricsEndpoint =
    process.env.FAILSAFE_FRONTEND_ENDPOINT ||
    (experimentConfig && experimentConfig.metricsEndpoint) ||
    FRONTEND_METRICS_ENDPOINT;

  const targetUrls =
    rawEnvTargetUrls.length > 0
      ? rawEnvTargetUrls
      : experimentConfig && experimentConfig.targetUrls.length > 0
        ? experimentConfig.targetUrls
        : normalizeTargetUrls(scenario.chaos.targetUrls);

  return {
    baseUrl,
    frontendMetricsEndpoint,
    scenario: {
      ...scenario,
      chaos: {
        ...scenario.chaos,
        targetUrls,
      },
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function discoverSameOriginPaths(page, baseUrl, existingPages, maxPages) {
  if (existingPages.length >= maxPages) return existingPages;
  let origin;
  try {
    origin = new URL(baseUrl).origin;
  } catch (_) {
    return existingPages;
  }

  const seen = new Set(existingPages.map((p) => p.path));
  const discovered = await page
    .evaluate((targetOrigin) => {
      const links = Array.from(document.querySelectorAll("a[href]"));
      const paths = [];
      for (const a of links) {
        try {
          const u = new URL(a.href, targetOrigin);
          if (u.origin === targetOrigin && !u.pathname.match(/\.(png|jpg|jpeg|svg|gif|pdf|zip|css|js)$/i)) {
            paths.push(u.pathname);
          }
        } catch (_) {}
      }
      return Array.from(new Set(paths));
    }, origin)
    .catch(() => []);

  const result = existingPages.slice();
  for (const p of discovered) {
    if (result.length >= maxPages) break;
    if (!seen.has(p)) {
      seen.add(p);
      result.push({ path: p, actions: DEFAULT_ACTIONS });
    }
  }
  return result;
}

async function runActions(page, actions = []) {
  for (const action of actions) {
    if (action.startsWith("wait:")) {
      await page.waitForTimeout(Number(action.split(":")[1]) || 1000);
      continue;
    }
    if (action === "wait") {
      await page.waitForTimeout(1000);
      continue;
    }
    if (action === "scroll:bottom") {
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" })).catch(() => {});
      continue;
    }
    if (action === "scroll:mid") {
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight / 2, behavior: "instant" })).catch(() => {});
      continue;
    }
    if (action === "scroll:top") {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" })).catch(() => {});
      continue;
    }
    if (action === "reload") {
      await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
      continue;
    }
    if (action === "interact:auto") {
      // Safely interact with non-destructive tabs/buttons/disclosure controls to surface real INP.
      await page
        .evaluate(() => {
          const skip = /(delete|remove|logout|sign out|submit|pay|purchase|cancel|reset)/i;
          const candidates = Array.from(document.querySelectorAll('button, [role="tab"], summary, input[type="search"]'));
          for (const el of candidates) {
            const rect = el.getBoundingClientRect();
            const label = (el.textContent || el.getAttribute("aria-label") || "").trim();
            if (rect.width > 0 && rect.height > 0 && !el.disabled && !skip.test(label)) {
              el.focus();
              if (el.tagName !== "INPUT") el.click();
              break;
            }
          }
        })
        .catch(() => {});
      continue;
    }
    if (action.startsWith("hover:")) {
      await page.hover(action.slice("hover:".length)).catch(() => {});
      continue;
    }
    if (action.startsWith("click:")) {
      await page.click(action.slice("click:".length)).catch(() => {});
      continue;
    }
    if (action.startsWith("type:")) {
      const parts = action.split(":");
      await page.fill(parts[1], parts.slice(2).join(":")).catch(() => {});
    }
  }
}

async function setPhase(page, phase) {
  await page.evaluate((phaseValue) => {
    window.__FAILSAFE_PHASE__ = phaseValue;
  }, phase);
}

async function fetchActiveFaultCommand(controllerBaseUrl, experimentId) {
  const url = new URL("/experiments/frontend/fault-command", controllerBaseUrl);
  url.searchParams.set("id", experimentId);

  try {
    const response = await fetch(url.toString());
    if (!response.ok) {
      logAudit("fault_command_poll_error", { status: response.status });
      return null;
    }
    const body = await response.json();
    if (!body || !body.active) return null;
    logAudit("fault_command_active", {
      type: body.command && body.command.type,
      intensity: body.command && body.command.intensity,
      remaining_ms: body.command && body.command.remaining_time_ms,
    });
    return body.command || null;
  } catch (_) {
    logAudit("fault_command_poll_exception");
    return null;
  }
}

function commandToChaos(command, fallbackChaos) {
  const intensity = Number(command.intensity || 0);
  const targetUrls =
    Array.isArray(command.targets) && command.targets.length > 0
      ? normalizeTargetUrls(command.targets)
      : fallbackChaos.targetUrls;

  const normalized = { ...fallbackChaos, targetUrls };

  switch (String(command.type || "")) {
    case "offline":
      return { ...normalized, offline: true, forceOffline: true };
    case "request_abort":
    case "packet_loss":
    case "network_packet_loss":
      return { ...normalized, failureRate: Math.min(1, Math.max(0.1, intensity / 100)) };
    case "cpu_throttle":
      return { ...normalized, cpuSlowdownRate: Math.max(2, Math.round(intensity / 20) + 1) };
    case "network_delay":
    case "network_latency":
      return { ...normalized, networkDelayMs: Math.max(150, intensity * 20) };
    default:
      return normalized;
  }
}

async function applyChaos(context, cdpClient, chaos, metricsEndpoint, controllerBaseUrl) {
  const isOffline = Boolean(chaos.forceOffline || chaos.offline);
  logAudit("chaos_apply", {
    offline: isOffline,
    delay_ms: chaos.networkDelayMs,
    failure_rate: chaos.failureRate,
    cpu_rate: chaos.cpuSlowdownRate,
  });

  try {
    await context.unroute("**/*");
  } catch (_) {}

  await context.setOffline(isOffline);

  await context.route("**/*", async (route) => {
    try {
      const requestUrl = route.request().url();
      // Never intercept FailSafe's own telemetry or controller polling traffic.
      if (isTelemetryOrControllerUrl(requestUrl, metricsEndpoint, controllerBaseUrl)) {
        await route.continue();
        return;
      }

      const targets = Array.isArray(chaos.targetUrls) ? chaos.targetUrls : [];
      const isTarget = targets.length === 0 || targets.some((token) => requestUrl.includes(token));
      if (!isTarget) {
        await route.continue();
        return;
      }

      if (chaos.networkDelayMs > 0) {
        await sleep(chaos.networkDelayMs);
      }
      if (chaos.failureRate > 0 && Math.random() < chaos.failureRate) {
        await route.abort();
        return;
      }
      await route.continue();
    } catch (err) {
      logAudit("route_handler_error", { message: err.message });
    }
  });

  if (cdpClient) {
    await cdpClient.send("Emulation.setCPUThrottlingRate", {
      rate: Math.max(1, chaos.cpuSlowdownRate || 1),
    });
  }
}

async function removeChaos(context, cdpClient) {
  await context.unroute("**/*").catch(() => {});
  await context.setOffline(false).catch(() => {});
  if (cdpClient) {
    await cdpClient.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => {});
  }
  logAudit("chaos_remove");
}

async function run() {
  const runtimeConfig = await resolveRuntimeConfig();
  const browser = await chromium.launch({ headless: PW_HEADLESS });
  let postedBatches = 0;
  let postedSamples = 0;
  let pageErrors = 0;
  let failedRequests = 0;

  try {
    for (const viewportName of VIEWPORTS) {
      const viewport = VIEWPORT_PROFILES[viewportName];
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const cdpClient = await context.newCDPSession(page).catch(() => null);

      page.on("pageerror", (err) => {
        pageErrors += 1;
        logAudit("pageerror", { viewport: viewportName, message: err.message });
        page.evaluate(() => {
          if (typeof window.__FAILSAFE_RECORD_ERROR__ === "function") {
            window.__FAILSAFE_RECORD_ERROR__();
          }
        }).catch(() => {});
      });

      page.on("requestfailed", (req) => {
        if (!isTelemetryOrControllerUrl(req.url(), runtimeConfig.frontendMetricsEndpoint, CONTROLLER_BASE_URL)) {
          failedRequests += 1;
        }
      });

      await page.exposeFunction("__FAILSAFE_NODE_POST_METRICS__", async (metrics) => {
        const response = await fetch(runtimeConfig.frontendMetricsEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ metrics }),
        });
        if (!response.ok) {
          throw new Error(`frontend metrics post failed (${response.status})`);
        }
        postedBatches += 1;
        postedSamples += Array.isArray(metrics) ? metrics.length : 0;
        return true;
      });

      await page.addInitScript((expId) => {
        window.__FAILSAFE_EXPERIMENT_ID__ = expId;
      }, EXPERIMENT_ID);
      await page.addInitScript(() => {
        window.__FAILSAFE_PHASE__ = "baseline";
      });
      await page.addInitScript((endpoint) => {
        window.__FAILSAFE_ENDPOINT__ = endpoint;
      }, runtimeConfig.frontendMetricsEndpoint);

      await page.addInitScript({ content: senderScript });
      await page.addInitScript({ content: vitalsScript });
      await page.addInitScript({ content: errorsScript });
      await page.addInitScript({ content: networkScript });
      await page.addInitScript({ content: bootstrapScript });
      await page.addInitScript({ content: collectorScript });

      try {
        let pagesToTest = runtimeConfig.scenario.pages.slice();

        for (let i = 0; i < pagesToTest.length; i += 1) {
          const pageConfig = pagesToTest[i];
          const url = new URL(pageConfig.path, runtimeConfig.baseUrl).toString();
          logAudit("page_start", { viewport: viewportName, url });

          await page.goto(url, { waitUntil: "domcontentloaded" });

          // Auto-discover same-origin routes when running the default single-page scenario.
          if (i === 0 && !SCENARIO_NAME && pagesToTest.length < MAX_PAGES) {
            pagesToTest = await discoverSameOriginPaths(page, runtimeConfig.baseUrl, pagesToTest, MAX_PAGES);
            logAudit("pages_discovered", { viewport: viewportName, count: pagesToTest.length, paths: pagesToTest.map((p) => p.path) });
          }

          await setPhase(page, "baseline");
          await runActions(page, pageConfig.actions);
          await sleep(runtimeConfig.scenario.phases.baselineMs);

          await setPhase(page, "injecting");
          await runActions(page, pageConfig.actions);

          if (runtimeConfig.scenario.chaos.enabled) {
            let lastChaosKey = "";
            const injectingUntil = Date.now() + runtimeConfig.scenario.phases.injectingMs;

            while (Date.now() < injectingUntil) {
              const command = await fetchActiveFaultCommand(CONTROLLER_BASE_URL, EXPERIMENT_ID);
              const activeChaos = command
                ? commandToChaos(command, runtimeConfig.scenario.chaos)
                : runtimeConfig.scenario.chaos;
              const chaosKey = JSON.stringify({
                type: command ? command.type : "fallback",
                intensity: command ? command.intensity : 0,
                offline: Boolean(activeChaos.forceOffline || activeChaos.offline),
                delay: activeChaos.networkDelayMs,
                fail: activeChaos.failureRate,
                cpu: activeChaos.cpuSlowdownRate,
              });

              if (chaosKey !== lastChaosKey) {
                await applyChaos(context, cdpClient, activeChaos, runtimeConfig.frontendMetricsEndpoint, CONTROLLER_BASE_URL);
                lastChaosKey = chaosKey;
                logAudit("chaos_source", { source: command ? "command" : "fallback", type: command ? command.type : runtimeConfig.scenario.name });
              }

              // Keep exercising the page during injecting phase so faults actually hit user flows.
              await runActions(page, ["interact:auto", "scroll:mid"]);
              const remaining = injectingUntil - Date.now();
              if (remaining <= 0) break;
              await sleep(Math.min(2000, remaining));
            }
          } else {
            await sleep(runtimeConfig.scenario.phases.injectingMs);
          }

          await removeChaos(context, cdpClient);
          await setPhase(page, "recovery");
          await runActions(page, pageConfig.actions);
          await sleep(runtimeConfig.scenario.phases.recoveryMs);

          await page.evaluate(async () => {
            if (window.__FAILSAFE_FLUSH__) {
              await window.__FAILSAFE_FLUSH__();
            }
          });
          logAudit("page_complete", { viewport: viewportName, url });
        }
      } finally {
        await page.evaluate(async () => {
          if (window.__FAILSAFE_FLUSH__) {
            await window.__FAILSAFE_FLUSH__();
          }
        }).catch(() => {});
        if (cdpClient) {
          await cdpClient.detach().catch(() => {});
        }
        await context.close().catch(() => {});
      }
    }

    logAudit("run_summary", {
      viewports: VIEWPORTS,
      posted_batches: postedBatches,
      posted_samples: postedSamples,
      page_errors: pageErrors,
      failed_requests: failedRequests,
    });
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { run };

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
