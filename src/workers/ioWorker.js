// Background Worker Thread for Delshiv AI: executes file writes, batch document generation,
// copy/move operations, and heavy disk I/O off the main UI/conversation event loop.
import fs from "fs";
import path from "path";
import { parentPort } from "worker_threads";
import { atomicWriteText } from "../../shared-utils.js";
import { searchFiles } from "../files/fileSearch.js";
import { markdownToHtml } from "../../report-generator.js";

if (!parentPort) {
  throw new Error("ioWorker.js must run inside a Node worker_threads Worker.");
}

const cancelledTaskIds = new Set();

function isCancelled(taskId) {
  return cancelledTaskIds.has(taskId);
}

function sendProgress(taskId, percent, detail) {
  parentPort.postMessage({
    type: "progress",
    taskId,
    percent: Math.min(100, Math.max(0, Math.round(percent))),
    detail: String(detail || ""),
  });
}

async function handleWriteFile(taskId, payload = {}) {
  const filePath = path.resolve(String(payload.filePath || ""));
  const content = String(payload.content ?? "");
  const append = Boolean(payload.append);
  const overwrite = payload.overwrite !== undefined ? Boolean(payload.overwrite) : true;

  if (!filePath) throw new Error("writeFile requires a valid filePath.");
  if (!append && !overwrite && fs.existsSync(filePath)) {
    throw new Error(`File already exists and overwrite=false: ${filePath}`);
  }
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");

  sendProgress(taskId, 20, `Preparing ${path.basename(filePath)}`);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");

  if (append) {
    await fs.promises.appendFile(filePath, content, "utf-8");
  } else {
    atomicWriteText(filePath, content);
  }
  const st = await fs.promises.stat(filePath);
  sendProgress(taskId, 100, `Saved ${path.basename(filePath)} (${st.size} bytes)`);
  return {
    filePath,
    sizeBytes: st.size,
    appended: append,
    message: `${append ? "Appended to" : "Wrote"} ${filePath} (${st.size} bytes)`,
  };
}

async function handleWriteBatchFiles(taskId, payload = {}) {
  const items = Array.isArray(payload.files) ? payload.files : [];
  if (!items.length) throw new Error("writeBatchFiles requires a non-empty files array.");
  const written = [];
  for (let i = 0; i < items.length; i++) {
    if (isCancelled(taskId)) {
      const err = new Error(`Cancelled after ${written.length}/${items.length} file(s).`);
      err.cancelled = true;
      throw err;
    }
    const item = items[i] || {};
    const targetPath = path.resolve(String(item.filePath || item.path || ""));
    if (!targetPath) throw new Error(`Batch item #${i + 1} is missing filePath.`);
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    if (item.append) {
      await fs.promises.appendFile(targetPath, String(item.content ?? ""), "utf-8");
    } else {
      atomicWriteText(targetPath, String(item.content ?? ""));
    }
    const st = await fs.promises.stat(targetPath);
    written.push({ filePath: targetPath, sizeBytes: st.size });
    sendProgress(taskId, ((i + 1) / items.length) * 100, `Wrote ${i + 1}/${items.length}: ${path.basename(targetPath)}`);
  }
  return {
    count: written.length,
    files: written,
    message: `Successfully wrote ${written.length} file(s) in background.`,
  };
}

async function handleGenerateReportFiles(taskId, payload = {}) {
  const base = path.resolve(String(payload.basePath || ""));
  const markdown = String(payload.markdown || "");
  const title = String(payload.title || "Delshiv AI Report");
  const format = String(payload.format || "both").toLowerCase();
  if (!base) throw new Error("generateReportFiles requires basePath.");

  sendProgress(taskId, 25, "Creating report directory");
  await fs.promises.mkdir(path.dirname(base), { recursive: true });
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");

  const files = [];
  if (format === "markdown" || format === "both") {
    atomicWriteText(`${base}.md`, markdown);
    files.push(`${base}.md`);
    sendProgress(taskId, format === "both" ? 60 : 100, `Wrote ${path.basename(base)}.md`);
  }
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");
  if (format === "html" || format === "both") {
    atomicWriteText(`${base}.html`, markdownToHtml(markdown, title));
    files.push(`${base}.html`);
    sendProgress(taskId, 100, `Wrote ${path.basename(base)}.html`);
  }
  return {
    files,
    title,
    message: `Report generated in background: ${files.join(", ")}`,
  };
}

