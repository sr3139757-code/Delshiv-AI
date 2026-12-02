// Update Safety Layer for Delshiv AI:
//  1. Pre-update AppData backup (retains strictly the latest 2 pre-update backups).
//  2. Healthy-start verification & consecutive startup crash-loop detection (2-3 crashes -> rollback path + user alert).
//  3. Backup restore helper on failed data migration or rollback.
//  4. Detailed failure report generation into AppData logs/reports + errorLogger.
import fs from "fs";
import path from "path";
import { atomicWriteJson, readJsonSafe } from "../../shared-utils.js";
import { APP_PATHS } from "../config/appConfig.js";

const MAX_PRE_UPDATE_BACKUPS = 2;
const CRASH_LOOP_THRESHOLD = 3;
const GITHUB_RELEASES_BASE = "https://github.com/sr3139757-code/Delshiv-AI/releases";

function copyTreeSafe(srcDir, destDir, { skipNames = new Set() } = {}) {
  if (!fs.existsSync(srcDir)) return 0;
  fs.mkdirSync(destDir, { recursive: true });
  let copied = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    try {
      if (entry.isDirectory()) {
        copied += copyTreeSafe(src, dest);
      } else {
        fs.copyFileSync(src, dest);
        copied++;
      }
    } catch {
      // Skip transiently locked temp files (e.g., .db-shm) without aborting backup
    }
  }
  return copied;
}

/**
 * Create a full AppData backup before installing an update, keeping only the last 2 pre-update backups.
 */
