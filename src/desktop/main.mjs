import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, Notification, screen, session, shell } from 'electron';
import {
  PAN_VOICES,
  PanAntigravityBrain,
  QuotaService,
  WindowsVoiceEngine,
  addMemoryFact,
  addPanTask,
  answerPan,
  buildSampleSnapshot,
  checkOllamaStatus,
  completePanTask,
  evaluateQuotaPose,
  fetchGmailSummary,
  formatCountdownSpoken,
  formatRemaining,
  formatRemainingSpoken,
  generateMorningBriefing,
  getConnectorStatusSafe,
  getSttStatus,
  getTelemetrySummary,
  isScheduledBriefingDue,
  listMemoryFacts,
  listPanSkills,
  listPanTasks,
  loadMemoryStore,
  popDueScheduledEvents,
  recordTelemetry,
  runPanSkill,
  saveConnectorsPatch,
  syncFacebookPages,
  synthesizeNeuralSpeech,
  todayDateKey,
  transcribeAudioPcm,
  tryLocalJarvisAnswer,
  updateBriefingSchedule,
  warmupLocalStt,
} from '../../dist/core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, '.pan-data');
const SETTINGS_FILE = path.join(DATA_DIR, 'desktop-settings.json');

// Multiples of 4 so 125% (1.25x) and 150% (1.5x) Windows DPI scaling produce exact integer pixel sizes.
// Nothing sits beneath Pan now — hover HUD + mini bubble sit cleanly above his head!
const COMPACT_SIZES = {
  tiny: { width: 164, height: 136 },
  small: { width: 184, height: 156 },
  medium: { width: 208, height: 180 },
};
const EXPANDED_SIZE = { width: 356, height: 520 };

const ALLOWED_EXTERNAL_URLS = new Set([
  'https://myaccount.google.com/apppasswords',
  'https://console.groq.com/keys',
  'https://developers.facebook.com/tools/explorer/',
  'https://www.messenger.com/',
]);

function getStartupShortcutPath() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Pan Assistant.vbs');
}

function getAutoStartEnabled() {
  try {
    return fs.existsSync(getStartupShortcutPath());
  } catch {
    return false;
  }
}

function setAutoStartEnabled(enabled) {
  const shortcut = getStartupShortcutPath();
  try {
    if (enabled) {
      fs.mkdirSync(path.dirname(shortcut), { recursive: true });
      const launcher = path.join(ROOT, 'Launch Pan.vbs').replace(/"/g, '""');
      const vbs = `CreateObject("WScript.Shell").Run """${launcher}""", 1, False\r\n`;
      fs.writeFileSync(shortcut, vbs, 'utf8');
      return true;
    } else {
      if (fs.existsSync(shortcut)) fs.unlinkSync(shortcut);
      return false;
    }
  } catch {
    return getAutoStartEnabled();
  }
}

function notifyDesktop(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body, silent: true }).show();
    }
  } catch {
    // non-fatal
  }
}

let win = null;
let isQuitting = false;
let isExpanded = false;
let isDragging = false;
let isHovering = false;
let isBusy = false;

const defaultSettings = {
  size: 'small',
  roam: true,
  dockTaskbar: true,
  alwaysOnTop: true,
  aiBrain: true,
  holdSpacePtt: true,
  voiceId: PAN_VOICES[0].id,
  mode: 'live',
  scenario: 'healthy',
  selectedBucketId: null,
};

function loadSettings() {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return { ...defaultSettings };
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const validVoice = PAN_VOICES.some((v) => v.id === saved.voiceId)
      ? saved.voiceId
      : defaultSettings.voiceId;
    const validSize = COMPACT_SIZES[saved.size] ? saved.size : defaultSettings.size;
    return {
      size: validSize,
      roam: typeof saved.roam === 'boolean' ? saved.roam : defaultSettings.roam,
      dockTaskbar: typeof saved.dockTaskbar === 'boolean' ? saved.dockTaskbar : defaultSettings.dockTaskbar,
      alwaysOnTop: typeof saved.alwaysOnTop === 'boolean' ? saved.alwaysOnTop : defaultSettings.alwaysOnTop,
      aiBrain: typeof saved.aiBrain === 'boolean' ? saved.aiBrain : defaultSettings.aiBrain,
      holdSpacePtt: typeof saved.holdSpacePtt === 'boolean' ? saved.holdSpacePtt : defaultSettings.holdSpacePtt,
      voiceId: validVoice,
      mode: saved.mode === 'sample' ? 'sample' : 'live',
      scenario: typeof saved.scenario === 'string' ? saved.scenario : defaultSettings.scenario,
      selectedBucketId: typeof saved.selectedBucketId === 'string' ? saved.selectedBucketId : null,
    };
  } catch {
    return { ...defaultSettings };
  }
}

const settings = loadSettings();

function persistSettings() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

let panX = 0;
let panY = 0;
let panW = COMPACT_SIZES[settings.size].width;
let panH = COMPACT_SIZES[settings.size].height;

