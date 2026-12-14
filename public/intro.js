window.__introClosed = false;
window.dismissIntroNow = function () {
  if (window.__introClosed) return;
  window.__introClosed = true;
  const overlay = document.getElementById("introOverlay");
  if (overlay) {
    overlay.classList.add("hide");
    overlay.style.pointerEvents = "none";
    overlay.style.opacity = "0";
    overlay.style.visibility = "hidden";
    setTimeout(() => { overlay.style.display = "none"; }, 250);
  }
  if (typeof window.__onIntroDismissed === "function") {
    try { window.__onIntroDismissed(); } catch (e) { }
  }
};
// Hard 5.0 seconds automatic dismiss timer starting the exact millisecond HTML loads!
setTimeout(function () {
  if (!window.__introClosed && window.dismissIntroNow) {
    window.dismissIntroNow();
  }
}, 5000);
document.getElementById("introOverlay")?.addEventListener("click", () => { window.dismissIntroNow && window.dismissIntroNow(); });
document.getElementById("introSkipBtn")?.addEventListener("click", (ev) => { ev.stopPropagation(); window.dismissIntroNow && window.dismissIntroNow(); });
