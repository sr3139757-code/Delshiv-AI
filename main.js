// ─────────────────────────────────────────────────────────────
//  DELSHIV AI — DESKTOP APPLICATION (ELECTRON)
//  Real-Time Voice, Fast Flash Neural Core & Desktop Tool Suite
// ─────────────────────────────────────────────────────────────
import { exec, execFile, spawn } from "child_process";
import crypto from "crypto";
import electronPkg from "electron";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { analyzeClipboardText, normalizeClipboardText } from "./clipboard-intelligence.js";
import { createScheduler } from "./scheduler.js";
import { createBehaviorTracker, createOfflineQueue } from "./adaptive-offline.js";
import { buildReportMarkdown, markdownToHtml, AUDIENCES } from "./report-generator.js";
import { classifyRisk, configureSafetyPaths, createActivityLog, isProtectedPath, isSensitiveForPin } from "./safety-guard.js";
import { searchCode } from "./code-search.js";
import { searchFiles as osSearchFiles, collectSpecialFolderRoots, clearFileSearchCache } from "./src/files/fileSearch.js";
import { createUploadAnalyzer } from "./src/files/uploadAnalyzer.js";
import { createBackgroundPool } from "./src/workers/backgroundPool.js";
import { createMacroStore, buildBriefingText } from "./automation.js";
import { resolveTargetDir, findDuplicates, planOrganize, applyOrganize, undoOrganize } from "./file-organizer.js";
import { queryDocument } from "./document-qa.js";
import { manageWindows, automateInput, waitForElement, stopAutomation } from "./window-automation.js";
import { getSystemHealthSummary, listProcesses, killProcess, listListeningPorts, freePort, pingHost } from "./system-health.js";
import { createRuleEngine } from "./rule-engine.js";
import { extractTextFromImage, captureScreen, findOnScreen, findTextOnScreen, findUiElements, describeScreen, scanScreenNow, startLiveScreenScan, stopLiveScreenScan, getLiveScreenState } from "./windows-ocr.js";
import { getOllamaStatus, askOllama } from "./ollama-client.js";
import { setRadioState, setBrightness, setDarkMode, setPowerPlan, SETTINGS_URIS } from "./windows-settings.js";
import { runWithStrategies, findFileAcrossUserDirs, buildSmartStrategies } from "./smart-executor.js";
import { listGmailMessages, readGmailMessage } from "./gmail-tool.js";
import { scanJunkFiles, cleanJunkFiles } from "./junk-cleaner.js";
import { readWebPage } from "./web-reader.js";
import { createClipboardHistory, extractFromText } from "./clipboard-history.js";
import { createFocusManager } from "./focus-mode.js";
import { sendMediaKey, playYouTube } from "./media-control.js";
import { createPinGuard } from "./pin-guard.js";
import { createPluginLoader } from "./plugin-loader.js";
import { tavilyWebSearch, fetchPageWithCheerio, fetchYoutubeTranscript } from "./research-tools.js";
import { createPcKnowledge, cleanCommandText, parseCommandIntent, logCommandTrace } from "./command-understanding.js";
import { buildStoreLaunchPs, findInstalledAppFast, normalizeAppTarget, verifyAppRunning } from "./app-launcher.js";
import { createMemoryDb } from "./memory-db.js";
import { runAutonomousCodingAgent, validateCodeSyntax, CLAUDE_MODELS } from "./src/coding/codingAgent.js";
import { excelTool } from "./src/tools/excelTool.js";
import { createWellbeing } from "./src/tools/wellbeing.js";
import { createBackupService } from "./src/tools/backup-service.js";
import { screenAgentTool } from "./screen-agent.js";
import { createMind, createMindTracker, detectFlags } from "./delshiv-mind.js";
import { guardCommand, shapeOutput } from "./src/tools/commandGuard.js";
import { guardProcessStop } from "./src/tools/systemGuard.js";
import { configureFileTools,readFileTool, writeFileTool, editFileTool, globFilesTool, searchFilesTool, movePathTool, renamePathTool, copyPathTool } from "./src/tools/fileTools.js";

import { showScanOverlay, hideScanOverlay } from "./scan-overlay.js";
import { ensureDebugChrome, browserElements, browserClick, browserType } from "./src/browser/cdpBrowser.js";
import { sendEmailTool } from "./gmail-tool.js";
import errorLogger from "./src/healing/errorLogger.js";
import { APP_PATHS, CURRENT_SCHEMA_VERSION, REMOTE_CONFIG_URL, getUserDataDir as getConfigUserDataDir } from "./src/config/appConfig.js";
import { createRemoteConfigManager } from "./src/config/remoteConfig.js";
import { createSecretsStore } from "./src/config/secretsStore.js";
import { runAppMigrations } from "./src/config/migrations.js";
import { readAllowedUsersFromFile, isEmailWhitelistedWithFile } from "./src/config/whitelist.js";
import electronUpdaterPkg from "electron-updater";
import { createAppUpdater } from "./src/updater/appUpdater.js";
import {
  beginStartupHealthCheck,
  createPreUpdateBackup,
  markHealthyStart,
  markPendingUpdate,
  restoreAppDataFromBackup,
  writeUpdateFailureReport,
} from "./src/updater/updateSafety.js";
import {
  GEMINI_MODELS,
  atomicWriteJson,
  atomicWriteText,
  cleanPowershellStderr,
  decodeHtmlEntities,
  isSafeExternalUrl,
  normalizePowerShellCommand,
  readJsonSafe,
  runPowerShellDetailed,
} from "./shared-utils.js";

let memoryDb = null;
let appUpdater = null;
let remoteConfigManager = null;
let delshivMind = null;
let mindTracker = null;
let mindWarmupTimer = null;

function initRemoteConfig() {
  if (remoteConfigManager) return remoteConfigManager;
  const curVer = typeof app?.getVersion === "function" ? app.getVersion() : "1.0.0";
  remoteConfigManager = createRemoteConfigManager({
    url: REMOTE_CONFIG_URL,
    cacheFile: APP_PATHS.remoteConfig,
    currentVersion: curVer,
    onUpdate: (st) => sendToRenderer("delshiv:remote-config-updated", st),
    onError: (a, e) => logBackendError(a, e, { source: "remoteConfig" }),
  });
  return remoteConfigManager;
}

function readAutoUpdateEnabled() {
  // Auto-update is permanently ON (no user toggle)
  return true;
}

function ensureAutoStartEnabled() {
  try {
    if (!app || typeof app.setLoginItemSettings !== "function") {
      return { ok: false, error: "app.setLoginItemSettings is not supported in this environment." };
    }
    if (!app.isPackaged) {
      return {
        ok: true,
        openAtLogin: false,
        skipped: true,
        reason: "Auto-start applies only to the installed app (dev mode would register bare electron.exe).",
      };
    }
    app.setLoginItemSettings({ openAtLogin: true, name: "Delshiv AI" });
    return { ok: true, openAtLogin: true };
  } catch (err) {
    logBackendError("ensureAutoStartEnabled", err);
    return { ok: false, error: err?.message || String(err) };
  }
}

function initAppUpdater() {
  if (appUpdater || !app) return appUpdater;
  try {
    const autoUpdater = electronUpdaterPkg.autoUpdater;
    const devTest = process.env.DELSHIV_UPDATE_DEV === "1";
    if (devTest) autoUpdater.forceDevUpdateConfig = true;
    appUpdater = createAppUpdater({
      autoUpdater,
      app,
      isEnabled: readAutoUpdateEnabled,
      notify: (payload) => sendToRenderer("delshiv:update-status", payload),
      reportError: (action, err) => logBackendError(action, err, { source: "updater" }),
      onBeforeInstall: ({ fromVersion, toVersion }) => {
        try {
          const b = createPreUpdateBackup({ paths: APP_PATHS, fromVersion, toVersion, keep: 2 });
          markPendingUpdate({
            guardFile: APP_PATHS.updateGuard,
            fromVersion,
            toVersion,
            backupDir: b.backupDir,
          });
          return b;
        } catch (err) {
          writeUpdateFailureReport({
            paths: APP_PATHS,
            title: "Pre-Update AppData Backup Failed",
            error: err,
            details: { fromVersion, toVersion },
            reportError: (a, e) => logBackendError(a, e, { source: "updater" }),
          });
          return { ok: false };
        }
      },
      logFile: APP_PATHS.updaterLog,
      allowDev: devTest,
    });
    appUpdater.start();
  } catch (err) {
    logBackendError("updater [init]", err, { source: "updater" });
  }
  return appUpdater;
}
let activeSessionId = "";

let pcKnowledge = null;

let clipboardHistory = null;
let focusManager = null;
let pinGuard = null;
let pluginLoader = null;

let ruleEngine = null;

let quickBarWin = null;

let macroStore = null;

let activityLog = null;

let behavior = null;
let offlineQueue = null;
let backgroundPool = null;
let uploadAnalyzer = null;

export function getUploadAnalyzer() {
  if (uploadAnalyzer) return uploadAnalyzer;
  uploadAnalyzer = createUploadAnalyzer({
    uploadsDir: APP_PATHS.uploadsDir,
    onError: (where, err) => logBackendError(`uploadAnalyzer [${where}]`, err, { source: "uploadAnalyzer" }),
  });
  void uploadAnalyzer.cleanupStaleFiles();
  return uploadAnalyzer;
}

