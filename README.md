<div align="center">

# DELSHIV AI

**Real-time voice, fast neural core and an autonomous Windows command center**

[![CI](https://github.com/sr3139757-code/Delshiv-AI/actions/workflows/ci.yml/badge.svg)](https://github.com/sr3139757-code/Delshiv-AI/actions/workflows/ci.yml)\n[![Version](https://img.shields.io/badge/version-1.0.3-22d3ee?style=for-the-badge)](https://github.com/sr3139757-code/Delshiv-AI/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-38bdf8?style=for-the-badge&logo=windows)](https://github.com/sr3139757-code/Delshiv-AI/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-35.x-6366f1?style=for-the-badge&logo=electron)](https://www.electronjs.org/)
[![License](https://img.shields.io/badge/license-ISC-10b981?style=for-the-badge)](LICENSE)

[Download for Windows](https://github.com/sr3139757-code/Delshiv-AI/releases/latest) · [Quick start](#quick-start-from-source) · [Features](#features) · [Troubleshooting](#troubleshooting)

</div>

---

## Overview

Delshiv AI is a desktop assistant you talk to out loud. It listens, answers in voice, works on your Windows PC (files, apps, windows, settings, the browser), and remembers past conversations and documents.

## Features

- **Real-time voice**: two-way live conversation through the Gemini Live WebSocket, with Kokoro text-to-speech and transcript correction.
- **Fast reasoning loop**: Gemini Flash runs a ReAct-style loop for text tasks.
- **Offline fallback**: when the internet or Gemini is unavailable, it switches to a local Ollama model.
- **Windows screen and UI automation**: native Windows OCR, UI Automation, template image matching, mouse and keyboard control, window management, and Chrome DevTools (CDP) browser control.
- **Memory**: SQLite vector store with hybrid search (ANN vectors plus BM25 ranking), temporal decay, memory consolidation, a searchable chat archive, and document Q&A for PDF, DOCX, XLSX, CSV and code files.
- **Global stop**: say or type `stop task`, `task stop`, `ruk jao` or `cancel task` at any time to halt running tools, PowerShell process trees, UI automation and background workers.
- **Security**: salted `scrypt` PIN lock for sensitive tools, a risk-classified command guard, approval dialogs before risky actions, and encrypted secrets storage.
- **Toolkit**: coding agent, background worker pool, file search and organizer, clipboard history and intelligence, Gmail integration, Excel tool, system health monitor.

## Requirements

- Windows 10 or 11, 64-bit
- Node.js 22 or newer (only needed when running from source)
- A Gemini API key (for voice and the main model)
- Optional: [Ollama](https://ollama.com) with a local model, for offline use

## Installation

### Option 1: Installer (recommended)

1. Open the [latest release](https://github.com/sr3139757-code/Delshiv-AI/releases/latest).
2. Download `Delshiv-AI-Setup-<version>.exe`.
3. Run the installer and launch Delshiv AI from the Start menu.

### Option 2: From source

```powershell
git clone https://github.com/sr3139757-code/Delshiv-AI.git
cd Delshiv-AI
npm install
npm start
```

Other useful scripts:

| Command | What it does |
| --- | --- |
| `npm start` | Runs the Electron app in development mode |
| `npm test` | Runs the unit and integration tests |
| `npm run dist` | Builds the Windows NSIS installer into `dist/` |

If `ELECTRON_RUN_AS_NODE=1` is set in your shell, clear it first. `Start_Delshiv_AI.bat` does this for you.

## Configuration

1. Provide your Gemini API key when the app asks for it. Keys are kept on your PC, not in the repository.
2. For offline mode, install Ollama and pull a local model with `ollama pull <model-name>`.
3. Set a PIN to lock sensitive tools.

Never commit API keys or `.env` files. Check `.gitignore` before every push.

## Project structure

```
main.js                 Electron main process and app wiring
preload.cjs             Secure bridge between the UI and the main process
src/                    Renderer UI
native/                 Native Windows OCR and UI Automation helpers
tools/                  Build and maintenance scripts
tests/                  Unit and integration tests
*.js (root)             Feature modules: memory-db, screen-agent, scheduler,
                        clipboard-history, document-qa, junk-cleaner and others
```

## Testing

```powershell
npm test          # node --test tests/*.test.js
npm run check     # syntax check via tools/check-syntax.mjs
```

Tests run without a network connection. Add a test in `tests/` for every bug fix or new tool.

## Releasing

1. Bump the version in `package.json` and the README badge.
2. Run `npm test`, then `npm run dist`.
3. Create a GitHub release with a tag such as `v1.0.3` and upload the `.exe`.
4. Follow `RELEASE_GUIDE.md` for the full checklist.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Voice does not start | Check the Gemini API key in Settings and your internet connection. |
| `npm start` opens nothing | Clear `ELECTRON_RUN_AS_NODE`, then run `npm install` again. |
| Offline mode does not respond | Make sure Ollama is running (`ollama list`) and the model is pulled. |
| Screen automation fails | Make sure the target window is open and not minimised. |

## Contributing

Pull requests are welcome. Keep changes small, add tests, and describe what you changed and why.

Project coding rules live in [GEMINI.md](GEMINI.md). Please read them before you change code.

## License

Released under the ISC License. See [LICENSE](LICENSE).

---

<div align="center">
  <sub>Designed and built by <b>Mr. Shivam</b></sub>
</div>