export function createPreUpdateBackup({
  paths = APP_PATHS,
  fromVersion = "",
  toVersion = "",
  keep = MAX_PRE_UPDATE_BACKUPS,
} = {}) {
  fs.mkdirSync(paths.backups, { recursive: true });
  const safeFrom = String(fromVersion || "unknown").replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeTo = String(toVersion || "next").replace(/[^a-zA-Z0-9._-]/g, "_");
  const backupDir = path.join(paths.backups, `pre-update-${safeFrom}-to-${safeTo}-${Date.now()}`);

  const copiedCount = copyTreeSafe(paths.root, backupDir, {
    skipNames: new Set(["backups", "update_guard.json"]),
  });

  // Prune older pre-update-* backups, keeping strictly the latest `keep` (default 2)
  const existing = fs
    .readdirSync(paths.backups, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith("pre-update-"))
    .map((d) => {
      const full = path.join(paths.backups, d.name);
      let mtime = 0;
      try { mtime = fs.statSync(full).mtimeMs; } catch { /* ignore */ }
      return { name: d.name, full, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime);

  const removed = [];
  for (const old of existing.slice(Math.max(1, keep))) {
    try {
      fs.rmSync(old.full, { recursive: true, force: true });
      removed.push(old.name);
    } catch { /* non-fatal */ }
  }

  return { ok: true, backupDir, copiedCount, retainedCount: Math.min(existing.length, keep), removed };
}

/**
 * Restore user data from a backup directory back into AppData.
 */
export function restoreAppDataFromBackup(backupDir, paths = APP_PATHS) {
  if (!backupDir || !fs.existsSync(backupDir)) {
    return { ok: false, error: "Backup directory not found." };
  }
  const restoredCount = copyTreeSafe(backupDir, paths.root, {
    skipNames: new Set(["backups"]),
  });
  return { ok: true, backupDir, restoredCount };
}

/**
 * Write a structured update/migration failure report into logs/reports/ and forward to errorLogger.
 */
export function writeUpdateFailureReport({
  paths = APP_PATHS,
  title = "Update / Migration Failure",
  error = null,
  details = {},
  reportError = null,
} = {}) {
  const errObj = error instanceof Error ? error : new Error(String(error || title));
  try {
    reportError?.(`updateSafety:${title}`, errObj);
  } catch { /* non-fatal */ }

  try {
    fs.mkdirSync(paths.healReportsDir, { recursive: true });
    const filePath = path.join(paths.healReportsDir, `update-failure-${Date.now()}.md`);
    const md = [
      `# 🚨 Delshiv AI Update Safety Report`,
      ``,
      `**Time:** ${new Date().toISOString()}`,
      `**Issue:** ${title}`,
      `**Message:** ${errObj.message}`,
      ``,
      `## Details`,
      "```json",
      JSON.stringify(details, null, 2),
      "```",
      ``,
      `## Stack Trace`,
      "```",
      errObj.stack || errObj.message,
      "```",
      ``,
    ].join("\n");
    fs.writeFileSync(filePath, md, "utf-8");
    return { ok: true, reportPath: filePath };
  } catch {
    return { ok: false };
  }
}

export function getRollbackReleaseUrl(previousVersion) {
  const clean = String(previousVersion || "").replace(/^v/i, "").trim();
  return clean ? `${GITHUB_RELEASES_BASE}/tag/v${clean}` : GITHUB_RELEASES_BASE;
}

/**
 * Record an incoming update installation right before quitAndInstall() runs.
 */
export function markPendingUpdate({
  guardFile = APP_PATHS.updateGuard,
  fromVersion = "",
  toVersion = "",
  backupDir = "",
} = {}) {
  const cur = readJsonSafe(guardFile, null) || {};
  const next = {
    ...cur,
    lastKnownGoodVersion: cur.lastKnownGoodVersion || fromVersion || "",
    pendingUpdate: {
      fromVersion: String(fromVersion || ""),
      toVersion: String(toVersion || ""),
      backupDir: String(backupDir || ""),
      at: new Date().toISOString(),
    },
    lastBackupDir: String(backupDir || cur.lastBackupDir || ""),
    consecutiveBootFailures: 0,
  };
  atomicWriteJson(guardFile, next);
  return next;
}

/**
 * Called at the very start of app.whenReady() BEFORE window creation.
 * Increments consecutiveBootFailures for a new/unverified version and detects crash loops (>= 3).
 */
export function beginStartupHealthCheck({
  guardFile = APP_PATHS.updateGuard,
  currentVersion = "",
  crashThreshold = CRASH_LOOP_THRESHOLD,
} = {}) {
  const cur = readJsonSafe(guardFile, null) || {
    lastKnownGoodVersion: currentVersion,
    consecutiveBootFailures: 0,
  };

  const pending = cur.pendingUpdate || null;
  const isNewOrUnverified =
    Boolean(pending) ||
    (cur.lastKnownGoodVersion && currentVersion && cur.lastKnownGoodVersion !== currentVersion) ||
    Boolean(cur.verifyingVersion && cur.verifyingVersion === currentVersion && Number(cur.consecutiveBootFailures || 0) > 0);

  if (!isNewOrUnverified) {
    atomicWriteJson(guardFile, {
      ...cur,
      lastKnownGoodVersion: cur.lastKnownGoodVersion || currentVersion,
      consecutiveBootFailures: 0,
      lastBootAt: new Date().toISOString(),
    });
    return { verifying: false, rollbackNeeded: false, failures: 0, previousVersion: "" };
  }

  const failures = Number(cur.consecutiveBootFailures || 0) + 1;
  const previousVersion = String(pending?.fromVersion || cur.lastKnownGoodVersion || "").trim();
  const backupDir = String(pending?.backupDir || cur.lastBackupDir || "").trim();

  atomicWriteJson(guardFile, {
    ...cur,
    verifyingVersion: currentVersion,
    consecutiveBootFailures: failures,
    lastBootAt: new Date().toISOString(),
  });

  const rollbackNeeded = failures >= crashThreshold;
  return {
    verifying: true,
    rollbackNeeded,
    failures,
    currentVersion,
    previousVersion,
    backupDir,
    rollbackUrl: getRollbackReleaseUrl(previousVersion),
  };
}

/**
 * Called once the app has loaded its UI and survived startup stably.
 */
export function markHealthyStart({
  guardFile = APP_PATHS.updateGuard,
  currentVersion = "",
} = {}) {
  const cur = readJsonSafe(guardFile, null) || {};
  const next = {
    ...cur,
    lastKnownGoodVersion: currentVersion || cur.lastKnownGoodVersion || "",
    verifyingVersion: "",
    pendingUpdate: null,
    consecutiveBootFailures: 0,
    lastHealthyAt: new Date().toISOString(),
  };
  atomicWriteJson(guardFile, next);
  return next;
}
