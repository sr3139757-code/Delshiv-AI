// Full-screen scanning line shown while Delshiv works on the screen.
// A transparent, click-through, always-on-top window sweeps a glowing line top to bottom.
// Shown when a screen task starts and hidden when it ends, so the user can see Delshiv is looking.

const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
.line{position:absolute;left:0;right:0;height:3px;top:-4px;
  background:linear-gradient(90deg,transparent,#38bdf8,#ffffff,#38bdf8,transparent);
  box-shadow:0 0 18px 4px rgba(56,189,248,.8),0 0 60px 10px rgba(56,189,248,.35);
  animation:sweep 1.8s linear infinite}
.tint{position:absolute;inset:0;background:linear-gradient(to bottom,rgba(56,189,248,0),rgba(56,189,248,.06))}
@keyframes sweep{0%{top:-4px;opacity:1}90%{opacity:1}100%{top:100%;opacity:0}}
</style></head><body><div class="tint"></div><div class="line"></div></body></html>`;

let overlayWin = null;
let hideTimer = null;
let activeTasks = 0;

export function showScanOverlay(BrowserWindow, screen) {
  activeTasks += 1;
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  try {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.showInactive();
      return true;
    }
    const b = screen.getPrimaryDisplay().bounds;
    overlayWin = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
      focusable: false, resizable: false, movable: false, hasShadow: false,
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.setAlwaysOnTop(true, "screen-saver");
    overlayWin.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(HTML));
    overlayWin.once("ready-to-show", () => overlayWin && !overlayWin.isDestroyed() && overlayWin.showInactive());
    overlayWin.on("closed", () => { overlayWin = null; });
    return true;
  } catch {
    return false;
  }
}

// Hide when the last screen task finishes; a short delay avoids flicker between chained steps.
export function hideScanOverlay() {
  activeTasks = Math.max(0, activeTasks - 1);
  if (activeTasks > 0) return;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (activeTasks === 0 && overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
  }, 400);
}
