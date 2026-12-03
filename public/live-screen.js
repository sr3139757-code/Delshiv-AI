// Advanced Live Screen & AI Vision System with Audio Loopback & Smart Triggers for Delshiv AI
(() => {
  "use strict";

  const host = window.delshivHost || {};
  const $ = (sel) => document.querySelector(sel);
  const ui = {
    chip: $("#lsChip"),
    video: $("#lsVideo"),
    screen: $("#lsScreen"),
    audio: $("#lsAudio"),
    smart: $("#lsSmart"),
    start: $("#lsStart"),
    stop: $("#lsStop"),
    snap: $("#lsSnap"),
    status: $("#lsStatus"),
  };
  if (!ui.video || !ui.start) return;

  let stream = null;
  let analysisTimer = null;
  let prevGray = null;

  const SAMPLE_W = 160;
  const SAMPLE_H = 90;
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = SAMPLE_W;
  sampleCanvas.height = SAMPLE_H;
  const sctx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  function captureFrameBase64(maxWidth = 1920, quality = 0.90) {
    if (!ui.video.videoWidth || !ui.video.videoHeight) return "";
    const scale = Math.min(1, maxWidth / ui.video.videoWidth);
    const w = Math.max(1, Math.round(ui.video.videoWidth * scale));
    const h = Math.max(1, Math.round(ui.video.videoHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(ui.video, 0, 0, w, h);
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
    if (ui.audio) ui.audio.disabled = on;
    if (ui.smart) ui.smart.disabled = on;
  }

  async function loadScreens() {
    if (typeof host.liveScreenSources !== "function") {
      ui.start.disabled = true;
      setStatus("Live screen requires desktop bridge.");
      return;
    }
    const res = await host.liveScreenSources();
    if (!res?.ok || !res.screens?.length) {
      ui.screen.innerHTML = '<option value="0">No screen found</option>';
      setStatus(res?.error || "No screen found.");
      return;
    }
    ui.screen.innerHTML = res.screens
      .map((s) => `<option value="${s.index}">${s.name.replace(/[<>&"]/g, "")}</option>`)
      .join("");
    ui.screen.value = String(res.selected ?? 0);
  }

  function runSmartVisionCheck() {
    if (!ui.smart?.checked || !ui.video.videoWidth) return;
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
      if (pct > 4.0) {
        setStatus(`Smart Vision: Significant activity detected (${pct.toFixed(1)}%).`, true);
      }
    }
    prevGray = gray;
  }

  async function start() {
    ui.start.disabled = true;
    try {
      const idx = Number(ui.screen.value) || 0;
      if (typeof host.liveScreenSelect === "function") await host.liveScreenSelect({ index: idx });

      const includeAudio = ui.audio?.checked ? {
        mandatory: {
          googEchoCancellation: true,
          googAutoGainControl: true,
          googNoiseSuppression: true,
          googHighpassFilter: true
        }
      } : false;

      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: "monitor",
          logicalSurface: true,
          cursor: "always",
          frameRate: { ideal: 30, max: 60 }
        },
        audio: includeAudio
      });

      ui.video.srcObject = stream;
      await ui.video.play();
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => stop());

      prevGray = null;
      if (analysisTimer) clearInterval(analysisTimer);
      analysisTimer = setInterval(runSmartVisionCheck, 2000);

      setSharing(true);
      setStatus("Advanced HD live streaming & smart vision active.", true);
    } catch (err) {
      await stop(true);
      setStatus(`Could not start sharing: ${err?.message || err}`);
    }
  }

  async function stop(silent = false) {
    if (analysisTimer) clearInterval(analysisTimer);
    analysisTimer = null;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    stream = null;
    ui.video.srcObject = null;
    prevGray = null;
    setSharing(false);
    if (!silent) setStatus("Screen sharing stopped.");
  }

  async function snapshot() {
    if (!ui.video.videoWidth) return;
    const b64 = captureFrameBase64(1920, 0.92);
    if (!b64 || typeof host.liveScreenSaveFrame !== "function") return;
    const res = await host.liveScreenSaveFrame({ imageBase64: b64 });
    setStatus(res?.ok ? `HD Snapshot saved: ${res.path}` : `Snapshot failed: ${res?.error || "unknown error"}`, Boolean(res?.ok));
  }

  ui.start.addEventListener("click", start);
  ui.stop.addEventListener("click", () => stop());
  ui.snap.addEventListener("click", snapshot);
  window.addEventListener("beforeunload", () => stop(true));

  window.delshivLiveScreen = {
    isSharing: () => Boolean(stream),
    getActivity: () => (stream ? "active" : "still"),
    captureFrameBase64,
  };

  setSharing(false);
  loadScreens().catch((err) => setStatus(`Screen list unavailable: ${err?.message || err}`));
})();