let dragStartCursor = null;
let dragStartX = 0;
let dragStartY = 0;
let lastDragCursorX = 0;
let dragTimer = null;
let glideTimer = null;
let topKeepAlive = null;
let roamLoop = null;
let briefingMonitor = null;
let quotaMonitor = null;
let spacePttProc = null;
const scheduledTimers = new Set();

function stopSpaceHoldMonitor() {
  if (spacePttProc) {
    try {
      spacePttProc.kill();
    } catch {
      // ignore
    }
    spacePttProc = null;
  }
}

function startSpaceHoldMonitor() {
  stopSpaceHoldMonitor();
  if (process.platform !== 'win32' || !settings.holdSpacePtt || isQuitting) return;

  const psScript = `
Add-Type -Namespace PanWin32 -Name KeyPoll -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);'
$downAt = [long]0
$active = $false
$parentPid = ${process.pid}
$tick = 0
while ($true) {
  $tick++
  if (($tick % 25) -eq 0) {
    if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }
  }
  $spaceDown = ([PanWin32.KeyPoll]::GetAsyncKeyState(0x20) -band 0x8000) -ne 0
  $modDown = (([PanWin32.KeyPoll]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0) -or (([PanWin32.KeyPoll]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0) -or (([PanWin32.KeyPoll]::GetAsyncKeyState(0x5B) -band 0x8000) -ne 0) -or (([PanWin32.KeyPoll]::GetAsyncKeyState(0x5C) -band 0x8000) -ne 0)
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($spaceDown -and -not $modDown) {
    if ($downAt -eq 0) {
      $downAt = $now
    } elseif (-not $active -and ($now - $downAt) -ge 420) {
      $active = $true
      [Console]::WriteLine('PTT_START')
      [Console]::Out.Flush()
    }
  } else {
    if ($active) {
      $active = $false
      [Console]::WriteLine('PTT_STOP')
      [Console]::Out.Flush()
    }
    $downAt = [long]0
  }
  Start-Sleep -Milliseconds 40
}
`;

  try {
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    spacePttProc = child;
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += String(chunk);
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const cmd = line.trim();
        if (cmd === 'PTT_START' && isWinAlive()) {
          win.show();
          win.moveTop();
          sendToRenderer('pan:ptt-start');
        } else if (cmd === 'PTT_STOP' && isWinAlive()) {
          sendToRenderer('pan:ptt-stop');
        }
      }
    });
    child.on('exit', () => {
      if (spacePttProc === child) spacePttProc = null;
    });
  } catch {
    spacePttProc = null;
  }
}

let behaviorState = 'idle'; // 'idle' | 'walking' | 'wave'
let walkDir = -1;
let behaviorEndsAt = Date.now() + 4000;
let lastCursorDir = 1;

const quotaService = new QuotaService();
const voiceEngine = new WindowsVoiceEngine();
const panBrain = new PanAntigravityBrain();

let currentSnapshot = buildSampleSnapshot(settings.scenario, Date.now(), settings.selectedBucketId);
let lastNotifiedQuotaBucket = null;
let lastNotifiedQuotaStatus = null;

function isWinAlive() {
  return Boolean(!isQuitting && win && !win.isDestroyed());
}