export function getBackgroundPool() {
  if (backgroundPool) return backgroundPool;
  backgroundPool = createBackgroundPool({
    onError: (where, err) => logBackendError(`backgroundPool [${where}]`, err, { source: "worker_threads" }),
  });
  backgroundPool.on("task-update", ({ event, task }) => {
    if (event === "completed") {
      clearFileSearchCache();
    }
    if (event === "failed" && task?.error) {
      logBackendError(`bgTask (${task.label || task.type})`, new Error(task.error), { source: "backgroundPool" });
    }
    sendToRenderer("delshiv:bg-task-update", {
      event,
      task,
      stats: backgroundPool?.getStats(),
    });
  });
  return backgroundPool;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// File tools need helpers that exist only after this point, so they are wired here.
configureFileTools({
  resolvePath: (p, cwd) => resolveFilePath(p, cwd),
  primaryDirs: () => getAllSpecialUserDirs(),
  workspaceDir: __dirname,
  logError: (action, err, meta) => logBackendError(action, err, meta),
  nameSearch: (o) => osSearchFiles({ ...o, primaryDirs: getAllSpecialUserDirs(), workspaceDir: __dirname }),
});
if (!__dirname.includes(".asar")) {
  try { process.chdir(__dirname); } catch { /* ignore */ }
}

const { app, BrowserWindow, Menu, session, shell, ipcMain, clipboard, desktopCapturer, screen, globalShortcut, Notification, safeStorage, dialog } =
  typeof electronPkg === "object" && electronPkg !== null ? electronPkg : {};

const gotSingleInstanceLock = app ? app.requestSingleInstanceLock() : true;
if (app && !gotSingleInstanceLock) {
  app.quit();
}

const API_KEY_RE = /^(AIza[0-9A-Za-z_-]{25,60}|AQ\.[0-9A-Za-z_.-]{20,120})$/;

let win = null;
const errorLogs = [];
const MAX_ERROR_LOGS = 200;

function sendToRenderer(channel, payload) {
  try {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  } catch { /* window closing */ }
}

export function logBackendError(action, err, extra = {}) {
  const now = new Date();
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && err.message
        ? String(err.message)
        : String(err || "Unknown error");

  const rawStack =
    err instanceof Error && err.stack
      ? err.stack
      : typeof err === "object" && err !== null && err.stack
        ? String(err.stack)
        : typeof extra.stack === "string" && extra.stack
          ? extra.stack
          : new Error(message).stack || message;

  const entry = {
    id: `err_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now.toISOString(),
    time: now.toLocaleTimeString("en-US", { hour12: false }),
    action: String(action || "Backend Operation"),
    source: String(extra.source || "main.js"),
    message,
    stack: rawStack,
  };

  errorLogs.unshift(entry);
  if (errorLogs.length > MAX_ERROR_LOGS) {
    errorLogs.length = MAX_ERROR_LOGS;
  }

  try {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send("delshiv:error-log", entry);
    }
  } catch (err) {
    console.warn("[error-log] could not forward entry to renderer:", err?.message || err);
  }

  if (!extra?._fromErrorLogger) {
    try {
      errorLogger.logError({
        module: String(action || extra?.source || "main.js"),
        error: err,
        userCommand: extra?.userCommand || errorLogger.getLastUserCommand(),
        source: extra?.source || "main.js",
      });
    } catch { /* non-fatal */ }
  }

  return entry;
}

errorLogger.installGlobalHandlers({
  onGlobalError: (action, err) => {
    logBackendError(action, err, { source: "process", _fromErrorLogger: true });
  },
});

let secretsStore = null;
function getSecretsStore() {
  if (!secretsStore) {
    secretsStore = createSecretsStore({
      filePath: APP_PATHS.secrets,
      safeStorage,
      onError: (a, e) => logBackendError(a, e, { source: "secretsStore" }),
    });
  }
  return secretsStore;
}

export function getUserDataDir() {
  return getConfigUserDataDir();
}

export function getUserEnvFile() {
  return APP_PATHS.legacyEnv;
}

export function readStoredApiKey() {
  const fromSecrets = getSecretsStore().getSecret("GEMINI_API_KEY");
  if (API_KEY_RE.test(fromSecrets)) return fromSecrets;
  const envKey = String(process.env.GEMINI_API_KEY || "").trim();
  return API_KEY_RE.test(envKey) ? envKey : "";
}

export function readStoredTavilyKey() {
  const fromSecrets = getSecretsStore().getSecret("TAVILY_API_KEY");
  if (fromSecrets) return fromSecrets;
  return String(process.env.TAVILY_API_KEY || "").trim();
}

export function saveStoredTavilyKey(key) {
  const clean = String(key || "").trim();
  if (!clean || clean.length < 10 || /[\r\n\0]/.test(clean)) return false;
  return getSecretsStore().setSecret("TAVILY_API_KEY", clean);
}

export function readStoredCloudCodeKey() {
  const store = getSecretsStore();
  const fromCloud = store.getSecret("CLOUD_CODE_API_KEY");
  if (fromCloud) return fromCloud;
  const fromAnthropic = store.getSecret("ANTHROPIC_API_KEY");
  if (fromAnthropic) return fromAnthropic;
  return String(process.env.CLOUD_CODE_API_KEY || process.env.ANTHROPIC_API_KEY || "").trim();
}

export function saveStoredCloudCodeKey(key) {
  const clean = String(key || "").trim();
  if (!clean || clean.length < 10 || /[\r\n\0]/.test(clean)) return false;
  const store = getSecretsStore();
  store.setSecret("CLOUD_CODE_API_KEY", clean);
  store.setSecret("ANTHROPIC_API_KEY", clean);
  process.env.CLOUD_CODE_API_KEY = clean;
  process.env.ANTHROPIC_API_KEY = clean;
  return true;
}

export function readStoredOpenRouterKey() {
  const store = getSecretsStore();
  const fromStore = store.getSecret("OPENROUTER_API_KEY");
  if (fromStore) return fromStore;
  const fromCloud = readStoredCloudCodeKey();
  if (fromCloud.startsWith("sk-or-")) return fromCloud;
  return String(process.env.OPENROUTER_API_KEY || "").trim();
}

export function saveStoredOpenRouterKey(key) {
  const clean = String(key || "").trim();
  if (!clean || clean.length < 10 || /[\r\n\0]/.test(clean)) return false;
  const ok = getSecretsStore().setSecret("OPENROUTER_API_KEY", clean);
  if (ok) process.env.OPENROUTER_API_KEY = clean;
  return ok;
}

const VALID_CODING_PROVIDERS = new Set(["auto", "openrouter", "anthropic", "ollama"]);

export function readCodingAgentConfig() {
  const raw = readJsonSafe(APP_PATHS.settings, null);
  const ca = raw && typeof raw === "object" && raw.codingAgent && typeof raw.codingAgent === "object"
    ? raw.codingAgent
    : {};
  const provider = VALID_CODING_PROVIDERS.has(String(ca.provider || "").toLowerCase())
    ? String(ca.provider).toLowerCase()
    : "auto";
  const ollamaModel = String(ca.ollamaModel || "").trim().slice(0, 120);
  return { provider, ollamaModel };
}

export function saveCodingAgentConfig(cfg = {}) {
  const existing = readJsonSafe(APP_PATHS.settings, null) || {};
  const rawProv = String(cfg.provider || "auto").toLowerCase().trim();
  const provider = VALID_CODING_PROVIDERS.has(rawProv) ? rawProv : "auto";
  const ollamaModel = String(cfg.ollamaModel || "").trim().slice(0, 120);
  const next = {
    ...existing,
    _schemaVersion: CURRENT_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    codingAgent: { provider, ollamaModel },
  };
  atomicWriteJson(APP_PATHS.settings, next);
  return { provider, ollamaModel };
}

export function saveStoredApiKey(key) {
  const clean = String(key || "").trim();
  if (/[\r\n\0]/.test(clean) || !API_KEY_RE.test(clean)) {
    logBackendError("saveStoredApiKey", new Error("Rejected invalid GEMINI_API_KEY format."));
    return false;
  }
  return getSecretsStore().setSecret("GEMINI_API_KEY", clean);
}

function isAllowedAppNavigation(targetUrl) {
  try {
    const u = new URL(targetUrl);
    if (u.protocol !== "file:") return false;
    const resolved = path.resolve(fileURLToPath(u));
    const publicDir = path.resolve(path.join(__dirname, "public"));
    const rel = path.relative(publicDir, resolved);
    return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

export function registerFirstAvailableShortcut(label, candidates = [], callback, shortcutApi = globalShortcut) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (!shortcutApi || typeof shortcutApi.register !== "function") {
    return { ok: false, accelerator: null, tried: [...list], label };
  }
  const tried = [];
  for (const rawAcc of list) {
    const acc = String(rawAcc || "").trim();
    if (!acc) continue;
    tried.push(acc);
    try {
      if (typeof shortcutApi.isRegistered === "function" && shortcutApi.isRegistered(acc)) {
        continue;
      }
      if (shortcutApi.register(acc, callback)) {
        return { ok: true, accelerator: acc, tried, label };
      }
    } catch { /* try next fallback accelerator */ }
  }
  return { ok: false, accelerator: null, tried, label };
}

// Index into desktopCapturer screen sources chosen in the Live Screen panel.
let liveScreenSelection = 0;

function createWindow() {
  if (session?.defaultSession) {
    const ALLOWED_PERMS = new Set(["media", "display-capture", "notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen"]);
    const isLocalOrigin = (wc, requestingOrigin) => {
      const url = requestingOrigin || wc?.getURL?.() || "";
      return url === "" || url.startsWith("file://");
    };
    // Live screen sharing: the app's own window may request the display stream. The stream is
    // granted only for the screen chosen in the Live Screen panel and only to local (file://) pages.
    session.defaultSession.setDisplayMediaRequestHandler(
      async (request, callback) => {
        try {
          const frameUrl = String(request?.frame?.url || "");
          if (!frameUrl.startsWith("file://")) return callback({});
          const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
          if (!sources.length) return callback({});
          const idx = Math.min(sources.length - 1, Math.max(0, liveScreenSelection));
          callback({ video: sources[idx] });
        } catch (err) {
          logBackendError("liveScreen.displayMedia", err, { source: "main.js:liveScreen" });
          callback({});
        }
      },
      { useSystemPicker: false }
    );
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) =>
      ALLOWED_PERMS.has(permission) && isLocalOrigin(wc, requestingOrigin)
    );
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
      cb(ALLOWED_PERMS.has(permission) && isLocalOrigin(wc, details?.requestingUrl));
    });
    session.defaultSession.webRequest.onHeadersReceived(
      { urls: ["https://ipwho.is/*", "https://*.open-meteo.com/*"] },
      (details, callback) => {
        const headers = { ...(details.responseHeaders || {}) };
        delete headers["access-control-allow-origin"];
        delete headers["Access-Control-Allow-Origin"];
        headers["Access-Control-Allow-Origin"] = ["*"];
        callback({ responseHeaders: headers });
      }
    );
  }

  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    title: "Delshiv AI — Real-Time Voice & Fast Flash Neural Core",
    icon: path.join(__dirname, "assets", "icon.ico"),
    backgroundColor: "#04080e",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true,
    },
  });
  Menu.setApplicationMenu(null);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch((err) => logBackendError(`shell.openExternal (${url})`, err));
    } else {
      logBackendError("setWindowOpenHandler", new Error(`Blocked unsafe external URL scheme: ${String(url || "").slice(0, 120)}`));
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (evt, url) => {
    if (isAllowedAppNavigation(url)) return;
    evt.preventDefault();
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch((err) => logBackendError(`will-navigate openExternal (${url})`, err));
    } else {
      logBackendError("webContents.will-navigate", new Error(`Blocked navigation to unsafe URL: ${String(url || "").slice(0, 120)}`));
    }
  });

  win.webContents.on("did-fail-load", (_evt, errorCode, errorDescription, validatedURL) => {
    logBackendError(
      "webContents.did-fail-load",
      new Error(`Load failed (${errorCode}): ${errorDescription} [${String(validatedURL || "unknown URL").split("?")[0]}]`)
    );
  });

  win.webContents.on("preload-error", (_evt, preloadPath, err) => {
    logBackendError(`webContents.preload-error (${preloadPath || "preload.cjs"})`, err);
  });

  win.webContents.on("render-process-gone", (_evt, details) => {
    logBackendError(
      "webContents.render-process-gone",
      new Error(`Renderer process gone: reason=${details?.reason || "unknown"}, exitCode=${details?.exitCode ?? "?"}`)
    );
  });

  win.loadFile(path.join(__dirname, "public", "index.html"))
    .catch((err) => logBackendError("win.loadFile", err));

  win.webContents.once("did-finish-load", () => {
    const curVer = typeof app?.getVersion === "function" ? app.getVersion() : "1.0.0";
    const healthyTimer = setTimeout(() => {
      try {
        if (win && !win.isDestroyed()) {
          markHealthyStart({ guardFile: APP_PATHS.updateGuard, currentVersion: curVer });
        }
      } catch { /* non-fatal */ }
    }, 15000);
    healthyTimer.unref?.();
  });

  win.once("ready-to-show", () => {
    if (win) {
      win.show();
      win.focus();
    }
    try {
      if (globalShortcut && typeof globalShortcut.register === "function") {
        const voiceReg = registerFirstAvailableShortcut(
          "Voice Listening",
          ["CommandOrControl+Shift+Space", "CommandOrControl+Shift+D", "Alt+Shift+V"],
          () => {
            if (win && !win.isDestroyed()) {
              if (win.isMinimized()) win.restore();
              win.show();
              win.focus();
              sendToRenderer("delshiv:trigger-voice-listening");
            }
          }
        );
        if (!voiceReg.ok) {
          logBackendError(
            "globalShortcut.register",
            new Error(`Voice Listening shortcut conflict: all candidates are already in use (${voiceReg.tried.join(", ")}).`)
          );
        }

        const barReg = registerFirstAvailableShortcut(
          "Quick Bar",
          ["CommandOrControl+Alt+Space", "CommandOrControl+Shift+K", "Alt+Shift+Space", "CommandOrControl+Alt+K"],
          () => {
            toggleQuickBar();
          }
        );
        if (!barReg.ok) {
          logBackendError(
            "globalShortcut.register",
            new Error(`Quick Bar shortcut conflict: all candidates are already in use (${barReg.tried.join(", ")}).`)
          );
        }
      }
    } catch (err) {
      logBackendError("globalShortcut.register", err);
    }
  });

  win.on("closed", () => {
    win = null;
    app.quit();
  });
}

let cachedCountry = { at: 0, code: "IN", name: "India" };
const newsCache = new Map();
const NEWS_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_NEWS_CACHE_ENTRIES = 50;

function decodeRss(s) {
  return decodeHtmlEntities(s).trim();
}

function parseRssItems(xml) {
  const src = String(xml || "");
  const items = [...src.matchAll(/<item(?:\s+[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => {
    const b = m[1];
    const title = decodeRss((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decodeRss((b.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
    const source = decodeRss((b.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1]);
    const pubDate = ((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || "").trim();
    const cleanTitle = source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)) : title;
    return { title: cleanTitle, link, source: source || "Live News", pubDate };
  }).filter((x) => x.title);
  if (items.length) return items;

  // Atom <entry> fallback
  return [...src.matchAll(/<entry(?:\s+[^>]*)?>([\s\S]*?)<\/entry>/gi)].map((m) => {
    const b = m[1];
    const title = decodeRss((b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decodeRss((b.match(/<link[^>]*href=["']([^"']+)["']/i) || [])[1]);
    const pubDate = ((b.match(/<(?:updated|published)>([\s\S]*?)<\/(?:updated|published)>/i) || [])[1] || "").trim();
    return { title, link, source: "Live News", pubDate };
  }).filter((x) => x.title);
}

async function fetchNewsWithFallback(query = "") {
  const country = await getAppCountry();
  const cc = country.code || "IN";
  const q = String(query || "").trim();
  const cacheKey = `${cc}:${q.toLowerCase()}`;
  const cached = newsCache.get(cacheKey);
  if (cached && Date.now() - cached.at < NEWS_CACHE_TTL_MS && cached.items.length) {
    return { country, cc, items: cached.items, cached: true };
  }

  const urls = q
    ? [
        `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-${cc}&gl=${cc}&ceid=${cc}:en`,
        `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss`,
      ]
    : [
        `https://news.google.com/rss/headlines/section/topic/NATION?hl=en-${cc}&gl=${cc}&ceid=${cc}:en`,
        "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        `https://www.bing.com/news/search?q=${encodeURIComponent(cc === "IN" ? "India top news" : "top news")}&format=rss`,
      ];

  const errors = [];
  let items = [];
  for (const url of urls) {
    try {
      const list = await fetchRss(url);
      if (list.length) {
        items = list;
        break;
      }
    } catch (err) {
      errors.push(`${new URL(url).hostname}: ${err.message}`);
    }
  }

  if (!items.length && cached && cached.items.length) {
    return { country, cc, items: cached.items, stale: true };
  }
  if (!items.length) {
    throw new Error(`All RSS feeds failed: ${errors.join(" | ")}`);
  }

  const seen = new Set();
  items = items.filter((it) => {
    const k = it.title.toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  items.sort((a, b) => (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0));
  if (newsCache.size >= MAX_NEWS_CACHE_ENTRIES) {
    const firstKey = newsCache.keys().next().value;
    if (firstKey !== undefined) newsCache.delete(firstKey);
  }
  newsCache.set(cacheKey, { at: Date.now(), items });
  return { country, cc, items };
}

async function fetchRss(url) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} while fetching ${url}`);
  return parseRssItems(await res.text());
}

async function getAppCountry() {
  if (cachedCountry.at && Date.now() - cachedCountry.at < 60 * 60 * 1000) return cachedCountry;
  try {
    const r = await fetch("https://ipwho.is/", { signal: AbortSignal.timeout(4500) });
    if (!r.ok) throw new Error(`ipwho.is HTTP ${r.status}`);
    const j = await r.json();
    if (j && j.success && j.country_code) {
      cachedCountry = {
        at: Date.now(),
        code: String(j.country_code).toUpperCase(),
        name: String(j.country || j.country_code),
      };
    } else if (j && j.success === false) {
      throw new Error(j.message || "ipwho.is lookup returned success=false");
    }
  } catch (err) {
    logBackendError("getAppCountry (ipwho.is)", err);
  }
  return cachedCountry;
}

// ─────────────────────────────────────────────────────────────
//  1. POWERSHELL / TERMINAL COMMAND EXECUTION (runCommand)
// ─────────────────────────────────────────────────────────────
/**
 * Pushes one live output chunk of a running command to the chat window.
 * Sending is best-effort: a closed window must never break the command itself.
 */
function sendToolStream({ command, chunk }) {
  try {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send("delshiv:tool-stream", {
        command: String(command || "").slice(0, 120),
        chunk: String(chunk || "").slice(0, 4000),
        at: Date.now(),
      });
    }
  } catch (err) {
    console.warn("[tool-stream] could not forward chunk:", err?.message || err);
  }
}

const activeChildProcesses = new Set();

function killChildProcessTree(child) {
  if (!child) return;
  try { child.kill("SIGKILL"); } catch { /* ignore */ }
  try {
    if (child.pid && process.platform === "win32") {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
        detached: true,
      });
      killer?.on?.("error", () => {});
      killer?.unref?.();
    }
  } catch { /* ignore */ }
  try {
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.unref?.();
  } catch { /* ignore */ }
}

/**
 * Runs a process like execFile, but forwards stdout chunks as they arrive.
 * Calls cb(err, stdout, stderr) exactly once, with err.code set to the exit code on failure.
 */
function spawnStreamed(file, args, { cwd, timeoutMs = 15000, onChunk = null } = {}, cb) {
  const MAX_BUFFER = 4 * 1024 * 1024;
  let stdout = "";
  let stderr = "";
  let finished = false;
  let timer = null;
  let child;
  const finish = (err) => {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    if (child) activeChildProcesses.delete(child);
    cb(err || null, stdout, stderr);
  };

  try {
    child = spawn(file, args, { cwd, windowsHide: true });
    activeChildProcesses.add(child);
  } catch (err) {
    finish(err);
    return;
  }
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    if (stdout.length < MAX_BUFFER) stdout += d;
    if (typeof onChunk === "function") onChunk(d);
  });
  child.stderr.on("data", (d) => {
    if (stderr.length < MAX_BUFFER) stderr += d;
  });
  child.on("error", (err) => finish(err));
  child.on("close", (code) => {
    if (code === 0) return finish(null);
    const err = new Error(`Process exited with code ${code ?? "unknown"}`);
    err.code = typeof code === "number" ? code : 1;
    finish(err);
  });
  timer = setTimeout(() => {
    try { child.kill(); } catch { /* already gone */ }
    const err = new Error(`Command timed out after ${timeoutMs}ms`);
    err.code = "ETIMEDOUT";
    finish(err);
  }, timeoutMs);
}

export async function runCommandTool(opts = {}) {
  const o = typeof opts === "string" ? { command: opts } : (opts && typeof opts === "object" ? opts : {});
  const command = String(o.command || o.cmd || o.target || "").trim();
  const cwd = o.cwd ? path.resolve(String(o.cwd)) : __dirname;
  const timeoutMs = Math.min(60000, Math.max(1000, Number(o.timeoutMs) || 15000));
  const shellName = process.platform === "win32" ? "powershell.exe" : "/bin/sh";
  const actionName = `runCommand (${command.slice(0, 60) || "empty"})`;

  if (!command) {
    const err = new Error("runCommand requires a non-empty command string.");
    const logEntry = logBackendError(actionName, err, { source: "main.js:runCommand" });
    return { ok: false, action: actionName, command: "", stdout: "", stderr: "", exitCode: 1, error: err.message, logEntry };
  }

  const t0 = Date.now();
  return new Promise((resolve) => {
    const onDone = (err, stdout, stderr) => {
      const rawStderr = String(stderr || "");
      const outStr = String(stdout || "").trim();
      const errStr = cleanPowershellStderr(rawStderr);
      const durationMs = Date.now() - t0;
      const nonTerminatingErr = !err && rawStderr.includes('<S S="Error">') && !outStr;

      if (err || nonTerminatingErr) {
        const exitCode = typeof err?.code === "number" ? err.code : 1;
        const detailMsg = errStr
          ? `Command failed (exit code ${exitCode}): ${errStr}`
          : `Command failed (exit code ${exitCode}): ${err?.message || "PowerShell error"}`;
        const wrappedErr = new Error(detailMsg);
        const cleanErrStack = String(err?.stack || "")
          .replace(/#< CLIXML[\s\S]*?<\/Objs>/g, "")
          .replace(/-EncodedCommand\s+[A-Za-z0-9+/=]+/g, "-EncodedCommand <base64>")
          .trim();
        wrappedErr.stack = [
          `Command: ${command}`,
          `Working Directory: ${cwd}`,
          `Exit Code: ${exitCode} (${durationMs}ms)`,
          errStr ? `STDERR:\n${errStr}` : "",
          outStr ? `STDOUT:\n${outStr}` : "",
          cleanErrStack,
        ]
          .filter(Boolean)
          .join("\n");

        const logEntry = o.quiet ? null : logBackendError(actionName, wrappedErr, { source: "main.js:runCommand" });
        resolve({
          ok: false,
          action: actionName,
          command,
          cwd,
          stdout: outStr,
          stderr: errStr,
          exitCode,
          durationMs,
          error: detailMsg,
          logEntry,
        });
        return;
      }

      resolve({
        ok: true,
        action: actionName,
        command,
        cwd,
        stdout: outStr,
        stderr: errStr,
        exitCode: 0,
        durationMs,
      });
    };

    if (process.platform === "win32") {
      const normalizedCommand = normalizePowerShellCommand(command);
      // Encode as UTF-16LE Base64 so Unicode paths (e.g. C:\Users\...\문서\Desktop) are never mangled to ??
      const psScript = [
        "$ProgressPreference = 'SilentlyContinue';",
        "[Console]::InputEncoding = [System.Text.Encoding]::UTF8;",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;",
        "$OutputEncoding = [System.Text.Encoding]::UTF8;",
        normalizedCommand,
      ].join("\n");
      const encoded = Buffer.from(psScript, "utf16le").toString("base64");
      const psExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe");
      spawnStreamed(
        fs.existsSync(psExe) ? psExe : "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-InputFormat", "Text", "-OutputFormat", "Text", "-EncodedCommand", encoded],
        {
          cwd,
          timeoutMs,
          onChunk: (chunk) => sendToolStream({ command, chunk }),
        },
        onDone
      );
      return;
    }

    exec(
      command,
      {
        cwd,
        shell: shellName,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      onDone
    );
  });
}

// ─────────────────────────────────────────────────────────────
//  2. FILE & FOLDER MANAGEMENT TOOLS (readFile, writeFile, editFile, globFiles, createFolder)
// ─────────────────────────────────────────────────────────────
export function getDesktopDir() {
  try {
    if (app && typeof app.getPath === "function") {
      const p = app.getPath("desktop");
      if (p && fs.existsSync(p)) return p;
    }
  } catch { /* ignore */ }
  const parentDir = path.dirname(__dirname);
  if (path.basename(parentDir).toLowerCase() === "desktop" && fs.existsSync(parentDir)) {
    return parentDir;
  }
  const stdDesktop = path.join(os.homedir(), "Desktop");
  if (fs.existsSync(stdDesktop)) return stdDesktop;
  return parentDir;
}

function getSpecialUserDir(kind) {
  const k = kind.toLowerCase();
  if (k === "desktop") return getDesktopDir();
  const map = { downloads: "downloads", download: "downloads", documents: "documents", document: "documents", pictures: "pictures", picture: "pictures", videos: "videos", video: "videos", music: "music" };
  const electronKey = map[k];
  if (!electronKey) return null;
  try {
    if (app && typeof app.getPath === "function") {
      const p = app.getPath(electronKey);
      if (p && fs.existsSync(p)) return p;
    }
  } catch { /* fallback to homedir */ }
  const folder = electronKey[0].toUpperCase() + electronKey.slice(1);
  return path.join(os.homedir(), folder);
}

function getAllSpecialUserDirs() {
  return {
    desktop: getDesktopDir(),
    downloads: getSpecialUserDir("downloads"),
    documents: getSpecialUserDir("documents"),
    pictures: getSpecialUserDir("pictures"),
    videos: getSpecialUserDir("videos"),
    music: getSpecialUserDir("music"),
  };
}

function resolveFilePath(rawPath, baseDir = __dirname) {
  const clean = String(rawPath || "").trim().replace(/^["']|["']$/g, "");
  if (!clean) {
    throw new Error("File path is required and cannot be empty.");
  }
  if (/^~([\\/]|$)/.test(clean)) {
    const sub = clean.replace(/^~[\\/]?/, "");
    return sub ? path.join(os.homedir(), sub) : os.homedir();
  }
  const m = clean.match(/^(desktop|downloads?|documents?|pictures?|videos?|music)(?:[\\/](.*))?$/i);
  if (m) {
    const alias = m[1].toLowerCase();
    const rel = m[2] || "";
    const primaryBase = getSpecialUserDir(alias);
    const primaryTarget = rel ? path.join(primaryBase, rel) : primaryBase;
    if (fs.existsSync(primaryTarget)) return primaryTarget;
    // Check all physical variants (e.g. OneDrive Desktop + standard C:\Users\<user>\Desktop + Public Desktop)
    const variants = collectSpecialFolderRoots(alias, { primaryDirs: getAllSpecialUserDirs(), workspaceDir: __dirname });
    for (const v of variants) {
      const candidate = rel ? path.join(v, rel) : v;
      if (fs.existsSync(candidate)) return candidate;
    }
    return primaryTarget;
  }
  return path.isAbsolute(clean) ? path.normalize(clean) : path.resolve(baseDir, clean);
}

configureSafetyPaths({
  appDir: __dirname,
  userDataDir: getUserDataDir(),
  resolvePath: resolveFilePath,
});

export async function createFolderTool(opts = {}) {
  const o = typeof opts === "string" ? { folderName: opts } : (opts && typeof opts === "object" ? opts : {});
  const rawName = String(o.folderName || o.name || o.path || o.target || "New_Folder")
    .trim()
    .replace(/^["']|["']$/g, "");
  const onDesktop =
    o.onDesktop !== undefined
      ? Boolean(o.onDesktop)
      : /desktop|डेस्कटॉप/i.test(String(o.rawText || rawName || "")) || (!rawName.includes("/") && !rawName.includes("\\"));

  const cleanFolderName =
    rawName
      .replace(/^(?:desktop[\\/]?|डेस्कटॉप\s*पर\s+|desktop\s*par\s+|(?:ek|a|folder)\s+)/gi, "")
      .replace(/[<>:"|?*]/g, "_")
      .trim() || "Delshiv_Folder";

  const baseDir = onDesktop ? getDesktopDir() : (o.cwd ? path.resolve(String(o.cwd)) : __dirname);
  let targetDir = path.isAbsolute(rawName) ? path.normalize(rawName) : path.resolve(baseDir, cleanFolderName);
  const actionName = `createFolder (${targetDir})`;

  try {
    if (!path.isAbsolute(rawName)) {
      const rel = path.relative(path.resolve(baseDir), targetDir);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error(`Refusing path traversal outside base directory: ${rawName}`);
      }
    }
    if (isProtectedPath(targetDir, o.cwd)) {
      return { ok: false, action: actionName, blocked: true, error: `Refusing to create folder in protected location: ${targetDir}` };
    }
    if (fs.existsSync(targetDir) && cleanFolderName === "Delshiv_Folder") {
      targetDir = path.join(baseDir, `Delshiv_Folder_${Date.now().toString().slice(-4)}`);
    }
    await fs.promises.mkdir(targetDir, { recursive: true });
    const stat = await fs.promises.stat(targetDir);
    if (!stat.isDirectory()) {
      throw new Error(`Failed to verify created directory at ${targetDir}`);
    }
    clearFileSearchCache();
    return {
      ok: true,
      action: actionName,
      folderPath: targetDir,
      message: `Folder created successfully at: ${targetDir}`,
    };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:createFolder" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function deletePathTool(opts = {}) {
  const o = typeof opts === "string" ? { targetPath: opts } : (opts && typeof opts === "object" ? opts : {});
  const rawInput = o.targetPath || o.path || o.filePath || o.folderName || o.target || "";
  const cleanInput = String(rawInput || "").trim().replace(/^["']|["']$/g, "");
  const permanent = Boolean(o.permanent);
  const actionName = `deletePath (${cleanInput || "empty"})`;

  if (!cleanInput) {
    const err = new Error("deletePath requires a target file or folder path.");
    const logEntry = logBackendError(actionName, err, { source: "main.js:deletePath" });
    return { ok: false, action: actionName, error: err.message, logEntry };
  }

  try {
    const resolved = resolveFilePath(cleanInput, o.cwd);
    if (isProtectedPath(resolved, o.cwd)) {
      return { ok: false, action: actionName, blocked: true, error: `Blocked protected system or security path: ${resolved}` };
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`Path does not exist: ${resolved}`);
    }

    if (!permanent) {
      if (!shell || typeof shell.trashItem !== "function") {
        throw new Error("Recycle Bin API is unavailable; pass permanent=true explicitly to delete permanently.");
      }
      await shell.trashItem(resolved);
      clearFileSearchCache();
      return {
        ok: true,
        action: actionName,
        deletedPath: resolved,
        method: "trash",
        message: `Moved to Recycle Bin: ${resolved}`,
      };
    }

    await fs.promises.rm(resolved, { recursive: true, force: true });
    clearFileSearchCache();
    return {
      ok: true,
      action: actionName,
      deletedPath: resolved,
      method: "rm",
      message: `Deleted permanently: ${resolved}`,
    };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:deletePath" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

const MAX_READ_FILE_BYTES = 5 * 1024 * 1024;

export async function revealPathTool(opts = {}) {
  const o = typeof opts === "string" ? { path: opts } : (opts && typeof opts === "object" ? opts : {});
  const raw = o.path || o.filePath || o.targetPath || o.target || "";
  const actionName = `revealPath (${String(raw).slice(0, 50)})`;
  try {
    const resolved = resolveFilePath(raw, o.cwd);
    if (isProtectedPath(resolved, o.cwd)) {
      return { ok: false, action: actionName, blocked: true, error: `Blocked protected path: ${resolved}` };
    }
    if (!fs.existsSync(resolved)) throw new Error(`Path does not exist: ${resolved}`);
    if (fs.statSync(resolved).isDirectory()) {
      const errStr = await shell.openPath(resolved);
      if (errStr) throw new Error(errStr);
    } else {
      shell.showItemInFolder(resolved);
    }
    return { ok: true, action: actionName, path: resolved, message: `Opened in File Explorer: ${resolved}` };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:revealPath" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function backgroundTaskTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const op = String(o.operation || o.op || "status").toLowerCase().trim();
  const actionName = `backgroundTask (${op})`;
  const pool = getBackgroundPool();

  try {
    if (op === "status" || op === "list") {
      const tasks = pool.listTasks({ includeFinished: o.includeFinished !== false });
      const stats = pool.getStats();
      return {
        ok: true,
        action: actionName,
        tasks,
        stats,
        message: stats.running || stats.queued
          ? `Background workers: ${stats.running} running, ${stats.queued} queued, ${stats.completed} completed.`
          : `No background tasks currently running (${stats.completed} completed).`,
      };
    }

    if (op === "cancel" || op === "stop") {
      const res = pool.cancelTask(o.taskId || o.id || o.name || o.label || o.target || "");
      return { action: actionName, ...res };
    }

    if (op === "cancel_all" || op === "stop_all" || op === "stopall") {
      const res = pool.cancelAllTasks();
      return { action: actionName, ...res };
    }

    if (op === "write_file" || op === "writefile") {
      return await writeFileTool({ ...o, background: true });
    }

    if (op === "write_batch" || op === "writebatch") {
      const rawFiles = Array.isArray(o.files) ? o.files : [];
      if (!rawFiles.length) throw new Error("write_batch requires a non-empty 'files' array.");
      const prepared = rawFiles.map((item, idx) => {
        const rawP = item?.filePath || item?.path;
        if (!rawP) throw new Error(`Batch item #${idx + 1} is missing filePath.`);
        const resolved = resolveFilePath(rawP, o.cwd);
        if (isProtectedPath(resolved, o.cwd)) {
          throw new Error(`Protected system or security path rejected: ${resolved}`);
        }
        return {
          filePath: resolved,
          content: String(item.content ?? ""),
          append: Boolean(item.append),
        };
      });
      const label = String(o.label || o.name || `Batch write (${prepared.length} files)`);
      const job = pool.enqueue({
        type: "writeBatchFiles",
        label,
        lockPath: prepared.length === 1 ? prepared[0].filePath : "",
        payload: { files: prepared },
      });
      if (!job.ok) throw new Error(job.error);
      return {
        ok: true,
        queued: true,
        background: true,
        taskId: job.taskId,
        action: actionName,
        count: prepared.length,
        message: `Queued "${label}" in background worker thread. Conversation stays live and you will be notified upon completion.`,
      };
    }

    if (op === "generate_report" || op === "report") {
      return await generateReportTool({ ...o, background: true });
    }

    if (op === "copy") {
      return await copyPathTool({ ...o, background: true });
    }

    if (op === "move") {
      return await movePathTool({ ...o, background: true });
    }

    if (op === "search_files" || op === "search") {
      const query = String(o.query || o.pattern || o.target || "*").trim() || "*";
      const job = pool.enqueue({
        type: "searchFiles",
        label: `Background search (${query.slice(0, 35)})`,
        payload: {
          ...o,
          query,
          path: o.path || o.cwd || o.dir || "",
          primaryDirs: getAllSpecialUserDirs(),
          workspaceDir: __dirname,
        },
      });
      if (!job.ok) throw new Error(job.error);
      return {
        ok: true,
        queued: true,
        background: true,
        taskId: job.taskId,
        action: actionName,
        message: `Started background file search for "${query}".`,
      };
    }

    throw new Error(`Unsupported backgroundTask operation "${op}". Valid: status, list, write_file, write_batch, generate_report, copy, move, search_files, cancel, cancel_all.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:backgroundTask" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

// ─────────────────────────────────────────────────────────────
//  3. WEB SEARCH & BROWSER INTEGRATION (webSearch, openUrl)
// ─────────────────────────────────────────────────────────────
const KNOWN_WEB_TARGETS = {
  youtube: "https://www.youtube.com",
  google: "https://www.google.com",
  gmail: "https://mail.google.com",
  github: "https://github.com",
  whatsapp: "https://web.whatsapp.com",
  instagram: "https://www.instagram.com",
  facebook: "https://www.facebook.com",
  twitter: "https://x.com",
  x: "https://x.com",
  linkedin: "https://www.linkedin.com",
  chatgpt: "https://chatgpt.com",
  netflix: "https://www.netflix.com",
  amazon: "https://www.amazon.in",
  flipkart: "https://www.flipkart.com",
};

export async function openUrlTool(opts = {}) {
  const o = typeof opts === "string" ? { url: opts } : (opts && typeof opts === "object" ? opts : {});
  const raw = String(o.url || o.target || "").trim();
  const actionName = `openUrl (${raw || "empty"})`;
  try {
    if (!raw) {
      throw new Error("openUrl requires a non-empty URL or site name.");
    }
    const lower = raw.toLowerCase();
    let finalUrl = KNOWN_WEB_TARGETS[lower] || raw;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(finalUrl)) {
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(finalUrl)) {
        finalUrl = `https://${finalUrl}`;
      } else {
        throw new Error(`Invalid URL format: "${raw}". Expected http(s):// or a valid domain.`);
      }
    }
    if (!isSafeExternalUrl(finalUrl)) {
      throw new Error(`Blocked unsafe URL scheme in openUrl: "${raw}". Only http(s) URLs are allowed.`);
    }
    await shell.openExternal(finalUrl);
    return {
      ok: true,
      action: actionName,
      url: finalUrl,
      message: `Opened ${finalUrl} in browser.`,
    };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:openUrl" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function webSearchTool(opts = {}) {
  const query = String(
    typeof opts === "string" ? opts : opts.query || opts.target || opts.q || ""
  ).trim();
  const openInBrowser = Boolean(opts?.openInBrowser);
  const actionName = `webSearch (${query || "empty"})`;

  try {
    if (!query) {
      throw new Error("webSearch requires a non-empty search query.");
    }

    const country = await getAppCountry();
    const cc = country.code || "IN";
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-${cc}&gl=${cc}&ceid=${cc}:en`;
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;

    const [rssRes, ddgRes] = await Promise.allSettled([
      fetchRss(rssUrl),
      fetch(ddgUrl, { signal: AbortSignal.timeout(6000) }).then((r) => {
        if (!r.ok) throw new Error(`DuckDuckGo HTTP ${r.status}`);
        return r.json();
      }),
    ]);

    const results = [];
    if (ddgRes.status === "fulfilled" && ddgRes.value) {
      const d = ddgRes.value;
      if (d.AbstractText) {
        results.push({
          title: d.Heading || query,
          snippet: d.AbstractText,
          url: d.AbstractURL || "",
          source: d.AbstractSource || "DuckDuckGo Instant Answer",
        });
      }
      if (Array.isArray(d.RelatedTopics)) {
        for (const t of d.RelatedTopics.slice(0, 5)) {
          if (t && t.Text && t.FirstURL) {
            results.push({
              title: t.Text.split(" - ")[0] || t.Text.slice(0, 80),
              snippet: t.Text,
              url: t.FirstURL,
              source: "DuckDuckGo",
            });
          }
        }
      }
    }

    if (rssRes.status === "fulfilled" && Array.isArray(rssRes.value)) {
      for (const item of rssRes.value.slice(0, 8)) {
        results.push({
          title: item.title,
          snippet: `${item.title} (${item.source})`,
          url: item.link,
          source: item.source,
          pubDate: item.pubDate,
        });
      }
    }

    if (openInBrowser) {
      await shell.openExternal(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
    }

    if (!results.length && rssRes.status === "rejected" && ddgRes.status === "rejected") {
      throw new Error(
        `Web search failed: ${rssRes.reason?.message || rssRes.reason} | ${ddgRes.reason?.message || ddgRes.reason}`
      );
    }

    return {
      ok: true,
      action: actionName,
      query,
      count: results.length,
      results,
      openedBrowser: openInBrowser,
    };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:webSearch" });
    return { ok: false, action: actionName, query, results: [], error: err?.message || String(err), logEntry };
  }
}

// ─────────────────────────────────────────────────────────────
//  4. NOTES & TASKS MANAGEMENT TOOLS (manageNotes, manageTasks)
// ─────────────────────────────────────────────────────────────
function getNotesTasksFilePath() {
  return APP_PATHS.notesTasks;
}

function readNotesTasksStore() {
  const file = getNotesTasksFilePath();
  const parsed = readJsonSafe(file, { notes: [], tasks: [] }, (a, e) => logBackendError(a, e, { source: "notes_tasks" }));
  return {
    notes: Array.isArray(parsed?.notes) ? parsed.notes : [],
    tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
  };
}

function writeNotesTasksStore(store) {
  atomicWriteJson(getNotesTasksFilePath(), store);
}

export async function manageNotesTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const operation = String(o.operation || o.op || "list").toLowerCase().trim();
  const actionName = `manageNotes (${operation})`;
  try {
    const store = readNotesTasksStore();

    if (operation === "list" || operation === "get") {
      return { ok: true, action: actionName, notes: store.notes };
    }

    if (operation === "add" || operation === "create") {
      const content = String(o.content || o.text || o.target || "").trim();
      const title = String(o.title || content.slice(0, 48) || "").trim();
      if (!content) {
        throw new Error("Cannot create an empty note. Provide 'content' or 'text'.");
      }
      const note = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        content,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.notes.unshift(note);
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, note, notes: store.notes, message: `Note saved: "${title}"` };
    }

    if (operation === "update" || operation === "edit") {
      const id = String(o.id || "").trim();
      const content = String(o.content || o.text || "").trim();
      if (!id || !content) {
        throw new Error("Note 'id' and 'content' are required for update.");
      }
      const byId = store.notes.find((n) => n.id === id);
      const byTitle = store.notes.filter((n) => n.title.toLowerCase() === id.toLowerCase());
      if (!byId && byTitle.length > 1) {
        throw new Error(`${byTitle.length} notes are titled "${id}". Use the note id to pick one.`);
      }
      const target = byId || byTitle[0];
      if (!target) {
        throw new Error(`Note with id/title "${id}" not found.`);
      }
      target.content = content;
      if (o.title) target.title = String(o.title).trim();
      target.updatedAt = new Date().toISOString();
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, note: target, notes: store.notes, message: `Updated note "${target.title}"` };
    }

    if (operation === "delete" || operation === "remove") {
      const id = String(o.id || o.target || "").trim();
      if (!id) {
        throw new Error("Note 'id' or title is required for delete.");
      }
      const byIdIdx = store.notes.findIndex((n) => n.id === id);
      const titleMatches = store.notes.filter((n) => n.title.toLowerCase() === id.toLowerCase()).length;
      if (byIdIdx === -1 && titleMatches > 1) {
        throw new Error(`${titleMatches} notes are titled "${id}". Use the note id to delete the right one.`);
      }
      const idx = byIdIdx !== -1 ? byIdIdx : store.notes.findIndex((n) => n.title.toLowerCase() === id.toLowerCase());
      if (idx === -1) {
        throw new Error(`Note "${id}" not found.`);
      }
      const [removed] = store.notes.splice(idx, 1);
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, removed, notes: store.notes, message: `Deleted note "${removed.title}"` };
    }

    if (operation === "clear") {
      store.notes = [];
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, notes: [], message: "Cleared all notes." };
    }

    throw new Error(`Unsupported notes operation: "${operation}". Valid operations: list, add, update, delete, clear.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:manageNotes" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

// ─────────────────────────────────────────────────────────────
//  SCHEDULER TOOL (scheduleTask) — persistent reminders / recurring jobs
// ─────────────────────────────────────────────────────────────
let scheduler = null;
let wellbeing = null;
let backupService = null;

function showDesktopNotification(title, body) {
  try {
    if (Notification && Notification.isSupported()) {
      new Notification({ title, body: String(body || "").slice(0, 400) }).show();
    }
  } catch (err) {
    logBackendError("showDesktopNotification", err);
  }
}

async function handleScheduledTaskDue(task, { missedByMs = 0 } = {}) {
  const late = missedByMs > 2 * 60 * 1000 ? " (missed while app was closed)" : "";
  const payload = task.actionPayload || {};
  if (payload.type === "briefing") {
    const text = await generateBriefing();
    showDesktopNotification("☀️ Daily Briefing", text);
    sendToRenderer("delshiv:scheduler-fired", { task, ok: true, summary: text.replace(/\n/g, " • ") });
    return { ok: true, summary: text };
  }
  if (payload.type === "macro") {
    const out = await runMacroByName(payload.macro, { fromScheduler: true });
    const summary = out.failed ? `${out.failed}/${out.results.length} step(s) failed` : `ran ${out.results.length} step(s)`;
    showDesktopNotification(`Macro: ${out.macro.name}${late}`, summary);
    sendToRenderer("delshiv:scheduler-fired", { task, ok: out.failed === 0, summary });
    return { ok: out.failed === 0, error: out.failed ? summary : undefined, summary };
  }
  if (payload.type === "command" && payload.command) {
    const risk = classifyRisk("runCommand", { command: payload.command });
    if (risk.level === "block") {
      const msg = `Blocked scheduled command for safety: ${risk.reason}`;
      showDesktopNotification(`Blocked: ${task.taskName}`, msg);
      sendToRenderer("delshiv:scheduler-fired", { task, ok: false, summary: msg });
      return { ok: false, blocked: true, error: msg };
    }
    const res = await runCommandTool({ command: payload.command, timeoutMs: 60000 });
    activityLog?.record({ tool: "scheduleTask(command)", payload: { command: payload.command }, decision: risk.level === "confirm" ? "scheduled-confirmed" : "auto", ok: Boolean(res?.ok), error: res?.error, ms: res?.durationMs || 0 });
    const summary = res.ok ? (String(res.stdout || "").trim().slice(0, 200) || "Completed.") : `Failed: ${res.error || res.stderr || "unknown error"}`;
    showDesktopNotification(`Scheduled: ${task.taskName}${late}`, summary);
    sendToRenderer("delshiv:scheduler-fired", { task, ok: res.ok, summary });
    return { ok: Boolean(res?.ok), error: res?.ok ? undefined : (res?.error || summary), summary };
  }
  showDesktopNotification(`⏰ ${task.taskName}${late}`, payload.text || task.taskName);
  sendToRenderer("delshiv:scheduler-fired", { task, ok: true, summary: payload.text || task.taskName });
  return { ok: true, summary: payload.text || task.taskName };
}

export async function scheduleTaskTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const operation = String(o.operation || o.op || "list").toLowerCase().trim();
  const actionName = `scheduleTask (${operation})`;
  try {
    if (!scheduler) throw new Error("Scheduler is not running yet.");
    if (operation === "now") {
      return { ok: true, action: actionName, ...scheduler.now() };
    }
    if (operation === "list") {
      const tasks = scheduler.list();
      return { ok: true, action: actionName, tasks, message: tasks.length ? `${tasks.length} scheduled task(s).` : "No scheduled tasks." };
    }
    if (operation === "add" || operation === "create") {
      const task = scheduler.add({
        taskName: o.taskName || o.title || o.name,
        scheduleType: o.scheduleType,
        cronOrDelay: o.cronOrDelay ?? o.cron ?? o.delay ?? o.runAt,
        actionPayload: o.actionPayload,
      });
      return {
        ok: true,
        action: actionName,
        task,
        tasks: scheduler.list(),
        message: `Scheduled "${task.taskName}" (${task.scheduleType}) — next run ${new Date(task.nextRunAt).toLocaleString()}.`,
      };
    }
    if (operation === "cancel" || operation === "delete" || operation === "remove") {
      const removed = scheduler.cancel(o.id || o.taskName || o.target);
      return { ok: true, action: actionName, removed, tasks: scheduler.list(), message: `Cancelled "${removed.taskName}".` };
    }
    throw new Error(`Unsupported schedule operation "${operation}". Valid: add, list, cancel, now.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:scheduleTask" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

// ─────────────────────────────────────────────────────────────
//  REPORT GENERATOR TOOL (generateReport)
// ─────────────────────────────────────────────────────────────
function collectGitCommits(days) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["log", `--since=${days} days ago`, "--pretty=format:%h|%ad|%s", "--date=short", "-n", "100"],
      { cwd: __dirname, timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          const gap = /ENOENT/.test(String(err.code || err.message)) ? "git is not installed" : "project folder is not a git repository";
          return resolve({ git: null, gitGap: gap });
        }
        const commits = String(stdout || "").split(/\r?\n/).filter(Boolean).map((l) => {
          const [hash, date, ...rest] = l.split("|");
          return { hash, date, subject: rest.join("|") };
        });
        resolve({ git: { commits } });
      }
    );
  });
}

export async function generateReportTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const actionName = "generateReport";
  try {
    const audience = String(o.audience || "technical").toLowerCase().trim();
    if (!AUDIENCES.includes(audience)) throw new Error(`audience must be one of: ${AUDIENCES.join(", ")}`);
    const format = String(o.format || "both").toLowerCase().trim();
    if (!["markdown", "html", "both"].includes(format)) throw new Error('format must be "markdown", "html" or "both"');
    const days = Math.min(365, Math.max(1, Math.floor(Number(o.days) || 7)));

    let store = { notes: [], tasks: [] };
    let storeGap = null;
    try {
      store = readNotesTasksStore();
    } catch (err) {
      storeGap = err.message;
      logBackendError(actionName, err, { source: "main.js:generateReport" });
    }
    const gitData = await collectGitCommits(days);
    const data = {
      tasks: store.tasks,
      notes: store.notes,
      schedule: scheduler ? scheduler.list() : [],
      errors: errorLogs,
      behavior: behavior ? behavior.getSummary() : null,
      rawNotes: o.notes,
      ...gitData,
    };
    const { markdown, title, metrics } = buildReportMarkdown(data, { audience, title: o.title, days });

    const dir = APP_PATHS.reportsDir;
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
    let base = path.join(dir, `report_${audience}_${stamp}`);
    let seq = 1;
    while (fs.existsSync(`${base}.md`) || fs.existsSync(`${base}.html`)) {
      base = path.join(dir, `report_${audience}_${stamp}_${seq++}`);
    }

    const job = getBackgroundPool().enqueue({
      type: "generateReportFiles",
      label: `Generate ${audience} report`,
      lockPath: base,
      payload: { basePath: base, markdown, title, format },
    });
    if (!job.ok) throw new Error(job.error || "Failed to enqueue report generation.");

    if (o.background === true || o.async === true) {
      return {
        ok: true,
        queued: true,
        background: true,
        taskId: job.taskId,
        action: actionName,
        title,
        audience,
        metrics,
        message: `Generating ${audience} report "${title}" in background worker thread.`,
      };
    }

    const workerRes = await job.promise;
    if (!workerRes.ok) throw new Error(workerRes.error || "Background report generation failed.");
    const files = Array.isArray(workerRes.files) ? workerRes.files : [];

    if (o.open === true || o.open === "true") {
      const target = files.find((f) => f.endsWith(".html")) || files[0];
      const openErr = await shell.openPath(target);
      if (openErr) logBackendError(`${actionName} [open]`, new Error(openErr), { source: "main.js:generateReport" });
    }
    return {
      ok: true,
      action: actionName,
      taskId: job.taskId,
      title,
      audience,
      files,
      metrics,
      markdown,
      message: `Report saved: ${files.join(", ")}${storeGap ? ` (tasks data unavailable: ${storeGap})` : ""}`,
    };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:generateReport" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

// ─────────────────────────────────────────────────────────────
//  DAILY BRIEFING + WORKFLOW MACROS
// ─────────────────────────────────────────────────────────────
const BRIEFING_TASK_NAME = "Daily Briefing";

async function generateBriefing() {
  let tasks = [];
  try { tasks = readNotesTasksStore().tasks.filter((t) => t.status !== "completed"); } catch (err) { logBackendError("briefing [tasks]", err); }
  const horizon = Date.now() + 24 * 3600 * 1000;
  const upcoming = scheduler ? scheduler.list().filter((s) => s.nextRunAt <= horizon && s.taskName !== BRIEFING_TASK_NAME) : [];
  let headlines = null;
  let headlinesGap = "";
  try {
    const country = await getAppCountry();
    const cc = country.code || "IN";
    headlines = await fetchRss(`https://news.google.com/rss?hl=en-${cc}&gl=${cc}&ceid=${cc}:en`);
  } catch (err) {
    headlinesGap = /fetch failed|ENOTFOUND|network/i.test(err?.message || "") ? "offline" : "feed error";
    logBackendError("briefing [headlines]", err);
  }
  return buildBriefingText({ pendingTasks: tasks, upcoming, headlines, headlinesGap });
}

const dailyCron = (time) => {
  const m = String(time || "").match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) throw new Error('time must be 24-hour "HH:MM", e.g. "08:30".');
  return `${Number(m[2])} ${Number(m[1])} * * *`;
};

