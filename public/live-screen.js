// Live Screen panel: shares one display into a preview and analyses it continuously.
// Analysis = change detection on a small grayscale copy, once per second (cheap, no network).
// Consent: sharing starts only when the user presses Start; the OS "sharing" indicator stays on.
(() => {
  "use strict";

  const host = window.delshivHost || {};
  const $ = (sel) => document.querySelector(sel);
  const ui = {
    chip: $("#lsChip"),
    video: $("#lsVideo"),
    screen: $("#lsScreen"),
    start: $("#lsStart"),
    stop: $("#lsStop"),
    snap: $("#lsSnap"),
    status: $("#lsStatus"),
  };
  if (!ui.video || !ui.start) return;

  const SAMPLE_W = 160;
  const SAMPLE_H = 90;
  const SAMPLE_MS = 1000;
  const STILL_PCT = 0.5;   // below this average change = still
  const ACTIVE_PCT = 3;    // above this = high activity

  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = SAMPLE_W;
  sampleCanvas.height = SAMPLE_H;
  const sctx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  let stream = null;
  let timer = null;
  let prevGray = null;
  let level = "still";
  let changeHistory = [];

  function captureFrameBase64(maxWidth = 1024, quality = 0.72) {
    if (!ui.video.videoWidth || !ui.video.videoHeight) return "";
    const scale = Math.min(1, maxWidth / ui.video.videoWidth);
    const w = Math.max(1, Math.round(ui.video.videoWidth * scale));
    const h = Math.max(1, Math.round(ui.video.videoHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(ui.video, 0, 0, w, h);
    const dataUrl = c.toDataURL("image/jpeg", quality);
    return dataUrl.slice(dataUrl.indexOf(",") + 1);
  }

  const setStatus = (text, on = false) => {
    ui.status.textContent = text;
    ui.status.classList.toggle("ls-on", on);
  };


  function setSharing(on) {
    ui.chip.textContent = on ? "LIVE" : "OFF";
    ui.chip.style.color = on ? "#39ff14" : "";
    ui.start.disabled = on;
    ui.stop.disabled = !on;
    ui.snap.disabled = !on;
    ui.screen.disabled = on;
  }

  async function loadScreens() {
    if (typeof host.liveScreenSources !== "function") {
      ui.start.disabled = true;
      setStatus("Live screen needs the desktop app (preload bridge not found).");
      return;
    }
    const res = await host.liveScreenSources();
    if (!res?.ok || !res.screens?.length) {
      ui.screen.innerHTML = '<option value="0">No screen found</option>';
      setStatus(res?.error || "No screen found to share.");
      return;
    }
    ui.screen.innerHTML = res.screens
      .map((s) => `<option value="${s.index}">${s.name.replace(/[<>&"]/g, "")}</option>`)
      .join("");
    ui.screen.value = String(res.selected ?? 0);
  }

  function describeChange(pct) {
    if (pct < STILL_PCT) return { level: "still", label: "Still" };
    if (pct < ACTIVE_PCT) return { level: "minor", label: "Minor change" };
    return { level: "active", label: "High activity" };
  }

  function sampleFrame() {
    if (!ui.video.videoWidth) return;
    sctx.drawImage(ui.video, 0, 0, SAMPLE_W, SAMPLE_H);
    const px = sctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    const gray = new Uint8Array(SAMPLE_W * SAMPLE_H);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      gray[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    }
    if (prevGray) {
      let diff = 0;
      for (let j = 0; j < gray.length; j++) diff += Math.abs(gray[j] - prevGray[j]);
      const pct = (diff / gray.length / 255) * 100;
      changeHistory.push(pct);
      if (changeHistory.length > 30) changeHistory.shift();
      const { level: next, label } = describeChange(pct);
      level = next;
      const avg = changeHistory.reduce((a, b) => a + b, 0) / changeHistory.length;
      setStatus(`${label} · change ${pct.toFixed(1)}% · 30s average ${avg.toFixed(1)}%`, next !== "still");
    }
    prevGray = gray;
  }

  async function start() {
    ui.start.disabled = true;
    try {
      const idx = Number(ui.screen.value) || 0;
      if (typeof host.liveScreenSelect === "function") await host.liveScreenSelect({ index: idx });
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
      ui.video.srcObject = stream;
      await ui.video.play();
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", stop); // user stopped sharing from the OS indicator
      prevGray = null;
      changeHistory = [];
      level = "still";
      timer = setInterval(sampleFrame, SAMPLE_MS);
      setSharing(true);
      setStatus("Sharing started. Watching for changes…", true);
    } catch (err) {
      await stop(true);
      setStatus(`Could not start sharing: ${err?.message || err}`);
    }
  }

  async function stop(silent = false) {
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    ui.video.srcObject = null;
    prevGray = null;
    setSharing(false);
    if (!silent) setStatus("Sharing stopped.");
  }

  async function snapshot() {
    if (!ui.video.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = ui.video.videoWidth;
    c.height = ui.video.videoHeight;
    c.getContext("2d").drawImage(ui.video, 0, 0);
    const dataUrl = c.toDataURL("image/jpeg", 0.85);
    const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    if (typeof host.liveScreenSaveFrame !== "function") return;
    const res = await host.liveScreenSaveFrame({ imageBase64: b64 });
    setStatus(res?.ok ? `Snapshot saved: ${res.path}` : `Snapshot failed: ${res?.error || "unknown error"}`, Boolean(res?.ok));
  }

  ui.start.addEventListener("click", start);
  ui.stop.addEventListener("click", () => stop());
  ui.snap.addEventListener("click", snapshot);
  window.addEventListener("beforeunload", () => stop(true));

  window.delshivLiveScreen = {
    isSharing: () => Boolean(stream),
    getActivity: () => level,
    captureFrameBase64,
  };

  setSharing(false);
  loadScreens().catch((err) => setStatus(`Screen list unavailable: ${err?.message || err}`));
})();
