// Break reminder: tracks continuous work using system idle time and nudges the user
// to take a break once a work stretch runs long. A real break (idle for a while) resets
// the stretch. Daily totals are kept in a small JSON file.
import fs from "fs";
import path from "path";

const POLL_MS = 60 * 1000;
const BREAK_IDLE_SEC = 3 * 60;     // idle this long counts as a break taken
const WORK_LIMIT_MIN = 50;         // remind after this many minutes of continuous work
const REMIND_AGAIN_MIN = 10;       // if ignored, remind again after this many more minutes
const WATER_EVERY_MIN = 60;        // gentle hydration nudge every hour of work

export function createWellbeing({ filePath, powerMonitor, notify, log = () => {} }) {
  let timer = null;
  let stretchMin = 0;          // continuous work minutes since last break
  let sinceLastRemindMin = 0;
  let sinceWaterMin = 0;
  let lastRemindAt = 0;
  let today = { date: "", workMin: 0, breaks: 0, reminders: 0 };

  function loadToday() {
    const date = new Date().toISOString().slice(0, 10);
    try {
      const all = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf8")) : {};
      today = all[date] || { date, workMin: 0, breaks: 0, reminders: 0 };
    } catch (err) {
      log("wellbeing.load", err);
      today = { date, workMin: 0, breaks: 0, reminders: 0 };
    }
  }

  function save() {
    try {
      let all = {};
      try { all = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf8")) : {}; } catch { all = {}; }
      all[today.date] = today;
      // keep only the last 30 days
      const keys = Object.keys(all).sort().slice(-30);
      const trimmed = {};
      for (const k of keys) trimmed[k] = all[k];
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(trimmed, null, 2), "utf8");
    } catch (err) {
      log("wellbeing.save", err);
    }
  }

  function rollDayIfNeeded() {
    const date = new Date().toISOString().slice(0, 10);
    if (date !== today.date) {
      save();
      loadToday();
    }
  }

  function tick() {
    try {
      rollDayIfNeeded();
      const idleSec = powerMonitor.getSystemIdleTime();
      if (idleSec >= BREAK_IDLE_SEC) {
        // a real break: reset the work stretch and count it once
        if (stretchMin > 0) {
          today.breaks += 1;
        }
        stretchMin = 0;
        sinceLastRemindMin = 0;
        sinceWaterMin = 0;
        save();
        return;
      }

      // active: count one minute of work
      stretchMin += 1;
      sinceLastRemindMin += 1;
      sinceWaterMin += 1;
      today.workMin += 1;

      const due = stretchMin >= WORK_LIMIT_MIN && (lastRemindAt === 0 || sinceLastRemindMin >= REMIND_AGAIN_MIN);
      if (due) {
        today.reminders += 1;
        lastRemindAt = Date.now();
        sinceLastRemindMin = 0;
        notify(
          "Break lijiye, Sir",
          `Aap ${stretchMin} minute se lagatar kaam kar rahe hain. Do minute uthiye, paani peejiye aur aankhein araam dijiye.`
        );
      } else if (sinceWaterMin >= WATER_EVERY_MIN) {
        sinceWaterMin = 0;
        notify("Paani peejiye", "Ek ghanta ho gaya hai. Thoda paani zaroor peejiye.");
      }
      if (today.workMin % 5 === 0) save();
    } catch (err) {
      log("wellbeing.tick", err);
    }
  }

  return {
    start() {
      loadToday();
      if (!timer) timer = setInterval(tick, POLL_MS);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      save();
    },
    status() {
      rollDayIfNeeded();
      return { ...today, stretchMin, idleSec: powerMonitor.getSystemIdleTime() };
    },
  };
}