export async function dailyBriefingTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const operation = String(o.operation || "now").toLowerCase().trim();
  const actionName = `dailyBriefing (${operation})`;
  try {
    if (operation === "now") {
      const text = await generateBriefing();
      return { ok: true, action: actionName, briefing: text, message: text };
    }
    if (!scheduler) throw new Error("Scheduler is not running yet.");
    const existing = scheduler.list().find((s) => s.taskName === BRIEFING_TASK_NAME);
    if (operation === "enable") {
      const cron = dailyCron(o.time || "08:00");
      if (existing) scheduler.cancel(existing.id);
      const task = scheduler.add({ taskName: BRIEFING_TASK_NAME, scheduleType: "recurring", cronOrDelay: cron, actionPayload: { type: "briefing" } });
      return { ok: true, action: actionName, task, message: `Daily briefing enabled — next at ${new Date(task.nextRunAt).toLocaleString()}.` };
    }
    if (operation === "disable") {
      if (!existing) return { ok: true, action: actionName, message: "Daily briefing was not enabled." };
      scheduler.cancel(existing.id);
      return { ok: true, action: actionName, message: "Daily briefing disabled." };
    }
    if (operation === "status") {
      return { ok: true, action: actionName, enabled: Boolean(existing), message: existing ? `Enabled — next at ${existing.nextRun}.` : "Not enabled." };
    }
    throw new Error(`Unsupported operation "${operation}". Valid: now, enable, disable, status.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:dailyBriefing" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

async function runMacroByName(name) {
  if (!macroStore) throw new Error("Macro store is not initialised.");
  const macro = macroStore.get(name);
  if (!macro) throw new Error(`Macro "${name}" not found.`);
  const results = [];
  for (const step of macro.steps) {
    const [kind, ...rest] = step.split(":");
    const value = rest.join(":");
    const res = kind === "url"
      ? await executeToolRaw({ tool: "openUrl", url: value })
      : await executeToolRaw({ tool: "open_app", target: value });
    results.push({ step, ok: Boolean(res?.ok), error: res?.ok ? undefined : res?.error });
    await new Promise((r) => setTimeout(r, 700));
  }
  return { macro, results, failed: results.filter((r) => !r.ok).length };
}

export async function workflowMacroTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const operation = String(o.operation || "list").toLowerCase().trim();
  const actionName = `workflowMacro (${operation})`;
  try {
    if (!macroStore) throw new Error("Macro store is not initialised.");
    if (operation === "list") {
      const macros = macroStore.list();
      return { ok: true, action: actionName, macros, message: macros.length ? `${macros.length} macro(s): ${macros.map((m) => m.name).join(", ")}` : "No macros saved yet." };
    }
    if (operation === "create") {
      const steps = Array.isArray(o.steps) ? o.steps : String(o.steps || "").split(/\r?\n|;;/).map((s) => s.trim()).filter(Boolean);
      const macro = macroStore.create(o.name, steps);
      return { ok: true, action: actionName, macro, message: `Macro "${macro.name}" saved with ${macro.steps.length} step(s).` };
    }
    if (operation === "run") {
      const out = await runMacroByName(o.name);
      return {
        ok: out.failed === 0,
        action: actionName,
        ...out,
        message: out.failed ? `Macro "${out.macro.name}": ${out.failed}/${out.results.length} step(s) failed.` : `Macro "${out.macro.name}" ran ${out.results.length} step(s).`,
        error: out.failed ? out.results.filter((r) => !r.ok).map((r) => `${r.step}: ${r.error}`).join(" | ") : undefined,
      };
    }
    if (operation === "delete") {
      const removed = macroStore.remove(o.name);
      return { ok: true, action: actionName, message: `Deleted macro "${removed.name}".` };
    }
    if (operation === "schedule") {
      if (!scheduler) throw new Error("Scheduler is not running yet.");
      const macro = macroStore.get(o.name);
      if (!macro) throw new Error(`Macro "${o.name}" not found.`);
      const task = scheduler.add({ taskName: `Macro: ${macro.name}`, scheduleType: "recurring", cronOrDelay: dailyCron(o.time), actionPayload: { type: "macro", macro: macro.name } });
      return { ok: true, action: actionName, task, message: `Macro "${macro.name}" will run daily — next at ${new Date(task.nextRunAt).toLocaleString()}.` };
    }
    throw new Error(`Unsupported operation "${operation}". Valid: list, create, run, delete, schedule.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:workflowMacro" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

let lastQuickBarShownAt = 0;

function showQuickBar() {
  if (!quickBarWin || quickBarWin.isDestroyed()) return;
  lastQuickBarShownAt = Date.now();
  quickBarWin.setAlwaysOnTop(true, "screen-saver");
  quickBarWin.center();
  quickBarWin.show();
  try { app.focus({ steal: true }); } catch { /* ignore */ }
  quickBarWin.focus();
}

function toggleQuickBar() {
  try {
    if (quickBarWin && !quickBarWin.isDestroyed()) {
      if (quickBarWin.isVisible()) { quickBarWin.hide(); return; }
      showQuickBar();
      return;
    }
    quickBarWin = new BrowserWindow({
      width: 640,
      height: 82,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "preload-quickbar.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    quickBarWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    quickBarWin.webContents.on("will-navigate", (evt, url) => {
      if (!isAllowedAppNavigation(url)) evt.preventDefault();
    });
    quickBarWin.loadFile(path.join(__dirname, "public", "quickbar.html")).catch((err) => logBackendError("quickBarWin.loadFile", err));
    quickBarWin.once("ready-to-show", () => showQuickBar());
    quickBarWin.on("blur", () => {
      if (Date.now() - lastQuickBarShownAt < 250) return;
      if (quickBarWin && !quickBarWin.isDestroyed()) quickBarWin.hide();
    });
    quickBarWin.on("closed", () => {
      quickBarWin = null;
    });
  } catch (err) {
    logBackendError("toggleQuickBar", err);
  }
}

export async function organizeFilesTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const operation = String(o.operation || "plan").toLowerCase().trim();
  const actionName = `organizeFiles (${operation})`;
  try {
    const dir = resolveTargetDir(o.path, getAllSpecialUserDirs());
    if (operation === "plan") {
      const plan = planOrganize(dir);
      const cats = Object.entries(plan.summary).map(([k, v]) => `${k}: ${v}`).join(", ");
      return { ok: true, action: actionName, ...plan, message: plan.moves.length ? `Plan for ${dir}: ${plan.moves.length} file(s) (${cats}).` : `Nothing to organize in ${dir}.` };
    }
    if (operation === "duplicates") {
      const groups = await findDuplicates(dir);
      return { ok: true, action: actionName, dir, groups, message: groups.length ? `Found ${groups.length} duplicate group(s) in ${dir}.` : `No duplicate files found in ${dir}.` };
    }
    if (operation === "apply") {
      let dupFiles = [];
      if (o.separateDuplicates) {
        const groups = await findDuplicates(dir);
        dupFiles = groups.flatMap((g) => g.duplicates);
      }
      const res = applyOrganize(dir, { moveDuplicates: dupFiles });
      return { ok: res.errors.length === 0, action: actionName, dir, ...res, message: `Organized ${res.moved} file(s) in ${dir}${res.errors.length ? ` (${res.errors.length} error(s))` : ""}.` };
    }
    if (operation === "undo") {
      const res = undoOrganize(dir);
      return { ok: res.errors.length === 0, action: actionName, dir, ...res, message: `Restored ${res.restored} file(s) in ${dir}.` };
    }
    throw new Error(`Unsupported organizeFiles operation "${operation}". Valid: plan, duplicates, apply, undo.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:organizeFiles" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function memoryTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const operation = String(o.operation || "list").toLowerCase().trim();
  const actionName = `memory (${operation})`;
  try {
    if (!memoryDb) throw new Error("Memory database is not initialised.");
    if (operation === "viewer") {
      sendToRenderer("delshiv:open-memory-viewer");
      return { ok: true, action: actionName, items: memoryDb.listMemories(50), stats: memoryDb.getMemoryStats(), message: "Opened Memory Viewer." };
    }
    if (operation === "remember" || operation === "add" || operation === "save") {
      const res = memoryDb.addMemory({
        text: o.text || o.fact || o.target,
        type: o.type || o.category || "semantic",
        importance: o.importance !== undefined ? o.importance : 0.7,
      });
      if (res.skipped) throw new Error("Cannot save empty or sensitive info (passwords/OTPs/keys/cards).");
      return {
        ok: true,
        action: actionName,
        item: res.item,
        message: res.duplicate ? `Already remembered: "${res.item.text}"` : `Remembered (${res.item.type}): "${res.item.text}"`,
      };
    }
    if (operation === "recall" || operation === "search") {
      const recalled = memoryDb.recall(o.query || o.text || o.target || "", Number(o.limit) || 8);
      return {
        ok: true,
        action: actionName,
        items: recalled.items,
        message: recalled.items.length ? `Recalled ${recalled.items.length} memory item(s).` : "No matching memories found.",
      };
    }
    if (operation === "list") {
      const items = memoryDb.listMemories(Number(o.limit) || 50);
      return {
        ok: true,
        action: actionName,
        items,
        stats: memoryDb.getMemoryStats(),
        message: items.length ? `${items.length} saved memor(ies).` : "No memories saved yet.",
      };
    }
    if (operation === "edit" || operation === "update") {
      const item = memoryDb.updateMemory(o.id, {
        text: o.text || o.fact,
        type: o.type || o.category,
        importance: o.importance,
      });
      return { ok: true, action: actionName, item, message: `Updated memory #${item.id}: "${item.text}"` };
    }
    if (operation === "forget" || operation === "delete") {
      const removed = memoryDb.deleteMemory(o.id || o.query || o.text || o.target);
      return { ok: true, action: actionName, removed, message: `Forgot #${removed.id}: "${removed.text}"` };
    }
    if (operation === "reflect" || operation === "socho") {
      const refRes = await memoryDb.reflect({ apiKey: readStoredApiKey() });
      return {
        ok: refRes.ok !== false,
        action: actionName,
        ...refRes,
        message: refRes.skipped
          ? (refRes.reason || "Kam se kam 3 naye episodic anubhav chahiye.")
          : `Reflection done: +${refRes.addedCount || 0} rule(s), ${refRes.updatedCount || 0} updated, ${refRes.deletedCount || 0} deleted.`,
      };
    }
    if (operation === "forget_old") {
      const fRes = memoryDb.forget(Number(o.maxAgeDays) || 30);
      return { ok: true, action: actionName, ...fRes, message: `Pruned ${fRes.forgottenCount || 0} old unused memory item(s).` };
    }
    throw new Error(`Unsupported memory operation "${operation}". Valid: remember, recall, list, edit, forget, reflect, forget_old, viewer.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:memory" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function systemHealthTool(opts = {}) {
  const op = String(opts.operation || "summary").toLowerCase().trim();
  const actionName = `systemHealth (${op})`;
  try {
    if (op === "summary") {
      const h = await getSystemHealthSummary();
      const bat = h.battery ? ` | Battery ${h.battery.percent}%${h.battery.charging ? " (charging)" : ""}` : "";
      return { ok: true, action: actionName, ...h, message: `CPU ${h.cpuPercent ?? "?"}% | RAM ${h.ram.usedGb}/${h.ram.totalGb} GB (${h.ram.usedPercent}%)${bat}` };
    }
    if (op === "processes") {
      const processes = await listProcesses(opts.limit);
      return { ok: true, action: actionName, processes, message: `Top ${processes.length} process(es) by RAM.` };
    }
    if (op === "kill") {
      const g = guardProcessStop({ pid: opts.pid, name: opts.processName || opts.target, ownPid: process.pid });
      if (!g.ok) return { ok: false, action: actionName, blocked: true, error: g.error };
      const res = await killProcess({ pid: opts.pid, processName: opts.processName || opts.target });
      return { ok: true, action: actionName, ...res, message: `Stopped ${res.killed}.` };
    }
    throw new Error(`Unsupported systemHealth operation "${op}". Valid: summary, processes, kill.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:systemHealth" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function networkToolsTool(opts = {}) {
  const op = String(opts.operation || "ports").toLowerCase().trim();
  const actionName = `networkTools (${op})`;
  try {
    if (op === "ports") {
      const ports = await listListeningPorts(opts.port);
      return { ok: true, action: actionName, ports, message: ports.length ? `${ports.length} listening port(s).` : "No matching listening ports." };
    }
    if (op === "ping") {
      const res = await pingHost(opts.host || opts.target || "8.8.8.8");
      return { ok: true, action: actionName, ...res, message: `${res.host} reachable (avg ${res.avgMs} ms).` };
    }
    if (op === "free_port") {
      const res = await freePort(opts.port || opts.target);
      return { ok: true, action: actionName, ...res, message: `Freed port ${res.port} (stopped PID ${res.killedPids.join(", ")}).` };
    }
    throw new Error(`Unsupported networkTools operation "${op}". Valid: ports, ping, free_port.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:networkTools" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function ruleEngineTool(opts = {}) {
  const op = String(opts.operation || "list").toLowerCase().trim();
  const actionName = `ruleEngine (${op})`;
  try {
    if (!ruleEngine) throw new Error("Rule engine is not initialised.");
    if (op === "list") {
      const rules = ruleEngine.list();
      return { ok: true, action: actionName, rules, message: rules.length ? `${rules.length} rule(s).` : "No automation rules configured." };
    }
    if (op === "add" || op === "create") {
      const rule = ruleEngine.add(opts);
      return { ok: true, action: actionName, rule, rules: ruleEngine.list(), message: `Rule "${rule.name}" added (${rule.trigger}).` };
    }
    if (op === "toggle") {
      const rule = ruleEngine.toggle(opts.id || opts.name || opts.target, opts.enabled);
      return { ok: true, action: actionName, rule, rules: ruleEngine.list(), message: `Rule "${rule.name}" ${rule.enabled ? "enabled" : "disabled"}.` };
    }
    if (op === "delete" || op === "remove") {
      const removed = ruleEngine.remove(opts.id || opts.name || opts.target);
      return { ok: true, action: actionName, removed, rules: ruleEngine.list(), message: `Deleted rule "${removed.name}".` };
    }
    throw new Error(`Unsupported ruleEngine operation "${op}". Valid: list, add, toggle, delete.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:ruleEngine" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

function runCmdExe(command, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile("cmd.exe", ["/d", "/s", "/c", String(command || "")], { cwd: __dirname, timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: (stderr || err.message || "").trim(), stdout: String(stdout || "") });
      resolve({ ok: true, stdout: String(stdout || "").trim(), message: String(stdout || "").trim() || "CMD executed." });
    });
  });
}

function findFileRecursive(dirs, rawName, maxDepth = 3) {
  const base = path.basename(String(rawName || "").trim());
  if (!base) return null;
  const norm = (s) => s.toLowerCase().replace(/[\s_-]+/g, "");
  const targetNorm = norm(base);
  const queue = dirs.filter((d) => d && fs.existsSync(d)).map((d) => ({ dir: d, depth: 0 }));
  const seen = new Set();

  while (queue.length) {
    const { dir, depth } = queue.shift();
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isFile()) {
        if (e.name.toLowerCase() === base.toLowerCase() || norm(e.name) === targetNorm) {
          return path.join(dir, e.name);
        }
      }
    }
    for (const e of entries) {
      if (e.isFile() && norm(e.name).includes(targetNorm)) return path.join(dir, e.name);
      if (e.isDirectory() && depth < maxDepth && !/^(node_modules|\.git|appdata|\$recycle\.bin|windows)$/i.test(e.name)) {
        queue.push({ dir: path.join(dir, e.name), depth: depth + 1 });
      }
    }
  }
  return null;
}

async function searchWindowsIndexForFile(rawName) {
  const base = path.basename(String(rawName || "").trim()).replace(/[^a-z0-9 ._\-\u0900-\u097F]/gi, "");
  if (!base || base.length < 2) return null;
  const ps = `
$c = New-Object -ComObject ADODB.Connection
$c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
$rs = $c.Execute("SELECT TOP 1 System.ItemPathDisplay FROM SYSTEMINDEX WHERE System.FileName LIKE '%${base.replace(/'/g, "''")}%'")
if (-not $rs.EOF) { $rs.Fields.Item(0).Value }
$rs.Close(); $c.Close()`;
  const r = await runCommandTool({ command: ps, quiet: true, timeoutMs: 8000 });
  const found = r.ok ? String(r.stdout || "").trim().split(/\r?\n/)[0] : "";
  return found && fs.existsSync(found) ? found : null;
}

