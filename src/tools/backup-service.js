// Automatic backups of Delshiv's own data: settings, memory, notes, tasks, schedules and
// rules are copied into a timestamped folder under the backups directory. A backup runs
// at startup when the last one is over a day old, then once a day. Only the newest
// KEEP_LAST backups are kept. Secrets, auth and PIN files are deliberately NOT copied.
import fs from "fs";
import path from "path";

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_LAST = 7;
const CHECK_MS = 60 * 60 * 1000;

const BACKUP_FILES = [
  "settings.json",
  "memories.json",
  "notes_tasks.json",
  "scheduled_tasks.json",
  "macros.json",
  "rules.json",
  "aliases.json",
  "clipboard_history.json",
  "behavior_profile.json",
  "offline_queue.json",
  "focus_session.json",
];

export function createBackupService({ rootDir, backupsDir, log = () => {} }) {
  let timer = null;

  function listBackups() {
    if (!fs.existsSync(backupsDir)) return [];
    return fs
      .readdirSync(backupsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{8}-\d{6}$/.test(d.name))
      .map((d) => d.name)
      .sort();
  }

  function lastBackupMs() {
    const names = listBackups();
    if (!names.length) return 0;
    const newest = path.join(backupsDir, names[names.length - 1], "manifest.json");
    try {
      return JSON.parse(fs.readFileSync(newest, "utf8")).createdAt || 0;
    } catch {
      return fs.statSync(path.join(backupsDir, names[names.length - 1])).mtimeMs;
    }
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function prune() {
    const names = listBackups();
    for (const name of names.slice(0, Math.max(0, names.length - KEEP_LAST))) {
      try { fs.rmSync(path.join(backupsDir, name), { recursive: true, force: true }); } catch (err) { log("backup.prune", err); }
    }
  }

  function runBackup() {
    const name = stamp();
    const dest = path.join(backupsDir, name);
    fs.mkdirSync(dest, { recursive: true });
    const copied = [];
    const skipped = [];
    for (const file of BACKUP_FILES) {
      const src = path.join(rootDir, file);
      if (!fs.existsSync(src)) { skipped.push(file); continue; }
      try {
        fs.copyFileSync(src, path.join(dest, file));
        copied.push(file);
      } catch (err) {
        skipped.push(file);
        log("backup.copy " + file, err);
      }
    }
    const manifest = { createdAt: Date.now(), copied, skipped, note: "secrets, auth and PIN files are never copied" };
    fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    prune();
    return { ok: true, name, dir: dest, copiedCount: copied.length, skipped };
  }

  function maybeRunDue() {
    try {
      if (Date.now() - lastBackupMs() >= DAY_MS) runBackup();
    } catch (err) {
      log("backup.due", err);
    }
  }

  return {
    start() {
      fs.mkdirSync(backupsDir, { recursive: true });
      maybeRunDue();
      if (!timer) timer = setInterval(maybeRunDue, CHECK_MS);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    runNow: runBackup,
    list: () => listBackups(),
  };
}
