/* Delshiv AI - deep-space background.
 * Full-screen canvas (#spaceBg): multi-layer parallax starfield, pre-rendered nebula + galactic
 * dust band, shooting stars, and glowing particles swirling around the Earth core.
 * Reacts to body.active (stars drift faster, particles orbit quicker).
 */
(function () {
  "use strict";
  const cvs = document.getElementById("spaceBg");
  if (!cvs) { console.error("[space-bg] #spaceBg missing."); return; }
  const ctx = cvs.getContext("2d");
  const wrap = document.getElementById("personaWrap");
  const TAU = Math.PI * 2;
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function hexToRgb(hex, fb) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return fb;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const accent = () => hexToRgb((window.__delshivThemeColors || {}).cyan, [34, 211, 238]);
  const accent2 = () => hexToRgb((window.__delshivThemeColors || {}).purple, [168, 85, 247]);
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  let W = 0, H = 0, dpr = 1;
  let stars = [];
  let dust = [];
  let nebula = null;           // offscreen canvas
  let shooters = [];
  let nextShooter = 0;
  let energy = 0;
  let last = performance.now();
  let raf = 0;

  const NEB = 0.45;           // nebula strength (lower = darker, emptier space)
  function gauss() { return (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 2; }

  function buildNebula() {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    const A = accent(), B = accent2();
    g.fillStyle = "#000106";
    g.fillRect(0, 0, W, H);
    const blobs = [
      [0.18, 0.28, 0.55, [30, 70, 170], 0.20],
      [0.82, 0.72, 0.60, B, 0.16],
      [0.55, 0.10, 0.45, A, 0.10],
      [0.30, 0.85, 0.50, [20, 110, 150], 0.12],
      [0.92, 0.18, 0.40, [90, 40, 160], 0.12],
    ];
    for (const [fx, fy, fr, col, a] of blobs) {
      const r = Math.max(W, H) * fr;
      const gr = g.createRadialGradient(fx * W, fy * H, 0, fx * W, fy * H, r);
      gr.addColorStop(0, rgba(col, a * NEB));
      gr.addColorStop(0.5, rgba(col, a * NEB * 0.35));
      gr.addColorStop(1, rgba(col, 0));
      g.fillStyle = gr;
      g.fillRect(0, 0, W, H);
    }
    // galactic dust band: a diagonal river of tiny grains
    const ang = -0.42;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const n = Math.floor((W * H) / 520);
    for (let i = 0; i < n; i++) {
      const along = (Math.random() - 0.5) * Math.hypot(W, H) * 1.1;
      const across = gauss() * Math.min(W, H) * 0.20;
      const x = W / 2 + ca * along - sa * across;
      const y = H / 2 + sa * along + ca * across;
      const core = 1 - Math.min(1, Math.abs(across) / (Math.min(W, H) * 0.3));
      g.fillStyle = rgba([200, 220, 255], (0.05 + Math.random() * 0.22) * core);
      g.fillRect(x, y, dpr * (0.6 + Math.random() * 0.9), dpr * (0.6 + Math.random() * 0.9));
    }
    // soft band glow
    const bg = g.createLinearGradient(W / 2 - sa * H * 0.35, H / 2 + ca * H * 0.35, W / 2 + sa * H * 0.35, H / 2 - ca * H * 0.35);
    bg.addColorStop(0, "rgba(120,160,255,0)");
    bg.addColorStop(0.5, "rgba(120,160,255,0.025)");
    bg.addColorStop(1, "rgba(120,160,255,0)");
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    nebula = c;
  }

  function build() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, Math.floor(window.innerWidth * dpr));
    H = Math.max(1, Math.floor(window.innerHeight * dpr));
    cvs.width = W; cvs.height = H;
    const area = (W * H) / (dpr * dpr);
    const count = Math.min(2600, Math.floor(area / 700));
    const tints = [[255, 255, 255], [190, 215, 255], [255, 235, 205], [170, 200, 255]];
    stars = Array.from({ length: count }, () => {
      const d = Math.pow(Math.random(), 2.2);                 // depth: most stars are far/small
      return {
        x: Math.random() * W, y: Math.random() * H,
        r: (0.35 + d * 1.5) * dpr,
        v: (0.004 + d * 0.05) * dpr,                          // drift px/frame at 60fps
        a: 0.25 + Math.random() * 0.6 + d * 0.15,
        tw: Math.random() * TAU, ts: 0.6 + Math.random() * 2.2,
        c: tints[(Math.random() * tints.length) | 0],
        big: d > 0.93,
      };
    });
    dust = Array.from({ length: 260 }, () => ({
      ang: Math.random() * TAU,
      rad: 0.62 + Math.pow(Math.random(), 1.4) * 1.35,        // in multiples of globe radius
      tilt: 0.28 + Math.random() * 0.55,
      rot: (Math.random() - 0.5) * 0.9,                       // plane rotation
      sp: (0.05 + Math.random() * 0.22) * (Math.random() < 0.2 ? -1 : 1),
      s: (0.5 + Math.random() * 1.5) * dpr,
      a: 0.25 + Math.random() * 0.65,
      hue: Math.random() < 0.28 ? 1 : 0,
    }));
    buildNebula();
  }

  function earthCenter() {
    if (!wrap) return { x: W / 2, y: H / 2, r: Math.min(W, H) * 0.2 };
    const r = wrap.getBoundingClientRect();
    return { x: (r.left + r.width / 2) * dpr, y: (r.top + r.height / 2) * dpr, r: (r.width / 2) * dpr };
  }

  function spawnShooter(now) {
    const fromTop = Math.random() < 0.7;
    const ang = (Math.PI / 5) + Math.random() * 0.5;
    shooters.push({
      x: Math.random() * W * (fromTop ? 1 : 0.4) + (fromTop ? 0 : W * 0.6),
      y: fromTop ? -10 : Math.random() * H * 0.4,
      vx: Math.cos(ang) * (900 + Math.random() * 700) * dpr * -1,
      vy: Math.sin(ang) * (900 + Math.random() * 700) * dpr,
      life: 0, max: 0.7 + Math.random() * 0.5,
    });
    nextShooter = now + 3500 + Math.random() * 7000;
  }

  function frame(now) {
    raf = 0;
    if (document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const active = document.body.classList.contains("active");
    energy += ((active ? 1 : 0) - energy) * Math.min(1, dt * 1.8);
    const speedMul = reduceMotion ? 0 : 1;

    try {
      ctx.globalAlpha = 1;
      ctx.drawImage(nebula, 0, 0);

      // stars (parallax drift + twinkle — stays identical in standby and active)
      const t = now * 0.001;
      for (const s of stars) {
        s.x -= s.v * speedMul * dt * 60;
        s.y += s.v * 0.35 * speedMul * dt * 60;
        if (s.x < -2) s.x += W + 4;
        if (s.y > H + 2) s.y -= H + 4;
        const tw = 0.65 + 0.35 * Math.sin(t * s.ts + s.tw);
        ctx.fillStyle = rgba(s.c, Math.min(1, s.a * tw));
        ctx.fillRect(s.x, s.y, s.r, s.r);
        if (s.big) {
          ctx.fillStyle = rgba(s.c, 0.10 * tw);
          ctx.fillRect(s.x - s.r * 3, s.y + s.r * 0.35, s.r * 7, s.r * 0.3);
          ctx.fillRect(s.x + s.r * 0.35, s.y - s.r * 3, s.r * 0.3, s.r * 7);
        }
      }

      // particles swirling around the Earth
      const e = earthCenter();
      const A = accent(), B = accent2();
      const R = e.r;
      for (const p of dust) {
        p.ang += p.sp * dt * (0.7 + energy * 0.3) * (reduceMotion ? 0 : 1);
        const rr = p.rad * R * 1.08;
        const ex = Math.cos(p.ang) * rr;
        const ey = Math.sin(p.ang) * rr * p.tilt;
        const cr = Math.cos(p.rot), sr = Math.sin(p.rot);
        const x = e.x + ex * cr - ey * sr;
        const y = e.y + ex * sr + ey * cr;
        const behind = Math.sin(p.ang) < 0 && Math.hypot(x - e.x, y - e.y) < R * 1.0;
        if (behind) continue;                                      // hidden by the globe
        ctx.fillStyle = rgba(p.hue ? B : A, p.a * (0.55 + 0.45 * Math.sin(t * 1.7 + p.ang * 3)));
        ctx.fillRect(x, y, p.s, p.s);
      }

      // shooting stars
      if (!reduceMotion && now > nextShooter) spawnShooter(now);
      for (let i = shooters.length - 1; i >= 0; i--) {
        const s = shooters[i];
        s.life += dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        const k = 1 - s.life / s.max;
        if (k <= 0) { shooters.splice(i, 1); continue; }
        const tx = s.x - s.vx * 0.09, ty = s.y - s.vy * 0.09;
        const g = ctx.createLinearGradient(s.x, s.y, tx, ty);
        g.addColorStop(0, `rgba(255,255,255,${0.9 * k})`);
        g.addColorStop(1, "rgba(150,200,255,0)");
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.6 * dpr;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    } catch (err) {
      console.error("[space-bg] render error:", err);
      return;
    }
    raf = requestAnimationFrame(frame);
  }

  function start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  let rz = 0;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(build, 120); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) start(); });
  // Rebuild the nebula when the theme colour changes.
  let lastTheme = JSON.stringify(window.__delshivThemeColors || {});
  setInterval(() => {
    const cur = JSON.stringify(window.__delshivThemeColors || {});
    if (cur !== lastTheme) { lastTheme = cur; buildNebula(); }
  }, 1500);

  build();
  nextShooter = performance.now() + 2500;
  start();
})();

