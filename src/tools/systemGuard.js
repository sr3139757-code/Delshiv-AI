// Guard for stopping processes. Windows core processes and Delshiv AI itself are never stopped,
// whatever the request, because stopping them can crash the PC or the assistant.

const CRITICAL = new Set([
  "system", "idle", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "svchost",
  "fontdrvhost", "dwm", "registry", "memory compression", "secure system", "lsaiso", "sihost",
  "explorer", "taskhostw", "audiodg", "searchhost", "startmenuexperiencehost",
]);

export function guardProcessStop({ pid, name, ownPid } = {}) {
  const n = String(name || "").trim().toLowerCase().replace(/\.exe$/, "");
  const id = Number(pid);
  if (Number.isFinite(id) && (id <= 4 || id === Number(ownPid))) {
    return { ok: false, blocked: true, error: "That is a core system or the assistant itself, so I will not stop it." };
  }
  if (n && CRITICAL.has(n)) {
    return { ok: false, blocked: true, error: `"${n}" is a core Windows process. Stopping it could freeze the PC, so I will not do it.` };
  }
  if (n && /^delshiv/.test(n)) {
    return { ok: false, blocked: true, error: "That is Delshiv AI itself, so I will not stop it from here." };
  }
  return { ok: true };
}