function sendToRenderer(channel, payload) {
  if (!isWinAlive()) return;
  try {
    if (win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  } catch {
    // safely ignore during teardown
  }
}

function getScreenWalls(w = panW, h = panH) {
  const area = screen.getPrimaryDisplay().workArea;
  const minX = area.x + 14;
  const maxX = Math.max(minX, area.x + area.width - w - 14);
  const minY = area.y + 10;
  const taskbarY = Math.max(minY, area.y + area.height - h);
  return { area, minX, maxX, minY, taskbarY };
}

function clampToWalls(x, y, w = panW, h = panH) {
  const { minX, maxX, minY, taskbarY } = getScreenWalls(w, h);
  return {
    x: Math.max(minX, Math.min(x, maxX)),
    y: Math.max(minY, Math.min(y, taskbarY)),
  };
}

function applyWindowBounds(x, y) {
  if (!isWinAlive()) return;
  const clamped = clampToWalls(x, y, panW, panH);
  panX = clamped.x;
  panY = clamped.y;
  try {
    win.setBounds(
      {
        x: Math.round(panX),
        y: Math.round(panY),
        width: panW,
        height: panH,
      },
      false,
    );
  } catch {
    // ignore if closing
  }
}

function resizeAndAnchor(nextW, nextH) {
  if (!isWinAlive()) return;
  const prevCenterX = panX + panW / 2;
  const prevBottomY = panY + panH;

  panW = nextW;
  panH = nextH;

  const targetX = prevCenterX - panW / 2;
  const targetY =
    settings.dockTaskbar && !isExpanded
      ? getScreenWalls(panW, panH).taskbarY
      : prevBottomY - panH;

  applyWindowBounds(targetX, targetY);
}

function stopGlide() {
  if (glideTimer) {
    clearInterval(glideTimer);
    glideTimer = null;
  }
}

function glideDownToTaskbar() {
  stopGlide();
  if (!settings.dockTaskbar || isExpanded || !isWinAlive()) return;
  const { taskbarY } = getScreenWalls(panW, panH);
  if (Math.abs(panY - taskbarY) <= 2) {
    applyWindowBounds(panX, taskbarY);
    return;
  }

  glideTimer = setInterval(() => {
    if (!isWinAlive() || isDragging || isExpanded || !settings.dockTaskbar) {
      stopGlide();
      return;
    }
    const targetY = getScreenWalls(panW, panH).taskbarY;
    const diff = targetY - panY;
    if (Math.abs(diff) <= 2) {
      applyWindowBounds(panX, targetY);
      stopGlide();
      sendToRenderer('pan:drag-motion', { dragging: false, landed: true, dir: walkDir });
      return;
    }
    applyWindowBounds(panX, panY + diff * 0.24);
  }, 16);
}

async function resolveSnapshot(opts = {}) {
  if (opts.mode) settings.mode = opts.mode;
  if (opts.scenario) settings.scenario = opts.scenario;
  if (opts.bucketId !== undefined) settings.selectedBucketId = opts.bucketId;

  if (settings.mode === 'live') {
    currentSnapshot = await quotaService.fetchLive(settings.selectedBucketId);
  } else {
    currentSnapshot = buildSampleSnapshot(settings.scenario, Date.now(), settings.selectedBucketId);
  }
  if (currentSnapshot.selectedBucketId) {
    settings.selectedBucketId = currentSnapshot.selectedBucketId;
  }
  persistSettings();
  return currentSnapshot;
}

function getTargetSize() {
  return isExpanded ? EXPANDED_SIZE : COMPACT_SIZES[settings.size];
}

function setExpanded(expand) {
  if (!isWinAlive()) return;
  isExpanded = expand;
  if (isExpanded) stopWalking('idle');
  const t = getTargetSize();
  resizeAndAnchor(t.width, t.height);
  sendToRenderer('pan:expanded-changed', isExpanded);
}

function pushSettings() {
  persistSettings();
  sendToRenderer('pan:settings-changed', { ...settings, voices: PAN_VOICES });
}

function stopWalking(nextState = 'idle') {
  if (behaviorState !== nextState) {
    behaviorState = nextState;
    sendToRenderer('pan:behavior-changed', { state: behaviorState, dir: walkDir });
  }
}

function startDragLoop() {
  if (!isWinAlive()) return;
  stopGlide();
  isDragging = true;
  stopWalking('idle');

  const cursor = screen.getCursorScreenPoint();
  dragStartCursor = cursor;
  lastDragCursorX = cursor.x;
  dragStartX = panX;
  dragStartY = panY;

  if (dragTimer) clearInterval(dragTimer);
  dragTimer = setInterval(() => {
    if (!isDragging || !isWinAlive() || !dragStartCursor) {
      stopDragLoop(true);
      return;
    }
    const cur = screen.getCursorScreenPoint();
    const dxFrame = cur.x - lastDragCursorX;
    lastDragCursorX = cur.x;

    if (Math.abs(dxFrame) >= 1) {
      const dragDir = dxFrame > 0 ? 1 : -1;
      walkDir = dragDir;
      sendToRenderer('pan:drag-motion', { dragging: true, landed: false, dir: dragDir });
    }

    const nx = dragStartX + (cur.x - dragStartCursor.x);
    const ny = dragStartY + (cur.y - dragStartCursor.y);
    applyWindowBounds(nx, ny);
  }, 16);
}

function stopDragLoop(silent = false) {
  isDragging = false;
  if (dragTimer) {
    clearInterval(dragTimer);
    dragTimer = null;
  }
  dragStartCursor = null;
  if (!silent && isWinAlive()) {
    sendToRenderer('pan:drag-motion', { dragging: false, landed: false, dir: walkDir });
    behaviorEndsAt = Date.now() + 5000;
    if (settings.dockTaskbar) {
      glideDownToTaskbar();
    }
  }
}

function cleanupAll() {
  isQuitting = true;
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore
  }
  if (topKeepAlive) {
    clearInterval(topKeepAlive);
    topKeepAlive = null;
  }
  if (roamLoop) {
    clearInterval(roamLoop);
    roamLoop = null;
  }
  if (briefingMonitor) {
    clearInterval(briefingMonitor);
    briefingMonitor = null;
  }
  if (quotaMonitor) {
    clearInterval(quotaMonitor);
    quotaMonitor = null;
  }
  stopGlide();
  stopDragLoop(true);
  stopSpaceHoldMonitor();
  for (const t of scheduledTimers) clearTimeout(t);
  scheduledTimers.clear();
  voiceEngine.stopListening();
  voiceEngine.stopSpeaking();
  panBrain.cancel();
}

function scheduleReminderTimer(minutes, label) {
  const ms = Math.max(1000, Math.round(minutes * 60_000));
  const t = setTimeout(() => {
    scheduledTimers.delete(t);
    if (!isWinAlive()) return;
    sendToRenderer('pan:announce', {
      text: `Time's up! Your ${label} timer finished!`,
      emotion: 'excited',
      speak: true,
    });
  }, ms);
  scheduledTimers.add(t);
}