async function handleCopyPath(taskId, payload = {}) {
  const src = path.resolve(String(payload.sourcePath || ""));
  let dst = path.resolve(String(payload.destinationPath || ""));
  const overwrite = Boolean(payload.overwrite);
  if (!fs.existsSync(src)) throw new Error(`Source does not exist: ${src}`);
  if (fs.existsSync(dst) && fs.statSync(dst).isDirectory()) {
    dst = path.join(dst, path.basename(src));
  }
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");
  sendProgress(taskId, 25, `Copying ${path.basename(src)}`);
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  await fs.promises.cp(src, dst, { recursive: true, force: overwrite });
  sendProgress(taskId, 100, `Copied to ${dst}`);
  return {
    sourcePath: src,
    destinationPath: dst,
    message: `Copied "${path.basename(src)}" to ${dst}`,
  };
}

async function handleMovePath(taskId, payload = {}) {
  const src = path.resolve(String(payload.sourcePath || ""));
  let dst = path.resolve(String(payload.destinationPath || ""));
  const overwrite = Boolean(payload.overwrite);
  if (!fs.existsSync(src)) throw new Error(`Source does not exist: ${src}`);
  if (fs.existsSync(dst) && fs.statSync(dst).isDirectory()) {
    dst = path.join(dst, path.basename(src));
  }
  if (fs.existsSync(dst) && !overwrite) {
    throw new Error(`Destination already exists: ${dst}`);
  }
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");
  sendProgress(taskId, 25, `Moving ${path.basename(src)}`);
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  try {
    await fs.promises.rename(src, dst);
  } catch (err) {
    if (err?.code === "EXDEV") {
      await fs.promises.cp(src, dst, { recursive: true, force: overwrite });
      await fs.promises.rm(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
  sendProgress(taskId, 100, `Moved to ${dst}`);
  return {
    sourcePath: src,
    destinationPath: dst,
    message: `Moved "${path.basename(src)}" to ${dst}`,
  };
}

async function handleSearchFiles(taskId, payload = {}) {
  sendProgress(taskId, 15, `Searching "${payload.query || "*"}"`);
  const res = await searchFiles(payload);
  if (isCancelled(taskId)) throw new Error("Task cancelled by user.");
  sendProgress(taskId, 100, `Matched ${res.count || 0} item(s)`);
  return res;
}

async function handleSteppedTask(taskId, payload = {}) {
  const steps = Math.max(1, Math.min(200, Number(payload.steps) || 5));
  const delayMs = Math.max(10, Math.min(2000, Number(payload.delayMs) || 50));
  const outFile = payload.filePath ? path.resolve(String(payload.filePath)) : "";
  for (let i = 1; i <= steps; i++) {
    if (isCancelled(taskId)) {
      const err = new Error(`Stopped at step ${i - 1}/${steps} by user request.`);
      err.cancelled = true;
      throw err;
    }
    await new Promise((r) => setTimeout(r, delayMs));
    if (outFile && payload.writeSteps) {
      await fs.promises.mkdir(path.dirname(outFile), { recursive: true });
      await fs.promises.appendFile(outFile, `Step ${i}/${steps}\n`, "utf-8");
    }
    sendProgress(taskId, (i / steps) * 100, `Completed step ${i}/${steps}`);
  }
  return {
    stepsCompleted: steps,
    filePath: outFile || undefined,
    message: `Completed ${steps} background step(s).`,
  };
}

const HANDLERS = {
  writeFile: handleWriteFile,
  writeBatchFiles: handleWriteBatchFiles,
  generateReportFiles: handleGenerateReportFiles,
  copyPath: handleCopyPath,
  movePath: handleMovePath,
  searchFiles: handleSearchFiles,
  steppedTask: handleSteppedTask,
};

parentPort.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "cancel") {
    if (msg.taskId) cancelledTaskIds.add(String(msg.taskId));
    return;
  }
  if (msg.type !== "run") return;

  const taskId = String(msg.taskId || "");
  const taskType = String(msg.taskType || "");
  const payload = msg.payload && typeof msg.payload === "object" ? msg.payload : {};

  try {
    const fn = HANDLERS[taskType];
    if (!fn) throw new Error(`Unsupported worker task type: "${taskType}"`);
    if (isCancelled(taskId)) {
      parentPort.postMessage({ type: "cancelled", taskId, message: "Task cancelled before execution." });
      return;
    }
    const result = await fn(taskId, payload);
    if (isCancelled(taskId)) {
      parentPort.postMessage({ type: "cancelled", taskId, message: "Task cancelled by user." });
      return;
    }
    parentPort.postMessage({ type: "result", taskId, result });
  } catch (err) {
    if (isCancelled(taskId) || err?.cancelled) {
      parentPort.postMessage({
        type: "cancelled",
        taskId,
        message: err?.message || "Task cancelled by user.",
      });
    } else {
      parentPort.postMessage({
        type: "error",
        taskId,
        error: err?.message || String(err),
        stack: err?.stack || "",
      });
    }
  } finally {
    cancelledTaskIds.delete(taskId);
  }
});