export async function openFileOnPcTool(opts = {}) {
  const raw = String(opts.filePath || opts.path || opts.target || "").trim();
  const actionName = `openFile (${raw.slice(0, 50)})`;
  try {
    if (!raw) throw new Error("Provide a file path or filename to open.");
    let targetPath = null;

    // 1. Direct / special folder resolution
    try {
      const direct = resolveFilePath(raw);
      if (fs.existsSync(direct) && fs.statSync(direct).isFile()) targetPath = direct;
    } catch { /* ignore */ }

    // 2. Recursive search across all Windows user folders (including all Desktop & OneDrive variants) + project dir
    if (!targetPath) {
      const primary = getAllSpecialUserDirs();
      const searchDirs = [
        ...collectSpecialFolderRoots("desktop", { primaryDirs: primary, workspaceDir: __dirname }),
        ...collectSpecialFolderRoots("downloads", { primaryDirs: primary, workspaceDir: __dirname }),
        ...collectSpecialFolderRoots("documents", { primaryDirs: primary, workspaceDir: __dirname }),
        getSpecialUserDir("pictures"),
        getSpecialUserDir("videos"),
        getSpecialUserDir("music"),
        path.join(os.homedir(), "OneDrive"),
        os.homedir(),
        __dirname,
      ];
      targetPath = findFileRecursive(searchDirs, raw, 3);
    }

    // 3. Windows 11 Search Index across the entire PC (C:, D:, etc.)
    if (!targetPath) {
      targetPath = await searchWindowsIndexForFile(raw);
    }

    if (!targetPath) throw new Error(`File "${raw}" could not be found anywhere on this PC.`);
    if (isProtectedPath(targetPath)) {
      return { ok: false, action: actionName, blocked: true, error: `Blocked for safety: "${targetPath}" is inside a protected system or application location.` };
    }
    const resolvedRisk = classifyRisk("openFile", { filePath: targetPath });
    if (resolvedRisk.level === "block") {
      return { ok: false, action: actionName, blocked: true, error: `Blocked for safety: ${resolvedRisk.reason}` };
    }
    if (resolvedRisk.level === "confirm" && opts.__userApproved !== true) {
      const approved = await requestUserApproval({ tool: "openFile", reason: resolvedRisk.reason, detail: resolvedRisk.detail, target: targetPath });
      if (!approved) {
        return { ok: false, action: actionName, denied: true, error: "The user denied opening this file in the approval dialog." };
      }
    }

    // Open with Windows default application
    const openErr = await shell.openPath(targetPath);
    if (openErr) {
      const ps = await runCommandTool({ command: `Start-Process -FilePath '${targetPath.replace(/'/g, "''")}'`, quiet: true });
      if (!ps.ok) throw new Error(openErr);
    }
    return { ok: true, action: actionName, filePath: targetPath, message: `Opened "${path.basename(targetPath)}" (${targetPath}).` };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:openFile" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function smartExecuteTool(opts = {}) {
  const goal = String(opts.goal || opts.target || opts.command || "task").trim();
  const kind = String(opts.kind || "auto").toLowerCase().trim();
  const target = String(opts.target || "").trim();
  const command = String(opts.command || "").trim();
  const actionName = `smartExecute (${goal.slice(0, 50)})`;

  if (pinGuard && pinGuard.needsUnlock() && isSensitiveForPin("smartExecute", opts)) {
    return {
      ok: false,
      pinRequired: true,
      action: actionName,
      error: "PIN lock is active. Unlock with pinLock (operation: 'unlock', pin: '...') first.",
    };
  }

  // Chrome requests always go to Delshiv's own debug-profile browser, never the PC's everyday Chrome.
  // Checked before the strategy list, because the Start Menu search would otherwise find the personal Chrome.
  const chromeAsked = /\bchrome\b/i.test(`${target} ${goal} ${command}`) && !/https?:|\.(com|in|org|net|io|ai)\b/i.test(`${target} ${goal}`);
  if (chromeAsked && /\b(open|kholo|khol|launch|start|chalu|chalao|khol do)\b/i.test(`${goal} ${target}`)) {
    return { ...(await executeToolRaw({ tool: "open_app", target: "chrome" })), action: actionName };
  }

  // Safety check up front for file paths so protected paths are rejected immediately without trying 4 fallback strategies
  const candidatePath = target || (kind === "read_file" || kind === "find_file" ? goal : "");
  if (candidatePath && isProtectedPath(candidatePath)) {
    return {
      ok: false,
      action: actionName,
      blocked: true,
      error: `Refusing to access protected system or security file: ${candidatePath}`,
    };
  }

  // Safety check up front for command strings so destructive commands still respect safety-guard
  const riskCommand = command || (kind === "cmd" || kind === "runcommand" || kind === "powershell" ? target : "");
  if (riskCommand) {
    const risk = classifyRisk("runCommand", { command: riskCommand });
    if (risk.level === "block") return { ok: false, action: actionName, blocked: true, error: `Blocked for safety: ${risk.reason}` };
    if (risk.level === "confirm" && opts.__userApproved !== true) {
      const approved = await requestUserApproval({ tool: "runCommand", reason: risk.reason, detail: risk.detail, target: riskCommand });
      if (!approved) {
        return { ok: false, action: actionName, denied: true, error: "The user denied this command in the approval dialog." };
      }
    }
  }

  const userDirs = [getDesktopDir(), getSpecialUserDir("downloads"), getSpecialUserDir("documents"), __dirname];
  const strategies = buildSmartStrategies({
    kind,
    target,
    command,
    handlers: {
      desktopDir: getDesktopDir(),
      openApp: (name) => executeToolRaw({ tool: "open_app", target: name }),
      execAppWithFile: async (exe, fileArg) => {
        const resolved = resolveFilePath(fileArg);
        if (isProtectedPath(resolved)) return { ok: false, blocked: true, error: `Blocked for safety: ${resolved}` };
        return await new Promise((resolve) => {
          let settled = false;
          try {
            const child = spawn(String(exe), [resolved], { detached: true, stdio: "ignore", windowsHide: false });
            child.once("spawn", () => {
              if (settled) return;
              settled = true;
              try { child.unref(); } catch { /* ignore */ }
              resolve({ ok: true, message: `Launched ${path.basename(String(exe))} with ${path.basename(resolved)}` });
            });
            child.once("error", (err) => {
              if (settled) return;
              settled = true;
              resolve({ ok: false, error: err?.message || `Failed to launch ${exe}` });
            });
          } catch (err) {
            if (!settled) resolve({ ok: false, error: err?.message || `Failed to launch ${exe}` });
          }
        });
      },
      openAppWithFile: async (exe, fileArg) => {
        const resolved = resolveFilePath(fileArg);
        if (isProtectedPath(resolved)) return { ok: false, blocked: true, error: `Blocked for safety: ${resolved}` };
        return await runCommandTool({ command: `Start-Process '${exe.replace(/'/g, "''")}' -ArgumentList '"${resolved.replace(/'/g, "''")}"'`, quiet: true });
      },
      openFileDefault: async (fileArg) => {
        const resolved = resolveFilePath(fileArg);
        if (isProtectedPath(resolved)) return { ok: false, blocked: true, error: `Blocked for safety: ${resolved}` };
        if (!fs.existsSync(resolved)) return { ok: false, error: `File not found: ${resolved}` };
        const err = await shell.openPath(resolved);
        return err ? { ok: false, error: err } : { ok: true, message: `Opened ${resolved}` };
      },
      fuzzyOpenFile: async (fileArg) => await openFileOnPcTool({ target: fileArg }),
      runPs: (ps) => runCommandTool({ command: ps, quiet: true }),
      runCmd: (c) => runCmdExe(c),
      readFile: (p) => readFileTool({ filePath: p }),
      findAndRead: async (p, fuzzy) => {
        const hit = fuzzy ? findFileAcrossUserDirs(p, userDirs) : userDirs.map((d) => path.join(d, path.basename(p))).find((f) => fs.existsSync(f));
        if (!hit) return { ok: false, error: `Not found in user folders: ${p}` };
        if (isProtectedPath(hit)) return { ok: false, blocked: true, error: `Blocked for safety: ${hit}` };
        return await readFileTool({ filePath: hit });
      },
      globFind: async (p) => {
        const base = path.basename(p).replace(/[*?]/g, "");
        const g = await globFilesTool({ pattern: `*${base}*`, cwd: __dirname });
        if (!g.ok || !g.files?.length) return { ok: false, error: `No glob matches for ${base}` };
        const firstPath = typeof g.files[0] === "string" ? g.files[0] : g.files[0]?.path;
        if (!firstPath) return { ok: false, error: `Invalid glob result for ${base}` };
        return await readFileTool({ filePath: firstPath });
      },
      webSearch: (q) => webSearchTool({ query: q }),
      newsSearch: async (q) => {
        const { items } = await fetchNewsWithFallback(q);
        return { ok: items.length > 0, items, message: items.slice(0, 5).map((i) => i.title).join(" | ") };
      },
      ddgSearch: (q) => webSearchTool({ query: q }),
      openUrl: (u) => openUrlTool({ url: u }),
    },
  });

  const out = await runWithStrategies(goal, strategies);
  if (!out.ok && !out.stoppedEarly && !out.blocked) {
    logBackendError(actionName, new Error(out.error), { source: "smartExecute" });
  }
  return { ...out, action: actionName };
}

function readGmailApiKey() {
  const fromSecrets = getSecretsStore().getSecret("GMAIL_API_KEY");
  if (fromSecrets) return fromSecrets;
  return String(process.env.GMAIL_API_KEY || "").trim() || readStoredApiKey();
}

// Gmail is paused for now (Google OAuth verification pending). Set to true to bring it back.
const GMAIL_ENABLED = false;

async function getValidGmailAccessToken(forceRefresh = false) {
  if (!GMAIL_ENABLED) {
    throw new Error("Gmail abhi band hai. Google verification mukammal hone ke baad yeh dobara chalu hoga.");
  }
  const sess = currentAuthSession || loadAuthSession();
  if (!sess || !sess.accessToken) {
    throw new Error("Gmail access requires Google Sign-In. Please sign in with Google once to grant Gmail permission.");
  }
  if (!forceRefresh && sess.expiresAt && Date.now() < sess.expiresAt - 60_000) {
    return sess.accessToken;
  }
  if (!sess.refreshToken) {
    if (forceRefresh) {
      throw new Error("Gmail session expired and no refresh token was saved. Please sign out and sign in once with Google (it will stay logged in permanently after this).");
    }
    return sess.accessToken;
  }
  try {
    const tokenBody = new URLSearchParams({
      client_id: getGoogleOAuthClientId(),
      grant_type: "refresh_token",
      refresh_token: sess.refreshToken,
    });
    const clientSecret = getGoogleOAuthClientSecret();
    if (clientSecret) tokenBody.set("client_secret", clientSecret);
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody,
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (res.ok && data?.access_token) {
      sess.accessToken = data.access_token;
      if (data.refresh_token) sess.refreshToken = data.refresh_token;
      sess.expiresAt = Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000;
      saveAuthSession(sess);
      return sess.accessToken;
    }
    if (forceRefresh) {
      throw new Error(data?.error_description || data?.error || "Refresh token rejected by Google. Please sign in once again.");
    }
  } catch (err) {
    logBackendError("gmail-token-refresh", err);
    if (forceRefresh) throw err;
  }
  return sess.accessToken;
}

export async function readGmailTool(opts = {}) {
  const op = String(opts.operation || (opts.id ? "read" : "list")).toLowerCase().trim();
  const actionName = `readGmail (${op})`;
  const runWithToken = async (accessToken) => {
    const apiKey = readGmailApiKey();
    if (op === "read") {
      let msgId = String(opts.id || opts.messageId || opts.target || "").trim();
      if (!/^[0-9a-f]{10,32}$/i.test(msgId)) {
        const idx = /^\d+$/.test(msgId) ? Math.max(0, Number(msgId) - 1) : 0;
        const q = /unread/i.test(msgId) ? "is:unread" : (/^(|latest|recent|first|last|\d+)$/i.test(msgId) ? "" : msgId);
        const list = await listGmailMessages({ accessToken, apiKey, query: q, maxResults: Math.max(5, idx + 1) });
        if (!list.length) throw new Error(q ? `No emails found matching "${q}".` : "Inbox is empty.");
        msgId = (list[idx] || list[0]).id;
      }
      const mail = await readGmailMessage({ accessToken, apiKey, id: msgId });
      return { ok: true, action: actionName, mail, message: `From: ${mail.from}\nSubject: ${mail.subject}\n\n${mail.body}` };
    }
    const q = op === "unread" ? "is:unread" : String(opts.query || opts.q || "").trim();
    const messages = await listGmailMessages({ accessToken, apiKey, query: q, maxResults: opts.maxResults || opts.limit || 10 });
    return {
      ok: true,
      action: actionName,
      messages,
      message: messages.length ? `Fetched ${messages.length} email(s).` : "No matching emails found.",
    };
  };

  try {
    let accessToken = await getValidGmailAccessToken(false);
    try {
      return await runWithToken(accessToken);
    } catch (err) {
      if (err?.status === 401) {
        accessToken = await getValidGmailAccessToken(true);
        return await runWithToken(accessToken);
      }
      throw err;
    }
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:readGmail" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function clipboardHistoryTool(opts = {}) {
  const op = String(opts.operation || "list").toLowerCase().trim();
  const actionName = `clipboardHistory (${op})`;
  try {
    if (!clipboardHistory) throw new Error("Clipboard history is not initialised.");
    if (op === "list") {
      const items = clipboardHistory.list(opts.limit);
      return { ok: true, action: actionName, items, message: items.length ? `${items.length} recent clipboard item(s).` : "Clipboard history is empty." };
    }
    if (op === "search") {
      const items = clipboardHistory.search(opts.query || opts.target || "", opts.limit);
      return { ok: true, action: actionName, items, message: items.length ? `Found ${items.length} matching clipboard item(s).` : "No matching clipboard items." };
    }
    if (op === "restore" || op === "copy") {
      const item = clipboardHistory.getByIndexOrId(opts.id || opts.index || "1");
      if (!item) throw new Error("Clipboard history item not found.");
      clipboard.writeText(item.text);
      return { ok: true, action: actionName, item, message: `Copied back to clipboard: "${item.text.slice(0, 80)}"` };
    }
    if (op === "clear") {
      clipboardHistory.clear();
      return { ok: true, action: actionName, items: [], message: "Clipboard history cleared." };
    }
    if (op === "pin" || op === "unpin") {
      const item = clipboardHistory.pin(opts.id || opts.index || "1", op === "pin");
      if (!item) throw new Error("Clipboard history item not found.");
      return { ok: true, action: actionName, item, message: `${op === "pin" ? "Pinned" : "Unpinned"} the clipboard item (${item.kind}).` };
    }
    if (op === "extract") {
      const item = clipboardHistory.getByIndexOrId(opts.id || opts.index || "1");
      if (!item) throw new Error("Clipboard history item not found.");
      const found = extractFromText(item.text);
      const total = found.urls.length + found.emails.length + found.numbers.length;
      return { ok: true, action: actionName, kind: item.kind, ...found, message: total ? `Found ${found.urls.length} link(s), ${found.emails.length} email(s) and ${found.numbers.length} number(s).` : "Nothing to extract from that item." };
    }
    throw new Error(`Unsupported clipboardHistory operation "${op}". Valid: list, search, restore, pin, unpin, extract, clear.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:clipboardHistory" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function focusModeTool(opts = {}) {
  const op = String(opts.operation || "status").toLowerCase().trim();
  const actionName = `focusMode (${op})`;
  try {
    if (!focusManager) throw new Error("Focus manager is not initialised.");
    if (op === "start") {
      const res = focusManager.start({ minutes: opts.minutes, label: opts.label || opts.target });
      return { ok: true, action: actionName, ...res };
    }
    if (op === "stop") return { ok: true, action: actionName, ...focusManager.stop() };
    if (op === "status") return { ok: true, action: actionName, ...focusManager.status() };
    throw new Error(`Unsupported focusMode operation "${op}". Valid: start, stop, status.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:focusMode" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function pinLockTool(opts = {}) {
  const op = String(opts.operation || "status").toLowerCase().trim();
  const actionName = `pinLock (${op})`;
  try {
    if (!pinGuard) throw new Error("PIN guard is not initialised.");
    if (op === "status") return { ok: true, action: actionName, ...pinGuard.status() };
    if (op === "set") return { ok: true, action: actionName, ...pinGuard.setPin(opts.pin, opts.currentPin) };
    if (op === "unlock" || op === "verify") {
      const ok = pinGuard.verify(opts.pin);
      if (!ok) throw new Error("Incorrect PIN.");
      return { ok: true, action: actionName, unlocked: true, message: "Unlocked sensitive tools for 5 minutes." };
    }
    if (op === "lock") return { ok: true, action: actionName, ...pinGuard.lockNow() };
    if (op === "disable") return { ok: true, action: actionName, ...pinGuard.disable(opts.pin || opts.currentPin) };
    throw new Error(`Unsupported pinLock operation "${op}". Valid: status, set, unlock, lock, disable.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:pinLock" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function managePluginsTool(opts = {}) {
  const op = String(opts.operation || "list").toLowerCase().trim();
  const actionName = `managePlugins (${op})`;
  try {
    if (!pluginLoader) throw new Error("Plugin loader is not initialised.");
    if (op === "reload") {
      const r = await pluginLoader.reload();
      return { ok: true, action: actionName, ...r, message: `Loaded ${r.loaded.length} plugin(s).` };
    }
    if (op === "list") {
      const plugins = pluginLoader.list();
      return { ok: true, action: actionName, plugins, message: plugins.length ? `${plugins.length} plugin(s) loaded.` : "No plugins found in plugins/ folder." };
    }
    if (op === "run") {
      return await pluginLoader.run(opts.name || opts.target, opts.args || opts);
    }
    throw new Error(`Unsupported managePlugins operation "${op}". Valid: list, reload, run.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:managePlugins" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

export async function manageTasksTool(opts = {}) {
  const operation = String(opts.operation || opts.op || "list").toLowerCase().trim();
  const actionName = `manageTasks (${operation})`;
  try {
    const store = readNotesTasksStore();

    if (operation === "list" || operation === "get") {
      return { ok: true, action: actionName, tasks: store.tasks };
    }

    if (operation === "add" || operation === "create") {
      const title = String(opts.title || opts.text || opts.target || "").trim();
      if (!title) {
        throw new Error("Cannot create an empty task. Provide a task 'title'.");
      }
      const task = {
        id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        status: "pending",
        priority: String(opts.priority || "normal"),
        createdAt: new Date().toISOString(),
        completedAt: null,
      };
      store.tasks.unshift(task);
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, task, tasks: store.tasks, message: `Task added: "${title}"` };
    }

    if (operation === "complete" || operation === "done" || operation === "toggle") {
      const id = String(opts.id || opts.target || "").trim();
      if (!id) {
        throw new Error("Task 'id' or title is required to complete a task.");
      }
      const byId = store.tasks.find((t) => t.id === id);
      const exact = store.tasks.filter((t) => t.title.toLowerCase() === id.toLowerCase());
      const partial = store.tasks.filter((t) => t.title.toLowerCase().includes(id.toLowerCase()));
      if (!byId && exact.length > 1) {
        throw new Error(`${exact.length} tasks are titled "${id}". Use the task id to pick one.`);
      }
      if (!byId && !exact.length && partial.length > 1) {
        throw new Error(`${partial.length} tasks match "${id}": ${partial.slice(0, 5).map((t) => t.title).join(", ")}. Say the exact title or id.`);
      }
      const task = byId || exact[0] || partial[0];
      if (!task) {
        throw new Error(`Task "${id}" not found.`);
      }
      task.status = operation === "toggle" && task.status === "completed" ? "pending" : "completed";
      task.completedAt = task.status === "completed" ? new Date().toISOString() : null;
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, task, tasks: store.tasks, message: `Task "${task.title}" marked ${task.status}.` };
    }

    if (operation === "delete" || operation === "remove") {
      const id = String(opts.id || opts.target || "").trim();
      if (!id) {
        throw new Error("Task 'id' or title is required for delete.");
      }
      const idx = store.tasks.findIndex(
        (t) => t.id === id || t.title.toLowerCase().includes(id.toLowerCase())
      );
      if (idx === -1) {
        throw new Error(`Task "${id}" not found.`);
      }
      const [removed] = store.tasks.splice(idx, 1);
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, removed, tasks: store.tasks, message: `Deleted task "${removed.title}"` };
    }

    if (operation === "clear") {
      store.tasks = [];
      writeNotesTasksStore(store);
      return { ok: true, action: actionName, tasks: [], message: "Cleared all tasks." };
    }

    throw new Error(`Unsupported tasks operation: "${operation}". Valid operations: list, add, complete, toggle, delete, clear.`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:manageTasks" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

// ─────────────────────────────────────────────────────────────
//  5. SYSTEM CONTROL & UNIFIED DESKTOP TOOL DISPATCHER
// ─────────────────────────────────────────────────────────────
export async function systemControlTool(opts = {}) {
  const commandType = String(opts.operation || opts.commandType || opts.target || "").toLowerCase().trim();
  const actionName = `systemControl (${commandType || "unknown"})`;

  try {
    if (commandType === "volume_up") {
      const res = await runCommandTool({
        command: "$w = New-Object -ComObject WScript.Shell; 1..5 | ForEach-Object { $w.SendKeys([char]175) }",
      });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, verified: false, action: actionName, message: "Volume badhane ki command bheji gayi hai (system volume verify nahi ho sakta)." };
    }
    if (commandType === "volume_down") {
      const res = await runCommandTool({
        command: "$w = New-Object -ComObject WScript.Shell; 1..5 | ForEach-Object { $w.SendKeys([char]174) }",
      });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, verified: false, action: actionName, message: "Volume kam karne ki command bheji gayi hai (system volume verify nahi ho sakta)." };
    }
    if (commandType === "volume_mute") {
      const res = await runCommandTool({
        command: "$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]173)",
      });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, verified: false, action: actionName, message: "Volume mute toggle ki command bheji gayi hai (actual mute state verify nahi ho sakta)." };
    }
    if (commandType === "take_screenshot") {
      const fileName = `Delshiv_Screenshot_${Date.now()}.png`;
      const outPath = path.join(getDesktopDir(), fileName);
      const psPath = outPath.replace(/'/g, "''");
      const psScript = `Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class DelshivDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }' -ErrorAction SilentlyContinue; try { [DelshivDpi]::SetProcessDPIAware() | Out-Null } catch {}; Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); $g = [System.Drawing.Graphics]::FromImage($bmp); try { $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('${psPath}', [System.Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $bmp.Dispose() }; Write-Output '${psPath}'`;
      const res = await runCommandTool({ command: psScript, quiet: true });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, action: actionName, filePath: outPath, message: `Screenshot saved to Desktop: ${fileName}` };
    }
    if (commandType === "lock_pc") {
      const res = await runCommandTool({ command: "rundll32.exe user32.dll,LockWorkStation" });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, action: actionName, message: "Workstation locked." };
    }
    if (commandType === "shutdown_pc") {
      const res = await runCommandTool({
        command: 'shutdown /s /t 60 /c "Delshiv AI scheduled system shutdown in 60 seconds (run shutdown /a to cancel)."',
      });
      if (!res.ok) throw new Error(res.error);
      return {
        ok: true,
        action: actionName,
        message: "PC shutdown scheduled in 60 seconds. Say 'cancel shutdown' to abort.",
      };
    }
    if (commandType === "cancel_shutdown") {
      const res = await runCommandTool({ command: "shutdown /a" });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, action: actionName, message: "Scheduled PC shutdown cancelled." };
    }
    if (commandType === "restart_pc") {
      const res = await runCommandTool({
        command: 'shutdown /r /t 60 /c "Delshiv AI scheduled system restart in 60 seconds."',
      });
      if (!res.ok) throw new Error(res.error);
      return {
        ok: true,
        action: actionName,
        message: "PC restart scheduled in 60 seconds. Say 'cancel shutdown' to abort.",
      };
    }
    if (commandType === "minimize_windows" || commandType === "show_desktop") {
      const res = await runCommandTool({
        command: "(New-Object -ComObject Shell.Application).MinimizeAll()",
      });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, action: actionName, message: "Minimized all windows to show Desktop." };
    }
    if (commandType === "restore_windows" || commandType === "unminimize_windows") {
      const res = await runCommandTool({
        command: "(New-Object -ComObject Shell.Application).UndoMinimizeAll()",
      });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, action: actionName, message: "Restored minimized windows." };
    }
    if (commandType === "bluetooth_on" || commandType === "bluetooth_off") {
      const r = await setRadioState("Bluetooth", commandType === "bluetooth_on", (u) => shell.openExternal(u));
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "wifi_on" || commandType === "wifi_off") {
      const r = await setRadioState("WiFi", commandType === "wifi_on", (u) => shell.openExternal(u));
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "brightness_up") {
      const r = await setBrightness(15, true);
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "brightness_down") {
      const r = await setBrightness(-15, true);
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "set_brightness") {
      const lvl = opts.value ?? opts.level ?? opts.target;
      if (lvl === undefined || lvl === "") throw new Error("Provide brightness value (0-100).");
      const r = await setBrightness(Number(lvl), false);
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "dark_mode_on" || commandType === "dark_mode_off") {
      const r = await setDarkMode(commandType === "dark_mode_on");
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "power_saver" || commandType === "power_balanced" || commandType === "power_high") {
      const map = { power_saver: "power_saver", power_balanced: "balanced", power_high: "high_performance" };
      const r = await setPowerPlan(map[commandType]);
      return { ok: true, action: actionName, ...r };
    }
    if (commandType === "sleep_pc") {
      const res = await runCommandTool({ command: "rundll32.exe powrprof.dll,SetSuspendState 0,1,0" });
      if (!res.ok) throw new Error(res.error);
      return { ok: true, action: actionName, message: "PC entering sleep mode." };
    }
    if (commandType === "open_settings") {
      const page = String(opts.page || opts.target || "main").toLowerCase().trim();
      const uri = SETTINGS_URIS[page] || SETTINGS_URIS.main;
      await shell.openExternal(uri);
      return { ok: true, action: actionName, uri, message: `Opened Windows Settings (${page}).` };
    }

    throw new Error(`Unsupported or unimplemented system control command: "${commandType}"`);
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:systemControl" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

const KNOWN_WINDOWS_APPS = {
  notepad: "Start-Process notepad.exe -ErrorAction Stop",
  calculator: "Start-Process calc.exe -ErrorAction Stop",
  calc: "Start-Process calc.exe -ErrorAction Stop",
  paint: "Start-Process mspaint.exe -ErrorAction Stop",
  mspaint: "Start-Process mspaint.exe -ErrorAction Stop",
  cmd: "Start-Process cmd.exe -ErrorAction Stop",
  terminal: "Start-Process cmd.exe -ErrorAction Stop",
  powershell: "Start-Process powershell.exe -ErrorAction Stop",
  explorer: "Start-Process explorer.exe -ErrorAction Stop",
  "file explorer": "Start-Process explorer.exe -ErrorAction Stop",
  desktop: () => `Start-Process explorer.exe -ArgumentList '"${getDesktopDir().replace(/'/g, "''")}"' -ErrorAction Stop`,
  "task manager": "Start-Process taskmgr.exe -ErrorAction Stop",
  taskmgr: "Start-Process taskmgr.exe -ErrorAction Stop",
  "control panel": "Start-Process control.exe -ErrorAction Stop",
  settings: "Start-Process ms-settings: -ErrorAction Stop",
  camera: "Start-Process microsoft.windows.camera: -ErrorAction Stop",
  // Opens the user's own everyday Chrome profile (never the Delshiv debug profile).
  chrome: "$c = @(\"$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe\", \"${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe\") | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($c) { Start-Process -FilePath $c -ErrorAction Stop } else { Start-Process chrome -ErrorAction Stop }",
  "google chrome": "$c = @(\"$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe\", \"${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe\") | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($c) { Start-Process -FilePath $c -ErrorAction Stop } else { Start-Process chrome -ErrorAction Stop }",
  edge: "Start-Process msedge -ErrorAction Stop",
  "microsoft edge": "Start-Process msedge -ErrorAction Stop",
  vscode: "Start-Process code -ErrorAction Stop",
  "vs code": "Start-Process code -ErrorAction Stop",
  whatsapp: "Start-Process whatsapp: -ErrorAction Stop",
  "whatsapp desktop": "Start-Process whatsapp: -ErrorAction Stop",
  spotify: "Start-Process spotify: -ErrorAction Stop",
  telegram: "Start-Process tg: -ErrorAction Stop",
  discord: "Start-Process discord: -ErrorAction Stop",
  store: "Start-Process ms-windows-store: -ErrorAction Stop",
  "microsoft store": "Start-Process ms-windows-store: -ErrorAction Stop",
  photos: "Start-Process ms-photos: -ErrorAction Stop",
  clock: "Start-Process ms-clock: -ErrorAction Stop",
  mail: "Start-Process outlookmail: -ErrorAction Stop",
  word: "Start-Process winword -ErrorAction Stop",
  excel: "Start-Process excel -ErrorAction Stop",
  powerpoint: "Start-Process powerpnt -ErrorAction Stop",
  outlook: "Start-Process outlook -ErrorAction Stop",
};

export async function captureScreenTool() {
  const actionName = "readScreen (Capture Screen)";
  try {
    if (!desktopCapturer || typeof desktopCapturer.getSources !== "function") {
      throw new Error("Electron desktopCapturer is unavailable.");
    }
    // Image is produced at PHYSICAL pixel size (DIP size x scaleFactor). At 125% scaling the DIP size
    // is 1536x864 while the real screen is 1920x1080; sizing the image from DIPs made every
    // coordinate read from it land 20% short of the target.
    const disp = screen && typeof screen.getPrimaryDisplay === "function" ? screen.getPrimaryDisplay() : null;
    const scaleFactor = Number(disp?.scaleFactor) || 1;
    const dipSize = disp?.size || { width: 1280, height: 720 };
    const physW = Math.round((dipSize.width || 1280) * scaleFactor);
    const physH = Math.round((dipSize.height || 720) * scaleFactor);
    const thumbW = Math.min(1920, physW);
    const thumbH = Math.round(thumbW * (physH / physW));
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: thumbW, height: thumbH },
    });
    if (!sources || !sources.length) {
      throw new Error("No display screen source found for capture.");
    }
    const src = sources[0];
    const jpegBuf = src.thumbnail.toJPEG(70);
    if (!jpegBuf || !jpegBuf.length) {
      throw new Error("Captured screen thumbnail was empty.");
    }
    return {
      ok: true,
      action: actionName,
      screenName: src.name || "Primary Display",
      // Coordinates read from this image are physical pixels: pass them to automateInput as-is.
      imageWidth: thumbW,
      imageHeight: thumbH,
      scaleFactor,
      coordinateSpace: "physical pixels of the primary display (use directly for click/move x,y)",
      mimeType: "image/jpeg",
      imageBase64: jpegBuf.toString("base64"),
      bytes: jpegBuf.length,
      message: `Captured screen (${src.name || "Primary Display"}, ${jpegBuf.length} bytes).`,
    };
  } catch (err) {
    const logEntry = logBackendError(actionName, err, { source: "main.js:readScreen" });
    return { ok: false, action: actionName, error: err?.message || String(err), logEntry };
  }
}

