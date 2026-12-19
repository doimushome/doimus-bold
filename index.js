"use strict";

const { httpFetch } = require("./http");

const API_BASE = "https://api.boldsmartlock.com";
const SYNC_MS = 86400000;

let devices = new Map();
let refreshTimer = null;
let savedApi = null;
let log = null;

async function req(method, endpoint) {
  // The hub injects the OAuth token; there is no token in the plugin config.
  const oauth = savedApi.getOAuthToken();
  const accessToken = oauth && oauth.access_token ? oauth.access_token : null;
  if (!accessToken) {
    return {
      success: false,
      error: {
        code: "NOT_AUTHENTICATED",
        message:
          "Bold plugin is not authenticated — complete the OAuth flow in the plugin settings.",
      },
    };
  }
  try {
    const resp = await httpFetch(`${API_BASE}${endpoint}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    });
    const data = await resp.json();
    if (data.errorCode && data.errorCode !== "OK") {
      return {
        success: false,
        error: { code: data.errorCode, message: data.errorMessage },
      };
    }
    return { success: true, data };
  } catch (err) {
    return { success: false, error: { message: `${err}` } };
  }
}

async function activate(deviceId) {
  log("debug", `Activating ${deviceId}...`);
  const resp = await req("POST", `/v1/devices/${deviceId}/remote-activation`);
  if (!resp.success && resp.error.code == 401) {
    log(
      "warn",
      "Access token expired on activation; the hub will refresh it shortly.",
    );
    return false;
  }
  if (!resp.success) {
    log(
      "error",
      `Activation failed for ${deviceId}: ${resp.error.message}`,
    );
    return false;
  }
  return true;
}

async function syncDevices(cfg, api) {
  let remoteDevices;
  try {
    log("debug", "Fetching Bold devices...");
    const resp = await req("GET", "/v1/effective-device-permissions");
    if (!resp.success) throw new Error(`getDevices: ${resp.error.message}`);
    if (!Array.isArray(resp.data))
      throw new Error("Unexpected /v1/effective-device-permissions format");
    remoteDevices = resp.data.filter(
      (d) => d.id && d.name && d.featureSet?.isActivatable && d.gateway,
    );
  } catch (e) {
    log(
      "error",
      `Device sync failed: ${e.message}. Check that authentication is valid.`,
    );
    return;
  }

  log("info", `Found ${remoteDevices.length} activatable Bold device(s)`);
  if (remoteDevices.length === 0) {
    log(
      "warn",
      "No activatable devices found. Ensure locks are linked to a Bold Connect hub.",
    );
    return;
  }

  const seen = new Set();

  for (const d of remoteDevices) {
    const isSwitch = d.type?.id === 2 && !cfg.showControllerAsLock;
    const did = isSwitch ? `bold-switch-${d.id}` : `bold-lock-${d.id}`;
    seen.add(did);

    if (!devices.has(did)) {
      api.registerDevice({
        id: did,
        name: d.name,
        ...(isSwitch
          ? { type: "switch", capabilities: ["on"], state: { on: false } }
          : {
              type: "lock",
              capabilities: ["locked", "active"],
              state: { locked: true, active: false },
            }),
      });
      log("info", `Registered ${isSwitch ? "switch" : "lock"}: ${d.name}`);
      devices.set(did, { device: d, timer: null });
    } else {
      devices.get(did).device = d;
    }
  }

  const staleIds = [...devices.keys()].filter((did) => !seen.has(did));
  for (const did of staleIds) {
    devices.delete(did);
    log("info", `Removed stale device: ${did}`);
  }
}

module.exports = {
  start(cfg, api) {
    savedApi = api;
    log = (level, msg) => api.log(level, `[Bold] ${msg}`);

    api.onCommand((deviceId, key, value) => {
      const state = devices.get(deviceId);
      if (!state) return;
      const isSwitch = deviceId.startsWith("bold-switch-");

      if (isSwitch) {
        if (key === "on" && value) {
          activate(state.device.id)
            .then((ok) => {
              if (ok) {
                api.updateDeviceState(deviceId, { on: true });
                setTimeout(
                  () => api.updateDeviceState(deviceId, { on: false }),
                  state.device.settings.activationTime * 1000,
                );
              }
            })
            .catch((error) => {
              log("error", "Activation failed: " + error.message);
            });
        }
      } else {
        if (key === "locked") {
          if (!value) {
            activate(state.device.id)
              .then((ok) => {
                if (ok) {
                  if (state.timer) clearTimeout(state.timer);
                  state.timer = setTimeout(() => {
                    api.updateDeviceState(deviceId, { locked: true, active: false });
                  }, state.device.settings.activationTime * 1000);
                  api.updateDeviceState(deviceId, { locked: false, active: true });
                }
              })
              .catch((error) => {
                log("error", "Activation failed: " + error.message);
              });
          } else {
            if (state.timer) clearTimeout(state.timer);
            api.updateDeviceState(deviceId, { locked: true, active: false });
          }
        }
      }
    });

    syncDevices(cfg, api).catch((e) =>
      log("error", `Initial sync error: ${e.message}`),
    );
    refreshTimer = setInterval(
      () =>
        syncDevices(cfg, api).catch((e) =>
          log("error", `Periodic sync error: ${e.message}`),
        ),
      SYNC_MS,
    );
    refreshTimer.unref();
  },

  setConfig(cfg) {
    this.stop();
    this.start(cfg, savedApi);
  },

  stop() {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = null;
    for (const [, state] of devices) {
      if (state.timer) clearTimeout(state.timer);
    }
    devices.clear();
  },
};