async function runAndPushBriefing(speakAloud = false) {
  const snap = await resolveSnapshot({});
  const report = await generateMorningBriefing(snap);
  updateBriefingSchedule({ lastRunDate: todayDateKey() });
  sendToRenderer('pan:briefing-ready', report);
  if (speakAloud) {
    notifyDesktop("Pan's Morning Briefing", report.spokenText.slice(0, 180));
    sendToRenderer('pan:announce', {
      text: report.spokenText,
      emotion: report.emotion,
      speak: true,
    });
  }
  return report;
}

function createWindow() {
  const size = COMPACT_SIZES[settings.size];
  panW = size.width;
  panH = size.height;
  const { maxX, taskbarY } = getScreenWalls(panW, panH);
  panX = Math.max(24, maxX - 36);
  panY = taskbarY;

  win = new BrowserWindow({
    width: panW,
    height: panH,
    x: Math.round(panX),
    y: Math.round(panY),
    title: 'Pan',
    show: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver', 1);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.webContents.on('console-message', (_e, level, msg) => {
    if (level >= 2) console.error(`[Pan renderer] ${msg}`);
  });

  win.once('ready-to-show', () => {
    if (!isWinAlive()) return;
    win.show();
    win.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver', 1);
    win.moveTop();
    applyWindowBounds(panX, panY);

    setTimeout(async () => {
      if (!isWinAlive()) return;
      win.show();
      win.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver', 1);
      win.moveTop();
      applyWindowBounds(panX, panY);

      if (process.env.PAN_CAPTURE_PATH) {
        try {
          const img = await win.webContents.capturePage();
          fs.mkdirSync(path.dirname(process.env.PAN_CAPTURE_PATH), { recursive: true });
          fs.writeFileSync(process.env.PAN_CAPTURE_PATH, img.toPNG());
        } catch (err) {
          console.error('[Pan capture error]', err);
        }
      }
    }, 800);
  });

  // Always-on-top guard + hard laptop screen boundary watchdog
  topKeepAlive = setInterval(() => {
    if (!isWinAlive() || !win.isVisible()) return;
    if (settings.alwaysOnTop) {
      win.setAlwaysOnTop(true, 'screen-saver', 1);
    }
    if (!isDragging && !glideTimer) {
      const { minX, maxX, minY, taskbarY } = getScreenWalls(panW, panH);
      const targetY = settings.dockTaskbar && !isExpanded ? taskbarY : panY;
      const actual = win.getBounds();
      const driftedSize = Math.abs(actual.width - panW) > 3 || Math.abs(actual.height - panH) > 3;
      const outOfWall =
        actual.x < minX - 2 ||
        actual.x > maxX + 2 ||
        actual.y < minY - 2 ||
        actual.y > taskbarY + 2;
      if (driftedSize || outOfWall) {
        applyWindowBounds(panX, targetY);
      }
    }
  }, 2000);

  // Smooth 50fps Codex-style taskbar roaming with unbreakable laptop screen walls
  roamLoop = setInterval(() => {
    if (!isWinAlive() || !win.isVisible()) return;
    if (isDragging || isExpanded || isBusy || glideTimer) {
      if (behaviorState === 'walking') stopWalking('idle');
      return;
    }

    const cursor = screen.getCursorScreenPoint();
    const panCenterX = panX + panW / 2;
    const cursorDir = cursor.x >= panCenterX ? 1 : -1;

    if (behaviorState !== 'walking' && cursorDir !== lastCursorDir) {
      lastCursorDir = cursorDir;
      sendToRenderer('pan:cursor-side', cursorDir);
    }

    if (isHovering || !settings.roam) {
      if (behaviorState === 'walking') stopWalking('idle');
      return;
    }

    const now = Date.now();
    const { minX, maxX, taskbarY } = getScreenWalls(panW, panH);

    if (now >= behaviorEndsAt) {
      if (behaviorState === 'walking') {
        behaviorState = Math.random() < 0.35 ? 'wave' : 'idle';
        behaviorEndsAt = now + (behaviorState === 'wave' ? 2200 : 4200 + Math.random() * 5200);
        sendToRenderer('pan:behavior-changed', { state: behaviorState, dir: walkDir });
      } else {
        if (panX <= minX + 60) walkDir = 1;
        else if (panX >= maxX - 60) walkDir = -1;
        else walkDir = Math.random() < 0.5 ? -1 : 1;

        behaviorState = 'walking';
        behaviorEndsAt = now + (2200 + Math.random() * 3200);
        sendToRenderer('pan:behavior-changed', { state: 'walking', dir: walkDir });
      }
      return;
    }

    if (behaviorState === 'walking') {
      const targetY = settings.dockTaskbar ? taskbarY : panY;
      let nextX = panX + 1.5 * walkDir;

      if (nextX <= minX) {
        nextX = minX;
        walkDir = 1;
        sendToRenderer('pan:behavior-changed', { state: 'walking', dir: walkDir });
      } else if (nextX >= maxX) {
        nextX = maxX;
        walkDir = -1;
        sendToRenderer('pan:behavior-changed', { state: 'walking', dir: walkDir });
      }

      applyWindowBounds(nextX, targetY);
    }
  }, 20);

  // OpenJarvis Continuous Monitor #1: Daily Morning Briefing + Scheduled Event Reminders (every 60s)
  briefingMonitor = setInterval(async () => {
    if (!isWinAlive() || isBusy) return;
    const dueEvents = popDueScheduledEvents(new Date());
    for (const ev of dueEvents) {
      const msg = `Reminder: "${ev.title}" is starting now!`;
      notifyDesktop('Pan · Schedule Reminder', msg);
      sendToRenderer('pan:announce', {
        text: msg,
        emotion: 'excited',
        speak: true,
      });
    }
    if (isScheduledBriefingDue(new Date())) {
      try {
        await runAndPushBriefing(true);
      } catch {
        // retry next tick if transient
      }
    }
  }, 60_000);

  // OpenJarvis Continuous Monitor #2: Live Quota Threshold & Refill Watcher (every 3m)
  quotaMonitor = setInterval(async () => {
    if (!isWinAlive() || settings.mode !== 'live') return;
    const prevBucket = lastNotifiedQuotaBucket;
    const prevStatus = lastNotifiedQuotaStatus;
    const snap = await resolveSnapshot({});
    sendToRenderer('pan:snapshot-pushed', snap);

    const active =
      snap.buckets.find((b) => b.id === snap.selectedBucketId) ?? snap.buckets[0] ?? null;
    if (!active) return;

    const trans = evaluateQuotaPose(snap, prevBucket, prevStatus);
    lastNotifiedQuotaBucket = active;
    lastNotifiedQuotaStatus = snap.status;

    if (prevBucket && trans.triggerOneShot === 'happy') {
      const msg = `Good news! Your ${active.modelGroup} quota just refilled!`;
      notifyDesktop('Pan · Quota Refilled', msg);
      sendToRenderer('pan:announce', {
        text: msg,
        emotion: 'joyful',
        speak: false,
      });
    } else if (prevBucket && trans.triggerOneShot === 'crying') {
      const msg = `Heads up—your ${active.modelGroup} ${active.window} just hit zero!`;
      notifyDesktop('Pan · Quota Hit 0%', msg);
      sendToRenderer('pan:announce', {
        text: msg,
        emotion: 'crying',
        speak: false,
      });
    }
  }, 180_000);

  win.loadFile(path.join(ROOT, 'dist', 'pet.html'));

  win.on('closed', () => {
    win = null;
    cleanupAll();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!isWinAlive()) return;
    if (win.isMinimized()) win.restore();
    const { taskbarY } = getScreenWalls(panW, panH);
    applyWindowBounds(panX, settings.dockTaskbar && !isExpanded ? taskbarY : panY);
    win.show();
    win.moveTop();
    sendToRenderer('pan:announce', {
      text: "I'm already right here on your taskbar!",
      emotion: 'playful',
      speak: false,
    });
  });

  ipcMain.handle('pan:get-quota', async (_event, opts) => {
    const snap = await resolveSnapshot(opts || {});
    if (!lastNotifiedQuotaBucket && snap.buckets.length > 0) {
      lastNotifiedQuotaBucket =
        snap.buckets.find((b) => b.id === snap.selectedBucketId) ?? snap.buckets[0] ?? null;
      lastNotifiedQuotaStatus = snap.status;
    }
    return snap;
  });

  ipcMain.handle('pan:get-settings', () => ({ ...settings, voices: PAN_VOICES }));

  ipcMain.handle('pan:update-settings', (_event, patch = {}) => {
    if (patch.size && COMPACT_SIZES[patch.size]) {
      settings.size = patch.size;
      const t = getTargetSize();
      resizeAndAnchor(t.width, t.height);
    }
    if (typeof patch.roam === 'boolean') {
      settings.roam = patch.roam;
      if (!settings.roam) stopWalking('idle');
    }
    if (typeof patch.dockTaskbar === 'boolean') {
      settings.dockTaskbar = patch.dockTaskbar;
      if (settings.dockTaskbar && !isExpanded) glideDownToTaskbar();
    }
    if (typeof patch.alwaysOnTop === 'boolean') {
      settings.alwaysOnTop = patch.alwaysOnTop;
      if (isWinAlive()) win.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver', 1);
    }
    if (typeof patch.aiBrain === 'boolean') {
      settings.aiBrain = patch.aiBrain;
    }
    if (typeof patch.holdSpacePtt === 'boolean') {
      settings.holdSpacePtt = patch.holdSpacePtt;
      if (settings.holdSpacePtt) startSpaceHoldMonitor();
      else stopSpaceHoldMonitor();
    }
    if (typeof patch.voiceId === 'string' && PAN_VOICES.some((v) => v.id === patch.voiceId)) {
      settings.voiceId = patch.voiceId;
    }
    pushSettings();
    return { ...settings, voices: PAN_VOICES };
  });

  ipcMain.handle('pan:ask', async (_event, question) => {
    const t0 = performance.now();
    const q = String(question || '').trim();
    const lower = q.toLowerCase();

    if (/^(pan[, ]+)?(walk|walk around|roam|patrol)[!.]?$/.test(lower)) {
      settings.roam = true;
      behaviorEndsAt = Date.now();
      pushSettings();
      const reply = { text: 'Stretching my paws and walking along your taskbar!', emotion: 'playful' };
      recordTelemetry({ tier: 'local-jarvis', latencyMs: performance.now() - t0, queryPreview: q });
      return { reply, snapshot: currentSnapshot };
    }
    if (/^(pan[, ]+)?(stay|stay here|stop walking|sit still|stay put)[!.]?$/.test(lower)) {
      settings.roam = false;
      stopWalking('idle');
      pushSettings();
      const reply = { text: "Got it, I'll stay right here beside you.", emotion: 'content' };
      recordTelemetry({ tier: 'local-jarvis', latencyMs: performance.now() - t0, queryPreview: q });
      return { reply, snapshot: currentSnapshot };
    }

    const localReply = answerPan(q, currentSnapshot);

    if (localReply.action?.type === 'refresh') {
      const fresh = await resolveSnapshot({});
      const b = fresh.buckets.find((x) => x.id === fresh.selectedBucketId) ?? fresh.buckets[0] ?? null;
      const updatedText = b
        ? `Updated! You have ${formatRemainingSpoken(b)} in ${b.modelGroup} (${b.window}), and ${formatCountdownSpoken(b.resetAt)}.`
        : 'Refreshed, but quota is currently unavailable.';
      recordTelemetry({ tier: 'local-jarvis', latencyMs: performance.now() - t0, queryPreview: q });
      return {
        reply: { ...localReply, text: updatedText, emotion: b ? 'relieved' : 'worried' },
        snapshot: fresh,
      };
    }

    if (localReply.action?.type === 'select_bucket' && localReply.action.bucketId) {
      const updated = await resolveSnapshot({ bucketId: localReply.action.bucketId });
      recordTelemetry({ tier: 'local-jarvis', latencyMs: performance.now() - t0, queryPreview: q });
      return { reply: localReply, snapshot: updated };
    }

    if (!localReply.needsAI) {
      const ms = Math.round(performance.now() - t0);
      recordTelemetry({ tier: 'local-jarvis', latencyMs: ms, queryPreview: q });
      return { reply: { ...localReply, latencyMs: ms, tier: 'local-jarvis' }, snapshot: currentSnapshot };
    }

    // Tier-0: OpenJarvis Local-First Router (projects, cited research, skills, connectors, memory, tasks)
    const jarvisHit = tryLocalJarvisAnswer(q, currentSnapshot, scheduleReminderTimer);
    if (jarvisHit) {
      if (jarvisHit.messengerDraft) {
        if (jarvisHit.messengerDraft.message) {
          try {
            clipboard.writeText(jarvisHit.messengerDraft.message);
          } catch {
            // ignore
          }
        }
        try {
          await shell.openExternal('https://www.messenger.com/');
        } catch {
          // ignore
        }
        recordTelemetry({ tier: jarvisHit.tier, latencyMs: performance.now() - t0, queryPreview: q });
        return {
          reply: { text: jarvisHit.text, emotion: jarvisHit.emotion },
          snapshot: currentSnapshot,
        };
      }

      if (jarvisHit.skillId) {
        const skillRes = await runPanSkill(jarvisHit.skillId, jarvisHit.skillArg || '', currentSnapshot);
        if (skillRes) {
          if (skillRes.briefing) {
            updateBriefingSchedule({ lastRunDate: todayDateKey() });
            sendToRenderer('pan:briefing-ready', skillRes.briefing);
          }
          if (skillRes.openUrl && skillRes.openUrl.startsWith('https://calendar.google.com/calendar/render?')) {
            try {
              await shell.openExternal(skillRes.openUrl);
            } catch {
              // ignore
            }
          }
          if (skillRes.delegatePrompt && settings.aiBrain) {
            const summary =
              currentSnapshot.buckets.length > 0
                ? currentSnapshot.buckets
                    .map((b) => `${b.modelGroup} ${b.window}: ${formatRemaining(b)}`)
                    .join(', ')
                : 'Quota unavailable';
            const smart = await panBrain.ask(skillRes.delegatePrompt, summary);
            if (smart) {
              recordTelemetry({
                tier: smart.tier || 'agy-cli',
                latencyMs: smart.latencyMs || performance.now() - t0,
                queryPreview: q,
              });
              return { reply: smart, snapshot: currentSnapshot };
            }
          }
          recordTelemetry({ tier: jarvisHit.tier, latencyMs: performance.now() - t0, queryPreview: q });
          return {
            reply: {
              text: skillRes.text,
              emotion: skillRes.emotion,
              citations: skillRes.citations,
              needsInputPrefix: skillRes.needsInputPrefix,
            },
            snapshot: currentSnapshot,
          };
        }
      }
      const ms = Math.round(performance.now() - t0);
      recordTelemetry({ tier: jarvisHit.tier, latencyMs: ms, queryPreview: q });
      return {
        reply: {
          text: jarvisHit.text,
          emotion: jarvisHit.emotion,
          citations: jarvisHit.citations,
          latencyMs: ms,
          tier: jarvisHit.tier,
        },
        snapshot: currentSnapshot,
      };
    }

    // Tier-1: Ollama Local AI -> Direct API -> Antigravity CLI
    if (settings.aiBrain) {
      const summary =
        currentSnapshot.buckets.length > 0
          ? currentSnapshot.buckets
              .map((b) => `${b.modelGroup} ${b.window}: ${formatRemaining(b)}`)
              .join(', ')
          : 'Quota unavailable';
      const smart = await panBrain.ask(q, summary);
      if (smart) {
        recordTelemetry({
          tier: smart.tier || 'agy-cli',
          latencyMs: smart.latencyMs || performance.now() - t0,
          queryPreview: q,
        });
        return { reply: smart, snapshot: currentSnapshot };
      }
      return {
        reply: {
          text: 'Sorry, Antigravity took too long to respond—try asking me again!',
          emotion: 'apologetic',
        },
        snapshot: currentSnapshot,
      };
    }

    return { reply: localReply, snapshot: currentSnapshot };
  });

  // OpenJarvis IPC endpoints
  ipcMain.handle('pan:run-briefing', async () => runAndPushBriefing(false));
  ipcMain.handle('pan:list-skills', () => listPanSkills());
  ipcMain.handle('pan:run-skill', async (_e, { skillId, arg }) => {
    const t0 = performance.now();
    const res = await runPanSkill(String(skillId || ''), String(arg || ''), currentSnapshot);
    if (res?.briefing) {
      updateBriefingSchedule({ lastRunDate: todayDateKey() });
      sendToRenderer('pan:briefing-ready', res.briefing);
    }
    if (res?.openUrl && res.openUrl.startsWith('https://calendar.google.com/calendar/render?')) {
      try {
        await shell.openExternal(res.openUrl);
      } catch {
        // ignore
      }
    }
    recordTelemetry({ tier: 'skill', latencyMs: performance.now() - t0, queryPreview: `skill:${skillId}` });
    return res;
  });
  ipcMain.handle('pan:get-telemetry', () => getTelemetrySummary());
  ipcMain.handle('pan:get-memory', () => {
    const store = loadMemoryStore();
    return { facts: listMemoryFacts(), tasks: listPanTasks(true), briefing: store.briefing };
  });
  ipcMain.handle('pan:add-task', (_e, title) => addPanTask(String(title || '')));
  ipcMain.handle('pan:complete-task', (_e, id) => completePanTask(String(id || '')));
  ipcMain.handle('pan:add-fact', (_e, note) => addMemoryFact(String(note || '')));
  ipcMain.handle('pan:get-connectors', () => getConnectorStatusSafe());
  ipcMain.handle('pan:save-connectors', (_e, patch) => saveConnectorsPatch(patch || {}));
  ipcMain.handle('pan:sync-facebook', async (_e, token) => syncFacebookPages(String(token || '')));
  ipcMain.handle('pan:test-gmail', async () => fetchGmailSummary());
  ipcMain.handle('pan:check-ollama', async () => checkOllamaStatus(undefined, undefined, true));
  ipcMain.handle('pan:update-briefing-schedule', (_e, patch) => updateBriefingSchedule(patch || {}));
  ipcMain.handle('pan:get-stt-status', () => getSttStatus());
  ipcMain.handle('pan:transcribe-audio', async (_e, pcmBytes, durationSec) => {
    try {
      const u8 = pcmBytes instanceof Uint8Array ? pcmBytes : new Uint8Array(pcmBytes);
      const copy = new Uint8Array(u8.byteLength);
      copy.set(u8);
      const samples = new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4));
      return await transcribeAudioPcm(samples, { durationSec: Number(durationSec) || undefined });
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : 'Audio decode failed.' };
    }
  });
  ipcMain.handle('pan:open-external', async (_e, url) => {
    const clean = String(url || '').trim();
    if (!ALLOWED_EXTERNAL_URLS.has(clean)) return false;
    await shell.openExternal(clean);
    return true;
  });
  ipcMain.handle('pan:get-auto-start', () => getAutoStartEnabled());
  ipcMain.handle('pan:set-auto-start', (_e, enabled) => setAutoStartEnabled(Boolean(enabled)));

  ipcMain.on('pan:cancel-ask', () => panBrain.cancel());
  ipcMain.on('pan:reset-chat', () => panBrain.resetConversation());

  ipcMain.handle('pan:set-expanded', (_event, expand) => {
    setExpanded(Boolean(expand));
    return isExpanded;
  });

  ipcMain.handle('pan:listen-once', async () => voiceEngine.listenOnce(10));
  ipcMain.on('pan:listen-stop', () => voiceEngine.stopListening());

  ipcMain.handle('pan:synthesize-speech', async (_event, text) => {
    return synthesizeNeuralSpeech(String(text || ''), settings.voiceId);
  });

  ipcMain.handle('pan:speak-fallback', async (_event, text) => {
    return voiceEngine.speakFallback(String(text || ''));
  });

  ipcMain.on('pan:speak-stop', () => voiceEngine.stopSpeaking());

  ipcMain.on('pan:drag-start', () => startDragLoop());
  ipcMain.on('pan:drag-end', () => stopDragLoop(false));
  ipcMain.on('pan:set-hovering', (_event, val) => {
    isHovering = Boolean(val);
    if (isHovering && behaviorState === 'walking') stopWalking('idle');
  });
  ipcMain.on('pan:set-busy', (_event, val) => {
    isBusy = Boolean(val);
    if (isBusy && behaviorState === 'walking') stopWalking('idle');
  });

  ipcMain.on('pan:show-menu', () => {
    if (!isWinAlive()) return;
    const menu = Menu.buildFromTemplate([
      { label: 'Talk to Pan (Mic)', click: () => sendToRenderer('pan:trigger-listen') },
      { label: 'Run Morning Briefing', click: () => void runAndPushBriefing(true) },
      { label: isExpanded ? 'Close Pop-up Menu' : 'Open Pop-up Menu', click: () => setExpanded(!isExpanded) },
      { label: 'Pet Pan', click: () => sendToRenderer('pan:trigger-pet') },
      {
        label: 'Refresh Quota',
        click: async () => {
          const snap = await resolveSnapshot({});
          sendToRenderer('pan:snapshot-pushed', snap);
        },
      },
      { type: 'separator' },
      {
        label: 'Sit on Taskbar',
        type: 'checkbox',
        checked: settings.dockTaskbar,
        click: (item) => {
          settings.dockTaskbar = item.checked;
          if (settings.dockTaskbar && !isExpanded) glideDownToTaskbar();
          pushSettings();
        },
      },
      {
        label: 'Walk Left & Right',
        type: 'checkbox',
        checked: settings.roam,
        click: (item) => {
          settings.roam = item.checked;
          if (!settings.roam) stopWalking('idle');
          pushSettings();
        },
      },
      {
        label: 'Voice',
        submenu: PAN_VOICES.map((v) => ({
          label: v.label,
          type: 'radio',
          checked: settings.voiceId === v.id,
          click: () => {
            settings.voiceId = v.id;
            pushSettings();
          },
        })),
      },
      {
        label: 'Size',
        submenu: [
          {
            label: 'Small',
            type: 'radio',
            checked: settings.size === 'tiny',
            click: () => {
              settings.size = 'tiny';
              const t = getTargetSize();
              resizeAndAnchor(t.width, t.height);
              pushSettings();
            },
          },
          {
            label: 'Medium (Default)',
            type: 'radio',
            checked: settings.size === 'small',
            click: () => {
              settings.size = 'small';
              const t = getTargetSize();
              resizeAndAnchor(t.width, t.height);
              pushSettings();
            },
          },
          {
            label: 'Large',
            type: 'radio',
            checked: settings.size === 'medium',
            click: () => {
              settings.size = 'medium';
              const t = getTargetSize();
              resizeAndAnchor(t.width, t.height);
              pushSettings();
            },
          },
        ],
      },
      {
        label: 'Always on Top',
        type: 'checkbox',
        checked: settings.alwaysOnTop,
        click: (item) => {
          settings.alwaysOnTop = item.checked;
          if (isWinAlive()) win.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver', 1);
          pushSettings();
        },
      },
      {
        label: 'Hold Space to Talk',
        type: 'checkbox',
        checked: settings.holdSpacePtt,
        click: (item) => {
          settings.holdSpacePtt = item.checked;
          if (settings.holdSpacePtt) startSpaceHoldMonitor();
          else stopSpaceHoldMonitor();
          pushSettings();
        },
      },
      {
        label: 'Auto-Start with Windows',
        type: 'checkbox',
        checked: getAutoStartEnabled(),
        click: (item) => {
          setAutoStartEnabled(item.checked);
        },
      },
      { type: 'separator' },
      {
        label: 'Quit Pan',
        click: () => {
          cleanupAll();
          app.quit();
        },
      },
    ]);
    menu.popup({ window: win });
  });

  app.on('before-quit', () => cleanupAll());
  app.whenReady().then(() => {
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'media');
    });
    createWindow();
    startSpaceHoldMonitor();
    const warmupTimer = setTimeout(() => {
      scheduledTimers.delete(warmupTimer);
      if (!isQuitting) void warmupLocalStt();
    }, 2500);
    scheduledTimers.add(warmupTimer);
    try {
      globalShortcut.register('CommandOrControl+Shift+P', () => {
        if (!isWinAlive()) return;
        win.show();
        win.moveTop();
        setExpanded(!isExpanded);
      });
    } catch {
      // ignore if shortcut claimed by another app
    }
  });
  app.on('window-all-closed', () => {
    cleanupAll();
    app.quit();
  });
}
