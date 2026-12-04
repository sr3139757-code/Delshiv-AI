// Guard and output shaping for the PowerShell (runCommand) tool.
// classifyRisk in safety-guard.js still asks for confirmation on risky commands.
// This layer adds a hard stop for commands that can destroy the system or disks,
// and keeps very long output from flooding the conversation.

const HARD_BLOCK = [
  { re: /\bformat(\.com)?\s+[a-z]:/i, why: "formatting a drive" },
  { re: /\bdiskpart\b/i, why: "disk partitioning" },
  { re: /\bbcdedit\b/i, why: "boot configuration" },
  { re: /\bcipher\s+\/w/i, why: "wiping free disk space" },
  { re: /\bclear-disk\b|\bremove-partition\b|\binitialize-disk\b/i, why: "disk partitioning" },
  { re: /\bRemove-Item\b[^\n]*\s[a-z]:\\?(\s|$|['"])/i, why: "deleting a whole drive" },
  { re: /\brm\s+-rf\s+\/(\s|$)/i, why: "deleting the system root" },
  { re: /\breg\s+(delete|add)\s+"?HKLM\\(SYSTEM|SOFTWARE\\Microsoft\\Windows NT)/i, why: "changing core system registry keys" },
  { re: /\bStop-Computer\b|\bRestart-Computer\b/i, why: "restarting or shutting down the PC" },
  { re: /\bDisable-WindowsOptionalFeature\b|\bSet-MpPreference\b[^\n]*-DisableRealtimeMonitoring/i, why: "turning off Windows security" },
];

export function guardCommand(command) {
  const cmd = String(command || "");
  for (const rule of HARD_BLOCK) {
    if (rule.re.test(cmd)) {
      return { ok: false, blocked: true, error: `Blocked for safety: ${rule.why}. I will not run this command.` };
    }
  }
  return { ok: true };
}

// Keep the head and tail of long output so the start and the final result are both visible.
export function shapeOutput(text, max = 8000) {
  const s = String(text || "");
  if (s.length <= max) return { text: s, truncated: false, totalChars: s.length };
  const half = Math.floor(max / 2);
  return {
    text: `${s.slice(0, half)}\n...[${s.length - max} characters left out]...\n${s.slice(-half)}`,
    truncated: true,
    totalChars: s.length,
  };
}
