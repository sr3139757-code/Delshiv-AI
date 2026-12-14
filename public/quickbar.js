const input = document.getElementById("q");
const out = document.getElementById("out");
const shell = document.getElementById("shell");
const host = window.delshivHost;
let reqSeq = 0;

function resizeToContent() {
  const h = Math.min(440, Math.max(82, (shell?.offsetHeight || 66) + 18));
  host?.quickbarResize?.(h);
}

function showOutput(text, isErr = false) {
  out.textContent = String(text || "");
  out.className = isErr ? "out show err" : "out show";
  requestAnimationFrame(resizeToContent);
}

function resetBar() {
  reqSeq++;
  input.value = "";
  out.className = "out";
  out.textContent = "";
  host?.quickbarResize?.(82);
}

window.addEventListener("focus", () => { input.focus(); input.select(); });
window.addEventListener("blur", () => { resetBar(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    resetBar();
    host?.quickbarHide?.();
  }
});

input.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter") return;
  const text = input.value.trim();
  if (!text) return;
  const mySeq = ++reqSeq;
  showOutput("Thinking...");
  try {
    if (!host?.quickbarRun) {
      showOutput("QuickBar host bridge unavailable.", true);
      return;
    }
    const res = await host.quickbarRun(text);
    if (mySeq !== reqSeq) return;
    if (!res || !res.ok) showOutput(res?.error || "Failed to execute.", true);
    else showOutput(res.reply || res.message || "Done.");
  } catch (err) {
    if (mySeq !== reqSeq) return;
    showOutput(err?.message || String(err), true);
  }
});
