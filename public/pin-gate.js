/* Delshiv AI - Futuristic Startup PIN Gate (Create once, permanent thereafter).
 * Uses window.delshivHost.startupPin (scrypt-256 vault in pin_lock.json) with a
 * localStorage SHA-256 fallback when previewed outside Electron.
 */
(function () {
  "use strict";

  const PIN_LEN = 6;
  const LOCAL_KEY = "delshiv_local_pin_hash_v1";
  const TAU = Math.PI * 2;

  const gate = document.getElementById("pinGateOverlay");
  const ringCvs = document.getElementById("pinRingCanvas");
  const titleTop = document.getElementById("pinTitleTop");
  const titleSub = document.getElementById("pinTitleSub");
  const hintEl = document.getElementById("pinHintText");
  const labelEl = document.getElementById("pinCenterLabel");
  const slotsEl = document.getElementById("pinSlots");
  const msgEl = document.getElementById("pinStatusMsg");
  const keypadEl = document.getElementById("pinKeypad");
  const modeValEl = document.getElementById("pinTeleMode");
  const vaultValEl = document.getElementById("pinTeleVault");
  const attemptsValEl = document.getElementById("pinTeleAttempts");
  const matchValEl = document.getElementById("pinMatchPct");
  const pipsEl = document.getElementById("pinAttemptPips");
  const clockEl = document.getElementById("pinFooterClock");
  const bar1El = document.getElementById("pinBar1");
  const bar2El = document.getElementById("pinBar2");
  const bar3El = document.getElementById("pinBar3");

  if (!gate || !slotsEl || !keypadEl) return;

  let mode = "checking"; // "checking" | "create" | "confirm" | "verify" | "unlocked"
  let firstPin = "";
  let digits = "";
  let busy = false;
  let attemptsLeft = 5;
  let raf = 0;
  let granted = false;
  let errorFlash = 0;

  /* ------------------------------ theme colour ------------------------------ */
  function hexToRgb(hex, fb) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return fb;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const accentRgb = () => hexToRgb((window.__delshivThemeColors || {}).cyan, [34, 211, 238]);
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;

  /* ------------------------------ storage bridge ------------------------------ */
  async function sha256Hex(str) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("delshiv:" + str));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function apiStatus() {
    if (window.delshivHost?.startupPin) {
      return await window.delshivHost.startupPin({ operation: "status" });
    }
    const saved = localStorage.getItem(LOCAL_KEY);
    return { ok: true, enabled: Boolean(saved), unlocked: !saved, lockoutRemainingSec: 0 };
  }

  async function apiSet(pin) {
    if (window.delshivHost?.startupPin) {
      return await window.delshivHost.startupPin({ operation: "set", pin });
    }
    localStorage.setItem(LOCAL_KEY, await sha256Hex(pin));
    return { ok: true, enabled: true };
  }

  async function apiVerify(pin) {
    if (window.delshivHost?.startupPin) {
      return await window.delshivHost.startupPin({ operation: "verify", pin });
    }
    const saved = localStorage.getItem(LOCAL_KEY);
    const ok = Boolean(saved) && (await sha256Hex(pin)) === saved;
    return ok ? { ok: true, unlocked: true } : { ok: false, error: "Incorrect PIN." };
  }

  /* ------------------------------ UI rendering ------------------------------ */
  function renderSlots() {
    const cells = slotsEl.querySelectorAll(".pin-slot");
    cells.forEach((cell, i) => {
      const filled = i < digits.length;
      cell.classList.toggle("filled", filled);
      cell.classList.toggle("active", i === digits.length && !busy && !granted);
      cell.textContent = filled ? "•" : "";
    });
  }

  function renderPips() {
    if (!pipsEl) return;
    const pips = pipsEl.querySelectorAll("i");
    pips.forEach((p, i) => p.classList.toggle("on", i < attemptsLeft));
    if (attemptsValEl) attemptsValEl.textContent = `${attemptsLeft} / 5`;
  }

  function setMessage(text, kind = "") {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = "pin-status-msg" + (kind ? " " + kind : "");
  }

  function setMode(nextMode) {
    mode = nextMode;
    digits = "";
    renderSlots();
    if (nextMode === "create") {
      if (titleTop) titleTop.textContent = "PASSCODE";
      if (titleSub) titleSub.textContent = "INITIALIZE";
      if (hintEl) hintEl.textContent = "Create a permanent 6-digit passcode to secure Delshiv AI.";
      if (labelEl) labelEl.textContent = "CREATE PASSCODE";
      if (modeValEl) modeValEl.textContent = "FIRST-TIME SETUP";
      if (vaultValEl) vaultValEl.textContent = "UNCONFIGURED";
      setMessage("ENTER NEW 6-DIGIT PASSCODE");
    } else if (nextMode === "confirm") {
      if (titleTop) titleTop.textContent = "PASSCODE";
      if (titleSub) titleSub.textContent = "CONFIRMATION";
      if (hintEl) hintEl.textContent = "Re-enter your 6-digit passcode to lock it permanently.";
      if (labelEl) labelEl.textContent = "CONFIRM PASSCODE";
      if (modeValEl) modeValEl.textContent = "VERIFYING MATCH";
      setMessage("RE-ENTER PASSCODE TO CONFIRM");
    } else if (nextMode === "verify") {
      if (titleTop) titleTop.textContent = "PASSCODE";
      if (titleSub) titleSub.textContent = "OVERRIDE";
      if (hintEl) hintEl.textContent = "Enter your 6-digit passcode to initialize neural core.";
      if (labelEl) labelEl.textContent = "PASSCODE";
      if (modeValEl) modeValEl.textContent = "ARMED";
      if (vaultValEl) vaultValEl.textContent = "LOCKED";
      setMessage("AWAITING CREDENTIALS");
    }
  }

  function triggerShake() {
    slotsEl.classList.remove("shake");
    void slotsEl.offsetWidth;
    slotsEl.classList.add("shake");
    errorFlash = 1;
  }

  function unlockSuccess() {
    granted = true;
    mode = "unlocked";
    if (matchValEl) matchValEl.textContent = "100%";
    if (vaultValEl) vaultValEl.textContent = "UNLOCKED";
    if (modeValEl) modeValEl.textContent = "AUTHORIZED";
    gate.classList.add("granted");
    setMessage("ACCESS GRANTED — INITIALIZING CORE", "ok");
    if (window.Sfx?.play) window.Sfx.play("activate");
    setTimeout(() => {
      gate.classList.add("unlocking");
      setTimeout(() => {
        gate.style.display = "none";
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
      }, 520);
    }, 550);
  }

  async function handleCompletePin() {
    if (busy || granted) return;
    busy = true;
    const entered = digits;

    try {
      if (mode === "create") {
        firstPin = entered;
        busy = false;
        setMode("confirm");
        return;
      }

      if (mode === "confirm") {
        if (entered !== firstPin) {
          triggerShake();
          if (window.Sfx?.play) window.Sfx.play("error");
          setMessage("PASSCODES DO NOT MATCH — RETRY SETUP", "err");
          firstPin = "";
          busy = false;
          setTimeout(() => { if (!granted) setMode("create"); }, 850);
          return;
        }
        setMessage("ENCRYPTING VAULT...");
        const res = await apiSet(entered);
        if (!res || res.ok === false) {
          throw new Error(res?.error || "Failed to save permanent PIN.");
        }
        unlockSuccess();
        return;
      }

      if (mode === "verify") {
        setMessage("VERIFYING HASH...");
        const res = await apiVerify(entered);
        if (res && res.ok) {
          unlockSuccess();
          return;
        }
        attemptsLeft = Math.max(0, attemptsLeft - 1);
        renderPips();
        triggerShake();
        if (window.Sfx?.play) window.Sfx.play("error");
        setMessage(String(res?.error || "INCORRECT PASSCODE").toUpperCase(), "err");
        digits = "";
        renderSlots();
      }
    } catch (err) {
      triggerShake();
      setMessage(String(err?.message || err || "VERIFICATION ERROR").toUpperCase(), "err");
      digits = "";
      renderSlots();
    } finally {
      busy = false;
      renderSlots();
    }
  }

  function pushDigit(d) {
    if (busy || granted || mode === "checking") return;
    if (digits.length >= PIN_LEN) return;
    digits += d;
    if (window.Sfx?.play) window.Sfx.play("click");
    renderSlots();
    if (digits.length === PIN_LEN) {
      setTimeout(handleCompletePin, 120);
    }
  }

  function popDigit() {
    if (busy || granted || !digits.length) return;
    digits = digits.slice(0, -1);
    renderSlots();
  }

  function clearDigits() {
    if (busy || granted) return;
    digits = "";
    renderSlots();
  }

  /* ------------------------------ events ------------------------------ */
  keypadEl.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-k]");
    if (!btn) return;
    const k = btn.dataset.k;
    if (k === "del") popDigit();
    else if (k === "clr") clearDigits();
    else if (/^\d$/.test(k)) pushDigit(k);
  });

  window.addEventListener("keydown", (ev) => {
    if (gate.style.display === "none" || granted) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (/^\d$/.test(ev.key)) {
      ev.preventDefault();
      pushDigit(ev.key);
    } else if (ev.key === "Backspace") {
      ev.preventDefault();
      popDigit();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      clearDigits();
    } else if (ev.key === "Enter" && mode === "verify" && digits.length >= 4 && digits.length <= 8) {
      ev.preventDefault();
      handleCompletePin();
    }
  });

  /* ------------------------------ live HUD ring canvas ------------------------------ */
  let W = 0, H = 0, dpr = 1;
  function resizeCanvas() {
    if (!ringCvs) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, Math.floor(window.innerWidth * dpr));
    H = Math.max(1, Math.floor(window.innerHeight * dpr));
    ringCvs.width = W;
    ringCvs.height = H;
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  function drawHud(now) {
    raf = 0;
    if (gate.style.display === "none") return;
    const ctx = ringCvs ? ringCvs.getContext("2d") : null;
    if (ctx) {
      ctx.clearRect(0, 0, W, H);
      const t = now * 0.001;
      const base = accentRgb();
      const col = granted ? [34, 197, 94] : errorFlash > 0.05 ? [244, 63, 94] : base;
      errorFlash *= 0.92;

      const cx = W * 0.5;
      const cy = H * 0.5;
      const R = Math.min(W, H) * 0.30;

      // Subtle radial core glow
      const bg = ctx.createRadialGradient(cx, cy, R * 0.25, cx, cy, R * 1.45);
      bg.addColorStop(0, rgba(col, 0.09));
      bg.addColorStop(0.6, rgba(col, 0.03));
      bg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Outer degree ticks (120 ticks rotating slowly)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.05);
      for (let i = 0; i < 120; i++) {
        const major = i % 10 === 0;
        const a = (i / 120) * TAU;
        const r1 = R * 1.02;
        const r2 = R * (major ? 1.09 : 1.055);
        ctx.strokeStyle = rgba(col, major ? 0.65 : 0.22);
        ctx.lineWidth = (major ? 1.5 : 0.9) * dpr;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
        ctx.stroke();
      }
      ctx.restore();

      // Inner hairlines
      ctx.strokeStyle = rgba(col, 0.22);
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.96, 0, TAU); ctx.stroke();
      ctx.strokeStyle = rgba(col, 0.14);
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.78, 0, TAU); ctx.stroke();

      // Dashed counter-rotating ring
      ctx.save();
      ctx.setLineDash([4 * dpr, 10 * dpr]);
      ctx.lineDashOffset = t * 18 * dpr;
      ctx.strokeStyle = rgba(col, 0.36);
      ctx.lineWidth = 1.2 * dpr;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.15, 0, TAU); ctx.stroke();
      ctx.restore();

      // Glowing active scanner arcs
      ctx.save();
      ctx.lineCap = "round";
      ctx.shadowColor = rgba(col, 0.9);
      ctx.shadowBlur = 12 * dpr;
      ctx.strokeStyle = rgba(col, 0.85);
      ctx.lineWidth = 2.6 * dpr;
      const a0 = t * 0.55;
      [[0, 0.72], [2.2, 0.42], [4.3, 0.55]].forEach(([s, l]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.09, a0 + s, a0 + s + l);
        ctx.stroke();
      });
      ctx.restore();

      // Circuit connector lines from the ring to the 3 right-hand telemetry cards
      const cards = gate.querySelectorAll(".pin-card");
      cards.forEach((card) => {
        const cr = card.getBoundingClientRect();
        if (!cr.width) return;
        const tx = cr.left * dpr;
        const ty = (cr.top + cr.height * 0.5) * dpr;
        const ang = Math.atan2(ty - cy, tx - cx);
        const sx = cx + Math.cos(ang) * R * 1.15;
        const sy = cy + Math.sin(ang) * R * 1.15;
        const mx = tx - 26 * dpr;
        ctx.strokeStyle = rgba(col, 0.35);
        ctx.lineWidth = 1.1 * dpr;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(mx, ty);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.fillStyle = rgba([255, 255, 255], 0.9);
        ctx.beginPath();
        ctx.arc(tx, ty, 2.2 * dpr, 0, TAU);
        ctx.fill();
      });

      // Animate live telemetry bars + clock
      if (bar1El) bar1El.style.width = `${55 + Math.sin(t * 2.1) * 28}%`;
      if (bar2El) bar2El.style.width = `${62 + Math.cos(t * 1.7) * 24}%`;
      if (bar3El) bar3El.style.width = `${48 + Math.sin(t * 2.9 + 1) * 32}%`;
      if (clockEl) {
        const d = new Date();
        clockEl.textContent = d.toTimeString().slice(0, 8);
      }
    }
    raf = requestAnimationFrame(drawHud);
  }

  /* ------------------------------ boot ------------------------------ */
  (async function init() {
    renderPips();
    renderSlots();
    raf = requestAnimationFrame(drawHud);
    try {
      const st = await apiStatus();
      if (st && st.lockoutRemainingSec > 0) {
        setMode("verify");
        setMessage(`LOCKED OUT — WAIT ${st.lockoutRemainingSec}S`, "err");
      } else if (st && st.enabled) {
        setMode("verify");
      } else if (st && st.disabledByUser) {
        granted = true;
        mode = "unlocked";
        gate.style.display = "none";
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
      } else {
        setMode("create");
      }
    } catch (err) {
      setMode("create");
      setMessage(String(err?.message || "READY"), "");
    }
  })();
})();