// ---- User approval for risky actions ----------------------------------------------------------
// Only a real user click in a native dialog approves a risky action. Tool arguments written by
// the model (confirmed=true, __userApproved) are never trusted, and the renderer cannot answer
// this dialog. Requests are queued so that two dialogs never stack.
let approvalQueue = Promise.resolve();
const pendingApprovalResolvers = new Set();

function requestUserApproval({ tool, reason = "", detail = "", target = "" } = {}) {
  const run = async () => {
    const parent = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const options = {
      type: "warning",
      buttons: ["Allow once", "Deny"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: "Delshiv AI - approval needed",
      message: `Delshiv wants to: ${reason || tool}`,
      detail: [
        `Action: ${tool}`,
        target ? `Target: ${String(target).slice(0, 300)}` : "",
        detail ? `Details: ${String(detail).slice(0, 500)}` : "",
        "",
        "Only you can approve this. Choose Deny if you did not ask for it.",
      ].filter(Boolean).join("\n"),
    };
    try {
      const res = await new Promise((resolve) => {
        const cancelFn = () => resolve({ response: 1, cancelled: true });
        pendingApprovalResolvers.add(cancelFn);
        const p = parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
        p.then((r) => {
          pendingApprovalResolvers.delete(cancelFn);
          resolve(r);
        }).catch(() => {
          pendingApprovalResolvers.delete(cancelFn);
          resolve({ response: 1 });
        });
      });
      return res.response === 0;
    } catch (err) {
      logBackendError("requestUserApproval", err, { source: "main.js:approval" });
      return false;
    }
  };
  const next = approvalQueue.then(run, run);
  approvalQueue = next.then(() => undefined, () => undefined);
  return next;
}

// Removes any approval flags a model or renderer tried to pass in.
function stripApprovalFlags(payload) {
  const clean = { ...(payload && typeof payload === "object" ? payload : {}) };
  delete clean.confirmed;
  delete clean.__userApproved;
  return clean;
}

// Keeps the file index fresh: walks Desktop, Documents and Downloads and records names and metadata only.
// Skips heavy and private folders, and caps the work so it never slows the PC down.
const INDEX_SKIP_RE = /[\\/](node_modules|\.git|AppData|Stonic Data|\$Recycle\.Bin|dist|build)[\\/]/i;
let fileIndexTimer = null;
async function indexUserFolders() {
  if (!memoryDb || typeof memoryDb.indexFiles !== "function") return { ok: false, error: "memory not ready" };
  const roots = [getDesktopDir(), path.join(os.homedir(), "OneDrive", "문서"), path.join(os.homedir(), "Downloads")].filter((d) => d && fs.existsSync(d));
  const batch = [];
  const MAX = 15000;
  const walk = async (dir, depth) => {
    if (depth > 6 || batch.length >= MAX) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (batch.length >= MAX) return;
      const full = path.join(dir, e.name);
      if (INDEX_SKIP_RE.test(full + path.sep)) continue;
      if (e.isDirectory()) { await walk(full, depth + 1); continue; }
      if (!e.isFile()) continue;
      try {
        const st = await fs.promises.stat(full);
        batch.push({ fullPath: full, name: e.name, folder: dir, extension: path.extname(e.name), sizeBytes: st.size, modifiedAt: st.mtime.toISOString() });
      } catch { /* locked or vanished */ }
    }
  };
  for (const r of roots) await walk(r, 0);
  const res = memoryDb.indexFiles(batch);
  return { ok: true, indexed: res.indexed, roots: roots.length };
}
function startFileIndexing() {
  const run = () => indexUserFolders().then((r) => {
    if (!r.ok) logBackendError("indexUserFolders", new Error(r.error || "index failed"), { source: "main.js:indexUserFolders" });
  }).catch((err) => logBackendError("indexUserFolders", err, { source: "main.js:indexUserFolders" }));
  setTimeout(run, 20000);
  if (!fileIndexTimer) {
    fileIndexTimer = setInterval(run, 30 * 60 * 1000);
    fileIndexTimer.unref?.();
  }
}

// Global Task/Tool Cancellation Layer — stops all active foreground tools, child processes, automation, and background workers.
let taskStopEpoch = 0;
let nextToolRunSeq = 0;
const activeToolRuns = new Map();

function stopAllActiveTasks(reason = "Task stopped by user.") {
  taskStopEpoch += 1;
  const cleanReason = String(reason || "Task stopped by user.");
  let stoppedForeground = 0;
  for (const [, entry] of activeToolRuns) {
    stoppedForeground += 1;
    try {
      if (!entry.controller.signal.aborted) {
        entry.controller.abort(new Error(cleanReason));
      }
    } catch { /* ignore */ }
  }
  for (const child of Array.from(activeChildProcesses)) {
    killChildProcessTree(child);
  }
  for (const cancelApproval of Array.from(pendingApprovalResolvers)) {
    try { cancelApproval(); } catch { /* ignore */ }
  }
  try {
    stopAutomation(cleanReason);
  } catch { /* ignore */ }
  let stoppedBackground = 0;
  try {
    if (backgroundPool) {
      const bgRes = backgroundPool.cancelAllTasks();
      stoppedBackground = Number(bgRes?.cancelledCount || 0);
    }
  } catch { /* ignore */ }
  return {
    ok: true,
    action: "stopTask",
    stopped: true,
    stoppedForeground,
    stoppedBackground,
    epoch: taskStopEpoch,
    message: stoppedForeground || stoppedBackground
      ? `Stopped ${stoppedForeground} active tool(s) and ${stoppedBackground} background task(s).`
      : "All tasks stopped.",
  };
}

// Every tool call passes through here: stop-layer → risk check → (optional) user approval → execute → activity log.
async function handleToolOrCommandExecution(payload = {}) {
  payload = stripApprovalFlags(payload);
  const tool = String(payload.tool || payload.action || "execute_command").trim();
  const normTool = tool.toLowerCase().replace(/[_-\s]/g, "");
  if (["stoptask", "stoptasks", "canceltask", "stopalltasks", "emergencystop"].includes(normTool)) {
    const stopRes = stopAllActiveTasks(payload.reason || "Task stopped by user.");
    activityLog?.record({ tool: "stopTask", payload, decision: "auto", ok: true, ms: 0 });
    return stopRes;
  }

  const userCommand = String(payload.rawText || payload.command || payload.query || payload.target || payload.filePath || "").trim();
  if (userCommand) errorLogger.setLastUserCommand(userCommand);
  const started = Date.now();
  const runEpoch = taskStopEpoch;
  const runId = ++nextToolRunSeq;
  const controller = new AbortController();
  activeToolRuns.set(runId, { tool, startedAt: started, controller });

  const makeStoppedResult = () => ({
    ok: false,
    aborted: true,
    stopped: true,
    action: tool,
    error: "Task stopped by user.",
  });

  let decision = "auto";
  try {
    if (controller.signal.aborted || runEpoch !== taskStopEpoch) {
      return makeStoppedResult();
    }
    if (remoteConfigManager && !remoteConfigManager.isToolEnabled(tool)) {
      const msg = `Tool "${tool}" is currently disabled via remote configuration.`;
      activityLog?.record({ tool, payload, decision: "remote-disabled", ok: false, error: msg, ms: 0 });
      return { ok: false, blocked: true, action: tool, error: msg };
    }
    if (pinGuard && pinGuard.needsUnlock() && isSensitiveForPin(tool, payload)) {
      const msg = "PIN lock is active. Unlock with pinLock (operation: 'unlock', pin: '...') first.";
      activityLog?.record({ tool, payload, decision: "pin-locked", ok: false, error: msg, ms: Date.now() - started });
      return { ok: false, pinRequired: true, action: tool, error: msg };
    }
    const risk = classifyRisk(tool, payload);
    if (risk.level === "block") {
      const err = new Error(`Blocked for safety: ${risk.reason} (${risk.detail}).`);
      const logEntry = logBackendError(`safety-guard (${tool})`, err, { source: "safety-guard", userCommand });
      activityLog?.record({ tool, payload, decision: "blocked", ok: false, error: err.message, ms: 0 });
      return { ok: false, action: tool, error: err.message, blocked: true, logEntry };
    }
    if (risk.level === "confirm") {
      const approved = await requestUserApproval({ tool, reason: risk.reason, detail: risk.detail, target: userCommand });
      if (controller.signal.aborted || runEpoch !== taskStopEpoch) {
        activityLog?.record({ tool, payload, decision: "stopped", ok: false, error: "Task stopped by user.", ms: Date.now() - started });
        return makeStoppedResult();
      }
      if (!approved) {
        activityLog?.record({ tool, payload, decision: "user-denied", ok: false, error: "Denied in approval dialog", ms: Date.now() - started });
        return {
          ok: false,
          denied: true,
          action: tool,
          error: "The user denied this action in the approval dialog. Do not retry it; tell the user it was not run.",
        };
      }
      decision = "user-approved";
      payload = { ...payload, __userApproved: true };
    }
    const wrappedExecute = errorLogger.wrapToolCall(
      tool,
      async () => await executeToolRaw({ ...payload, __abortSignal: controller.signal }),
      { getUserCommand: () => userCommand }
    );
    const abortPromise = new Promise((resolve) => {
      if (controller.signal.aborted || runEpoch !== taskStopEpoch) {
        resolve(makeStoppedResult());
        return;
      }
      controller.signal.addEventListener("abort", () => resolve(makeStoppedResult()), { once: true });
    });
    const res = await Promise.race([wrappedExecute(), abortPromise]);
    if (controller.signal.aborted || runEpoch !== taskStopEpoch || res?.aborted) {
      activityLog?.record({ tool, payload, decision: "stopped", ok: false, error: "Task stopped by user.", ms: Date.now() - started });
      return makeStoppedResult();
    }
    activityLog?.record({ tool, payload, decision, ok: Boolean(res?.ok), error: res?.ok ? undefined : res?.error, ms: Date.now() - started });
    // Save real tool results as episodic experiences so reflect() can learn procedural rules.
    if (res?.ok && memoryDb && typeof memoryDb.addMemory === "function" && !/^(readScreen|read_screen|getToolActivity|systemHealth|webSearch|getErrorLogs|searchFiles|globFiles|readFile|read_file|search_files|glob_files|memory|memoryReview)$/i.test(tool)) {
      try {
        const what = String(res.message || res.action || tool).replace(/\s+/g, " ").slice(0, 160);
        memoryDb.addMemory({ text: `Delshiv ne ${tool} chalaya: ${what}`, type: "episodic", importance: 0.45 });
      } catch (memErr) {
        logBackendError("action-result memory", memErr, { source: "main.js:handleToolOrCommandExecution" });
      }
    }
    return res;
  } catch (err) {
    if (controller.signal.aborted || runEpoch !== taskStopEpoch) {
      activityLog?.record({ tool, payload, decision: "stopped", ok: false, error: "Task stopped by user.", ms: Date.now() - started });
      return makeStoppedResult();
    }
    activityLog?.record({ tool, payload, decision, ok: false, error: err?.message || String(err), ms: Date.now() - started });
    const logEntry = logBackendError(`handleToolOrCommandExecution (${tool})`, err, {
      userCommand,
      _fromErrorLogger: Boolean(err?._alreadyLoggedByErrorLogger),
    });
    return { ok: false, action: tool, error: err?.message || String(err), logEntry };
  } finally {
    activeToolRuns.delete(runId);
  }
}

async function executeToolRaw(payload = {}) {
  let rawTool = String(payload.tool || payload.action || "execute_command").trim();
  // Advanced normalization: strip casing, underscores, hyphens, and spaces for bulletproof tool matching
  const normTool = rawTool.toLowerCase().replace(/[_-\s]/g, "");

  // Normalize aliases to canonical tool names
  let tool = rawTool;
  if (["runcommand", "powershell", "shell", "executocommand", "executecommand"].includes(normTool)) tool = "runCommand";
  else if (["readscreen", "capturescreen", "read_screen", "captures"].includes(normTool)) tool = "readScreen";
  else if (["createfolder", "mkdir", "makefolder"].includes(normTool)) tool = "createFolder";
  else if (["deletepath", "deletefolder", "deletefile", "removepath"].includes(normTool)) tool = "deletePath";
  else if (["readfile", "cat"].includes(normTool)) tool = "readFile";
  else if (["writefile", "savefile"].includes(normTool)) tool = "writeFile";
  else if (["editfile", "updatefile"].includes(normTool)) tool = "editFile";
  else if (["globfiles", "findfiles", "dir"].includes(normTool)) tool = "globFiles";
  else if (["searchfiles", "grepfiles"].includes(normTool)) tool = "searchFiles";
  else if (["websearch", "searchweb", "google"].includes(normTool)) tool = "webSearch";
  else if (["openurl", "browse", "openwebsite"].includes(normTool)) tool = "openUrl";
  else if (["openapp", "launchapp", "startapp"].includes(normTool)) tool = "open_app";
  else if (["systemcontrol", "sysctrl", "pccontrol"].includes(normTool)) tool = "systemControl";
  else if (["mediacontrol", "music", "play"].includes(normTool)) tool = "mediaControl";
  else if (["cleanjunk", "junkcleaner", "optimize"].includes(normTool)) tool = "cleanJunk";

  const target = String(payload.target || payload.command || payload.query || payload.folderName || "").trim();
  const rawText = String(payload.rawText || target || tool).trim();
  const actionLabel = target
    ? `${tool} (${target.slice(0, 60)})`
    : `${tool}${rawText && rawText !== tool ? ` [${rawText.slice(0, 50)}]` : ""}`;

  try {
    if (behavior) behavior.recordTool(tool);
    if (tool === "readScreen" || tool === "read_screen" || tool === "captureScreen" || tool === "capture_screen") {
      return await captureScreenTool();
    }
    if (tool === "runCommand" || tool === "run_command" || tool === "powershell") {
      const command = payload.command || target;
      const guard = guardCommand(command);
      if (!guard.ok) return { ok: false, action: "runCommand (blocked)", command, blocked: true, error: guard.error };
      const out = await runCommandTool({ ...payload, command });
      const shaped = shapeOutput(out.stdout);
      return { ...out, stdout: shaped.text, outputTruncated: shaped.truncated, outputChars: shaped.totalChars };
    }
    if (tool === "createFolder" || tool === "create_folder") {
      return await createFolderTool({ ...payload, folderName: payload.folderName || target, rawText });
    }
    if (
      tool === "deletePath" ||
      tool === "delete_path" ||
      tool === "deleteFolder" ||
      tool === "delete_folder" ||
      tool === "deleteFile" ||
      tool === "delete_file"
    ) {
      return await deletePathTool({ ...payload, targetPath: payload.targetPath || payload.path || payload.filePath || payload.folderName || target });
    }
    if (tool === "readFile" || tool === "read_file") {
      return await readFileTool({ ...payload, filePath: payload.filePath || target });
    }
    if (tool === "writeFile" || tool === "write_file") {
      return await writeFileTool({ ...payload, filePath: payload.filePath || target });
    }
    if (tool === "editFile" || tool === "edit_file") {
      return await editFileTool({ ...payload, filePath: payload.filePath || target });
    }
    if (tool === "globFiles" || tool === "glob_files") {
      return await globFilesTool({ ...payload, pattern: payload.pattern || target });
    }
    if (tool === "searchFiles" || tool === "search_files") {
      return await searchFilesTool({ ...payload, query: payload.query || payload.pattern || target });
    }
    if (tool === "movePath" || tool === "move_path") {
      return await movePathTool(payload);
    }
    if (tool === "renamePath" || tool === "rename_path") {
      return await renamePathTool(payload);
    }
    if (tool === "copyPath" || tool === "copy_path") {
      return await copyPathTool(payload);
    }
    if (tool === "revealPath" || tool === "reveal_path") {
      return await revealPathTool(payload);
    }
    if (tool === "backgroundTask" || tool === "background_task" || tool === "backgroundTasks" || tool === "background_tasks") {
      return await backgroundTaskTool(payload);
    }
    if (tool === "manageFile" || tool === "manage_file") {
      const op = String(payload.operation || "search").toLowerCase().trim();
      if (op === "move") return await movePathTool(payload);
      if (op === "rename") return await renamePathTool(payload);
      if (op === "copy") return await copyPathTool(payload);
      if (op === "reveal" || op === "explorer") return await revealPathTool(payload);
      if (op === "open") return await openFileOnPcTool(payload);
      if (op === "delete") return await deletePathTool(payload);
      if (op === "mkdir" || op === "create_folder") return await createFolderTool(payload);
      return await searchFilesTool(payload);
    }
    if (tool === "browserElements" || tool === "browser_elements" || tool === "browserClick" || tool === "browser_click" || tool === "browserType" || tool === "browser_type") {
      // Browser control through Chrome's debug port: reads real page elements by number.
      const started = await ensureDebugChrome();
      if (!started.ok) return { ok: false, action: tool, error: started.error };
      const bTool = tool.replace(/_/g, "").toLowerCase();
      if (bTool === "browserelements") return { ...(await browserElements({ pageId: payload.pageId || "", max: payload.max })), action: "browserElements" };
      if (bTool === "browserclick") return { ...(await browserClick({ pageId: payload.pageId || "", n: payload.n })), action: "browserClick" };
      return { ...(await browserType({ pageId: payload.pageId || "", n: payload.n, text: payload.text || "", pressEnter: Boolean(payload.pressEnter) })), action: "browserType" };
    }
    if (tool === "webSearch" || tool === "web_search") {
      const tKey = readStoredTavilyKey();
      const q = payload.query || target;
      if (tKey) {
        try {
          return { ...(await tavilyWebSearch({ query: q, maxResults: payload.maxResults || 5, apiKey: tKey })), action: `webSearch (${q.slice(0, 50)})` };
        } catch (err) {
          logBackendError("webSearch [Tavily fallback to DDG]", err);
        }
      }
      return await webSearchTool({ ...payload, query: q });
    }
    if (tool === "fetch_page" || tool === "fetchPage") {
      return { ...(await fetchPageWithCheerio({ url: payload.url || target, maxChars: payload.maxChars || 6000 })), action: `fetch_page (${String(payload.url || target).slice(0, 50)})` };
    }
    if (tool === "youtube_transcript" || tool === "youtubeTranscript") {
      return { ...(await fetchYoutubeTranscript({ url: payload.url || target, apiKey: readStoredApiKey(), onError: (m, e) => logBackendError(`youtube_transcript [${m}]`, e) })), action: `youtube_transcript (${String(payload.url || target).slice(0, 50)})` };
    }
    if (tool === "openUrl" || tool === "open_url" || tool === "open_website") {
      return await openUrlTool({ ...payload, url: payload.url || target });
    }
    if (tool === "manageNotes" || tool === "manage_notes") {
      return await manageNotesTool(payload);
    }
    if (tool === "manageTasks" || tool === "manage_tasks") {
      return await manageTasksTool(payload);
    }
    if (tool === "dailyBriefing" || tool === "daily_briefing") {
      return await dailyBriefingTool(payload);
    }
    if (tool === "workflowMacro" || tool === "workflow_macro") {
      return await workflowMacroTool(payload);
    }
    if (tool === "organizeFiles" || tool === "organize_files") {
      return await organizeFilesTool(payload);
    }
    if (tool === "searchPastChats" || tool === "search_past_chats") {
      const items = memoryDb
        ? await memoryDb.searchPastChatsAsync(payload.query || target || "", {
            limit: payload.limit || 10,
            apiKey: readStoredApiKey(),
          })
        : [];
      return { ok: true, action: "searchPastChats", items, message: items.length ? `Found ${items.length} message(s) from past chats.` : "No past chats found." };
    }
    if (tool === "memory" || tool === "longTermMemory") {
      return await memoryTool(payload);
    }
    if (tool === "queryDocument" || tool === "query_document") {
      const out = await queryDocument({
        filePath: payload.filePath || payload.path || target,
        question: payload.question || payload.query || "",
        apiKey: readStoredApiKey(),
        resolvePath: resolveFilePath,
        onModelError: (m, e) => logBackendError(`queryDocument [${m}]`, e),
      });
      return { ok: true, action: `queryDocument (${path.basename(out.file)})`, ...out, message: out.answer };
    }
    if (tool === "manageWindows" || tool === "manage_windows") {
      return await manageWindows({ operation: payload.operation || "list", target: payload.target || payload.window || target });
    }
    if (tool === "readWebPage" || tool === "read_web_page") {
      return { ...(await readWebPage({ url: payload.url || target, question: payload.question || payload.query || "", apiKey: readStoredApiKey(), onError: (m, e) => logBackendError(`readWebPage [${m}]`, e) })), action: `readWebPage (${String(payload.url || target).slice(0, 50)})` };
    }
    if (tool === "clipboardHistory" || tool === "clipboard_history") {
      return await clipboardHistoryTool(payload);
    }
    if (tool === "focusMode" || tool === "focus_mode") {
      return await focusModeTool(payload);
    }
    if (tool === "mediaControl" || tool === "media_control") {
      const q = String(payload.query || payload.song || payload.video || "").trim();
      const op = String(payload.operation || payload.action || (q ? "play_youtube" : target) || "play_pause").trim();
      if (q || /^(?:play_youtube|youtube|play_song|play_video)$/i.test(op)) {
        const res = await playYouTube(q || target, (url) => shell.openExternal(url));
        return { action: `mediaControl (play_youtube: ${q || target})`, ...res };
      }
      const res = await sendMediaKey(op);
      return { action: actionLabel, ...res };
    }
    if (tool === "appUpdate" || tool === "app_update") {
      if (!appUpdater) return { ok: false, action: actionLabel, error: "Auto-updater is not initialised." };
      const op = String(payload.operation || target || "status").toLowerCase().trim();
      if (op === "check") {
        const r = await appUpdater.checkNow({ manual: true });
        const st = r.state || appUpdater.getState();
        return { ok: r.ok !== false, action: actionLabel, state: st, message: `Update status: ${st.status} (current v${st.currentVersion}${st.availableVersion ? `, new v${st.availableVersion}` : ""}).`, error: r.error };
      }
      if (op === "install_now" || op === "install") {
        return { action: actionLabel, ...appUpdater.installNow() };
      }
      if (op === "install_later" || op === "later") {
        return { action: actionLabel, ...appUpdater.installLater() };
      }
      const st = appUpdater.getState();
      return { ok: true, action: actionLabel, state: st, message: `Update status: ${st.status} (current v${st.currentVersion}${st.availableVersion ? `, new v${st.availableVersion}` : ""}); auto-update ${st.enabled ? "ON" : "OFF"}.` };
    }
    if (tool === "pinLock" || tool === "pin_lock") {
      return await pinLockTool(payload);
    }
    if (tool === "managePlugins" || tool === "manage_plugins") {
      return await managePluginsTool(payload);
    }
    if (tool === "cleanJunk" || tool === "clean_junk") {
      const op = String(payload.operation || "scan").toLowerCase().trim();
      const res = op === "clean"
        ? await cleanJunkFiles({ includeRecycleBin: payload.includeRecycleBin !== false, includeWindowsUpdate: payload.includeWindowsUpdate === true })
        : await scanJunkFiles({ includeWindowsUpdate: payload.includeWindowsUpdate === true });
      return { action: `cleanJunk (${op})`, ...res };
    }
    if (tool === "readGmail" || tool === "read_gmail" || tool === "gmail") {
      return await readGmailTool(payload);
    }
    if (tool === "memoryReview" || tool === "memory_review") {
      // Lets the user see and remove what is remembered. Read-only except for the explicit remove actions.
      if (!memoryDb) return { ok: false, action: "memoryReview", error: "Memory is not ready yet." };
      const op = String(payload.operation || "list").toLowerCase();
      if (op === "list") return { ok: true, action: "memoryReview", facts: memoryDb.listFacts(50), files: memoryDb.fileIndexStats() };
      if (op === "delete_fact") return { ok: true, action: "memoryReview", ...memoryDb.deleteFact(payload.id ?? payload.query) };
      if (op === "clear_files") return { action: "memoryReview", ...memoryDb.clearFileIndex() };
      return { ok: false, action: "memoryReview", error: `Unknown operation '${op}'. Use list, delete_fact or clear_files.` };
    }
    if (tool === "sendEmail" || tool === "send_email") {
      // Draft first: without an explicit confirmed=true (set only after the user confirms in conversation), nothing is sent.
      const draft = { to: String(payload.to || "").trim(), subject: String(payload.subject || ""), body: String(payload.body || "") };
      if (payload.confirmed !== true) {
        return { ok: true, action: "sendEmail (draft)", needsConfirmation: true, draft, message: `Ye email ${draft.to} ko bheji jayegi. Kya main bhej doon?` };
      }
      const accessToken = await getValidGmailAccessToken(false);
      return { action: "sendEmail", ...(await sendEmailTool({ ...draft, accessToken })) };
    }
    if (tool === "openFile" || tool === "open_file") {
      return await openFileOnPcTool(payload);
    }
    if (tool === "smartExecute" || tool === "smart_execute") {
      return await smartExecuteTool(payload);
    }
    if (tool === "codingAgent" || tool === "coding_agent" || tool === "autonomousCoding") {
      const savedCfg = readCodingAgentConfig();
      const res = await runAutonomousCodingAgent({
        task: payload.task || payload.prompt || payload.query || target,
        context: payload.context || "",
        targetFile: payload.targetFile || payload.file || "",
        language: payload.language || "javascript",
        runTests: payload.runTests !== false,
        provider: payload.provider || savedCfg.provider || "auto",
        ollamaModel: payload.ollamaModel || savedCfg.ollamaModel || "",
      });
      return { action: "codingAgent", ...res };
    }
    if (tool === "excelTool" || tool === "excel_tool" || tool === "excel") {
      return await excelTool({ ...payload, resolvePath: resolveFilePath });
    }
    if (tool === "screenAgent" || tool === "screen_agent" || tool === "screen") {
      showScanOverlay(BrowserWindow, screen);
      try {
        return await screenAgentTool(payload);
      } finally {
        hideScanOverlay();
      }
    }
    if (tool === "systemHealth" || tool === "system_health") {
      return await systemHealthTool(payload);
    }
    if (tool === "networkTools" || tool === "network_tools") {
      return await networkToolsTool(payload);
    }
    if (tool === "ruleEngine" || tool === "rule_engine") {
      return await ruleEngineTool(payload);
    }
    if (tool === "extractTextFromImage" || tool === "ocr") {
      return await extractTextFromImage({ filePath: payload.filePath || payload.path || target, resolvePath: resolveFilePath });
    }
    if (tool === "searchCode" || tool === "search_code") {
      const q = String(payload.query || payload.target || "").trim();
      const root = payload.path ? path.resolve(String(payload.path)) : __dirname;
      if (isProtectedPath(root)) {
        return { ok: false, action: `searchCode (${q.slice(0, 50)})`, blocked: true, error: `Refusing to index protected location: ${root}` };
      }
      const out = await searchCode(root, q, { limit: Number(payload.limit) || 6 });
      return {
        ok: true,
        action: `searchCode (${q.slice(0, 50)})`,
        ...out,
        message: out.results.length ? `${out.results.length} match(es) in ${out.indexedFiles} files.` : `No matches for "${q}" in ${out.indexedFiles} indexed files. Try other keywords (function names, error text).`,
      };
    }
    if (tool === "getToolActivity" || tool === "get_tool_activity") {
      const items = activityLog ? activityLog.recent(payload.limit) : [];
      return { ok: true, action: "getToolActivity", items, message: items.length ? `${items.length} recent tool action(s).` : "No tool activity recorded yet." };
    }
    if (tool === "generateReport" || tool === "generate_report") {
      return await generateReportTool(payload);
    }
    if (tool === "scheduleTask" || tool === "schedule_task") {
      return await scheduleTaskTool(payload);
    }
    if (tool === "systemControl" || tool === "system_control") {
      return await systemControlTool({ ...payload, operation: payload.operation || target });
    }

    if (tool === "youtube_search" || tool === "play_media") {
      if (!target) {
        throw new Error(`Missing search query for ${tool}`);
      }
      const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(target)}`;
      await shell.openExternal(ytUrl);
      return { ok: true, action: actionLabel, message: `Opened YouTube for: ${target}` };
    }

    if (tool === "open_app" || tool === "launch_app") {
      const raw = String(target || "").trim().toLowerCase();
      // "Chrome kholo" opens Delshiv's own browser (debug profile), never the PC's everyday Chrome.
      if (/\bchrome\b/.test(raw) || normalizeAppTarget(raw) === "chrome") {
        const dbg = await ensureDebugChrome();
        if (!dbg.ok) return { ok: false, action: "open_app (chrome)", error: dbg.error };
        return { ok: true, action: "open_app (chrome)", message: dbg.started ? "Delshiv ka apna Chrome browser khol diya gaya hai." : "Delshiv ka apna Chrome browser pehle se khula hai." };
      }
      if (!raw) {
        throw new Error("Application name is empty.");
      }
      // Explicit website addresses always open in the browser.
      if (/^[a-z0-9-]+\.(com|in|org|net|io|ai)$/i.test(raw)) {
        return await openUrlTool({ url: raw });
      }
      // 1. Desktop app first: fixed command for well-known apps.
      const key = normalizeAppTarget(raw);
      if (!key) {
        throw new Error(`Could not understand the application name in "${target}".`);
      }
      const verifyLaunched = async (extraName = "", targetPath = "") => {
        return await verifyAppRunning({
          key,
          expectedName: extraName,
          targetPath,
          runPs: async (psCmd) => {
            const r = await runCommandTool({ command: psCmd, quiet: true, timeoutMs: 8000 });
            return r.ok ? r.stdout : "";
          },
        });
      };

      let launchedUnverified = false;
      const rawWinCmd = KNOWN_WINDOWS_APPS[key];
      const winCmd = typeof rawWinCmd === "function" ? rawWinCmd() : rawWinCmd;
      if (winCmd) {
        const cmdRes = await runCommandTool({ command: winCmd, quiet: true });
        if (cmdRes.ok) {
          const check = await verifyLaunched(key);
          if (check.verified) {
            return { ok: true, verified: true, action: actionLabel, via: "desktop", processName: check.processName, windowTitle: check.windowTitle, message: `Launched ${key} (desktop app verified running).` };
          }
          launchedUnverified = true;
        }
      }
      // 2. Installed desktop app: Start Menu / Desktop shortcuts, App Paths, then Store apps.
      // 2a. Shortcuts and App Paths, read directly in Node (fast, no PowerShell).
      const quick = await findInstalledAppFast(key).catch(() => null);
      if (quick) {
        const openErr = await shell.openPath(quick.target); // .lnk opens the shortcut; .exe starts it
        if (!openErr) {
          const check = await verifyLaunched(quick.name, quick.target);
          if (check.verified) {
            return { ok: true, verified: true, action: actionLabel, via: "desktop", processName: check.processName, windowTitle: check.windowTitle, message: `Launched ${quick.name} (installed desktop app verified running).` };
          }
          launchedUnverified = true;
        }
      }
      // 2b. Microsoft Store apps (slower: Get-StartApps).
      const storeRes = await runCommandTool({ command: buildStoreLaunchPs(key), quiet: true, timeoutMs: 20000 });
      let found = null;
      try {
        const line = String(storeRes.stdout || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{")).pop();
        found = line ? JSON.parse(line) : null;
      } catch { found = null; }
      if (storeRes.ok && found?.found && found.appId) {
        const launchRes = await runCommandTool({ command: `Start-Process 'shell:AppsFolder\\${String(found.appId).replace(/'/g, "''")}' -ErrorAction Stop`, quiet: true });
        if (launchRes.ok) {
          const check = await verifyLaunched(found.name);
          if (check.verified) {
            return { ok: true, verified: true, action: actionLabel, via: "desktop", processName: check.processName, windowTitle: check.windowTitle, message: `Launched ${found.name} (Microsoft Store app verified running).` };
          }
          launchedUnverified = true;
        }
      }
      // 3. Not verified / not installed: open the web version (known sites, or fail cleanly on web search).
      if (KNOWN_WEB_TARGETS[key]) {
        const web = await openUrlTool({ url: KNOWN_WEB_TARGETS[key] });
        return { ...web, via: "web", message: `${key} desktop app nahi khula; web version khola gaya hai. ${web.message || ""}`.trim() };
      }
      if (launchedUnverified) {
        const errMsg = `"${key}" launch command chala, lekin koi running process ya window nahi mila.`;
        return { ok: false, verified: false, action: actionLabel, error: errMsg };
      }
      const search = await openUrlTool({ url: `https://www.google.com/search?q=${encodeURIComponent(`${key} app download`)}` });
      const notFound = `"${key}" naam ka app nahi mila, isliye app nahi khula. Sirf web search kholi gayi hai.`;
      return { ...search, ok: false, via: "web", error: notFound, message: notFound };
    }

    throw new Error(
      `Tool or command "${actionLabel}" is unsupported or unimplemented in the desktop backend (command: "${rawText}").`
    );
  } catch (err) {
    const entry = logBackendError(actionLabel, err, { source: "main.js:tool-executor" });
    return { ok: false, action: actionLabel, error: err?.message || String(err), logEntry: entry };
  }
}

