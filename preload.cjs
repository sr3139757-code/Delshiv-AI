const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("delshivHost", {
  loginWithGoogle: () => ipcRenderer.invoke("google-login"),
  getCurrentUser: () => ipcRenderer.invoke("get-current-user"),
  logout: () => ipcRenderer.invoke("logout"),
  getApiKey: () => ipcRenderer.invoke("delshiv:get-api-key"),
  geminiGenerate: (opts = {}) => ipcRenderer.invoke("delshiv:gemini-generate", opts),
  liveOpen: () => ipcRenderer.invoke("delshiv:live-open"),
  liveSend: (opts = {}) => ipcRenderer.invoke("delshiv:live-send", opts),
  liveClose: (opts = {}) => ipcRenderer.invoke("delshiv:live-close", opts),
  onLiveEvent: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:live-event", handler);
    return () => ipcRenderer.removeListener("delshiv:live-event", handler);
  },
  getSettings: () => ipcRenderer.invoke("delshiv:get-settings"),
  saveSettings: (opts = {}) => ipcRenderer.invoke("delshiv:save-settings", opts),
  getRemoteConfig: () => ipcRenderer.invoke("delshiv:get-remote-config"),
  refreshRemoteConfig: () => ipcRenderer.invoke("delshiv:refresh-remote-config"),
  onRemoteConfigUpdated: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:remote-config-updated", handler);
    return () => ipcRenderer.removeListener("delshiv:remote-config-updated", handler);
  },
  getAutoStart: () => ipcRenderer.invoke("delshiv:get-auto-start"),
  updaterGetState: () => ipcRenderer.invoke("delshiv:updater-get-state"),
  updaterCheck: () => ipcRenderer.invoke("delshiv:updater-check"),
  updaterSetEnabled: (enabled) => ipcRenderer.invoke("delshiv:updater-set-enabled", Boolean(enabled)),
  updaterInstall: (choice) => ipcRenderer.invoke("delshiv:updater-install", String(choice || "later")),
  onUpdateStatus: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:update-status", handler);
    return () => ipcRenderer.removeListener("delshiv:update-status", handler);
  },
  fetchLiveNews: (opts = {}) => ipcRenderer.invoke("delshiv:fetch-live-news", opts),
  executeTool: (payload = {}) => ipcRenderer.invoke("delshiv:execute-tool", payload),
  stopAllTasks: (opts = {}) => ipcRenderer.invoke("delshiv:stop-all-tasks", opts),
  runCommand: (opts = {}) => ipcRenderer.invoke("delshiv:run-command", opts),
  readFile: (opts = {}) => ipcRenderer.invoke("delshiv:read-file", opts),
  writeFile: (opts = {}) => ipcRenderer.invoke("delshiv:write-file", opts),
  editFile: (opts = {}) => ipcRenderer.invoke("delshiv:edit-file", opts),
  globFiles: (opts = {}) => ipcRenderer.invoke("delshiv:glob-files", opts),
  searchFiles: (opts = {}) => ipcRenderer.invoke("delshiv:search-files", opts),
  movePath: (opts = {}) => ipcRenderer.invoke("delshiv:move-path", opts),
  renamePath: (opts = {}) => ipcRenderer.invoke("delshiv:rename-path", opts),
  copyPath: (opts = {}) => ipcRenderer.invoke("delshiv:copy-path", opts),
  revealPath: (opts = {}) => ipcRenderer.invoke("delshiv:reveal-path", opts),
  bgTasksList: () => ipcRenderer.invoke("delshiv:bg-tasks-list"),
  bgTaskRun: (opts = {}) => ipcRenderer.invoke("delshiv:bg-task-run", opts),
  bgTaskCancel: (opts = {}) => ipcRenderer.invoke("delshiv:bg-task-cancel", opts),
  bgTaskCancelAll: () => ipcRenderer.invoke("delshiv:bg-task-cancel-all"),
  onBgTaskUpdate: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:bg-task-update", handler);
    return () => ipcRenderer.removeListener("delshiv:bg-task-update", handler);
  },
  uploadAnalyze: (opts = {}) => ipcRenderer.invoke("delshiv:upload-analyze", opts),
  uploadRemove: (opts = {}) => ipcRenderer.invoke("delshiv:upload-remove", opts),
  uploadList: () => ipcRenderer.invoke("delshiv:upload-list"),
  uploadContext: (opts = {}) => ipcRenderer.invoke("delshiv:upload-context", opts),
  webSearch: (opts = {}) => ipcRenderer.invoke("delshiv:web-search", opts),
  openUrl: (opts = {}) => ipcRenderer.invoke("delshiv:open-url", opts),
  manageNotes: (opts = {}) => ipcRenderer.invoke("delshiv:manage-notes", opts),
  manageTasks: (opts = {}) => ipcRenderer.invoke("delshiv:manage-tasks", opts),
  getTavilyKeyStatus: () => ipcRenderer.invoke("delshiv:get-tavily-key-status"),
  saveTavilyKey: (key) => ipcRenderer.invoke("delshiv:save-tavily-key", key),
  getCloudCodeKeyStatus: () => ipcRenderer.invoke("delshiv:get-cloudcode-key-status"),
  saveCloudCodeKey: (key) => ipcRenderer.invoke("delshiv:save-cloudcode-key", key),
  getOpenRouterKeyStatus: () => ipcRenderer.invoke("delshiv:get-openrouter-key-status"),
  saveOpenRouterKey: (key) => ipcRenderer.invoke("delshiv:save-openrouter-key", key),
  getCodingAgentConfig: () => ipcRenderer.invoke("delshiv:get-coding-agent-config"),
  saveCodingAgentConfig: (cfg) => ipcRenderer.invoke("delshiv:save-coding-agent-config", cfg),
  excelTool: (opts = {}) => ipcRenderer.invoke("delshiv:excel-tool", opts),
  fetchPage: (opts = {}) => ipcRenderer.invoke("delshiv:fetch-page", opts),
  youtubeTranscript: (opts = {}) => ipcRenderer.invoke("delshiv:youtube-transcript", opts),
  saveApiKey: (key) => ipcRenderer.invoke("delshiv:save-api-key", key),
  setAutoStart: (enabled) => ipcRenderer.invoke("delshiv:set-auto-start", enabled),
  getErrorLogs: () => ipcRenderer.invoke("delshiv:get-error-logs"),
  clearErrorLogs: () => ipcRenderer.invoke("delshiv:clear-error-logs"),
  logError: (payload = {}) => ipcRenderer.invoke("delshiv:log-error", payload),
  onErrorLog: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, entry) => callback(entry);
    ipcRenderer.on("delshiv:error-log", handler);
    return () => ipcRenderer.removeListener("delshiv:error-log", handler);
  },
  onToolStream: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:tool-stream", handler);
    return () => ipcRenderer.removeListener("delshiv:tool-stream", handler);
  },
  behaviorRecord: (opts = {}) => ipcRenderer.invoke("delshiv:behavior-record", opts),
  behaviorSummary: () => ipcRenderer.invoke("delshiv:behavior-summary"),
  behaviorReset: () => ipcRenderer.invoke("delshiv:behavior-reset"),
  queueAdd: (opts = {}) => ipcRenderer.invoke("delshiv:queue-add", opts),
  queueList: () => ipcRenderer.invoke("delshiv:queue-list"),
  queueRemove: (id) => ipcRenderer.invoke("delshiv:queue-remove", { id }),
  generateReport: (opts = {}) => ipcRenderer.invoke("delshiv:generate-report", opts),
  organizeFiles: (opts = {}) => ipcRenderer.invoke("delshiv:organize-files", opts),
  memory: (opts = {}) => ipcRenderer.invoke("delshiv:memory", opts),
  queryDocument: (opts = {}) => ipcRenderer.invoke("delshiv:query-document", opts),
  manageWindows: (opts = {}) => ipcRenderer.invoke("delshiv:manage-windows", opts),
  memoryAutoExtract: (opts = {}) => ipcRenderer.invoke("delshiv:memory-auto-extract", opts),
  chatSearch: (opts = {}) => ipcRenderer.invoke("delshiv:chat-search", opts),
  memoryRetrieve: (opts = {}) => ipcRenderer.invoke("delshiv:memory-retrieve", opts),
  memoryRagContext: (opts = {}) => ipcRenderer.invoke("delshiv:memory-rag-context", opts),
  memoryRagStats: () => ipcRenderer.invoke("delshiv:memory-rag-stats"),
  memoryReflect: () => ipcRenderer.invoke("delshiv:memory-reflect"),
  memoryForgetOld: () => ipcRenderer.invoke("delshiv:memory-forget-old"),
  memoryFacts: (opts = {}) => ipcRenderer.invoke("delshiv:memory-facts", opts),
  memoryUpdateFact: (opts = {}) => ipcRenderer.invoke("delshiv:memory-update-fact", opts),
  memoryDeleteFact: (opts = {}) => ipcRenderer.invoke("delshiv:memory-delete-fact", opts),
  onOpenMemoryViewer: (cb) => {
    if (typeof cb !== "function") return () => {};
    const h = () => cb();
    ipcRenderer.on("delshiv:open-memory-viewer", h);
    return () => ipcRenderer.removeListener("delshiv:open-memory-viewer", h);
  },
  memoryDbSaveMsg: (opts = {}) => ipcRenderer.invoke("delshiv:memory-db-save-msg", opts),
  memoryDbBootstrap: (opts = {}) => ipcRenderer.invoke("delshiv:memory-db-bootstrap", opts),
  memoryDbSummarize: (opts = {}) => ipcRenderer.invoke("delshiv:memory-db-summarize", opts),
  memoryDbListSessions: (opts = {}) => ipcRenderer.invoke("delshiv:memory-db-list-sessions", opts),
  memoryDbGetSession: (opts = {}) => ipcRenderer.invoke("delshiv:memory-db-get-session", opts),
  memoryDbDeleteSession: (opts = {}) => ipcRenderer.invoke("delshiv:memory-db-delete-session", opts),
  getPcKnowledge: (opts = {}) => ipcRenderer.invoke("delshiv:pc-knowledge", opts),
  understandCommand: (opts = {}) => ipcRenderer.invoke("delshiv:understand-command", opts),
  readWebPage: (opts = {}) => ipcRenderer.invoke("delshiv:read-web-page", opts),
  clipboardHistory: (opts = {}) => ipcRenderer.invoke("delshiv:clipboard-history", opts),
  focusMode: (opts = {}) => ipcRenderer.invoke("delshiv:focus-mode", opts),
  mediaControl: (opts = {}) => ipcRenderer.invoke("delshiv:media-control", opts),
  pinLock: (opts = {}) => ipcRenderer.invoke("delshiv:pin-lock", opts),
  startupPin: (opts = {}) => ipcRenderer.invoke("delshiv:startup-pin", opts),
  backupNow: () => ipcRenderer.invoke("delshiv:backup-now"),
  backupList: () => ipcRenderer.invoke("delshiv:backup-list"),
  backupDetails: () => ipcRenderer.invoke("delshiv:backup-details"),
  backupRestore: (opts = {}) => ipcRenderer.invoke("delshiv:backup-restore", opts),
  relaunchApp: () => ipcRenderer.invoke("delshiv:app-relaunch"),
  managePlugins: (opts = {}) => ipcRenderer.invoke("delshiv:manage-plugins", opts),
  cleanJunk: (opts = {}) => ipcRenderer.invoke("delshiv:clean-junk", opts),
  readGmail: (opts = {}) => ipcRenderer.invoke("delshiv:read-gmail", opts),
  openFile: (opts = {}) => ipcRenderer.invoke("delshiv:open-file", opts),
  smartExecute: (opts = {}) => ipcRenderer.invoke("delshiv:smart-execute", opts),
  codingAgent: (opts = {}) => ipcRenderer.invoke("delshiv:coding-agent", opts),
  systemHealth: (opts = {}) => ipcRenderer.invoke("delshiv:system-health", opts),
  networkTools: (opts = {}) => ipcRenderer.invoke("delshiv:network-tools", opts),
  ruleEngine: (opts = {}) => ipcRenderer.invoke("delshiv:rule-engine", opts),
  extractTextFromImage: (opts = {}) => ipcRenderer.invoke("delshiv:extract-text-ocr", opts),
  ollamaStatus: () => ipcRenderer.invoke("delshiv:ollama-status"),
  ollamaChat: (opts = {}) => ipcRenderer.invoke("delshiv:ollama-chat", opts),
  onRuleFired: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:rule-fired", handler);
    return () => ipcRenderer.removeListener("delshiv:rule-fired", handler);
  },
  quickbarRun: (text) => ipcRenderer.invoke("delshiv:quickbar-run", String(text || "")),
  quickbarHide: () => ipcRenderer.invoke("delshiv:quickbar-hide"),
  quickbarResize: (height) => ipcRenderer.invoke("delshiv:quickbar-resize", Number(height)),
  scheduleTask: (opts = {}) => ipcRenderer.invoke("delshiv:schedule-task", opts),
  onScheduledTaskFired: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:scheduler-fired", handler);
    return () => ipcRenderer.removeListener("delshiv:scheduler-fired", handler);
  },
  analyzeClipboard: (opts = {}) => ipcRenderer.invoke("delshiv:analyze-clipboard", opts),
  setClipboardWatch: (enabled) => ipcRenderer.invoke("delshiv:set-clipboard-watch", Boolean(enabled)),
  onClipboardAnalysis: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:clipboard-analysis", handler);
    return () => ipcRenderer.removeListener("delshiv:clipboard-analysis", handler);
  },
  copyText: (text) => ipcRenderer.invoke("delshiv:copy-text", String(text || "")),
  liveScreenSources: () => ipcRenderer.invoke("delshiv:live-screen-sources"),
  liveScreenSelect: (opts = {}) => ipcRenderer.invoke("delshiv:live-screen-select", opts),
  liveScreenSaveFrame: (opts = {}) => ipcRenderer.invoke("delshiv:live-screen-save-frame", opts),
  onTriggerVoice: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = () => callback();
    ipcRenderer.on("delshiv:trigger-voice-listening", handler);
    return () => ipcRenderer.removeListener("delshiv:trigger-voice-listening", handler);
  },
  mindSetActive: (opts = {}) => ipcRenderer.invoke("delshiv:mind-set-active", opts),
  mindSignal: (opts = {}) => ipcRenderer.invoke("delshiv:mind-signal", opts),
  mindTickNow: () => ipcRenderer.invoke("delshiv:mind-tick-now"),
  onMindNudge: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("delshiv:mind-nudge", handler);
    return () => ipcRenderer.removeListener("delshiv:mind-nudge", handler);
  },
});
