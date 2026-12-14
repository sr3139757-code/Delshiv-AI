<div align="center">

![Delshiv AI â€” Futuristic Command Center](assets/delshiv-banner.svg)

# DELSHIV AI

**Real-Time Voice, Fast Flash Neural Core & Autonomous Desktop Command Center**

[![Version](https://img.shields.io/badge/version-1.0.2-22d3ee?style=for-the-badge)](https://github.com/sr3139757-code/Delshiv-AI/releases/tag/v1.0.2)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-38bdf8?style=for-the-badge&logo=windows)](https://github.com/sr3139757-code/Delshiv-AI/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-35.x-6366f1?style=for-the-badge&logo=electron)](https://www.electronjs.org/)
[![License](https://img.shields.io/badge/license-ISC-10b981?style=for-the-badge)](LICENSE)

[â¬‡ï¸ Download Windows Installer (.exe)](https://github.com/sr3139757-code/Delshiv-AI/releases/download/v1.0.2/Delshiv-AI-Setup-1.0.2.exe) â€¢ [ðŸš€ Quick Start](#-quick-start) â€¢ [ðŸ› ï¸ Features](#-key-features)

</div>

---

## âœ¨ Key Features

- **ðŸŽ™ï¸ Real-Time Voice & Flash Neural Core**: Two-way live voice conversation via Gemini Live WebSocket, Gemini Flash text ReAct loop, Kokoro TTS, transcript correction, and offline Ollama fallback.
- **ðŸ–¥ï¸ Windows Screen & UI Automation**: Native Windows OCR (`DelshivOcr`), UI Automation (`DelshivUia`), template image matching (`DelshivImage`), mouse/keyboard automation, window management, and CDP browser control.
- **ðŸ§  SQLite Vector RAG Memory**: Persistent hybrid retrieval combining ANN vector search + BM25 ranking, temporal decay, memory consolidation, past chat archive, and document Q&A (PDF, DOCX, XLSX, CSV, code).
- **ðŸ›‘ Global Stop-Task Layer**: Say or type `"stop task"` (or `"task stop"`, `"ruk jao"`, `"cancel task"`) at any moment to immediately halt active foreground tools, PowerShell process trees, UI automation, and background workers.
- **ðŸ” Security & PIN Guard**: Salted `scrypt` PIN lock for sensitive tools, risk-classified command guard, user approval dialogs, and encrypted secrets storage.
- **ðŸ§° Full Desktop & Coding Toolkit**: Autonomous coding agent, background worker pool, file search & organizer, clipboard intelligence, Gmail integration, Excel tool, system health monitor, and Earth HUD telemetry.

---

## ðŸ“¦ Download (.exe)

Download the latest Windows installer directly from Releases:

- **[Delshiv-AI-Setup-1.0.2.exe](https://github.com/sr3139757-code/Delshiv-AI/releases/download/v1.0.2/Delshiv-AI-Setup-1.0.2.exe)** (Direct Download)

---

## ðŸš€ Quick Start (From Source)

```bash
# 1. Install dependencies
npm install

# 2. Run the Electron desktop app
npm start

# 3. Run unit & integration tests
npm test

# 4. Build Windows NSIS installer (.exe)
npm run dist
```

> **Note (Windows PowerShell):** If `ELECTRON_RUN_AS_NODE=1` is set in your shell environment, clear it before launching (`Start_Delshiv_AI.bat` handles this automatically).

---

<div align="center">
  <sub>Designed &amp; built by <b>Mr. Shivam</b></sub>
</div>
