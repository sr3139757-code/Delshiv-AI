// Centralized AppData Configuration & Paths for Delshiv AI.
// All user data (memory, chat DB, settings, logs, healing reports, encrypted secrets)
// is stored under Windows %APPDATA%\delshiv-ai rather than the install directory.
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const APP_ID = "delshiv-ai";
export const CURRENT_SCHEMA_VERSION = 3;
export const INSTALL_ROOT = path.resolve(__dirname, "..", "..");
export const REMOTE_CONFIG_URL = String(
  process.env.DELSHIV_REMOTE_CONFIG_URL ||
    "https://raw.githubusercontent.com/sr3139757-code/Delshiv-AI/main/remote-config.json"
).trim();

export function getUserDataDir() {
  const override = String(process.env.DELSHIV_DATA_DIR || "").trim();
  if (override) return path.resolve(override);
  const base =
    process.env.APPDATA ||
    (process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support")
      : path.join(os.homedir(), ".config"));
  return path.join(base, APP_ID);
}

export function getUploadsSandboxDir(rootDir = getUserDataDir()) {
  const override = String(process.env.DELSHIV_UPLOADS_DIR || "").trim();
  if (override) return path.resolve(override);
  const oneDriveDocsKo = path.join(os.homedir(), "OneDrive", "문서");
  if (fs.existsSync(oneDriveDocsKo)) {
    return path.join(oneDriveDocsKo, "Delshiv AI Data", "uploads");
  }
  const oneDriveDocsEn = path.join(os.homedir(), "OneDrive", "Documents");
  if (fs.existsSync(oneDriveDocsEn)) {
    return path.join(oneDriveDocsEn, "Delshiv AI Data", "uploads");
  }
  const stdDocs = path.join(os.homedir(), "Documents");
  if (fs.existsSync(stdDocs)) {
    return path.join(stdDocs, "Delshiv AI Data", "uploads");
  }
  return path.join(path.resolve(rootDir), "uploads");
}

export function buildAppPaths(baseDir = getUserDataDir()) {
  const root = path.resolve(baseDir);
  const logsDir = path.join(root, "logs");
  const isCustomBase = Boolean(process.env.DELSHIV_DATA_DIR) || root !== path.resolve(getUserDataDir());
  return {
    root,
    uploadsDir: isCustomBase ? path.join(root, "uploads") : getUploadsSandboxDir(root),
    backups: path.join(root, "backups"),
    logsDir,
    errorsLog: path.join(logsDir, "errors.jsonl"),
    healHistoryLog: path.join(logsDir, "heal-history.jsonl"),
    updaterLog: path.join(logsDir, "updater.jsonl"),
    healReportsDir: path.join(logsDir, "reports"),
    healSnapshotsDir: path.join(logsDir, "snapshots"),
    toolActivityLog: path.join(root, "tool_activity.jsonl"),
    commandLog: path.join(root, "command_log.jsonl"),
    memoryDb: path.join(root, "delshiv_memory.db"),
    memoriesJson: path.join(root, "memories.json"),
    notesTasks: path.join(root, "notes_tasks.json"),
    macros: path.join(root, "macros.json"),
    rules: path.join(root, "rules.json"),
    scheduledTasks: path.join(root, "scheduled_tasks.json"),
    behaviorProfile: path.join(root, "behavior_profile.json"),
    offlineQueue: path.join(root, "offline_queue.json"),
    aliases: path.join(root, "aliases.json"),
    clipboardHistory: path.join(root, "clipboard_history.json"),
    focusSession: path.join(root, "focus_session.json"),
    authSession: path.join(root, "auth_session.json"),
    pinLock: path.join(root, "pin_lock.json"),
    settings: path.join(root, "settings.json"),
    secrets: path.join(root, "secrets.json"),
    schemaMeta: path.join(root, "schema_meta.json"),
    updateGuard: path.join(root, "update_guard.json"),
    remoteConfig: path.join(root, "remote_config.json"),
    legacyEnv: path.join(root, ".env"),
    reportsDir: path.join(root, "reports"),
    pluginsDir: path.join(root, "plugins"),
    legacyMemoryFlag: path.join(root, "legacy_memory_migrated.flag"),
  };
}

export const APP_PATHS = buildAppPaths();

// Mouse / keyboard automation tuning. Every value can be overridden with an environment
// variable named DELSHIV_AUTO_<UPPER_SNAKE_NAME>, e.g. DELSHIV_AUTO_SETTLE_MS=50.
// The on/off switch is DELSHIV_MOUSE_AUTOMATION=0 (or "false"). Restart the app after changes.
export const AUTOMATION_DEFAULTS = Object.freeze({
  enabled: true,              // master kill switch for all mouse actions
  cornerMarginPx: 2,          // failsafe: cursor within this many px of any screen corner aborts
  physicalMoveThresholdPx: 35,// cursor jumped this far between steps => user is moving the mouse
  settleMs: 10,               // pause after a move before verifying/clicking
  verifyTolerancePx: 2,       // accepted distance between cursor and target before clicking
  verifyRetries: 2,           // correction moves attempted before the click is cancelled
  clickMoveSec: 0,            // move duration before a click (0 = jump straight to the target)
  helper: true,               // keep one warm PowerShell helper (no process start per action)
  correctionMoveSec: 0.08,    // duration of a correction move
  minMoveSec: 0.08,           // shortest allowed move
  longMoveDistancePx: 200,    // moves longer than this get at least longMoveMinSec
  longMoveMinSec: 0.25,
  stepsPerSec: 30,            // interpolation density
  stepsMin: 8,
  stepsMax: 45,
  minStepMs: 8,               // smallest delay between interpolation steps
  psTimeoutMs: 15000,         // timeout for one cursor PowerShell call
});

export function getAutomationConfig(env = process.env) {
  const cfg = { ...AUTOMATION_DEFAULTS };
  const onOff = String(env.DELSHIV_MOUSE_AUTOMATION ?? "").trim().toLowerCase();
  if (onOff === "0" || onOff === "false" || onOff === "off") cfg.enabled = false;
  if (onOff === "1" || onOff === "true" || onOff === "on") cfg.enabled = true;
  for (const key of Object.keys(AUTOMATION_DEFAULTS)) {
    if (key === "enabled") continue;
    const envName = "DELSHIV_AUTO_" + key.replace(/[A-Z]/g, (c) => "_" + c).toUpperCase();
    const raw = env[envName];
    if (raw === undefined || String(raw).trim() === "") continue;
    const n = Number(raw);
    if (Number.isFinite(n)) cfg[key] = n;
  }
  return Object.freeze(cfg);
}

export function ensureAppDirectories(paths = APP_PATHS) {
  const dirs = [
    paths.root,
    paths.backups,
    paths.logsDir,
    paths.healReportsDir,
    paths.healSnapshotsDir,
    paths.reportsDir,
    paths.pluginsDir,
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}