// ─────────────────────────────────────────────────────────────
//  6. GOOGLE OAUTH 2.0 LOGIN & SUBSCRIBER WHITELIST VERIFICATION
// ─────────────────────────────────────────────────────────────
const GOOGLE_OAUTH_CLIENT_ID =
  "120849505498-ifn3t2rqv2g080fli8vl5umb51esnlgl.apps.googleusercontent.com";
const GOOGLE_CLIENT_ID_RE = /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;
const DEFAULT_WHITELIST_EMAILS = [];

let currentAuthSession = null;
let activeOAuthAbort = null;

export function getGoogleOAuthClientId() {
  const envClientId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
  if (envClientId) return envClientId;
  return GOOGLE_OAUTH_CLIENT_ID.trim();
}

export function getGoogleOAuthClientSecret() {
  const fromSecrets = getSecretsStore().getSecret("GOOGLE_OAUTH_CLIENT_SECRET");
  if (fromSecrets) return fromSecrets;
  return String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim();
}

function generatePkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

async function exchangeGoogleAuthCode({ code, codeVerifier, redirectUri, clientId, clientSecret }) {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code_verifier: codeVerifier,
  });
  if (clientSecret) {
    body.set("client_secret", clientSecret);
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(10000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const errCode = data.error || `HTTP_${res.status}`;
    const errDesc = data.error_description || "Token exchange failed.";
    if (String(errDesc).toLowerCase().includes("client_secret")) {
      throw new Error(
        `Google token exchange requires your Desktop app Client Secret (${errCode}: ${errDesc}). Add GOOGLE_OAUTH_CLIENT_SECRET=<your-secret> to .env.`
      );
    }
    throw new Error(`Google token exchange failed (${errCode}): ${errDesc}`);
  }
  return data;
}

function getAuthSessionFilePath() {
  return APP_PATHS.authSession;
}

export function readAllowedUsers() {
  const whitelistPath = path.join(__dirname, "allowed_users.json");
  return readAllowedUsersFromFile(whitelistPath, {
    defaults: DEFAULT_WHITELIST_EMAILS,
    onError: (err) => logBackendError("readAllowedUsers (allowed_users.json)", err, { source: "main.js:auth" }),
  });
}

export function isEmailWhitelisted(email) {
  const whitelistPath = path.join(__dirname, "allowed_users.json");
  return isEmailWhitelistedWithFile(email, whitelistPath, {
    defaults: DEFAULT_WHITELIST_EMAILS,
    onError: (err) => logBackendError("readAllowedUsers (allowed_users.json)", err, { source: "main.js:auth" }),
  });
}

function sanitizeUserForRenderer(user) {
  if (!user || typeof user !== "object") return null;
  return {
    sub: String(user.sub || ""),
    name: String(user.name || ""),
    email: String(user.email || ""),
    avatar: String(user.avatar || ""),
    whitelisted: Boolean(user.whitelisted),
    loggedInAt: user.loggedInAt || null,
    expiresAt: user.expiresAt || null,
  };
}

function encryptTokenValue(val) {
  const s = String(val || "");
  if (!s) return "";
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable()) {
      return { enc: true, data: safeStorage.encryptString(s).toString("base64") };
    }
  } catch (err) {
    logBackendError("encryptTokenValue", err, { source: "main.js:auth" });
  }
  return s;
}

function decryptTokenValue(val) {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val === "object" && val.enc && val.data) {
    try {
      if (safeStorage && typeof safeStorage.decryptString === "function") {
        return safeStorage.decryptString(Buffer.from(String(val.data), "base64"));
      }
    } catch (err) {
      logBackendError("decryptTokenValue", err, { source: "main.js:auth" });
    }
  }
  return "";
}

function loadAuthSession() {
  try {
    const file = getAuthSessionFilePath();
    // No session file means nobody has signed in with Google yet. Do NOT create a session here:
    // that previously signed the first allowlisted email in without any Google sign-in.
    if (!fs.existsSync(file)) return null;
    const rawData = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (!rawData || typeof rawData !== "object") return null;
    const data = {
      ...rawData,
      accessToken: decryptTokenValue(rawData.accessToken),
      refreshToken: decryptTokenValue(rawData.refreshToken),
    };
    if (data.email && isEmailWhitelisted(data.email)) {
      currentAuthSession = data;
      return currentAuthSession;
    }
    if (data.email && !isEmailWhitelisted(data.email)) {
      clearAuthSession();
    }
  } catch (err) {
    logBackendError("loadAuthSession", err, { source: "main.js:auth" });
  }
  return null;
}

function saveAuthSession(userObj) {
  currentAuthSession = userObj;
  try {
    const file = getAuthSessionFilePath();
    const persisted = {
      ...userObj,
      accessToken: encryptTokenValue(userObj?.accessToken),
      refreshToken: encryptTokenValue(userObj?.refreshToken),
    };
    atomicWriteJson(file, persisted);
  } catch (err) {
    logBackendError("saveAuthSession", err, { source: "main.js:auth" });
  }
}

function clearAuthSession() {
  currentAuthSession = null;
  try {
    const file = getAuthSessionFilePath();
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  } catch (err) {
    logBackendError("clearAuthSession", err, { source: "main.js:auth" });
  }
}

async function fetchGoogleUserProfile(accessToken) {
  const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google UserInfo HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }
  const info = await res.json();
  if (!info || !info.email) {
    throw new Error("Google profile response did not include an email address.");
  }
  if (info.email_verified !== true) {
    throw new Error("Google account email is not verified.");
  }
  return {
    sub: String(info.sub || ""),
    name: String(info.name || info.given_name || info.email.split("@")[0]),
    email: String(info.email).trim(),
    avatar: String(info.picture || ""),
  };
}

