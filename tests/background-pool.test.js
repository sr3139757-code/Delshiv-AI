import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBackgroundPool } from "../src/workers/backgroundPool.js";

test("Background Worker Pool: non-blocking writes, progress updates, per-path locking, error isolation & explicit cancellation", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-bgpool-"));
  const pool = createBackgroundPool({ poolSize: 2, defaultTimeoutMs: 15000 });
  const events = [];
  pool.on("task-update", (evt) => events.push({ event: evt.event, id: evt.task.id, status: evt.task.status, progress: evt.task.progress }));

  try {
    // 1. Enqueue batch write off the main thread — returns immediately without blocking event loop
    const batchFiles = Array.from({ length: 4 }, (_, i) => ({
      filePath: path.join(tmpDir, `doc_${i + 1}.txt`),
      content: `Document #${i + 1} written in worker thread\n`,
    }));
    const batchJob = pool.enqueue({
      type: "writeBatchFiles",
      label: "Batch Write 4 Docs",
      payload: { files: batchFiles },
    });
    assert.equal(batchJob.ok, true);
    assert.ok(batchJob.taskId);

    const batchRes = await batchJob.promise;
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.count, 4);
    for (const f of batchFiles) {
      assert.equal(fs.existsSync(f.filePath), true);
    }
    assert.ok(events.some((e) => e.id === batchJob.taskId && e.event === "progress"));
    assert.ok(events.some((e) => e.id === batchJob.taskId && e.event === "completed"));

    // 2. Per-path lock serializes concurrent writes on the exact same file cleanly
    const sharedFile = path.join(tmpDir, "shared_log.txt");
    const j1 = pool.enqueue({
      type: "writeFile",
      label: "Append A",
      lockPath: sharedFile,
      payload: { filePath: sharedFile, content: "LINE_1\n", append: true },
    });
    const j2 = pool.enqueue({
      type: "writeFile",
      label: "Append B",
      lockPath: sharedFile,
      payload: { filePath: sharedFile, content: "LINE_2\n", append: true },
    });
    const [r1, r2] = await Promise.all([j1.promise, j2.promise]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    const sharedText = fs.readFileSync(sharedFile, "utf-8");
    assert.equal(sharedText, "LINE_1\nLINE_2\n");

    // 3. Error isolation in worker thread does not crash pool or affect other tasks
    const errJob = pool.enqueue({
      type: "copyPath",
      label: "Missing Copy Source",
      payload: {
        sourcePath: path.join(tmpDir, "does_not_exist.txt"),
        destinationPath: path.join(tmpDir, "dest.txt"),
      },
    });
    const errRes = await errJob.promise;
    assert.equal(errRes.ok, false);
    assert.match(errRes.error, /Source does not exist/i);

    // 4. Task runs until explicit user cancellation
    const longJob = pool.enqueue({
      type: "steppedTask",
      label: "Long Running Step Job",
      payload: { steps: 30, delayMs: 40 },
    });
    await new Promise((r) => setTimeout(r, 120));
    const cancelRes = pool.cancelTask(longJob.taskId);
    assert.equal(cancelRes.ok, true);
    const longOut = await longJob.promise;
    assert.equal(longOut.ok, false);
    assert.equal(longOut.cancelled, true);

    // 5. Pool stats remain healthy
    const stats = pool.getStats();
    assert.equal(stats.workersSpawned, 2);
    assert.ok(stats.completed >= 3);
    assert.equal(stats.failed, 1);
    assert.equal(stats.cancelled, 1);
  } finally {
    await pool.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
