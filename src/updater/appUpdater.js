// Auto-update controller for Delshiv AI (GitHub Releases via electron-updater).
//
// Behaviour:
//  - First check shortly after startup, then every 4 hours (no-op when disabled / offline / dev build).
//  - New versions download silently in the background (autoDownload).
//  - When the download finishes the renderer is told so it can ask the user (voice + UI).
//  - NEVER restarts on its own: install happens only when the user picks "install now"
//    or, if the user postponed / ignored the prompt, when the app is closed normally.
//  - Every event is appended to logs/updater.jsonl; real failures are also forwarded to the
//    shared error logger (self-healing). Offline / "no release yet" cases are logged as info only.
import fs from "fs";
import path from "path";

export const CHECK_INITIAL_DELAY_MS = 20_000;
export const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

const OFFLINE_RE =
  /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|ERR_TIMED_OUT|net::ERR_|socket hang up|getaddrinfo|network (?:is )?unreachable/i;
const NO_RELEASE_RE =
  /HttpError:\s*404|status code 404|404 Not Found|Cannot find latest\.yml|Unable to find latest version|No published versions/i;

export function classifyUpdaterError(err) {
  const text = `${err?.code || ""} ${err?.message || err || ""}`;
  if (OFFLINE_RE.test(text)) return "offline";
  if (NO_RELEASE_RE.test(text)) return "no_release";
  return "error";
}

/**
 * @param {object} deps
 * @param {import("events").EventEmitter & object} deps.autoUpdater  electron-updater autoUpdater (or a fake in tests)
 * @param {object} deps.app                     Electron app ({ isPackaged, getVersion(), quit() })
 * @param {() => boolean} deps.isEnabled        Reads the persisted "auto-update" preference
 * @param {(payload: object) => void} deps.notify  Pushes status to the renderer
 * @param {(action: string, err: Error) => void} [deps.reportError]  Forwards real errors to the error logger
 * @param {string} [deps.logFile]               JSONL event log
 * @param {boolean} [deps.allowDev]             Allow checks in an unpackaged build (testing)
 */
