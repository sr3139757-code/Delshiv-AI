// Whitelist reader & checker for allowed_users.json.
// When allowed_users.json is missing or empty, access is open (public builds).
// When allowed_users.json exists and is corrupted, it fails closed.
import fs from "node:fs";

export function readAllowedUsersFromFile(whitelistPath, { defaults = [], onError = () => {} } = {}) {
  try {
    if (!fs.existsSync(whitelistPath)) {
      return defaults.map((e) => String(e || "").trim().toLowerCase()).filter(Boolean);
    }
    const raw = fs.readFileSync(whitelistPath, "utf-8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.allowed_emails)
        ? parsed.allowed_emails
        : defaults;
    return list.map((e) => String(e || "").trim().toLowerCase()).filter(Boolean);
  } catch (err) {
    onError(err);
    return ["__corrupted_whitelist__"];
  }
}

export function isEmailWhitelistedWithFile(email, whitelistPath, opts = {}) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || !clean.includes("@")) return false;
  const allowed = readAllowedUsersFromFile(whitelistPath, opts);
  if (allowed.length === 0) return true;
  return allowed.includes(clean);
}
