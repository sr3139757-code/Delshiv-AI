// Multi-Threaded Worker Pool & Thread-Safe Task Queue Manager for Delshiv AI.
// Separates interactive conversation/UI event loop from heavy disk I/O & background file operations.
// Tasks execute to completion unless explicitly cancelled by the user or on application exit.
import EventEmitter from "events";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { Worker } from "worker_threads";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(__dirname, "ioWorker.js");

const MAX_TASK_HISTORY = 100;

export function createBackgroundPool({
  poolSize = Math.min(4, Math.max(2, (os.cpus()?.length || 2) - 1)),
  defaultTimeoutMs = 120_000,
  onError = () => {},
} = {}) {
  const emitter = new EventEmitter();
  const size = Math.max(1, Math.min(8, Number(poolSize) || 2));

  const workers = []; // { id, worker, busy, currentTaskId }
  const pendingQueue = []; // tasks waiting for a worker or path lock
  const tasks = new Map(); // taskId -> taskRecord
  const activePathLocks = new Set(); // normalized path currently locked by a running task
  let nextSeq = 1;
  let shuttingDown = false;

  function normalizeLockKey(lockPath) {
    const raw = String(lockPath || "").trim();
    if (!raw) return "";
    const norm = path.resolve(raw);
    return process.platform === "win32" ? norm.toLowerCase() : norm;
  }

  function snapshotTask(rec) {
    if (!rec) return null;
    return {
      id: rec.id,
      type: rec.type,
      label: rec.label,
      status: rec.status,
      progress: rec.progress,
      detail: rec.detail,
      lockPath: rec.lockPath || null,
      createdAt: rec.createdAt,
      startedAt: rec.startedAt,
      finishedAt: rec.finishedAt,
      error: rec.error || null,
      resultSummary: rec.resultSummary || null,
      workerId: rec.workerId || null,
    };
  }

  function emitUpdate(rec, eventKind) {
    const snap = snapshotTask(rec);
    emitter.emit("task-update", { event: eventKind, task: snap });
    if (global.ipcRenderer) {
      global.ipcRenderer.send("task-update", { event: eventKind, task: snap });
    }
  }

  function trimHistory() {
    if (tasks.size <= MAX_TASK_HISTORY) return;
    for (const [id, rec] of tasks) {
      if (tasks.size <= MAX_TASK_HISTORY) break;
      if (rec.status === "completed" || rec.status === "failed" || rec.status === "cancelled") {
        tasks.delete(id);
      }
    }
  }

  function releaseSlot(slot) {
    if (!slot) return;
    const prevTaskId = slot.currentTaskId;
    slot.busy = false;
    slot.currentTaskId = null;
    if (prevTaskId) {
      const rec = tasks.get(prevTaskId);
      if (rec?.lockKey) activePathLocks.delete(rec.lockKey);
      if (rec?._timer) {
        clearTimeout(rec._timer);
        rec._timer = null;
      }
    }
    pumpQueue();
    if (!pendingQueue.length && workers.every((w) => !w.busy)) {
      emitter.emit("pool-drained");
    }
  }

  function settleTask(taskId, finalStatus, { result = null, error = "", detail = "" } = {}) {
    const rec = tasks.get(taskId);
    if (!rec || rec._settled) return;
    rec._settled = true;
    rec.status = finalStatus;
    rec.finishedAt = new Date().toISOString();
    if (detail) rec.detail = detail;
    if (finalStatus === "completed") {
      rec.progress = 100;
      rec.result = result;
      rec.resultSummary = result?.message || detail || "Completed";
      emitUpdate(rec, "completed");
      rec._resolve?.({ ok: true, taskId, ...result });
    } else if (finalStatus === "cancelled") {
      rec.error = error || "Task stopped by user.";
      rec.detail = rec.error;
      emitUpdate(rec, "cancelled");
      rec._resolve?.({ ok: false, cancelled: true, taskId, error: rec.error, message: rec.error });
    } else {
      rec.error = error || "Background task failed.";
      rec.detail = rec.error;
      emitUpdate(rec, "failed");
      rec._resolve?.({ ok: false, taskId, error: rec.error });
    }
    trimHistory();
  }

  function spawnSlot(id) {
    const worker = new Worker(WORKER_SCRIPT);
    const slot = { id, worker, busy: false, currentTaskId: null };

    worker.on("message", (msg) => {
      if (!msg || typeof msg !== "object") return;
      const taskId = String(msg.taskId || "");
      const rec = tasks.get(taskId);
      if (!rec) return;

      if (msg.type === "progress") {
        if (rec._settled) return;
        rec.progress = Math.min(99, Math.max(0, Number(msg.percent) || 0));
        rec.detail = String(msg.detail || rec.detail || "");
        emitUpdate(rec, "progress");
        return;
      }

      if (msg.type === "result") {
        settleTask(taskId, "completed", { result: msg.result });
        releaseSlot(slot);
        return;
      }

      if (msg.type === "cancelled") {
        settleTask(taskId, "cancelled", { error: msg.message || "Task cancelled by user." });
        releaseSlot(slot);
        return;
      }

      if (msg.type === "error") {
        const errObj = new Error(msg.error || "Worker task failed");
        if (msg.stack) errObj.stack = msg.stack;
        onError(`worker:${rec.type}`, errObj);
        settleTask(taskId, "failed", { error: errObj.message });
        releaseSlot(slot);
      }
    });

    worker.on("error", (err) => {
      onError(`worker#${id}:error`, err);
      const tid = slot.currentTaskId;
      if (tid) settleTask(tid, "failed", { error: err?.message || String(err) });
      releaseSlot(slot);
    });

    worker.on("exit", (code) => {
      const tid = slot.currentTaskId;
      if (tid) {
        const rec = tasks.get(tid);
        if (rec && !rec._settled) {
          settleTask(tid, rec._cancelRequested ? "cancelled" : "failed", {
            error: rec._cancelRequested ? "Task stopped by user." : `Background worker exited unexpectedly (code ${code}).`,
          });
        }
        releaseSlot(slot);
      }
      if (!shuttingDown) {
        const idx = workers.indexOf(slot);
        if (idx !== -1) workers[idx] = spawnSlot(id);
        pumpQueue();
      }
    });

    workers.push(slot);
    return slot;
  }

  function ensureWorkers() {
    if (shuttingDown) return;
    while (workers.length < size) {
      spawnSlot(workers.length + 1);
    }
  }

  function dispatchToSlot(slot, rec) {
    slot.busy = true;
    slot.currentTaskId = rec.id;
    rec.status = "running";
    rec.startedAt = new Date().toISOString();
    rec.workerId = slot.id;
    if (rec.lockKey) activePathLocks.add(rec.lockKey);

    const timeoutMs = Math.max(2000, Number(rec.timeoutMs) || defaultTimeoutMs);
    rec._timer = setTimeout(() => {
      if (rec._settled) return;
      onError(`worker:${rec.type}`, new Error(`Task ${rec.id} timed out after ${timeoutMs}ms`));
      settleTask(rec.id, "failed", { error: `Background task timed out after ${timeoutMs}ms.` });
      slot.currentTaskId = null;
      if (rec.lockKey) activePathLocks.delete(rec.lockKey);
      slot.busy = false;
      try { void slot.worker.terminate(); } catch { /* exit handler respawns slot */ }
    }, timeoutMs);
    if (typeof rec._timer.unref === "function") rec._timer.unref();

    emitUpdate(rec, "started");
    slot.worker.postMessage({
      type: "run",
      taskId: rec.id,
      taskType: rec.type,
      payload: rec.payload,
    });
  }

  function pumpQueue() {
    if (shuttingDown || !pendingQueue.length) return;
    ensureWorkers();
    for (let i = 0; i < pendingQueue.length; i++) {
      const freeSlot = workers.find((w) => !w.busy);
      if (!freeSlot) break;
      const rec = pendingQueue[i];
      if (rec.lockKey && activePathLocks.has(rec.lockKey)) continue;
      pendingQueue.splice(i, 1);
      i--;
      dispatchToSlot(freeSlot, rec);
    }
  }

  function enqueue({
    type,
    label = "",
    payload = {},
    lockPath = "",
    timeoutMs = defaultTimeoutMs,
  } = {}) {
    if (shuttingDown) {
      return {
        ok: false,
        error: "Background pool is shutting down.",
        promise: Promise.resolve({ ok: false, error: "Background pool is shutting down." }),
      };
    }
    const id = `bg_${Date.now().toString(36)}_${nextSeq++}`;
    const lockKey = normalizeLockKey(lockPath);
    let resolveFn;
    const promise = new Promise((res) => { resolveFn = res; });

    const rec = {
      id,
      type: String(type || ""),
      label: String(label || type || "Background Task"),
      payload: payload && typeof payload === "object" ? payload : {},
      lockPath: lockPath ? path.resolve(String(lockPath)) : "",
      lockKey,
      timeoutMs,
      status: "queued",
      progress: 0,
      detail: "Queued",
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      error: null,
      result: null,
      resultSummary: null,
      workerId: null,
      _cancelRequested: false,
      _settled: false,
      _timer: null,
      _resolve: resolveFn,
    };

    tasks.set(id, rec);
    pendingQueue.push(rec);
    emitUpdate(rec, "queued");
    pumpQueue();

    return {
      ok: true,
      taskId: id,
      task: snapshotTask(rec),
      promise,
    };
  }

  function listTasks({ includeFinished = true } = {}) {
    const out = [];
    for (const rec of tasks.values()) {
      const isDone = rec.status === "completed" || rec.status === "failed" || rec.status === "cancelled";
      if (!includeFinished && isDone) continue;
      out.push(snapshotTask(rec));
    }
    return out.reverse();
  }

  function getTask(taskId) {
    return snapshotTask(tasks.get(String(taskId || "")));
  }

  function cancelTask(taskIdOrLabel) {
    const q = String(taskIdOrLabel || "").trim().toLowerCase();
    if (!q) return { ok: false, error: "Task id or name is required to cancel." };

    let target = tasks.get(String(taskIdOrLabel || "").trim());
    if (!target) {
      target = [...tasks.values()].reverse().find(
        (r) => (r.status === "queued" || r.status === "running") && r.label.toLowerCase().includes(q)
      );
    }
    if (!target) {
      return { ok: false, error: `No active or queued task matching "${taskIdOrLabel}".` };
    }
    if (target.status === "completed" || target.status === "failed" || target.status === "cancelled") {
      return { ok: false, error: `Task "${target.label}" is already ${target.status}.` };
    }

    target._cancelRequested = true;
    const qIdx = pendingQueue.indexOf(target);
    if (qIdx !== -1) {
      pendingQueue.splice(qIdx, 1);
      settleTask(target.id, "cancelled", { error: `Stopped queued task "${target.label}".` });
      return { ok: true, taskId: target.id, label: target.label, message: `Stopped queued task "${target.label}".` };
    }

    const slot = workers.find((w) => w.currentTaskId === target.id);
    if (slot) {
      try {
        slot.worker.postMessage({ type: "cancel", taskId: target.id });
      } catch { /* ignore */ }
    }
    return {
      ok: true,
      taskId: target.id,
      label: target.label,
      cancelling: true,
      message: `Stop signal sent to background task "${target.label}".`,
    };
  }

  function cancelAllTasks() {
    const active = [...tasks.values()].filter((r) => r.status === "queued" || r.status === "running");
    if (!active.length) {
      return { ok: true, cancelledCount: 0, message: "No active background tasks are running right now." };
    }
    let count = 0;
    for (const rec of active) {
      const res = cancelTask(rec.id);
      if (res.ok) count++;
    }
    return {
      ok: true,
      cancelledCount: count,
      message: `Stopped ${count} active/queued background task(s).`,
    };
  }

  function getStats() {
    const all = [...tasks.values()];
    return {
      poolSize: size,
      workersSpawned: workers.length,
      workersBusy: workers.filter((w) => w.busy).length,
      queued: all.filter((t) => t.status === "queued").length,
      running: all.filter((t) => t.status === "running").length,
      completed: all.filter((t) => t.status === "completed").length,
      failed: all.filter((t) => t.status === "failed").length,
      cancelled: all.filter((t) => t.status === "cancelled").length,
      activeLocks: activePathLocks.size,
    };
  }

  async function shutdown() {
    shuttingDown = true;
    pendingQueue.forEach((rec) => settleTask(rec.id, "cancelled", { error: "App shutting down." }));
    pendingQueue.length = 0;
    await Promise.all(
      workers.map(async (slot) => {
        if (slot.currentTaskId) {
          settleTask(slot.currentTaskId, "cancelled", { error: "App shutting down." });
          slot.currentTaskId = null;
        }
        try { await slot.worker.terminate(); } catch { /* ignore */ }
      })
    );
    workers.length = 0;
    activePathLocks.clear();
  }

  return {
    on: (...args) => emitter.on(...args),
    off: (...args) => emitter.off(...args),
    enqueue,
    listTasks,
    getTask,
    cancelTask,
    cancelAllTasks,
    getStats,
    shutdown,
  };
}
