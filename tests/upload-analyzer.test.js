import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { createUploadAnalyzer, parseCsvToStructured, runSecurityScan } from "../src/files/uploadAnalyzer.js";

test("Upload security scan rejects disallowed types, MIME mismatches, and disguised executables", () => {
  // Valid text
  assert.equal(runSecurityScan(Buffer.from("hello world"), ".txt", "text/plain").safe, true);

  // Disallowed extension
  const exeExt = runSecurityScan(Buffer.from("MZ\x90\x00"), ".exe", "application/x-msdownload");
  assert.equal(exeExt.safe, false);

  // Disguised PE/MZ binary inside .png
  const fakePng = runSecurityScan(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), ".png", "image/png");
  assert.equal(fakePng.safe, false);
  assert.match(fakePng.reason, /executable/i);

  // MIME mismatch
  const badMime = runSecurityScan(Buffer.from("print(1)"), ".py", "image/png");
  assert.equal(badMime.safe, false);

  // Invalid PDF magic bytes
  const badPdf = runSecurityScan(Buffer.from("not a pdf"), ".pdf", "application/pdf");
  assert.equal(badPdf.safe, false);
});

test("parseCsvToStructured converts CSV into JSON records and numeric column stats", () => {
  const csv = 'item,qty,price\n"Widget, Pro",10,25.5\n"Gadget",20,14.5\n';
  const parsed = parseCsvToStructured(csv);
  assert.equal(parsed.totalRows, 2);
  assert.deepEqual(parsed.headers, ["item", "qty", "price"]);
  assert.equal(parsed.records[0].item, "Widget, Pro");
  assert.equal(parsed.numericStats.qty.min, 10);
  assert.equal(parsed.numericStats.qty.max, 20);
  assert.equal(parsed.numericStats.price.avg, 20);
});

test("UploadAnalyzer isolates uploads, parses Markdown/CSV/PDF, retrieves RAG chunks & cleans up", async () => {
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-upload-sandbox-"));
  const analyzer = createUploadAnalyzer({ uploadsDir: sandboxDir });

  try {
    // 1. Markdown upload with path traversal attempt in fileName
    const mdText = "# Architecture\nDelshiv uses multi-threading.\n\n## Security\nUploads stay isolated.\n";
    const mdRes = await analyzer.analyzeUpload({
      fileName: "../../evil/../design_notes.md",
      base64Data: Buffer.from(mdText, "utf-8").toString("base64"),
      mimeType: "text/markdown",
    });
    assert.equal(mdRes.ok, true);
    assert.equal(mdRes.upload.fileName, "design_notes.md");
    assert.equal(path.dirname(mdRes.upload.sandboxPath), path.resolve(sandboxDir));
    assert.equal(mdRes.upload.hierarchy.length, 2);
    assert.equal(mdRes.upload.hierarchy[0].label, "Architecture");

    // 2. CSV upload
    const csvRes = await analyzer.analyzeUpload({
      fileName: "sales.csv",
      base64Data: Buffer.from("month,revenue\nJan,1000\nFeb,1500\n", "utf-8").toString("base64"),
      mimeType: "text/csv",
    });
    assert.equal(csvRes.ok, true);
    assert.equal(csvRes.upload.kind, "tabular");
    assert.equal(csvRes.upload.structuredSummary.totalRows, 2);

    // 3. Compressed FlateDecode PDF upload
    const pdfStream = zlib.deflateSync(Buffer.from("BT /F1 12 Tf 72 720 Td (Quarterly Delshiv Summary) Tj ET", "latin1"));
    const pdfBuf = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj << /Length " + pdfStream.length + " >>\nstream\n", "latin1"),
      pdfStream,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);
    const pdfRes = await analyzer.analyzeUpload({
      fileName: "report.pdf",
      base64Data: pdfBuf.toString("base64"),
      mimeType: "application/pdf",
    });
    assert.equal(pdfRes.ok, true);
    assert.equal(pdfRes.upload.kind, "pdf");
    assert.match(pdfRes.upload.previewText, /Quarterly Delshiv Summary/);

    // 4. Context retrieval (RAG + inline parts)
    const ctx = analyzer.buildUploadContextForPrompt([mdRes.upload.id, csvRes.upload.id, pdfRes.upload.id], "multi-threading revenue");
    assert.equal(ctx.usedFiles.length, 3);
    assert.match(ctx.promptContext, /multi-threading/);
    assert.match(ctx.promptContext, /revenue/);
    assert.equal(ctx.inlineParts.length, 1); // PDF inlineData attached

    // 5. Remove upload deletes sandbox file
    const rem = await analyzer.removeUpload(mdRes.upload.id);
    assert.equal(rem.ok, true);
    assert.equal(fs.existsSync(mdRes.upload.sandboxPath), false);
  } finally {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
});