async function performGoogleOAuthLogin() {
  if (typeof activeOAuthAbort === "function") {
    activeOAuthAbort();
    activeOAuthAbort = null;
  }

  const clientId = getGoogleOAuthClientId();
  if (!GOOGLE_CLIENT_ID_RE.test(clientId)) {
    const err = new Error(
      `Invalid Google OAuth Client ID format ("${clientId || "empty"}"). Expected *.apps.googleusercontent.com.`
    );
    logBackendError("google-login (Invalid Client ID)", err, { source: "main.js:auth" });
    return { ok: false, error: err.message };
  }

  const expectedState = crypto.randomBytes(16).toString("hex");
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const clientSecret = getGoogleOAuthClientSecret();

  return new Promise((resolve) => {
    let settled = false;
    let server = null;
    let timeoutTimer = null;
    let redirectUri = "";

    const cleanup = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (server) {
        try {
          server.close();
        } catch (err) {
          console.warn("[oauth] local callback server close failed:", err?.message || err);
        }
        server = null;
      }
      if (activeOAuthAbort === abortPending) {
        activeOAuthAbort = null;
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
      } catch (err) {
        console.warn("[oauth] could not restore app window:", err?.message || err);
      }
      resolve(result);
    };

    const abortPending = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ok: false, cancelled: true, error: "Previous Google sign-in attempt was superseded." });
    };
    activeOAuthAbort = abortPending;

    const handleOAuthCode = async (code) => {
      try {
        if (!code) {
          throw new Error("Google OAuth did not return an authorization code.");
        }
        const tokenData = await exchangeGoogleAuthCode({
          code,
          codeVerifier,
          redirectUri,
          clientId,
          clientSecret,
        });
        const profile = await fetchGoogleUserProfile(tokenData.access_token);

        if (!isEmailWhitelisted(profile.email)) {
          const msg = "Subscription required. Contact administrator.";
          logBackendError(
            `google-login (Whitelist Rejected: ${profile.email})`,
            new Error(`${msg} (Attempted user: ${profile.email})`),
            { source: "main.js:whitelist" }
          );
          clearAuthSession();
          finish({
            ok: false,
            unauthorized: true,
            email: profile.email,
            name: profile.name,
            avatar: profile.avatar,
            error: msg,
          });
          return;
        }

        const sameUser =
          currentAuthSession &&
          String(currentAuthSession.email || "").trim().toLowerCase() === profile.email.toLowerCase();
        const userSession = {
          ...profile,
          accessToken: String(tokenData.access_token || ""),
          refreshToken: String(tokenData.refresh_token || (sameUser ? currentAuthSession.refreshToken : "") || ""),
          expiresAt: Date.now() + Math.max(60, Number(tokenData.expires_in || 3600)) * 1000,
          whitelisted: true,
          loggedInAt: new Date().toISOString(),
        };
        saveAuthSession(userSession);
        finish({ ok: true, user: sanitizeUserForRenderer(userSession) });
      } catch (err) {
        logBackendError("google-login (Token Exchange / Profile)", err, { source: "main.js:auth" });
        finish({ ok: false, error: err?.message || String(err) });
      }
    };

    let callbackHandled = false;
    server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname === "/oauth2callback" || reqUrl.pathname === "/") {
          if (callbackHandled) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<html><body style='background:#04080e;color:#94a3b8;font-family:sans-serif;display:grid;place-items:center;height:100vh'><div>OAuth callback already handled. You can close this tab.</div></body></html>");
            return;
          }
          callbackHandled = true;
          const errParam = reqUrl.searchParams.get("error");
          const errDesc = reqUrl.searchParams.get("error_description");
          const code = reqUrl.searchParams.get("code") || "";
          const state = reqUrl.searchParams.get("state") || "";

          try {
            if (server) {
              server.close();
              server = null;
            }
          } catch { /* ignore */ }

          if (errParam) {
            const detail = errDesc ? `${errParam}: ${errDesc}` : errParam;
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<html><body style='background:#04080e;color:#f87171;font-family:sans-serif;display:grid;place-items:center;height:100vh'><div>Google login failed or was denied. You can close this tab and return to Delshiv AI.</div></body></html>");
            const err = new Error(`Google OAuth error (${detail}) [client_id=${clientId}, redirect_uri=${redirectUri}]`);
            logBackendError("google-login (OAuth Callback)", err, { source: "main.js:auth" });
            finish({ ok: false, error: err.message });
            return;
          }

          if (state !== expectedState) {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<html><body style='background:#04080e;color:#f87171;font-family:sans-serif;display:grid;place-items:center;height:100vh'><div>OAuth state mismatch. Please retry sign-in from Delshiv AI.</div></body></html>");
            const err = new Error("Google OAuth state verification failed (possible stale callback tab).");
            logBackendError("google-login (State Mismatch)", err, { source: "main.js:auth" });
            finish({ ok: false, error: err.message });
            return;
          }

          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<html><body style='background:#04080e;color:#4ade80;font-family:sans-serif;display:grid;place-items:center;height:100vh'><div>Sign-in complete! You can close this browser tab and return to Delshiv AI.</div></body></html>");
          void handleOAuthCode(code);
          return;
        }

        res.writeHead(404);
        res.end();
      } catch (err) {
        logBackendError("google-login (Callback Server)", err, { source: "main.js:auth" });
        finish({ ok: false, error: err?.message || String(err) });
      }
    });

    server.on("error", (err) => {
      logBackendError("google-login (OAuth Server Error)", err, { source: "main.js:auth" });
      finish({ ok: false, error: err?.message || String(err) });
    });

    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      if (!port) {
        const err = new Error("Failed to bind local OAuth loopback port on 127.0.0.1.");
        logBackendError("google-login (Server Listen)", err, { source: "main.js:auth" });
        finish({ ok: false, error: err.message });
        return;
      }

      redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
      const authParams = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile https://www.googleapis.com/auth/gmail.readonly",
        access_type: "offline",
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state: expectedState,
        prompt: "select_account consent",
      });
      const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`;

      timeoutTimer = setTimeout(() => {
        const timeoutErr = new Error(
          `Google sign-in timed out waiting for loopback callback (${redirectUri}). If the browser showed "Error 401: invalid_client", verify that OAuth Client ID "${clientId}" is active in Google Cloud Console (Desktop app).`
        );
        logBackendError("google-login (Timeout / Browser Error)", timeoutErr, { source: "main.js:auth" });
        finish({ ok: false, error: timeoutErr.message });
      }, 120000);

      shell.openExternal(authUrl).catch((err) => {
        logBackendError("google-login (shell.openExternal)", err, { source: "main.js:auth" });
        finish({ ok: false, error: err?.message || String(err) });
      });
    });
  });
}

let clipWatchTimer = null;

if (ipcMain && (!app || gotSingleInstanceLock)) {
  // Authenticated means: a session exists AND it was created by a Google sign-in that passed the
  // allowlist AND the account is still on the allowlist right now (checked every few seconds).
  // A revoked account loses its session immediately.
  let authCheckCache = { at: 0, email: "", ok: false };
  const AUTH_CHECK_TTL_MS = 5000;
  // Google sign-in gate is switched off for now (Gmail authorization removed). Set to false to restore the gate.
  const GOOGLE_AUTH_GATE_ENABLED = false;
  const isAuthenticated = () => {
    if (!GOOGLE_AUTH_GATE_ENABLED) return true;
    const user = currentAuthSession || loadAuthSession();
    if (!user || !user.email || user.whitelisted !== true) return false;
    const email = String(user.email).trim().toLowerCase();
    const now = Date.now();
    if (authCheckCache.email === email && now - authCheckCache.at < AUTH_CHECK_TTL_MS) return authCheckCache.ok;
    const ok = isEmailWhitelisted(email);
    if (!ok) {
      logBackendError(`auth (revoked: ${email})`, new Error("Account is no longer on the allowlist; session cleared."), { source: "main.js:auth" });
      clearAuthSession();
    }
    authCheckCache = { at: now, email, ok };
    return ok;
  };
  const requireAuth = (fn) => async (evt, ...args) => {
    if (!isAuthenticated()) {
      return {
        ok: false,
        unauthorized: true,
        error: "Authentication required. Please sign in with an authorized Google account.",
      };
    }
    return await fn(evt, ...args);
  };

  ipcMain.handle("google-login", async () => {
    return await performGoogleOAuthLogin();
  });

  ipcMain.handle("get-current-user", () => {
    const authed = isAuthenticated();
    return {
      ok: true,
      authenticated: authed,
      user: authed ? sanitizeUserForRenderer(currentAuthSession) : null,
    };
  });

  ipcMain.handle("logout", () => {
    clearAuthSession();
    return { ok: true };
  });

  ipcMain.handle("delshiv:get-error-logs", () => (isAuthenticated() ? errorLogs : []));

  ipcMain.handle("delshiv:clear-error-logs", () => {
    if (!isAuthenticated()) return { ok: false, unauthorized: true, logs: [] };
    errorLogs.length = 0;
    return { ok: true, logs: [] };
  });

  ipcMain.handle("delshiv:log-error", (_evt, rawPayload = {}) => {
    try {
      const payload = rawPayload && typeof rawPayload === "object" ? rawPayload : { message: String(rawPayload || "") };
      const action = payload.action || payload.tool_name || payload.failed_step || "Renderer Operation";
      const msg = payload.message || payload.technical_message || "Application error";
      const errObj = new Error(msg);
      if (payload.stack) {
        errObj.stack = String(payload.stack);
      }
      return logBackendError(action, errObj, {
        source: payload.source || payload.module || "renderer",
        stack: payload.stack,
      });
    } catch (err) {
      return logBackendError("delshiv:log-error", err);
    }
  });

  // The Gemini key never leaves the main process. The renderer only learns whether a key exists
  // and a masked preview; every Gemini request is made here (delshiv:gemini-generate, live-*).
  ipcMain.handle("delshiv:get-api-key", requireAuth(() => {
    const key = readStoredApiKey();
    return {
      ok: true,
      hasKey: Boolean(key),
      masked: key ? `${key.slice(0, 4)}...${key.slice(-4)}` : "",
    };
  }));

  const GEMINI_MODEL_RE = /^(models\/)?[a-z0-9][a-z0-9._-]{2,80}$/i;
  ipcMain.handle("delshiv:gemini-generate", requireAuth(async (_evt, opts = {}) => {
    const model = String(opts?.model || "").trim();
    if (!GEMINI_MODEL_RE.test(model)) return { ok: false, status: 0, errorCode: "BAD_MODEL", error: "Invalid model name." };
    const body = opts?.body && typeof opts.body === "object" ? opts.body : null;
    if (!body) return { ok: false, status: 0, errorCode: "BAD_BODY", error: "Request body is required." };
    const key = readStoredApiKey();
    if (!key) return { ok: false, status: 0, errorCode: "NO_API_KEY", error: "Gemini API Key missing." };
    const timeoutMs = Math.min(120000, Math.max(3000, Number(opts?.timeoutMs) || 15000));
    const bareModel = model.replace(/^models\//, "");
    try {
      // If the requested model was retired (404 "not found"), move on to the known-good list
      // instead of failing the whole chat turn.
      const candidates = [bareModel, ...GEMINI_MODELS.filter((m) => m !== bareModel)];
      let res = null;
      let rawText = "";
      let usedModel = bareModel;
      for (const candidate of candidates) {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        rawText = await res.text();
        usedModel = candidate;
        if (res.status !== 404) break;
        logBackendError(`gemini-generate [${candidate} not found, trying next model]`, new Error(rawText.slice(0, 200)), { source: "main.js:gemini-generate" });
      }
      return { ok: res.ok, status: res.status, rawText, usedModel, fallbackFrom: usedModel !== bareModel ? bareModel : undefined };
    } catch (err) {
      const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
      return {
        ok: false,
        status: 0,
        errorCode: timedOut ? "MODEL_TIMEOUT" : "MODEL_FETCH_ERROR",
        error: timedOut ? `Request timed out after ${timeoutMs}ms` : (err?.message || String(err)),
      };
    }
  }));

  // Gemini Live (voice) socket, relayed through the main process so the key stays here.
  // The renderer opens a session, sends JSON text frames, and receives events on delshiv:live-event.
  const liveSessions = new Map();
  let liveSessionSeq = 0;
  ipcMain.handle("delshiv:live-open", requireAuth(async (evt) => {
    const key = readStoredApiKey();
    if (!key) return { ok: false, error: "Gemini API Key missing." };
    if (typeof WebSocket !== "function") return { ok: false, error: "WebSocket is not available in the backend runtime." };
    const id = `live-${++liveSessionSeq}`;
    const sender = evt.sender;
    const emit = (payload) => {
      try {
        if (!sender.isDestroyed()) sender.send("delshiv:live-event", { id, ...payload });
      } catch { /* window closed */ }
    };
    let sock;
    try {
      sock = new WebSocket(
        `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`
      );
    } catch (err) {
      return { ok: false, error: err?.message || "WebSocket constructor failed" };
    }
    liveSessions.set(id, sock);
    const cleanupOnSenderDestroy = () => {
      const active = liveSessions.get(id);
      if (active) {
        liveSessions.delete(id);
        try { active.close(); } catch { /* ignore */ }
      }
    };
    sender.once("destroyed", cleanupOnSenderDestroy);
    sock.addEventListener("open", () => emit({ type: "open" }));
    sock.addEventListener("message", async (e) => {
      let text = e.data;
      if (typeof text !== "string") {
        text = text && typeof text.text === "function" ? await text.text() : Buffer.from(text).toString("utf8");
      }
      emit({ type: "message", data: text });
    });
    sock.addEventListener("error", (e) => emit({ type: "error", message: String(e?.message || "socket error") }));
    sock.addEventListener("close", (e) => {
      liveSessions.delete(id);
      try { sender.removeListener("destroyed", cleanupOnSenderDestroy); } catch { /* ignore */ }
      emit({ type: "close", code: e?.code ?? 1000, reason: String(e?.reason || "") });
    });
    return { ok: true, id };
  }));

  ipcMain.handle("delshiv:live-send", requireAuth((_evt, opts = {}) => {
    const sock = liveSessions.get(String(opts?.id || ""));
    if (!sock || sock.readyState !== 1) return { ok: false, error: "Live session is not open." };
    sock.send(String(opts?.data ?? ""));
    return { ok: true };
  }));

  ipcMain.handle("delshiv:live-close", requireAuth((_evt, opts = {}) => {
    const id = String(opts?.id || "");
    const sock = liveSessions.get(id);
    if (sock) {
      try { sock.close(); } catch { /* already closed */ }
      liveSessions.delete(id);
    }
    return { ok: true };
  }));

  ipcMain.handle("delshiv:get-settings", requireAuth(() => {
    const raw = readJsonSafe(APP_PATHS.settings, null);
    return {
      ok: true,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      settings: raw && typeof raw === "object" ? raw : { _schemaVersion: CURRENT_SCHEMA_VERSION, user: null, prefs: null, theme: null },
    };
  }));

  ipcMain.handle("delshiv:save-settings", requireAuth((_evt, opts = {}) => {
    try {
      const existing = readJsonSafe(APP_PATHS.settings, null) || {};
      const next = {
        ...existing,
        _schemaVersion: CURRENT_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        ...(opts.user !== undefined ? { user: opts.user } : {}),
        ...(opts.prefs !== undefined ? { prefs: opts.prefs } : {}),
        ...(opts.theme !== undefined ? { theme: opts.theme } : {}),
      };
      atomicWriteJson(APP_PATHS.settings, next);
      return { ok: true, schemaVersion: CURRENT_SCHEMA_VERSION };
    } catch (err) {
      logBackendError("delshiv:save-settings", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:get-auto-start", requireAuth(() => {
    const openAtLogin = Boolean(app && typeof app.getLoginItemSettings === "function" ? app.getLoginItemSettings().openAtLogin : false);
    return { ok: true, openAtLogin };
  }));

  ipcMain.handle("delshiv:execute-tool", requireAuth(async (_evt, payload = {}) => {
    return await handleToolOrCommandExecution(payload && typeof payload === "object" ? payload : {});
  }));

  ipcMain.handle("delshiv:stop-all-tasks", requireAuth((_evt, opts = {}) => {
    const safeOpts = opts && typeof opts === "object" ? opts : {};
    return stopAllActiveTasks(safeOpts.reason || "Task stopped by user.");
  }));

  ipcMain.handle("delshiv:run-command", requireAuth(async (_evt, opts = {}) => {
    const base = typeof opts === "string" ? { command: opts } : (opts && typeof opts === "object" ? opts : {});
    return await handleToolOrCommandExecution({ ...base, tool: "runCommand" });
  }));

  ipcMain.handle("delshiv:read-file", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "readFile" });
  }));

  ipcMain.handle("delshiv:write-file", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "writeFile" });
  }));

  ipcMain.handle("delshiv:edit-file", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "editFile" });
  }));

  ipcMain.handle("delshiv:glob-files", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "globFiles" });
  }));

  ipcMain.handle("delshiv:search-files", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "searchFiles" });
  }));

  ipcMain.handle("delshiv:move-path", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "movePath" });
  }));

  ipcMain.handle("delshiv:rename-path", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "renamePath" });
  }));

  ipcMain.handle("delshiv:copy-path", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "copyPath" });
  }));

  ipcMain.handle("delshiv:reveal-path", requireAuth(async (_evt, opts = {}) => {
    return await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "revealPath" });
  }));

  ipcMain.handle("delshiv:bg-tasks-list", requireAuth(() => {
    const pool = getBackgroundPool();
    return { ok: true, tasks: pool.listTasks({ includeFinished: true }), stats: pool.getStats() };
  }));

  ipcMain.handle("delshiv:bg-task-run", requireAuth(async (_evt, opts = {}) => {
    return await backgroundTaskTool(opts && typeof opts === "object" ? opts : {});
  }));

  ipcMain.handle("delshiv:bg-task-cancel", requireAuth((_evt, opts = {}) => {
    const safeOpts = typeof opts === "string" ? { taskId: opts } : (opts && typeof opts === "object" ? opts : {});
    return getBackgroundPool().cancelTask(safeOpts.taskId || safeOpts.id || safeOpts.name || "");
  }));

  ipcMain.handle("delshiv:bg-task-cancel-all", requireAuth(() => {
    return getBackgroundPool().cancelAllTasks();
  }));

  ipcMain.handle("delshiv:upload-analyze", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      return await getUploadAnalyzer().analyzeUpload({
        fileName: safeOpts.fileName,
        filePath: safeOpts.filePath,
        base64Data: safeOpts.base64Data,
        mimeType: safeOpts.mimeType,
      });
    } catch (err) {
      logBackendError("delshiv:upload-analyze", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:upload-remove", requireAuth(async (_evt, opts = {}) => {
    const safeOpts = typeof opts === "string" ? { id: opts } : (opts && typeof opts === "object" ? opts : {});
    return await getUploadAnalyzer().removeUpload(safeOpts.id);
  }));

  ipcMain.handle("delshiv:upload-list", requireAuth(() => {
    return { ok: true, uploads: getUploadAnalyzer().listUploads(), sandboxRoot: APP_PATHS.uploadsDir };
  }));

  ipcMain.handle("delshiv:upload-context", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      return getUploadAnalyzer().buildUploadContextForPrompt(safeOpts.uploadIds || [], safeOpts.query || "");
    } catch (err) {
      logBackendError("delshiv:upload-context", err);
      return { ok: false, usedFiles: [], promptContext: "", inlineParts: [], error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:web-search", requireAuth(async (_evt, opts = {}) => {
    return await webSearchTool(opts && typeof opts === "object" ? opts : {});
  }));

  ipcMain.handle("delshiv:open-url", requireAuth(async (_evt, opts = {}) => {
    return await openUrlTool(opts && typeof opts === "object" ? opts : {});
  }));

  ipcMain.handle("delshiv:manage-notes", requireAuth(async (_evt, opts = {}) => {
    return await manageNotesTool(opts && typeof opts === "object" ? opts : {});
  }));

  ipcMain.handle("delshiv:manage-tasks", requireAuth(async (_evt, opts = {}) => {
    return await manageTasksTool(opts && typeof opts === "object" ? opts : {});
  }));

  // ---- Live screen sharing (panel in public/index.html, logic in public/live-screen.js) ----
ipcMain.handle("delshiv:live-screen-sources", requireAuth(async () => {
  try {
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
    return {
      ok: true,
      selected: liveScreenSelection,
      screens: sources.map((s, i) => ({ index: i, id: s.id, name: String(s.name || `Screen ${i + 1}`).slice(0, 80) })),
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), screens: [] };
  }
}));

ipcMain.handle("delshiv:live-screen-select", requireAuth((_evt, opts = {}) => {
  const idx = Number(opts?.index);
  if (!Number.isInteger(idx) || idx < 0 || idx > 15) return { ok: false, error: "Invalid screen index." };
  liveScreenSelection = idx;
  return { ok: true, selected: idx };
}));

ipcMain.handle("delshiv:live-screen-save-frame", requireAuth(async (_evt, opts = {}) => {
  try {
    const b64 = String(opts?.imageBase64 || "");
    if (!b64 || b64.length > 20 * 1024 * 1024) return { ok: false, error: "Frame is missing or too large." };
    const buf = Buffer.from(b64, "base64");
    const dir = path.join(path.dirname(APP_PATHS.uploadsDir), "screenshots");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `screen_${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`);
    fs.writeFileSync(file, buf, { mode: 0o600 });
    return { ok: true, path: file, bytes: buf.length };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}));

ipcMain.handle("delshiv:copy-text", requireAuth((_evt, text) => {
    try {
      if (!clipboard || typeof clipboard.writeText !== "function") {
        throw new Error("Electron clipboard is unavailable.");
      }
      clipboard.writeText(String(text || ""));
      return { ok: true };
    } catch (err) {
      logBackendError("delshiv:copy-text", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  // ---- Clipboard Intelligence ----
  let lastClipText = "";
  let clipBusy = false;

  const runClipboardAnalysis = async (text, source) => {
    try {
      const result = await analyzeClipboardText(text, readStoredApiKey(), (model, err) =>
        logBackendError(`clipboard-intelligence [${model}]`, err, { source })
      );
      return { ok: true, result };
    } catch (err) {
      logBackendError("clipboard-intelligence", err, { source });
      return { ok: false, error: err?.message || String(err) };
    }
  };

  const pollClipboard = async () => {
    if (clipBusy) return;
    let text = "";
    try {
      text = normalizeClipboardText(clipboard.readText());
    } catch (err) {
      logBackendError("clipboard-intelligence [read]", err);
      return;
    }
    if (!text || text === lastClipText || text.length < 3) return;
    lastClipText = text;
    try { clipboardHistory?.push(text); } catch { /* ignore */ }
    clipBusy = true;
    try {
      const out = await runClipboardAnalysis(text, "clipboard-watcher");
      sendToRenderer("delshiv:clipboard-analysis", out);
      if (out.ok && Notification && Notification.isSupported()) {
        const r = out.result;
        const body = [r.action, r.translation && `→ ${r.translation}`].filter(Boolean).join("\n").slice(0, 400);
        const n = new Notification({ title: "Delshiv Clipboard AI", body: body || "Analysis ready" });
        n.on("click", () => {
          try { clipboard.writeText(r.refined); lastClipText = normalizeClipboardText(r.refined); } catch (e) { logBackendError("clipboard-notification-click", e); }
        });
        n.show();
      }
    } finally {
      clipBusy = false;
    }
  };

  // Adaptive behavior tracker + offline queue (local JSON, aggregate data only).
  try {
    const slog = (action, err) => logBackendError(action, err, { source: "adaptive-offline" });
    behavior = createBehaviorTracker({ filePath: APP_PATHS.behaviorProfile, log: slog });
    offlineQueue = createOfflineQueue({ filePath: APP_PATHS.offlineQueue, log: slog });
  } catch (err) {
    logBackendError("adaptive-offline [init]", err);
  }

  const guarded = (name, fn) => requireAuth((_evt, arg) => {
    try {
      if (!behavior || !offlineQueue) throw new Error("Adaptive/offline module is not initialised.");
      return { ok: true, ...fn(arg && typeof arg === "object" ? arg : {}) };
    } catch (err) {
      logBackendError(name, err);
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle("delshiv:behavior-record", guarded("delshiv:behavior-record", (a) => {
    if (a.kind === "message") behavior.recordMessage(a.text);
    else throw new Error(`Unknown behavior record kind "${a.kind}".`);
    return behavior.getSummary();
  }));
  ipcMain.handle("delshiv:wellbeing-status", requireAuth(() => {
    try {
      return { ok: true, status: wellbeing ? wellbeing.status() : null };
    } catch (err) {
      logBackendError("delshiv:wellbeing-status", err);
      return { ok: false, status: null, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:backup-now", requireAuth(() => {
    try {
      return backupService ? backupService.runNow() : { ok: false, error: "Backup service is not ready." };
    } catch (err) {
      logBackendError("delshiv:backup-now", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:backup-list", requireAuth(() => {
    try {
      return { ok: true, backups: backupService ? backupService.list() : [] };
    } catch (err) {
      logBackendError("delshiv:backup-list", err);
      return { ok: false, backups: [], error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:backup-details", requireAuth(() => {
    try {
      return backupService
        ? { ok: true, backups: backupService.listDetails() }
        : { ok: false, backups: [], error: "Backup service is not ready." };
    } catch (err) {
      logBackendError("delshiv:backup-details", err);
      return { ok: false, backups: [], error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:backup-restore", requireAuth((_evt, a) => {
    try {
      if (pinGuard && pinGuard.needsUnlock()) {
        return { ok: false, pinRequired: true, error: "PIN lock is active. Unlock PIN before restoring a backup." };
      }
      return backupService
        ? backupService.restore(String(a?.name || ""))
        : { ok: false, error: "Backup service is not ready." };
    } catch (err) {
      logBackendError("delshiv:backup-restore", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:app-relaunch", requireAuth(() => {
    if (app && typeof app.relaunch === "function") {
      app.relaunch();
      app.exit(0);
      return { ok: true };
    }
    return { ok: false, error: "Relaunch unavailable." };
  }));
  ipcMain.handle("delshiv:behavior-summary",guarded("delshiv:behavior-summary", () => behavior.getSummary()));
  ipcMain.handle("delshiv:behavior-reset", guarded("delshiv:behavior-reset", () => { behavior.reset(); return behavior.getSummary(); }));
  ipcMain.handle("delshiv:queue-add", guarded("delshiv:queue-add", (a) => ({ item: offlineQueue.add(a.type || "chat", a), size: offlineQueue.size() })));
  ipcMain.handle("delshiv:queue-list", guarded("delshiv:queue-list", () => ({ items: offlineQueue.list(), size: offlineQueue.size() })));
  ipcMain.handle("delshiv:queue-remove", guarded("delshiv:queue-remove", (a) => ({ removed: offlineQueue.remove(String(a.id || "")), size: offlineQueue.size() })));

  function initMemoryDb() {
    try {
      memoryDb = createMemoryDb({
        dbPath: APP_PATHS.memoryDb,
        getApiKey: () => readStoredApiKey(),
        log: (a, e) => {
          const msg = String(e?.message || e || "");
          if (/cooldown|Retrying in|HTTP 404|HTTP 429|aborted due to timeout|TimeoutError/i.test(msg)) {
            return;
          }
          logBackendError(a, e, { source: "memory-db" });
        },
      });
    } catch (err) {
      logBackendError("memory-db [init]", err);
      memoryDb = null;
    }
    return memoryDb;
  }

  initMemoryDb();
  if (memoryDb) startFileIndexing();

  try {
    pcKnowledge = createPcKnowledge({
      userDirs: {
        Desktop: getDesktopDir(),
        Documents: getSpecialUserDir("documents"),
        Downloads: getSpecialUserDir("downloads"),
      },
      knownApps: Object.keys(KNOWN_WINDOWS_APPS),
      aliasesFilePath: APP_PATHS.aliases,
      log: (a, e) => logBackendError(a, e, { source: "pc-knowledge" }),
    });
    pcKnowledge.start();
  } catch (err) {
    logBackendError("pc-knowledge [init]", err);
  }

  try {
    clipboardHistory = createClipboardHistory({ filePath: APP_PATHS.clipboardHistory, log: (a, e) => logBackendError(a, e, { source: "clipboard-history" }) });
    focusManager = createFocusManager({
      filePath: APP_PATHS.focusSession,
      onComplete: (sess) => {
        showDesktopNotification("🎯 Focus Complete", `"${sess.label}" (${sess.minutes} min) finished! Time for a break.`);
      },
      log: (a, e) => logBackendError(a, e, { source: "focus-mode" }),
    });
    pinGuard = createPinGuard({ filePath: APP_PATHS.pinLock, log: (a, e) => logBackendError(a, e, { source: "pin-guard" }) });
    wellbeing = createWellbeing({
      filePath: path.join(APP_PATHS.root, "wellbeing.json"),
      powerMonitor: electronPkg.powerMonitor,
      notify: (title, body) => showDesktopNotification(title, body),
      log: (a, e) => logBackendError(a, e, { source: "wellbeing" }),
    });
    wellbeing.start();
    backupService = createBackupService({
      rootDir: APP_PATHS.root,
      backupsDir: APP_PATHS.backups,
      snapshotDb: (dest) => (memoryDb && typeof memoryDb.snapshotTo === "function" ? memoryDb.snapshotTo(dest) : null),
      beforeRestoreDb: () => {
        try { memoryDb?.close(); } catch { /* ignore */ }
        memoryDb = null;
      },
      afterRestoreDb: () => {
        initMemoryDb();
      },
      log: (a, e) => logBackendError(a, e, { source: "backup" }),
    });
    backupService.start();
    pluginLoader = createPluginLoader({ dirs: [APP_PATHS.pluginsDir, path.join(__dirname, "plugins")], log: (a, e) => logBackendError(a, e, { source: "plugin-loader" }) });
    void pluginLoader.reload();
  } catch (err) {
    logBackendError("extra-tools [init]", err);
  }

  try {
    macroStore = createMacroStore({ filePath: APP_PATHS.macros, log: (a, e) => logBackendError(a, e, { source: "macros" }) });
  } catch (err) {
    logBackendError("macro-store [init]", err);
  }

  try {
    activityLog = createActivityLog({
      filePath: APP_PATHS.toolActivityLog,
      log: (a, e) => logBackendError(a, e, { source: "activity-log" }),
    });
  } catch (err) {
    logBackendError("activity-log [init]", err);
  }

  try {
    ruleEngine = createRuleEngine({
      filePath: APP_PATHS.rules,
      downloadsDir: getSpecialUserDir("downloads"),
      getHealth: getSystemHealthSummary,
      onTrigger: async (rule, ctx) => {
        let detail = ctx?.detail || rule.name;
        if (rule.action === "summarize_doc" && ctx?.filePath) {
          try {
            const qa = await queryDocument({ filePath: ctx.filePath, question: "", apiKey: readStoredApiKey(), resolvePath: resolveFilePath });
            detail = `${ctx.fileName}: ${String(qa.answer || "").slice(0, 260)}`;
          } catch (err) {
            logBackendError("ruleEngine [summarize_doc]", err);
          }
        }
        showDesktopNotification(`⚡ Rule: ${rule.name}`, detail);
        sendToRenderer("delshiv:rule-fired", { rule, detail });
      },
      log: (a, e) => logBackendError(a, e, { source: "rule-engine" }),
    });
    ruleEngine.start();
  } catch (err) {
    logBackendError("rule-engine [init]", err);
  }

  // Persistent scheduler: starts with the app, fires tasks missed while closed.
  try {
    scheduler = createScheduler({
      filePath: APP_PATHS.scheduledTasks,
      onDue: handleScheduledTaskDue,
      log: (action, err) => logBackendError(action, err, { source: "scheduler" }),
    });
    scheduler.start();
  } catch (err) {
    logBackendError("scheduler [autostart]", err);
  }

  // Delshiv Mind: proactive background consciousness (rules, habits, humor, memory-aware nudges).
  try {
    mindTracker = createMindTracker();
    let cachedBattery = { pct: undefined, charging: undefined, ts: 0 };
    const refreshBatteryAsync = () => {
      if (Date.now() - cachedBattery.ts < 5 * 60 * 1000) return;
      cachedBattery.ts = Date.now();
      runPowerShellDetailed(
        "Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress",
        { timeout: 4000 }
      ).then((r) => {
        if (!r?.ok || !r.stdout?.trim()) return;
        const b = JSON.parse(r.stdout.trim());
        if (Number.isFinite(Number(b?.EstimatedChargeRemaining))) {
          cachedBattery.pct = Number(b.EstimatedChargeRemaining);
          cachedBattery.charging = Number(b?.BatteryStatus) === 2;
        }
      }).catch(() => { /* ignore desktops without battery */ });
    };

    const getStorageUsedPct = () => {
      try {
        if (typeof fs.statfsSync === "function") {
          const st = fs.statfsSync(APP_PATHS.root || "C:\\");
          if (st && st.blocks > 0) {
            return Math.round(((st.blocks - st.bfree) / st.blocks) * 100);
          }
        }
      } catch { /* ignore */ }
      return undefined;
    };

    delshivMind = createMind({
      gapMin: 4,
      maxPerDay: 20,
      getContext: async () => {
        refreshBatteryAsync();
        const idleMin = Math.floor((electronPkg.powerMonitor?.getSystemIdleTime?.() || 0) / 60);
        const focusStatus = typeof focusManager?.status === "function" ? focusManager.status() : { active: false };
        const pendingList = typeof scheduler?.list === "function" ? scheduler.list() : [];
        const sessions = memoryDb && typeof memoryDb.listChatSessions === "function"
          ? memoryDb.listChatSessions(3)
          : [];
        const snap = mindTracker.getSnapshot();
        const memQuery = [snap.topic, snap.mood !== "normal" ? snap.mood : "", "routine preference project"]
          .filter(Boolean)
          .join(" ");
        const recalled = memoryDb && typeof memoryDb.recall === "function"
          ? memoryDb.recall(memQuery, 4)
          : { items: [], text: "" };

        return mindTracker.buildContext({
          idleMin,
          battery: cachedBattery.pct,
          charging: cachedBattery.charging,
          storageLowPct: getStorageUsedPct(),
          focusMode: Boolean(focusStatus?.active),
          pendingTasks: pendingList.filter((t) => t.status !== "failed").length,
          firstEverChat: Array.isArray(sessions) ? sessions.length <= 1 : false,
          memoryText: recalled?.text || "",
        });
      },
      speak: async (say, ruleId, meta) => {
        sendToRenderer("delshiv:mind-nudge", {
          ruleId,
          cat: meta.cat,
          say,
          style: meta.style,
          prompt: meta.prompt,
          memoryText: meta.memoryText || "",
          ts: Date.now(),
        });
        return true;
      },
    });

    ipcMain.handle("delshiv:mind-set-active", requireAuth(async (_evt, opts = {}) => {
      const o = opts && typeof opts === "object" ? opts : {};
      const active = Boolean(o.active);
      mindTracker.setActive(active);
      if (typeof o.busy === "boolean") mindTracker.setBusy(o.busy);
      if (typeof o.online === "boolean") mindTracker.setOnline(o.online);
      if (mindWarmupTimer) {
        clearTimeout(mindWarmupTimer);
        mindWarmupTimer = null;
      }
      if (active) {
        delshivMind.start(60_000);
        // After activation greeting finishes (~14s), run an initial gentle context check
        mindWarmupTimer = setTimeout(() => {
          mindWarmupTimer = null;
          if (mindTracker?.isActive()) void delshivMind?.tick().catch(() => {});
        }, 14_000);
      } else {
        delshivMind.stop();
      }
      return { ok: true, active, running: delshivMind.isRunning() };
    }));

    ipcMain.handle("delshiv:mind-signal", requireAuth(async (_evt, opts = {}) => {
      const o = opts && typeof opts === "object" ? opts : {};
      if (typeof o.busy === "boolean") mindTracker.setBusy(o.busy);
      if (typeof o.online === "boolean") mindTracker.setOnline(o.online);
      if (o.type === "user_message" && o.text) {
        const res = mindTracker.onUserMessage(String(o.text));
        const flags = res.flags || detectFlags(String(o.text));
        if (flags.stop) {
          delshivMind.mute(true, 30);
        }
        // Emotional, mood, or notable social signals get a timely proactive check
        if ((res.mood && res.mood !== "normal") || flags.thanked || flags.selfCritic || flags.bigDecision) {
          setTimeout(() => {
            if (mindTracker?.isActive()) void delshivMind?.tick().catch(() => {});
          }, 2200);
        }
      } else if (o.type === "tool_result") {
        mindTracker.onToolResult({ ok: o.ok !== false });
        if (o.ok === false) {
          setTimeout(() => {
            if (mindTracker?.isActive()) void delshivMind?.tick().catch(() => {});
          }, 1500);
        }
      } else if (o.type === "mute") {
        delshivMind.mute(Boolean(o.muted ?? true), Number(o.minutes) || 0);
      }
      return { ok: true, snapshot: mindTracker.getSnapshot() };
    }));

    ipcMain.handle("delshiv:mind-tick-now", requireAuth(async () => {
      if (!delshivMind) return { ok: false, fired: null };
      const fired = await delshivMind.tick();
      return { ok: true, fired, stats: delshivMind.getStats() };
    }));
  } catch (err) {
    logBackendError("delshiv-mind [init]", err);
  }

  ipcMain.handle("delshiv:memory-auto-extract", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, saved: false };
      const res = await memoryDb.learn({
        userText: safeOpts.userText || "",
        assistantText: safeOpts.assistantText || "",
        memoriesText: safeOpts.memoriesText || "",
        apiKey: readStoredApiKey(),
      });
      return { ok: res.ok !== false, ...res };
    } catch (err) {
      logBackendError("delshiv:memory-auto-extract", err);
      return { ok: false, saved: false };
    }
  }));
  ipcMain.handle("delshiv:memory-retrieve", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, items: [] };
      const recalled = memoryDb.recall(safeOpts.query || "", safeOpts.limit || 8);
      return { ok: true, items: recalled.items, text: recalled.text };
    } catch (err) {
      logBackendError("delshiv:memory-retrieve", err);
      return { ok: false, items: [] };
    }
  }));
  ipcMain.handle("delshiv:chat-search", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, items: [] };
      const items = memoryDb.searchPastChats(safeOpts.query || "", {
        excludeSessionId: safeOpts.excludeSessionId || "",
        limit: safeOpts.limit || 8,
      });
      return { ok: true, items };
    } catch (err) {
      logBackendError("delshiv:chat-search", err);
      return { ok: false, items: [] };
    }
  }));
  ipcMain.handle("delshiv:memory-rag-context", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, mode: "uninitialised", facts: [], summaries: [], pastChats: [] };
      return await memoryDb.retrieveRagContext({
        query: safeOpts.query || "",
        excludeSessionId: safeOpts.excludeSessionId || "",
        factLimit: safeOpts.factLimit || 8,
        chatLimit: safeOpts.chatLimit || 6,
      });
    } catch (err) {
      logBackendError("delshiv:memory-rag-context", err);
      return { ok: false, mode: "error", error: err?.message || String(err), facts: [], summaries: [], pastChats: [] };
    }
  }));
  ipcMain.handle("delshiv:memory-rag-stats", requireAuth(() => {
    try {
      if (!memoryDb) return { ok: false, error: "memoryDb not initialised" };
      return { ok: true, stats: memoryDb.getMemoryStats() };
    } catch (err) {
      logBackendError("delshiv:memory-rag-stats", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-reflect", requireAuth(async () => {
    try {
      if (!memoryDb) return { ok: false, error: "memoryDb not initialised" };
      return await memoryDb.reflect({ apiKey: readStoredApiKey() });
    } catch (err) {
      logBackendError("delshiv:memory-reflect", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-forget-old", requireAuth(() => {
    try {
      if (!memoryDb) return { ok: false, error: "memoryDb not initialised" };
      return memoryDb.forget(30);
    } catch (err) {
      logBackendError("delshiv:memory-forget-old", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-facts", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, items: [], stats: null };
      return {
        ok: true,
        items: memoryDb.listMemories(safeOpts.limit || 200),
        stats: memoryDb.getMemoryStats(),
      };
    } catch (err) {
      logBackendError("delshiv:memory-facts", err);
      return { ok: false, error: err?.message || String(err), items: [], stats: null };
    }
  }));
  ipcMain.handle("delshiv:memory-update-fact", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) throw new Error("memoryDb not initialised");
      return { ok: true, item: memoryDb.updateMemory(safeOpts.id, safeOpts) };
    } catch (err) {
      logBackendError("delshiv:memory-update-fact", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-delete-fact", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) throw new Error("memoryDb not initialised");
      return { ok: true, removed: memoryDb.deleteMemory(safeOpts.id) };
    } catch (err) {
      logBackendError("delshiv:memory-delete-fact", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-db-save-msg", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, error: "memoryDb not initialised" };
      if (safeOpts.sessionId) activeSessionId = String(safeOpts.sessionId);
      const saved = memoryDb.saveMessage(safeOpts);
      if (saved && memoryDb.shouldAutoSummarize(saved.sessionId)) {
        void memoryDb.summarizeSession({ sessionId: saved.sessionId, apiKey: readStoredApiKey() });
      }
      return { ok: true, saved };
    } catch (err) {
      logBackendError("delshiv:memory-db-save-msg", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-db-bootstrap", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, recentMessages: [], recentSummaries: [] };
      if (safeOpts.sessionId) activeSessionId = String(safeOpts.sessionId);
      return {
        ok: true,
        recentMessages: memoryDb.getRecentMessages(safeOpts.limit || 16),
        recentSummaries: memoryDb.getRecentSummaries(5, safeOpts.sessionId || ""),
      };
    } catch (err) {
      logBackendError("delshiv:memory-db-bootstrap", err);
      return { ok: false, recentMessages: [], recentSummaries: [] };
    }
  }));
  ipcMain.handle("delshiv:memory-db-summarize", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false };
      const sum = await memoryDb.summarizeSession({ sessionId: safeOpts.sessionId || activeSessionId, apiKey: readStoredApiKey() });
      return { ok: true, summary: sum };
    } catch (err) {
      logBackendError("delshiv:memory-db-summarize", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-db-list-sessions", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, sessions: [] };
      return { ok: true, sessions: memoryDb.listChatSessions(safeOpts.limit || 50) };
    } catch (err) {
      logBackendError("delshiv:memory-db-list-sessions", err);
      return { ok: false, sessions: [], error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-db-get-session", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, messages: [] };
      const sid = String(safeOpts.sessionId || "").trim();
      if (!sid) return { ok: false, messages: [], error: "sessionId is required" };
      return { ok: true, sessionId: sid, messages: memoryDb.getSessionMessages(sid) };
    } catch (err) {
      logBackendError("delshiv:memory-db-get-session", err);
      return { ok: false, messages: [], error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:memory-db-delete-session", requireAuth((_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!memoryDb) return { ok: false, error: "memoryDb not initialised" };
      const sid = String(safeOpts.sessionId || "").trim();
      if (!sid) return { ok: false, error: "sessionId is required" };
      return memoryDb.deleteChatSession(sid);
    } catch (err) {
      logBackendError("delshiv:memory-db-delete-session", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:pc-knowledge", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (!pcKnowledge) return { ok: false, error: "pc_knowledge not initialised" };
      if (safeOpts.refresh) await pcKnowledge.refresh();
      return { ok: true, ...pcKnowledge.getSnapshot() };
    } catch (err) {
      logBackendError("delshiv:pc-knowledge", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:understand-command", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      if (safeOpts.text) errorLogger.setLastUserCommand(safeOpts.text);
      const snapshot = pcKnowledge ? pcKnowledge.getSnapshot() : {};
      const cleaned = cleanCommandText(safeOpts.text, snapshot);
      // Active-window lookup is a PowerShell call (~1-2 s): wait at most 600 ms, use "" otherwise.
      const activeWindow = pcKnowledge
        ? await Promise.race([
            pcKnowledge.getActiveWindow().catch(() => ""),
            new Promise((resolve) => setTimeout(() => resolve(""), 600)),
          ])
        : "";
      const clip = (() => { try { return clipboard.readText(); } catch { return ""; } })();
      const parsed = await parseCommandIntent({
        cleanedText: cleaned.cleanedText,
        originalText: cleaned.originalText,
        history: Array.isArray(safeOpts.history) ? safeOpts.history : [],
        activeWindow,
        clipboardText: clip,
        snapshot,
        apiKey: readStoredApiKey(),
      });
      logCommandTrace(APP_PATHS.commandLog, {
        originalText: cleaned.originalText,
        cleanedText: cleaned.cleanedText,
        corrections: cleaned.corrections,
        intent: parsed.intent,
        tool: parsed.tool,
        confidence: parsed.confidence,
        missing_info: parsed.missing_info,
      });
      return { ok: true, ...cleaned, ...parsed, activeWindow };
    } catch (err) {
      logBackendError("delshiv:understand-command", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:read-web-page", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "readWebPage" })));
  ipcMain.handle("delshiv:clipboard-history", requireAuth(async (_evt, opts = {}) => await clipboardHistoryTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:focus-mode", requireAuth(async (_evt, opts = {}) => await focusModeTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:media-control", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "mediaControl" })));
  ipcMain.handle("delshiv:pin-lock", requireAuth(async (_evt, opts = {}) => await pinLockTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:startup-pin", async (_evt, opts = {}) => {
    const clean = opts && typeof opts === "object" ? opts : {};
    const op = String(clean.operation || "status").toLowerCase().trim();
    if (!["status", "set", "verify", "unlock"].includes(op)) {
      return { ok: false, error: "Unsupported startup PIN operation." };
    }
    const res = await pinLockTool({ ...clean, operation: op });
    // Passing the startup PIN gate keeps sensitive tools unlocked for this whole app session,
    // so the user is not asked for the PIN again inside the app after 5 minutes.
    if (res?.ok && (op === "verify" || op === "unlock" || op === "set") && pinGuard) {
      pinGuard.unlockSession();
    }
    return res;
  });
  ipcMain.handle("delshiv:manage-plugins", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "managePlugins" })));
  ipcMain.handle("delshiv:clean-junk", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "cleanJunk" })));
  ipcMain.handle("delshiv:read-gmail", requireAuth(async (_evt, opts = {}) => await readGmailTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:open-file", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "openFile" })));
  ipcMain.handle("delshiv:smart-execute", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "smartExecute" })));
  ipcMain.handle("delshiv:coding-agent", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "codingAgent" })));
  ipcMain.handle("delshiv:system-health", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "systemHealth" })));
  ipcMain.handle("delshiv:network-tools", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "networkTools" })));
  ipcMain.handle("delshiv:rule-engine", requireAuth(async (_evt, opts = {}) => await ruleEngineTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:extract-text-ocr", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "extractTextFromImage" })));
  ipcMain.handle("delshiv:ollama-status", requireAuth(async () => {
    try {
      return await getOllamaStatus();
    } catch (err) {
      logBackendError("delshiv:ollama-status", err);
      return { ok: false, running: false, models: [], error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:ollama-chat", requireAuth(async (_evt, opts = {}) => {
    try {
      const safeOpts = opts && typeof opts === "object" ? opts : {};
      return await askOllama({ prompt: safeOpts.text || safeOpts.prompt, systemPrompt: safeOpts.systemPrompt, history: safeOpts.history, model: safeOpts.model });
    } catch (err) {
      logBackendError("delshiv:ollama-chat", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:organize-files", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "organizeFiles" })));
  ipcMain.handle("delshiv:memory", requireAuth(async (_evt, opts = {}) => await memoryTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:query-document", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "queryDocument" })));
  ipcMain.handle("delshiv:manage-windows", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "manageWindows" })));
  ipcMain.handle("delshiv:excel-tool", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "excelTool" })));
  ipcMain.handle("delshiv:quickbar-hide", () => {
    if (quickBarWin && !quickBarWin.isDestroyed()) quickBarWin.hide();
    return { ok: true };
  });
  ipcMain.handle("delshiv:quickbar-resize", (_evt, height) => {
    if (quickBarWin && !quickBarWin.isDestroyed()) {
      const h = Math.min(500, Math.max(82, Math.round(Number(height) || 82)));
      quickBarWin.setSize(640, h);
    }
    return { ok: true };
  });
  ipcMain.handle("delshiv:quickbar-run", requireAuth(async (_evt, text) => {
    const q = String(text || "").trim();
    if (!q) return { ok: false, error: "Empty command." };
    errorLogger.setLastUserCommand(q);
    try {
      const apiKey = readStoredApiKey();
      const snapshot = pcKnowledge ? pcKnowledge.getSnapshot() : {};
      const cleaned = cleanCommandText(q, snapshot);
      const activeWindow = pcKnowledge ? await pcKnowledge.getActiveWindow() : "";
      const parsed = await parseCommandIntent({
        cleanedText: cleaned.cleanedText,
        originalText: cleaned.originalText,
        history: [],
        activeWindow,
        clipboardText: "",
        snapshot,
        apiKey,
      });

      if (parsed?.tool && Number(parsed.confidence || 0) >= 0.7 && !parsed.missing_info) {
        const execRes = await handleToolOrCommandExecution({
          tool: parsed.tool,
          ...(parsed.args && typeof parsed.args === "object" ? parsed.args : {}),
          target: parsed.target || parsed.args?.target || q,
          rawText: q,
        });
        const reply = String(execRes?.message || execRes?.answer || execRes?.stdout || execRes?.error || "Done.").trim();
        return {
          ok: Boolean(execRes?.ok),
          reply,
          toolResult: execRes,
          error: execRes?.ok ? undefined : execRes?.error,
        };
      }

      if (apiKey) {
        for (const model of GEMINI_MODELS) {
          try {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: "You are Delshiv AI Quick Bar. Reply concisely in 1-4 lines in Hindi/Hinglish or English matching the user. No tool has run for this message, so you have NOT performed any action. Never say or imply that something was done; say it was not done and ask the user to give a clearer command." }] },
                contents: [{ role: "user", parts: [{ text: q }] }],
                generationConfig: { temperature: 0.4 },
              }),
              signal: AbortSignal.timeout(15000),
            });
            if (res.ok) {
              const data = await res.json();
              const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
              if (reply) return { ok: true, reply };
            } else {
              logBackendError(`quickbar-run [${model}]`, new Error(`HTTP ${res.status}`));
            }
          } catch (err) {
            logBackendError(`quickbar-run [${model}]`, err);
          }
        }
      }

      const local = await askOllama({ prompt: q, systemPrompt: "You are Delshiv AI Quick Bar. Reply concisely in 1-4 lines. No tool has run for this message, so you have NOT performed any action. Never say or imply that something was done; say it was not done and ask the user to give a clearer command." });
      return { ok: true, reply: `[Ollama: ${local.model}] ${local.reply}` };
    } catch (err) {
      logBackendError("quickbar-run", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:generate-report", requireAuth(async (_evt, opts = {}) => await generateReportTool(opts && typeof opts === "object" ? opts : {})));
  ipcMain.handle("delshiv:schedule-task", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "scheduleTask" })));

  // Opt-in Clipboard Intelligence: starts paused until user enables watcher or analyzes manually.
  ipcMain.handle("delshiv:analyze-clipboard", requireAuth(async (_evt, opts = {}) => {
    const safeOpts = opts && typeof opts === "object" ? opts : {};
    const text = typeof safeOpts.text === "string" ? safeOpts.text : clipboard.readText();
    return await runClipboardAnalysis(text, "manual");
  }));

  ipcMain.handle("delshiv:set-clipboard-watch", requireAuth((_evt, enabled) => {
    try {
      if (enabled && !clipWatchTimer) {
        lastClipText = normalizeClipboardText(clipboard.readText()); // don't analyze pre-existing content
        clipWatchTimer = setInterval(pollClipboard, 1000);
      } else if (!enabled && clipWatchTimer) {
        clearInterval(clipWatchTimer);
        clipWatchTimer = null;
      }
      return { ok: true, watching: Boolean(clipWatchTimer) };
    } catch (err) {
      logBackendError("delshiv:set-clipboard-watch", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:get-tavily-key-status", requireAuth(() => {
    const k = readStoredTavilyKey();
    return { ok: true, configured: Boolean(k), masked: k ? `${k.slice(0, 6)}...${k.slice(-4)}` : "" };
  }));
  ipcMain.handle("delshiv:save-tavily-key", requireAuth((_evt, key) => {
    try {
      const ok = saveStoredTavilyKey(key);
      return ok ? { ok: true, masked: `${String(key).trim().slice(0, 6)}...${String(key).trim().slice(-4)}` } : { ok: false, error: "Invalid Tavily API key." };
    } catch (err) {
      logBackendError("delshiv:save-tavily-key", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:get-cloudcode-key-status", requireAuth(() => {
    const k = readStoredCloudCodeKey();
    return { ok: true, configured: Boolean(k), masked: k ? `${k.slice(0, 8)}...${k.slice(-4)}` : "" };
  }));
  ipcMain.handle("delshiv:save-cloudcode-key", requireAuth((_evt, key) => {
    try {
      const ok = saveStoredCloudCodeKey(key);
      return ok ? { ok: true, masked: `${String(key).trim().slice(0, 8)}...${String(key).trim().slice(-4)}` } : { ok: false, error: "Invalid Cloud Code / Anthropic API key." };
    } catch (err) {
      logBackendError("delshiv:save-cloudcode-key", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:get-openrouter-key-status", requireAuth(() => {
    const k = readStoredOpenRouterKey();
    return { ok: true, configured: Boolean(k), masked: k ? `${k.slice(0, 9)}...${k.slice(-4)}` : "" };
  }));
  ipcMain.handle("delshiv:save-openrouter-key", requireAuth((_evt, key) => {
    try {
      const ok = saveStoredOpenRouterKey(key);
      return ok ? { ok: true, masked: `${String(key).trim().slice(0, 9)}...${String(key).trim().slice(-4)}` } : { ok: false, error: "Invalid OpenRouter API key." };
    } catch (err) {
      logBackendError("delshiv:save-openrouter-key", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:get-coding-agent-config", requireAuth(() => {
    return { ok: true, ...readCodingAgentConfig() };
  }));
  ipcMain.handle("delshiv:save-coding-agent-config", requireAuth((_evt, cfg = {}) => {
    try {
      const saved = saveCodingAgentConfig(cfg);
      return { ok: true, ...saved };
    } catch (err) {
      logBackendError("delshiv:save-coding-agent-config", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));
  ipcMain.handle("delshiv:fetch-page", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "fetch_page" })));
  ipcMain.handle("delshiv:youtube-transcript", requireAuth(async (_evt, opts = {}) => await handleToolOrCommandExecution({ ...(opts && typeof opts === "object" ? opts : {}), tool: "youtube_transcript" })));
  ipcMain.handle("delshiv:save-api-key", requireAuth((_evt, key) => {
    try {
      const ok = saveStoredApiKey(key);
      if (!ok) {
        return { ok: false, error: "Failed to validate or save GEMINI_API_KEY." };
      }
      if (memoryDb) {
        void memoryDb.backfillEmbeddings({ apiKey: readStoredApiKey(), batchSize: 25, maxItems: 200 }).catch((bfErr) => {
          logBackendError("memory-db [api-key-backfill]", bfErr, { source: "memory-db" });
        });
      }
      return { ok: true };
    } catch (err) {
      logBackendError("delshiv:save-api-key", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:get-remote-config", requireAuth(() => {
    const mgr = initRemoteConfig();
    return { ok: true, ...mgr.getState() };
  }));

  ipcMain.handle("delshiv:refresh-remote-config", requireAuth(async () => {
    const mgr = initRemoteConfig();
    return await mgr.refresh();
  }));

  ipcMain.handle("delshiv:updater-get-state", requireAuth(() => {
    return { ok: true, state: appUpdater ? appUpdater.getState() : { status: "idle", currentVersion: app?.getVersion?.() || "", enabled: readAutoUpdateEnabled() } };
  }));

  ipcMain.handle("delshiv:updater-check", requireAuth(async () => {
    try {
      if (!appUpdater) return { ok: false, error: "Auto-updater is not initialised." };
      const r = await appUpdater.checkNow({ manual: true });
      return { ok: r.ok !== false, ...r };
    } catch (err) {
      logBackendError("delshiv:updater-check", err, { source: "updater" });
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:updater-set-enabled", requireAuth((_evt, _enabled) => {
    try {
      const on = true;
      const existing = readJsonSafe(APP_PATHS.settings, null) || {};
      atomicWriteJson(APP_PATHS.settings, {
        ...existing,
        _schemaVersion: CURRENT_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        prefs: { ...(existing.prefs || {}), autoUpdate: on },
      });
      const st = appUpdater ? appUpdater.setEnabled(on) : null;
      return { ok: true, enabled: on, state: st };
    } catch (err) {
      logBackendError("delshiv:updater-set-enabled", err, { source: "updater" });
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:updater-install", requireAuth((_evt, choice) => {
    try {
      if (!appUpdater) return { ok: false, error: "Auto-updater is not initialised." };
      return String(choice) === "now" ? appUpdater.installNow() : appUpdater.installLater();
    } catch (err) {
      logBackendError("delshiv:updater-install", err, { source: "updater" });
      return { ok: false, error: err?.message || String(err) };
    }
  }));

  ipcMain.handle("delshiv:set-auto-start", requireAuth((_evt, _enabled) => {
    return ensureAutoStartEnabled();
  }));

  ipcMain.handle("delshiv:fetch-live-news", requireAuth(async (_evt, opts = {}) => {
    const safeOpts = opts && typeof opts === "object" ? opts : {};
    const actionName = safeOpts.query
      ? `delshiv:fetch-live-news (query="${safeOpts.query}")`
      : "delshiv:fetch-live-news";
    try {
      const { country, cc, items } = await fetchNewsWithFallback(safeOpts.query);
      if (!items.length) {
        logBackendError(actionName, new Error("RSS feed returned 0 news items."));
      }
      return { ok: true, country: country.name, country_code: cc, items };
    } catch (err) {
      logBackendError(actionName, err);
      return { ok: false, country: cachedCountry.name, country_code: cachedCountry.code, items: [], error: err.message };
    }
  }));
}

if (app && gotSingleInstanceLock) {
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
  app.whenReady()
    .then(() => {
      // Expose Delshiv's own window to Windows UI Automation. Must be called after app is ready.
      try { app.setAccessibilitySupportEnabled(true); } catch (err) { logBackendError("setAccessibilitySupportEnabled", err); }
      const curVer = typeof app.getVersion === "function" ? app.getVersion() : "1.0.0";
      const health = beginStartupHealthCheck({ guardFile: APP_PATHS.updateGuard, currentVersion: curVer });
      if (health.rollbackNeeded) {
        writeUpdateFailureReport({
          paths: APP_PATHS,
          title: `Startup Crash Loop Detected (${health.failures} failed starts on v${curVer})`,
          error: new Error(`App failed to reach healthy state ${health.failures} consecutive times after update to v${curVer}.`),
          details: health,
          reportError: (a, e) => logBackendError(a, e, { source: "updater:health" }),
        });
        if (dialog && typeof dialog.showMessageBoxSync === "function") {
          const prevLabel = health.previousVersion ? `v${health.previousVersion}` : "previous version";
          const choice = dialog.showMessageBoxSync({
            type: "error",
            buttons: [`Purane Version (${prevLabel}) Par Wapas Jayein`, "Continue Anyway"],
            defaultId: 0,
            cancelId: 1,
            title: "Delshiv AI — Update Rollback Protection",
            message: `Naya update (v${curVer}) lagatar ${health.failures} baar start hote hi crash ho gaya hai.`,
            detail: `Aapka AppData backup safe hai. Purane safe version (${prevLabel}) par wapas jane ke liye "Purane Version Par Wapas Jayein" dabayein.`,
          });
          if (choice === 0) {
            if (health.backupDir) restoreAppDataFromBackup(health.backupDir, APP_PATHS);
            if (health.rollbackUrl && shell?.openExternal) void shell.openExternal(health.rollbackUrl);
          }
        }
      }

      const migRes = runAppMigrations({
        paths: APP_PATHS,
        secretsStore: getSecretsStore(),
        appVersion: curVer,
        onError: (a, e) => logBackendError(a, e, { source: "migrations" }),
      });
      if (migRes && migRes.ok === false) {
        writeUpdateFailureReport({
          paths: APP_PATHS,
          title: "Data Migration Failed (Restored from Backup)",
          error: new Error(migRes.error || "Unknown migration error"),
          details: migRes,
          reportError: (a, e) => logBackendError(a, e, { source: "migrations" }),
        });
      }

      loadAuthSession();
      createWindow();
      initAppUpdater();
      const autoStartRes = ensureAutoStartEnabled();
      if (!autoStartRes.ok) {
        logBackendError("app.whenReady [autoStart]", new Error(autoStartRes.error || "Auto-start failed"));
      }
      void initRemoteConfig().refresh();
      startLiveScreenScan({ intervalMs: 3000 });

      if (health.rollbackNeeded) {
        setTimeout(() => {
          sendToRenderer("delshiv:update-status", {
            state: "rollback_needed",
            currentVersion: curVer,
            previousVersion: health.previousVersion,
            rollbackUrl: health.rollbackUrl,
            message: `Update v${curVer} bar-bar crash ho raha hai. Purane version (${health.previousVersion || "previous"}) par rollback karne ki salah hai.`,
          });
        }, 2500);
      }
    })
    .catch((err) => logBackendError("app.whenReady", err));

  app.on("window-all-closed", () => app.quit());

  let quitting = false;
  app.on("before-quit", async (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    try {
      stopLiveScreenScan();
      if (clipWatchTimer) {
        clearInterval(clipWatchTimer);
        clipWatchTimer = null;
      }
      try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
      try { pcKnowledge?.stop(); } catch { /* ignore */ }
      try { ruleEngine?.stop(); } catch { /* ignore */ }
      try { scheduler?.stop(); } catch { /* ignore */ }
      try {
        if (mindWarmupTimer) { clearTimeout(mindWarmupTimer); mindWarmupTimer = null; }
        delshivMind?.stop();
      } catch { /* ignore */ }
      try { focusManager?.shutdown(); } catch { /* ignore */ }
      try { behavior?.flush(); } catch { /* ignore */ }
      try { await backgroundPool?.shutdown(); } catch { /* ignore */ }
      if (memoryDb && typeof memoryDb.reflect === "function") {
        await Promise.race([
          memoryDb.reflect({ apiKey: readStoredApiKey() }).catch((e) => logBackendError("before-quit:reflect", e)),
          new Promise((r) => setTimeout(r, 3500)),
        ]);
      }
      try { memoryDb?.close(); } catch { /* ignore */ }
    } catch (err) {
      logBackendError("before-quit", err);
    } finally {
      try { appUpdater?.stop(); appUpdater?.finalizeOnQuit(); } catch (e) { logBackendError("before-quit:updater", e, { source: "updater" }); }
      app.exit(0);
    }
  });
}