export function createAppUpdater({
  autoUpdater,
  app,
  isEnabled,
  notify,
  reportError = null,
  onBeforeInstall = null,
  logFile = null,
  allowDev = false,
  initialDelayMs = CHECK_INITIAL_DELAY_MS,
  intervalMs = CHECK_INTERVAL_MS,
}) {
  const state = {
    status: "idle", // idle | checking | downloading | ready | up_to_date | offline | error | disabled
    currentVersion: safeVersion(app),
    availableVersion: "",
    percent: 0,
    lastCheckAt: "",
    lastError: "",
    installRequested: false,
  };
  let initialTimer = null;
  let intervalTimer = null;
  let started = false;
  let initialised = false;
  let lastLoggedBucket = -1;

  function safeVersion(a) {
    try { return typeof a?.getVersion === "function" ? a.getVersion() : ""; } catch { return ""; }
  }

  function logEvent(type, data = {}) {
    const entry = { time: new Date().toISOString(), type, version: state.currentVersion, ...data };
    if (!logFile) return entry;
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, JSON.stringify(entry) + "\n", "utf-8");
    } catch { /* logging must never break updating */ }
    return entry;
  }

  function push(payload) {
    try { notify?.({ currentVersion: state.currentVersion, ...payload }); } catch { /* window closing */ }
  }

  function handleError(err, { manual = false, phase = "check" } = {}) {
    const kind = classifyUpdaterError(err);
    const message = String(err?.message || err || "Unknown updater error").split("\n")[0].slice(0, 300);
    state.lastError = message;
    state.percent = 0;
    if (kind === "offline") {
      state.status = "offline";
      logEvent("offline_skip", { phase, message });
      if (manual) push({ state: "offline", manual, message: "Internet nahi hai, update check skip kiya." });
      return { kind };
    }
    if (kind === "no_release") {
      state.status = "up_to_date";
      logEvent("no_release", { phase, message });
      if (manual) push({ state: "none", manual, message: "Abhi koi published update nahi mila." });
      return { kind };
    }
    state.status = "error";
    logEvent("error", { phase, message });
    try { reportError?.(`updater:${phase}`, err instanceof Error ? err : new Error(message)); } catch { /* ignore */ }
    if (manual) push({ state: "error", manual, message: `Update error: ${message}` });
    return { kind };
  }

  function init() {
    if (initialised) return;
    initialised = true;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false; // we decide explicitly in finalizeOnQuit()
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.logger = {
      info: () => {}, warn: () => {}, debug: () => {},
      error: (m) => logEvent("updater_internal_error", { message: String(m?.message || m).slice(0, 300) }),
    };

    autoUpdater.on("checking-for-update", () => {
      state.status = "checking";
      state.lastCheckAt = new Date().toISOString();
      logEvent("check_started");
    });
    autoUpdater.on("update-available", (info) => {
      state.status = "downloading";
      state.availableVersion = String(info?.version || "");
      state.percent = 0;
      lastLoggedBucket = -1;
      logEvent("update_available", { newVersion: state.availableVersion });
      push({ state: "available", version: state.availableVersion, message: `Naya version ${state.availableVersion} mila, background me download ho raha hai.` });
    });
    autoUpdater.on("update-not-available", () => {
      state.status = "up_to_date";
      logEvent("up_to_date");
    });
    autoUpdater.on("download-progress", (p) => {
      state.status = "downloading";
      state.percent = Math.max(0, Math.min(100, Math.round(Number(p?.percent) || 0)));
      const bucket = Math.floor(state.percent / 25);
      if (bucket !== lastLoggedBucket) {
        lastLoggedBucket = bucket;
        logEvent("download_progress", { percent: state.percent, newVersion: state.availableVersion });
      }
      push({ state: "downloading", version: state.availableVersion, percent: state.percent });
    });
    autoUpdater.on("update-downloaded", (info) => {
      state.status = "ready";
      state.percent = 100;
      state.availableVersion = String(info?.version || state.availableVersion || "");
      logEvent("download_complete", { newVersion: state.availableVersion });
      push({
        state: "ready",
        version: state.availableVersion,
        message: "Naya update ready hai, abhi restart karke install karun ya baad me?",
      });
    });
    autoUpdater.on("error", (err) => {
      // 'error' also fires for failures already surfaced by checkForUpdates(); handleError is idempotent enough.
      if (state.status === "error" && state.lastError === String(err?.message || err).split("\n")[0].slice(0, 300)) return;
      handleError(err, { phase: state.status === "downloading" ? "download" : "check" });
    });
  }

  async function checkNow({ manual = false } = {}) {
    init();
    if (!manual && !isEnabled()) {
      state.status = "disabled";
      return { ok: true, skipped: "disabled", state: getState() };
    }
    if (!app.isPackaged && !allowDev) {
      logEvent("check_skipped", { reason: "dev_build" });
      if (manual) push({ state: "none", manual, message: "Dev build me auto-update check nahi hota (sirf installed app me)." });
      return { ok: true, skipped: "dev_build", state: getState() };
    }
    if (state.status === "checking" || state.status === "downloading") {
      return { ok: true, skipped: "busy", state: getState() };
    }
    if (state.status === "ready") {
      if (manual) push({ state: "ready", version: state.availableVersion, manual, message: "Update pehle se download ho chuka hai." });
      return { ok: true, skipped: "already_downloaded", state: getState() };
    }
    if (manual) push({ state: "checking", manual, message: "Update check ho raha hai..." });
    try {
      const result = await autoUpdater.checkForUpdates();
      if (manual && state.status === "up_to_date") {
        push({ state: "none", manual, message: `Aap latest version (${state.currentVersion}) par hain.` });
      }
      return { ok: true, updateAvailable: Boolean(result?.isUpdateAvailable ?? state.status === "downloading"), state: getState() };
    } catch (err) {
      const { kind } = handleError(err, { manual });
      return { ok: kind !== "error", error: kind === "error" ? state.lastError : undefined, offline: kind === "offline", state: getState() };
    }
  }

  function start() {
    init();
    if (started) return;
    started = true;
    if (!isEnabled()) {
      state.status = "disabled";
      logEvent("auto_update_disabled");
      return;
    }
    logEvent("scheduler_started", { initialDelayMs, intervalMs });
    initialTimer = setTimeout(() => { void checkNow(); }, initialDelayMs);
    intervalTimer = setInterval(() => { void checkNow(); }, intervalMs);
    initialTimer.unref?.();
    intervalTimer.unref?.();
  }

  function stop() {
    if (initialTimer) clearTimeout(initialTimer);
    if (intervalTimer) clearInterval(intervalTimer);
    initialTimer = intervalTimer = null;
    started = false;
  }

  function setEnabled(enabled) {
    if (enabled) {
      if (state.status === "disabled") state.status = "idle";
      stop();
      start();
    } else {
      stop();
      if (state.status !== "ready") state.status = "disabled";
      logEvent("auto_update_disabled");
    }
    return getState();
  }

  /** User chose "restart now": quit cleanly (memory flush etc.) and run the installer from finalizeOnQuit(). */
  function installNow() {
    if (state.status !== "ready") return { ok: false, error: "Koi downloaded update ready nahi hai." };
    state.installRequested = true;
    logEvent("install_requested", { newVersion: state.availableVersion, mode: "now" });
    push({ state: "installing", version: state.availableVersion, message: `Restart karke ${state.availableVersion} install kar raha hoon.` });
    setImmediate(() => { try { app.quit(); } catch { /* ignore */ } });
    return { ok: true, message: `Restart karke ${state.availableVersion} install kar raha hoon.` };
  }

  /** User chose "later": update will install when the app is closed. */
  function installLater() {
    if (state.status !== "ready") return { ok: false, error: "Koi downloaded update ready nahi hai." };
    logEvent("install_deferred", { newVersion: state.availableVersion });
    push({ state: "deferred", version: state.availableVersion, message: "Theek hai, app band hone par update install ho jayega." });
    return { ok: true, message: "Theek hai, app band hone par update install ho jayega." };
  }

  /**
   * Called once from the app's before-quit cleanup. Launches the installer if the user asked for it
   * or if a downloaded update is waiting and auto-update is enabled. Returns true if install was started.
   */
  function finalizeOnQuit() {
    try {
      if (state.status !== "ready") return false;
      if (!state.installRequested && !isEnabled()) return false;
      const interactive = state.installRequested;
      if (typeof onBeforeInstall === "function") {
        const bRes = onBeforeInstall({ fromVersion: state.currentVersion, toVersion: state.availableVersion });
        logEvent("pre_update_backup", {
          ok: Boolean(bRes?.ok),
          backupDir: bRes?.backupDir || "",
          retainedCount: bRes?.retainedCount ?? 0,
        });
      }
      logEvent("install_started", { newVersion: state.availableVersion, mode: interactive ? "now" : "on_quit" });
      autoUpdater.quitAndInstall(true, interactive); // silent install; relaunch only if user asked "now"
      return true;
    } catch (err) {
      logEvent("error", { phase: "install", message: String(err?.message || err).slice(0, 300) });
      try { reportError?.("updater:install", err); } catch { /* ignore */ }
      return false;
    }
  }

  function getState() {
    return {
      status: state.status,
      currentVersion: state.currentVersion,
      availableVersion: state.availableVersion,
      percent: state.percent,
      lastCheckAt: state.lastCheckAt,
      lastError: state.lastError,
      enabled: Boolean(isEnabled()),
    };
  }

  return { init, start, stop, setEnabled, checkNow, installNow, installLater, finalizeOnQuit, getState };
}
