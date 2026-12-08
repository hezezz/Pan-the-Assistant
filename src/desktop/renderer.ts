import { EMOTIONS, EMOTION_MAP, type EmotionId } from '../emotions.js';
import {
  SAMPLE_SCENARIOS,
  type QuotaBucket,
  type QuotaMode,
  type QuotaPose,
  type QuotaSnapshot,
  type SampleScenarioId,
  evaluateQuotaPose,
  formatCountdown,
  formatRemaining,
} from '../quota-shared.js';

interface ListenResult {
  ok: boolean;
  transcript?: string;
  reason?: string;
}

interface SettingsState {
  size: 'tiny' | 'small' | 'medium';
  roam: boolean;
  dockTaskbar: boolean;
  alwaysOnTop: boolean;
  aiBrain: boolean;
  holdSpacePtt: boolean;
  voiceId: string;
  voices?: Array<{ id: string; label: string }>;
}

interface BriefingSection {
  id: string;
  title: string;
  badge: string;
  summary: string;
  items: string[];
}

interface MorningBriefingReport {
  generatedAt: string;
  emotion: EmotionId;
  spokenText: string;
  sections: BriefingSection[];
}

interface PanSkillSpec {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
}

interface PanTask {
  id: string;
  title: string;
  done: boolean;
}

interface ConnectorsStatusSafe {
  gmail: { enabled: boolean; hasAppPassword: boolean; email: string | null; emailMasked: string | null };
  facebook: {
    enabled: boolean;
    hasToken: boolean;
    tokenMasked: string | null;
    pages: Array<{ id: string; name: string; fanCount?: number }>;
  };
  groq: { hasKey: boolean; keyMasked: string | null };
}

interface SttStatus {
  localModelCached: boolean;
  modelId: string;
  groqConfigured: boolean;
}

interface SttResult {
  ok: boolean;
  transcript?: string;
  engine?: 'groq-whisper' | 'whisper-local';
  latencyMs?: number;
  reason?: string;
}

interface TelemetrySummary {
  totalQueries: number;
  avgLatencyMs: number;
  localPercent: number;
  ttsCacheHitRate: number;
  slowestTier: string | null;
}

interface PanDesktopBridge {
  getQuota: (opts?: { mode?: QuotaMode; scenario?: SampleScenarioId; bucketId?: string }) => Promise<QuotaSnapshot>;
  getSettings: () => Promise<SettingsState>;
  updateSettings: (patch: Partial<SettingsState>) => Promise<SettingsState>;
  ask: (question: string) => Promise<{
    reply: {
      text: string;
      emotion: EmotionId;
      citations?: string[];
      cancelled?: boolean;
      needsInputPrefix?: string;
      latencyMs?: number;
      tier?: string;
    };
    snapshot: QuotaSnapshot;
  }>;
  cancelAsk: () => void;
  resetChat: () => void;
  setExpanded: (expand: boolean) => Promise<boolean>;
  transcribeAudio: (pcmBytes: Uint8Array, durationSec: number) => Promise<SttResult>;
  getSttStatus: () => Promise<SttStatus>;
  listenOnce: () => Promise<ListenResult>;
  stopListening: () => void;
  synthesizeSpeech: (text: string) => Promise<string | null>;
  speakFallback: (text: string) => Promise<boolean>;
  stopSpeakingFallback: () => void;
  dragStart: () => void;
  dragEnd: () => void;
  setHovering: (hovering: boolean) => void;
  setBusy: (busy: boolean) => void;
  showMenu: () => void;
  openExternal: (url: string) => Promise<boolean>;
  getAutoStart: () => Promise<boolean>;
  setAutoStart: (enabled: boolean) => Promise<boolean>;
  runBriefing: () => Promise<MorningBriefingReport>;
  listSkills: () => Promise<PanSkillSpec[]>;
  runSkill: (skillId: string, arg?: string) => Promise<{
    text: string;
    emotion: EmotionId;
    citations?: string[];
    needsInputPrefix?: string;
  } | null>;
  getTelemetry: () => Promise<TelemetrySummary>;
  getMemory: () => Promise<{ facts: Array<{ note: string }>; tasks: PanTask[]; briefing: { enabled: boolean; timeHHMM: string } }>;
  addTask: (title: string) => Promise<PanTask>;
  completeTask: (id: string) => Promise<PanTask | null>;
  getConnectors: () => Promise<ConnectorsStatusSafe>;
  saveConnectors: (patch: Record<string, unknown>) => Promise<ConnectorsStatusSafe>;
  syncFacebook: (token: string) => Promise<{ ok: boolean; pages: Array<{ id: string; name: string }>; error?: string }>;
  testGmail: () => Promise<{ connected: boolean; unreadCount: number; note?: string }>;
  checkOllama: () => Promise<{ running: boolean; selectedModel: string | null }>;
  updateBriefingSchedule: (patch: { enabled?: boolean; timeHHMM?: string }) => Promise<{ enabled: boolean; timeHHMM: string }>;
  onExpandedChanged: (cb: (val: boolean) => void) => void;
  onSettingsChanged: (cb: (val: SettingsState) => void) => void;
  onBehaviorChanged: (cb: (val: { state: 'idle' | 'walking' | 'wave'; dir: number }) => void) => void;
  onDragMotion: (cb: (val: { dragging: boolean; landed: boolean; dir: number }) => void) => void;
  onCursorSide: (cb: (dir: number) => void) => void;
  onTriggerPet: (cb: () => void) => void;
  onTriggerListen: (cb: () => void) => void;
  onPttStart: (cb: () => void) => void;
  onPttStop: (cb: () => void) => void;
  onSnapshotPushed: (cb: (snap: QuotaSnapshot) => void) => void;
  onAnnounce: (cb: (payload: { text: string; emotion: EmotionId; speak?: boolean }) => void) => void;
  onBriefingReady: (cb: (report: MorningBriefingReport) => void) => void;
}

declare global {
  interface Window {
    panDesktop: PanDesktopBridge;
  }
}

const $ = <T extends Element>(id: string): T => document.getElementById(id) as unknown as T;

const els = {
  popupMenu: $<HTMLElement>('popup-menu'),
  tabBrief: $<HTMLButtonElement>('tab-brief'),
  tabTalk: $<HTMLButtonElement>('tab-talk'),
  tabSkills: $<HTMLButtonElement>('tab-skills'),
  tabConnect: $<HTMLButtonElement>('tab-connect'),
  tabMoods: $<HTMLButtonElement>('tab-moods'),
  paneBrief: $<HTMLDivElement>('pane-brief'),
  paneTalk: $<HTMLDivElement>('pane-talk'),
  paneSkills: $<HTMLDivElement>('pane-skills'),
  paneConnect: $<HTMLDivElement>('pane-connect'),
  paneMoods: $<HTMLDivElement>('pane-moods'),
  btnCollapse: $<HTMLButtonElement>('btn-collapse'),
  ringFg: $<SVGCircleElement>('ring-fg'),
  ringLabel: $<HTMLDivElement>('ring-label'),
  quotaTitle: $<HTMLDivElement>('quota-title'),
  quotaReset: $<HTMLDivElement>('quota-reset'),
  hubStatus: $<HTMLDivElement>('hub-status'),
  btnRefresh: $<HTMLButtonElement>('btn-refresh'),
  bucketPills: $<HTMLDivElement>('bucket-pills'),
  btnRunBriefing: $<HTMLButtonElement>('btn-run-briefing'),
  btnSpeakBriefing: $<HTMLButtonElement>('btn-speak-briefing'),
  briefingSummary: $<HTMLDivElement>('briefing-summary'),
  briefingSections: $<HTMLDivElement>('briefing-sections'),
  chatLog: $<HTMLDivElement>('chat-log'),
  btnTalk: $<HTMLButtonElement>('btn-talk'),
  btnCancelListening: $<HTMLButtonElement>('btn-cancel-listening'),
  btnCancelThinking: $<HTMLButtonElement>('btn-cancel-thinking'),
  btnStopSpeaking: $<HTMLButtonElement>('btn-stop-speaking'),
  btnNewChat: $<HTMLButtonElement>('btn-new-chat'),
  chatForm: $<HTMLFormElement>('chat-form'),
  chatInput: $<HTMLInputElement>('chat-input'),
  taskForm: $<HTMLFormElement>('task-form'),
  taskInput: $<HTMLInputElement>('task-input'),
  tasksList: $<HTMLDivElement>('tasks-list'),
  tasksCount: $<HTMLSpanElement>('tasks-count'),
  skillsList: $<HTMLDivElement>('skills-list'),
  btnToggleSchedule: $<HTMLButtonElement>('btn-toggle-schedule'),
  inputBriefTime: $<HTMLInputElement>('input-brief-time'),
  btnSaveSchedule: $<HTMLButtonElement>('btn-save-schedule'),
  badgeFb: $<HTMLSpanElement>('badge-fb'),
  inputFbToken: $<HTMLInputElement>('input-fb-token'),
  fbPagesList: $<HTMLSpanElement>('fb-pages-list'),
  btnSyncFb: $<HTMLButtonElement>('btn-sync-fb'),
  badgeGmail: $<HTMLSpanElement>('badge-gmail'),
  inputGmailEmail: $<HTMLInputElement>('input-gmail-email'),
  inputGmailPass: $<HTMLInputElement>('input-gmail-pass'),
  gmailStatusNote: $<HTMLSpanElement>('gmail-status-note'),
  btnOpenAppPass: $<HTMLButtonElement>('btn-open-apppass'),
  btnSaveGmail: $<HTMLButtonElement>('btn-save-gmail'),
  badgeStt: $<HTMLSpanElement>('badge-stt'),
  inputGroqKey: $<HTMLInputElement>('input-groq-key'),
  btnOpenGroq: $<HTMLButtonElement>('btn-open-groq'),
  btnSaveGroq: $<HTMLButtonElement>('btn-save-groq'),
  sttStatusNote: $<HTMLSpanElement>('stt-status-note'),
  badgeOllama: $<HTMLSpanElement>('badge-ollama'),
  btnCheckOllama: $<HTMLButtonElement>('btn-check-ollama'),
  btnToggleTaskbar: $<HTMLButtonElement>('btn-toggle-taskbar'),
  btnToggleRoam: $<HTMLButtonElement>('btn-toggle-roam'),
  btnToggleAi: $<HTMLButtonElement>('btn-toggle-ai'),
  btnToggleSpacePtt: $<HTMLButtonElement>('btn-toggle-space-ptt'),
  btnToggleAutostart: $<HTMLButtonElement>('btn-toggle-autostart'),
  selectVoice: $<HTMLSelectElement>('select-voice'),
  btnModeLive: $<HTMLButtonElement>('btn-mode-live'),
  btnModeSample: $<HTMLButtonElement>('btn-mode-sample'),
  scenarioRow: $<HTMLDivElement>('scenario-row'),
  selectScenario: $<HTMLSelectElement>('select-scenario'),
  btnHealthCheck: $<HTMLButtonElement>('btn-health-check'),
  btnRefreshPerf: $<HTMLButtonElement>('btn-refresh-perf'),
  telemetrySummary: $<HTMLDivElement>('telemetry-summary'),
  healthSummary: $<HTMLDivElement>('health-summary'),
  emotionsGrid: $<HTMLDivElement>('emotions-grid'),
  petDock: $<HTMLDivElement>('pet-dock'),
  miniBubble: $<HTMLDivElement>('mini-bubble'),
  petChar: $<HTMLDivElement>('pet-char'),
  petFlip: $<HTMLDivElement>('pet-flip'),
  petFrame: $<HTMLDivElement>('pet-frame'),
  petSprite: $<HTMLImageElement>('pet-sprite'),
  hoverPill: $<HTMLButtonElement>('hover-pill'),
  pillDot: $<HTMLSpanElement>('pill-dot'),
  pillText: $<HTMLSpanElement>('pill-text'),
  btnDockMic: $<HTMLButtonElement>('btn-dock-mic'),
  iconMic: $<HTMLElement>('icon-mic'),
  iconStop: $<HTMLElement>('icon-stop'),
};

const RING_CIRC = 2 * Math.PI * 22;

let currentSnapshot: QuotaSnapshot | null = null;
let prevBucket: QuotaBucket | null = null;
let prevStatus: QuotaSnapshot['status'] | null = null;
let currentQuotaPose: QuotaPose = 'calm';
let activeEmotion: EmotionId | null = null;
let isBlinking = false;
let behaviorState: 'idle' | 'walking' | 'wave' = 'idle';
let isDraggingActive = false;
let facingDir = 1;
let isExpanded = false;
let voiceState: 'idle' | 'listening' | 'thinking' | 'speaking' = 'idle';
let latestBriefingText = '';

let emotionTimer: ReturnType<typeof setTimeout> | null = null;
let bubbleTimer: ReturnType<typeof setTimeout> | null = null;
let oneShotTimer: ReturnType<typeof setTimeout> | null = null;
let petClickTimer: ReturnType<typeof setTimeout> | null = null;
let thinkingTickTimer: ReturnType<typeof setInterval> | null = null;
let activeAskSeq = 0;
let currentAudio: HTMLAudioElement | null = null;

const PET_REACTIONS: Array<{ emotion: EmotionId; lines: string[] }> = [
  { emotion: 'affectionate', lines: ['Hehe, head pats! 💛', 'Right here with you!', 'My halo is glowing~'] },
  { emotion: 'joyful', lines: ['Yay! Let’s build something cool!', 'Hey! Ready whenever you are!'] },
  { emotion: 'playful', lines: ['Boop! *wiggle*', 'Hover above me for quota & mic!'] },
  { emotion: 'shy', lines: ['Aww, you’re making me blush…', 'Hey there!'] },
  { emotion: 'excited', lines: ['You’ve got this!!', 'Let’s gooo!'] },
];
let petIndex = 0;

function getSelectedBucket(snap: QuotaSnapshot | null): QuotaBucket | null {
  if (!snap || snap.buckets.length === 0) return null;
  return snap.buckets.find((b) => b.id === snap.selectedBucketId) ?? snap.buckets[0] ?? null;
}

function poseToEmotion(pose: QuotaPose): EmotionId {
  if (pose === 'sad') return 'sad';
  if (pose === 'crying') return 'crying';
  if (pose === 'happy') return 'joyful';
  if (pose === 'waiting') return 'confused';
  return isBlinking ? 'content' : 'curious';
}

function syncVoiceButtons(): void {
  const listening = voiceState === 'listening';
  const thinking = voiceState === 'thinking';
  const speaking = voiceState === 'speaking';
  const busy = voiceState !== 'idle';
  window.panDesktop.setBusy(busy);

  els.petDock.classList.toggle('is-active-voice', busy);
  els.btnDockMic.classList.toggle('is-listening', listening);
  els.btnDockMic.classList.toggle('is-speaking', speaking || thinking);
  els.iconMic.classList.toggle('hidden', listening || speaking || thinking);
  els.iconStop.classList.toggle('hidden', !(listening || speaking || thinking));
  els.btnDockMic.title = listening
    ? 'Listening… click to cancel'
    : thinking
      ? 'Thinking… click to cancel'
      : speaking
        ? 'Speaking… click to stop'
        : 'Talk to Pan (Mic)';

  els.btnTalk.classList.toggle('hidden', listening || thinking);
  els.btnCancelListening.classList.toggle('hidden', !listening);
  els.btnCancelThinking.classList.toggle('hidden', !thinking);
  els.btnStopSpeaking.classList.toggle('hidden', !speaking);
}

function applyVisual(): void {
  let emotionId: EmotionId;
  let animClass: string;

  els.petChar.classList.remove('is-crying', 'is-happy', 'is-speaking', 'is-walking');
  els.petFlip.classList.toggle('face-left', facingDir < 0);
  els.petFlip.classList.toggle('face-right', facingDir >= 0);

  if (isDraggingActive) {
    emotionId = 'playful';
    animClass = 'anim-walk';
  } else if (voiceState === 'listening') {
    emotionId = 'curious';
    animClass = 'anim-tilt';
  } else if (voiceState === 'thinking') {
    emotionId = 'thoughtful';
    animClass = 'anim-sway';
  } else if (voiceState === 'speaking') {
    emotionId = activeEmotion ?? 'joyful';
    animClass = 'anim-speaking';
    els.petChar.classList.add('is-speaking');
  } else if (activeEmotion) {
    emotionId = activeEmotion;
    animClass = `anim-${EMOTION_MAP[emotionId].animation}`;
    if (emotionId === 'crying') els.petChar.classList.add('is-crying');
    if (emotionId === 'joyful' || emotionId === 'excited') els.petChar.classList.add('is-happy');
  } else if (behaviorState === 'walking' && currentQuotaPose === 'calm') {
    emotionId = 'joyful';
    animClass = 'anim-walk';
    els.petChar.classList.add('is-walking');
  } else if (behaviorState === 'wave' && currentQuotaPose === 'calm') {
    emotionId = 'playful';
    animClass = 'anim-wiggle';
  } else {
    emotionId = poseToEmotion(currentQuotaPose);
    if (currentQuotaPose === 'happy') {
      animClass = 'anim-hop';
      els.petChar.classList.add('is-happy');
    } else if (currentQuotaPose === 'crying') {
      animClass = 'anim-sob';
      els.petChar.classList.add('is-crying');
    } else if (currentQuotaPose === 'sad') {
      animClass = 'anim-droop';
    } else if (currentQuotaPose === 'waiting') {
      animClass = 'anim-tilt';
    } else {
      animClass = 'anim-breathe';
    }
  }

  const spec = EMOTION_MAP[emotionId];
  els.petSprite.style.setProperty('--col', String(spec.col));
  els.petSprite.style.setProperty('--row', String(spec.row));
  els.petFrame.className = `pet-sprite-frame ${animClass}`;
  syncVoiceButtons();
}

function showBubble(text: string, durationMs = 4500): void {
  if (bubbleTimer) clearTimeout(bubbleTimer);
  els.miniBubble.textContent = text;
  els.miniBubble.classList.remove('hidden');
  bubbleTimer = setTimeout(() => {
    els.miniBubble.classList.add('hidden');
  }, durationMs);
}

function appendChat(role: 'user' | 'pan', text: string, citations?: string[], metaNote?: string): void {
  const div = document.createElement('div');
  div.className = `msg ${role === 'user' ? 'msg-user' : 'msg-pan'}`;
  const body = document.createElement('div');
  body.textContent = text;
  div.appendChild(body);
  if (citations && citations.length > 0) {
    const c = document.createElement('div');
    c.className = 'msg-cite';
    c.textContent = `Sources: ${citations.join(' ')}`;
    div.appendChild(c);
  }
  if (metaNote) {
    const m = document.createElement('div');
    m.className = 'msg-cite';
    m.style.opacity = '0.68';
    m.textContent = metaNote;
    div.appendChild(m);
  }
  els.chatLog.appendChild(div);
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

function triggerEmotion(emotion: EmotionId, durationMs = 4000): void {
  if (emotionTimer) clearTimeout(emotionTimer);
  activeEmotion = emotion;
  applyVisual();
  updateEmotionSelection();
  emotionTimer = setTimeout(() => {
    activeEmotion = null;
    applyVisual();
    updateEmotionSelection();
  }, durationMs);
}

function petPan(): void {
  const item = PET_REACTIONS[petIndex % PET_REACTIONS.length];
  petIndex++;
  const line = item.lines[Math.floor(Math.random() * item.lines.length)];
  els.petChar.classList.remove('is-petted');
  void els.petChar.offsetWidth;
  els.petChar.classList.add('is-petted');
  triggerEmotion(item.emotion, 3200);
  showBubble(line, 3200);
}

function switchTab(tab: 'brief' | 'talk' | 'skills' | 'connect' | 'moods'): void {
  const map: Array<[typeof tab, HTMLButtonElement, HTMLDivElement]> = [
    ['brief', els.tabBrief, els.paneBrief],
    ['talk', els.tabTalk, els.paneTalk],
    ['skills', els.tabSkills, els.paneSkills],
    ['connect', els.tabConnect, els.paneConnect],
    ['moods', els.tabMoods, els.paneMoods],
  ];
  for (const [k, btn, pane] of map) {
    btn.setAttribute('aria-selected', String(k === tab));
    pane.classList.toggle('hidden', k !== tab);
  }
  if (tab === 'skills') void refreshSkillsAndTasks();
  if (tab === 'connect') void refreshConnectTab();
}

function renderSettings(s: SettingsState): void {
  document.body.className = `size-${s.size}`;
  els.btnToggleTaskbar.setAttribute('aria-pressed', String(s.dockTaskbar));
  els.btnToggleTaskbar.textContent = s.dockTaskbar ? 'Docked' : 'Free Float';
  els.btnToggleRoam.setAttribute('aria-pressed', String(s.roam));
  els.btnToggleRoam.textContent = s.roam ? 'Walking' : 'Stay Put';
  els.btnToggleAi.setAttribute('aria-pressed', String(s.aiBrain));
  els.btnToggleAi.textContent = s.aiBrain ? 'On' : 'Off';
  els.btnToggleSpacePtt.setAttribute('aria-pressed', String(s.holdSpacePtt));
  els.btnToggleSpacePtt.textContent = s.holdSpacePtt ? 'On' : 'Off';

  document.querySelectorAll<HTMLButtonElement>('.size-opt').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.size === s.size));
  });

  if (s.voices && els.selectVoice.options.length === 0) {
    for (const v of s.voices) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      els.selectVoice.appendChild(opt);
    }
  }
  els.selectVoice.value = s.voiceId;
}

function renderSnapshot(snap: QuotaSnapshot, opts?: { isBucketSwitch?: boolean; isInitial?: boolean }): void {
  const bucket = getSelectedBucket(snap);
  const canOneShot = !opts?.isBucketSwitch && !opts?.isInitial;
  const trans = evaluateQuotaPose(
    snap,
    canOneShot ? prevBucket : null,
    canOneShot ? prevStatus : null,
  );

  currentSnapshot = snap;
  prevBucket = bucket;
  prevStatus = snap.status;

  if (oneShotTimer) clearTimeout(oneShotTimer);
  currentQuotaPose = trans.pose;

  if (trans.triggerOneShot === 'happy') {
    showBubble('Quota refilled! ✨', 3200);
    oneShotTimer = setTimeout(() => {
      currentQuotaPose = 'calm';
      applyVisual();
    }, 850);
  } else if (trans.triggerOneShot === 'crying' || trans.pose === 'crying') {
    oneShotTimer = setTimeout(() => {
      currentQuotaPose = 'sad';
      applyVisual();
    }, 2600);
  }

  els.btnModeSample.setAttribute('aria-pressed', String(snap.mode === 'sample'));
  els.btnModeLive.setAttribute('aria-pressed', String(snap.mode === 'live'));
  els.scenarioRow.classList.toggle('hidden', snap.mode !== 'sample');
  if (snap.scenario) els.selectScenario.value = snap.scenario;

  els.bucketPills.innerHTML = '';
  for (const b of snap.buckets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bucket-pill';
    btn.setAttribute('aria-pressed', String(b.id === bucket?.id));

    const top = document.createElement('div');
    top.className = 'bp-top';
    const shortName = b.modelGroup.replace(/ models?/i, '').trim();
    const s1 = document.createElement('span');
    s1.textContent = shortName;
    const s2 = document.createElement('span');
    s2.textContent = formatRemaining(b);
    top.appendChild(s1);
    top.appendChild(s2);

    const sub = document.createElement('div');
    sub.className = 'bp-sub';
    sub.textContent = b.window;

    btn.appendChild(top);
    btn.appendChild(sub);
    btn.addEventListener('click', async () => {
      renderSnapshot(await window.panDesktop.getQuota({ bucketId: b.id }), { isBucketSwitch: true });
    });
    els.bucketPills.appendChild(btn);
  }

  if (snap.status === 'unavailable' || !bucket) {
    els.ringLabel.textContent = '—';
    els.ringFg.style.strokeDashoffset = String(RING_CIRC);
    els.ringFg.setAttribute('class', 'ring-fg is-zero');
    els.quotaTitle.textContent = 'Quota unavailable';
    els.quotaReset.textContent = snap.statusReason || 'Reset time unavailable';
    els.pillDot.className = 'dot is-wait';
    els.pillText.textContent = 'Pan · Offline';
  } else {
    const rem = formatRemaining(bucket);
    const cd = formatCountdown(bucket.resetAt);
    els.ringLabel.textContent = rem;
    els.quotaTitle.textContent = `${bucket.modelGroup}`;
    els.quotaReset.textContent = `${bucket.window} · ${cd}`;

    let pct = 0;
    if (bucket.unit === 'percent' && bucket.remainingPercent !== null) pct = bucket.remainingPercent;
    else if (bucket.remainingCount !== null && bucket.limitCount) pct = (bucket.remainingCount / bucket.limitCount) * 100;
    else if (bucket.remainingCount && bucket.remainingCount > 0) pct = 100;

    const clamped = Math.max(0, Math.min(100, pct));
    els.ringFg.style.strokeDashoffset = String(RING_CIRC * (1 - clamped / 100));

    let ringCls = 'ring-fg';
    els.pillDot.className = 'dot';
    if (clamped <= 0) {
      ringCls = 'ring-fg is-zero';
      els.pillDot.classList.add('is-zero');
    } else if (bucket.unit === 'percent' && clamped <= 20) {
      ringCls = 'ring-fg is-low';
      els.pillDot.classList.add('is-low');
    }
    els.ringFg.setAttribute('class', ringCls);

    els.pillText.textContent = cd === 'Reset time unavailable' ? rem : `${rem} · ${cd}`;
  }

  const modeTag = snap.mode === 'sample' ? 'Sample data' : snap.status === 'stale' ? 'Live · Stale' : 'Live CLI';
  els.hubStatus.textContent = snap.refreshedAt
    ? `${modeTag} · ${new Date(snap.refreshedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : modeTag;

  applyVisual();
}

function renderBriefing(report: MorningBriefingReport): void {
  latestBriefingText = report.spokenText;
  const t = new Date(report.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  els.briefingSummary.textContent = `Updated ${t} — ${report.spokenText}`;
  els.briefingSections.innerHTML = '';

  for (const sec of report.sections) {
    const box = document.createElement('div');
    box.className = 'brief-section';
    const head = document.createElement('div');
    head.className = 'card-head';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = sec.title;
    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'badge-pill';
    badgeSpan.textContent = sec.badge;
    head.appendChild(titleSpan);
    head.appendChild(badgeSpan);
    const sum = document.createElement('div');
    sum.className = 'quota-sub';
    sum.textContent = sec.summary;
    box.appendChild(head);
    box.appendChild(sum);

    if (sec.items.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'brief-list';
      for (const item of sec.items.slice(0, 4)) {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
    els.briefingSections.appendChild(box);
  }
}

async function refreshSkillsAndTasks(): Promise<void> {
  const [mem, skills] = await Promise.all([
    window.panDesktop.getMemory(),
    window.panDesktop.listSkills(),
  ]);

  const open = mem.tasks.filter((t) => !t.done);
  els.tasksCount.textContent = `${open.length} open`;
  els.tasksList.innerHTML = '';
  for (const t of mem.tasks.slice(0, 8)) {
    const row = document.createElement('div');
    row.className = `task-row${t.done ? ' is-done' : ''}`;
    const span = document.createElement('span');
    span.textContent = t.title;
    row.appendChild(span);
    if (!t.done) {
      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'btn btn-sm';
      doneBtn.textContent = 'Done';
      doneBtn.addEventListener('click', async () => {
        await window.panDesktop.completeTask(t.id);
        void refreshSkillsAndTasks();
      });
      row.appendChild(doneBtn);
    }
    els.tasksList.appendChild(row);
  }

  els.skillsList.innerHTML = '';
  for (const sk of skills) {
    const card = document.createElement('div');
    card.className = 'skill-card';
    const info = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.className = 'skill-title';
    titleEl.textContent = sk.name;
    const descEl = document.createElement('div');
    descEl.className = 'skill-desc';
    descEl.textContent = sk.description;
    info.appendChild(titleEl);
    info.appendChild(descEl);
    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'btn btn-primary btn-sm';
    runBtn.textContent = 'Run';
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      const origText = runBtn.textContent;
      runBtn.textContent = '…';
      try {
        const res = await window.panDesktop.runSkill(sk.id);
        if (res) {
          appendChat('pan', res.text, res.citations);
          showBubble(res.text, 5500);
          triggerEmotion(res.emotion, 4500);
          if (res.needsInputPrefix) {
            switchTab('talk');
            els.chatInput.value = res.needsInputPrefix;
            els.chatInput.focus();
          }
          void speakNatural(res.text);
        }
      } catch {
        showBubble('Skill failed—try again!', 3000);
      } finally {
        runBtn.disabled = false;
        runBtn.textContent = origText;
      }
    });
    card.appendChild(info);
    card.appendChild(runBtn);
    els.skillsList.appendChild(card);
  }
}

async function refreshConnectTab(): Promise<void> {
  const [conn, mem, ollama, perf, stt, autoStart] = await Promise.all([
    window.panDesktop.getConnectors(),
    window.panDesktop.getMemory(),
    window.panDesktop.checkOllama(),
    window.panDesktop.getTelemetry(),
    window.panDesktop.getSttStatus(),
    window.panDesktop.getAutoStart(),
  ]);

  els.btnToggleSchedule.setAttribute('aria-pressed', String(mem.briefing.enabled));
  els.btnToggleSchedule.textContent = mem.briefing.enabled ? 'Enabled' : 'Paused';
  els.inputBriefTime.value = mem.briefing.timeHHMM;

  if (conn.facebook.pages.length > 0) {
    els.badgeFb.textContent = `${conn.facebook.pages.length} pages`;
    els.badgeFb.className = 'badge-pill is-ok';
    els.fbPagesList.textContent = conn.facebook.pages.map((p) => p.name).join(', ');
  } else if (conn.facebook.hasToken) {
    els.badgeFb.textContent = `Token ${conn.facebook.tokenMasked}`;
    els.badgeFb.className = 'badge-pill is-warn';
  } else {
    els.badgeFb.textContent = 'Not connected';
    els.badgeFb.className = 'badge-pill';
  }

  if (conn.gmail.email && !els.inputGmailEmail.value.trim()) {
    els.inputGmailEmail.value = conn.gmail.email;
  }
  if (conn.gmail.hasAppPassword) {
    els.badgeGmail.textContent = `IMAP (${conn.gmail.emailMasked})`;
    els.badgeGmail.className = 'badge-pill is-ok';
  } else {
    els.badgeGmail.textContent = 'CLI / App Pass';
    els.badgeGmail.className = 'badge-pill';
  }

  if (stt.groqConfigured) {
    els.badgeStt.textContent = 'Groq Turbo + Local';
    els.badgeStt.className = 'badge-pill is-ok';
    els.sttStatusNote.textContent = `Groq key ${conn.groq.keyMasked || ''} active (<300ms voice & AI) + offline Whisper backup.`;
  } else if (stt.localModelCached) {
    els.badgeStt.textContent = 'Whisper Ready';
    els.badgeStt.className = 'badge-pill is-ok';
    els.sttStatusNote.textContent = 'Local Whisper neural speech model is cached offline & ready.';
  } else {
    els.badgeStt.textContent = 'Whisper Local';
    els.badgeStt.className = 'badge-pill is-warn';
    els.sttStatusNote.textContent = 'Works free offline (downloads ~85MB Whisper model on 1st mic use).';
  }

  els.btnToggleAutostart.setAttribute('aria-pressed', String(autoStart));
  els.btnToggleAutostart.textContent = autoStart ? 'On' : 'Off';

  if (ollama.running) {
    els.badgeOllama.textContent = ollama.selectedModel || 'Ready';
    els.badgeOllama.className = 'badge-pill is-ok';
  } else {
    els.badgeOllama.textContent = 'Offline';
    els.badgeOllama.className = 'badge-pill';
  }

  els.telemetrySummary.textContent =
    perf.totalQueries > 0
      ? `${perf.totalQueries} queries · ${perf.avgLatencyMs}ms avg · ${perf.localPercent}% local · ${perf.ttsCacheHitRate}% TTS cache`
      : 'No queries recorded yet.';
}

// Natural Male Neural Voice Playback
function stopSpeaking(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  window.panDesktop.stopSpeakingFallback();
  if (voiceState === 'speaking') voiceState = 'idle';
  applyVisual();
}

async function speakNatural(text: string): Promise<void> {
  window.panDesktop.stopListening();
  stopSpeaking();

  const dataUri = await window.panDesktop.synthesizeSpeech(text);
  if (dataUri) {
    const audio = new Audio(dataUri);
    currentAudio = audio;
    audio.onplay = () => {
      voiceState = 'speaking';
      applyVisual();
    };
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      if (voiceState === 'speaking') voiceState = 'idle';
      applyVisual();
    };
    audio.onerror = () => {
      if (currentAudio === audio) currentAudio = null;
      if (voiceState === 'speaking') voiceState = 'idle';
      applyVisual();
    };
    try {
      await audio.play();
      return;
    } catch {
      currentAudio = null;
    }
  }

  voiceState = 'speaking';
  applyVisual();
  void window.panDesktop.speakFallback(text).finally(() => {
    if (voiceState === 'speaking') voiceState = 'idle';
    applyVisual();
  });
}

function stopThinkingTimer(): void {
  if (thinkingTickTimer) {
    clearInterval(thinkingTickTimer);
    thinkingTickTimer = null;
  }
}

function cancelThinking(): void {
  activeAskSeq++;
  stopThinkingTimer();
  window.panDesktop.cancelAsk();
  if (voiceState === 'thinking') voiceState = 'idle';
  showBubble('Cancelled.', 1600);
  applyVisual();
}

let activeRecorderStop: ((mode: 'send' | 'cancel') => void) | null = null;

function resampleTo16k(chunks: Float32Array[], sourceRate: number): Float32Array {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const merged = new Float32Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }
  if (sourceRate === 16000 || totalLen === 0) return merged;
  const ratio = sourceRate / 16000;
  const outLen = Math.max(1, Math.floor(totalLen / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(totalLen - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = merged[i0] * (1 - frac) + merged[i1] * frac;
  }
  return out;
}

async function recordSpeechPcm16k(opts?: { pttMode?: boolean }): Promise<{
  ok: boolean;
  samples?: Float32Array;
  durationSec?: number;
  reason?: string;
}> {
  const pttMode = Boolean(opts?.pttMode);
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, reason: 'no-web-audio' };
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'mic-denied' };
  }

  const audioCtx = new AudioContext();
  const sampleRate = audioCtx.sampleRate || 48000;
  const source = audioCtx.createMediaStreamSource(stream);
  const processor = audioCtx.createScriptProcessor(2048, 1, 1);
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;

  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(audioCtx.destination);

  const chunks: Float32Array[] = [];
  const startMs = Date.now();
  let hasSpeech = false;
  let silenceMs = 0;
  let noiseFloor = 0.004;
  let calibSamples = 0;
  let calibSum = 0;
  let lastHudUpdate = 0;

  return new Promise((resolve) => {
    let finished = false;
    const cleanup = (mode: 'send' | 'cancel') => {
      if (finished) return;
      finished = true;
      activeRecorderStop = null;
      clearInterval(watchdog);
      try {
        processor.disconnect();
        source.disconnect();
        silentGain.disconnect();
      } catch {
        // ignore
      }
      for (const t of stream.getTracks()) t.stop();
      void audioCtx.close().catch(() => {});

      if (mode === 'cancel') {
        resolve({ ok: false, reason: 'cancelled' });
        return;
      }
      if (!hasSpeech && chunks.length === 0) {
        resolve({ ok: false, reason: 'no-speech' });
        return;
      }
      const resampled = resampleTo16k(chunks, sampleRate);
      resolve({
        ok: true,
        samples: resampled,
        durationSec: (Date.now() - startMs) / 1000,
      });
    };

    activeRecorderStop = cleanup;

    const watchdog = setInterval(() => {
      const elapsed = Date.now() - startMs;
      if (elapsed >= (pttMode ? 22_000 : 15_000)) {
        cleanup(hasSpeech || pttMode ? 'send' : 'cancel');
      } else if (!pttMode && !hasSpeech && elapsed >= 6500) {
        cleanup('cancel');
      }
    }, 200);

    processor.onaudioprocess = (ev) => {
      if (finished) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      chunks.push(copy);

      let sumSq = 0;
      for (let i = 0; i < copy.length; i++) sumSq += copy[i] * copy[i];
      const rms = Math.sqrt(sumSq / copy.length);
      const frameMs = (copy.length / sampleRate) * 1000;
      const elapsed = Date.now() - startMs;

      if (elapsed < 300) {
        calibSum += rms;
        calibSamples++;
        noiseFloor = Math.max(0.003, Math.min(0.025, calibSum / Math.max(1, calibSamples)));
      }

      const speechThresh = Math.max(0.014, noiseFloor * 2.4);
      if (rms >= speechThresh) {
        hasSpeech = true;
        silenceMs = 0;
      } else if (hasSpeech && !pttMode) {
        silenceMs += frameMs;
        if (silenceMs >= 1350) {
          cleanup('send');
          return;
        }
      }

      const now = Date.now();
      if (now - lastHudUpdate >= 110 && voiceState === 'listening') {
        lastHudUpdate = now;
        const bars = rms > speechThresh * 2.5 ? '▂▄▆█' : rms > speechThresh ? '▂▄▆' : '▁▂';
        els.miniBubble.textContent = pttMode
          ? `Hold Space ${bars}`
          : hasSpeech
            ? `Hearing you ${bars}`
            : `Listening… ${bars}`;
        els.miniBubble.classList.remove('hidden');
      }
    };
  });
}

async function startListening(pttMode = false): Promise<void> {
  if (voiceState === 'listening') {
    if (pttMode) return;
    // Clicking the mic while recording finishes and transcribes what you already said!
    if (activeRecorderStop) {
      activeRecorderStop('send');
    } else {
      window.panDesktop.stopListening();
      voiceState = 'idle';
      showBubble('Mic stopped.', 1800);
      applyVisual();
    }
    return;
  }
  if (voiceState === 'thinking') {
    if (pttMode) return;
    cancelThinking();
    return;
  }
  if (voiceState === 'speaking') {
    stopSpeaking();
    if (!pttMode) return;
  }

  stopSpeaking();
  voiceState = 'listening';
  showBubble(pttMode ? 'Hold Space & speak…' : 'Listening… speak now!', pttMode ? 23000 : 16000);
  applyVisual();

  const rec = await recordSpeechPcm16k({ pttMode });
  if (rec.ok && rec.samples && rec.samples.length > 0) {
    voiceState = 'thinking';
    const sttStatus = await window.panDesktop.getSttStatus().catch(() => null);
    const hint =
      sttStatus && !sttStatus.localModelCached && !sttStatus.groqConfigured
        ? 'Loading Whisper model (~85MB once)…'
        : 'Transcribing…';
    showBubble(hint, 35000);
    applyVisual();

    const u8 = new Uint8Array(rec.samples.buffer, rec.samples.byteOffset, rec.samples.byteLength);
    const stt = await window.panDesktop.transcribeAudio(u8, rec.durationSec || 1);
    if (stt.ok && stt.transcript) {
      showBubble(`"${stt.transcript}"`, 3000);
      await handleAsk(stt.transcript, true);
      return;
    }

    voiceState = 'idle';
    applyVisual();
    showBubble(
      stt.reason === 'no-speech'
        ? "Didn't catch any words—tap mic to retry!"
        : stt.reason || 'Could not transcribe—try again!',
      3600,
    );
    return;
  }

  if (rec.reason === 'cancelled') {
    voiceState = 'idle';
    applyVisual();
    showBubble('Mic cancelled.', 1600);
    return;
  }

  if (rec.reason === 'no-speech') {
    voiceState = 'idle';
    applyVisual();
    showBubble("Didn't hear anything—tap mic to retry!", 3000);
    return;
  }

  // Fallback to Windows System.Speech ONLY if Chromium Web Audio is unavailable
  const res = await window.panDesktop.listenOnce();
  if (voiceState !== 'listening') return;

  if (res.ok && res.transcript) {
    showBubble(`"${res.transcript}"`, 3000);
    await handleAsk(res.transcript, true);
  } else {
    voiceState = 'idle';
    applyVisual();
    if (res.reason === 'cancelled') {
      showBubble('Mic stopped.', 1800);
    } else if (res.reason === 'no-speech') {
      showBubble("Didn't hear anything—tap mic to retry!", 3000);
    } else {
      showBubble(res.reason || 'Mic unavailable—type in Talk tab!', 3800);
    }
  }
}

async function handleAsk(question: string, speakOut: boolean): Promise<void> {
  const q = question.trim();
  if (!q) return;

  stopSpeaking();
  stopThinkingTimer();
  const reqSeq = ++activeAskSeq;

  const isDeepTask =
    q.length > 140 ||
    /\b(letmemarket|letmeoneshot|letmecook|refactor|debug|architecture|audit|campaign|strategy)\b/i.test(q);
  const thinkLabel = isDeepTask ? 'Deep work' : q.length <= 80 ? 'Quick check' : 'Thinking';

  appendChat('user', q);
  voiceState = 'thinking';
  const startedAt = Date.now();
  showBubble(`${thinkLabel}…`, 65000);
  applyVisual();

  thinkingTickTimer = setInterval(() => {
    if (reqSeq !== activeAskSeq || voiceState !== 'thinking') {
      stopThinkingTimer();
      return;
    }
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    if (sec >= 2) {
      els.miniBubble.textContent = `${thinkLabel} (${sec}s)…`;
      els.miniBubble.classList.remove('hidden');
    }
  }, 1000);

  try {
    const { reply, snapshot } = await window.panDesktop.ask(q);
    if (reqSeq !== activeAskSeq) return;
    stopThinkingTimer();
    if (snapshot) renderSnapshot(snapshot);
    voiceState = 'idle';
    if (reply.cancelled) {
      applyVisual();
      return;
    }
    const speedTag =
      typeof reply.latencyMs === 'number'
        ? `${reply.latencyMs < 1000 ? `${reply.latencyMs}ms` : `${(reply.latencyMs / 1000).toFixed(1)}s`}${reply.tier ? ` · ${reply.tier}` : ''}`
        : undefined;
    appendChat('pan', reply.text, reply.citations, speedTag);
    showBubble(reply.text, 6000);
    triggerEmotion(reply.emotion, 4800);
    if (reply.needsInputPrefix) {
      switchTab('talk');
      els.chatInput.value = reply.needsInputPrefix;
      els.chatInput.focus();
    }
    if (speakOut) void speakNatural(reply.text);
  } catch {
    if (reqSeq !== activeAskSeq) return;
    stopThinkingTimer();
    voiceState = 'idle';
    showBubble('Oops, something went wrong—try asking again!', 3500);
    applyVisual();
  }
}

// 1:1 Dragging + Debounced Click-to-Pet + Double-Click for Pop-Up Menu
let pointerDown = false;
let didDrag = false;
let downClientX = 0;
let downClientY = 0;

els.petChar.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  pointerDown = true;
  didDrag = false;
  downClientX = e.clientX;
  downClientY = e.clientY;
  els.petChar.setPointerCapture(e.pointerId);
});

els.petChar.addEventListener('pointermove', (e) => {
  if (!pointerDown || didDrag) return;
  if (Math.hypot(e.clientX - downClientX, e.clientY - downClientY) > 4) {
    didDrag = true;
    els.petChar.classList.add('is-dragging');
    window.panDesktop.dragStart();
  }
});

function finishPointer(): void {
  if (!pointerDown) return;
  pointerDown = false;
  if (didDrag) {
    els.petChar.classList.remove('is-dragging');
    window.panDesktop.dragEnd();
  } else {
    if (petClickTimer) clearTimeout(petClickTimer);
    petClickTimer = setTimeout(() => {
      petClickTimer = null;
      petPan();
    }, 210);
  }
}

els.petChar.addEventListener('pointerup', finishPointer);
els.petChar.addEventListener('pointercancel', finishPointer);

els.petChar.addEventListener('dblclick', () => {
  if (petClickTimer) {
    clearTimeout(petClickTimer);
    petClickTimer = null;
  }
  void window.panDesktop.setExpanded(!isExpanded);
});

els.petChar.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.panDesktop.showMenu();
});

els.petDock.addEventListener('mouseenter', () => window.panDesktop.setHovering(true));
els.petDock.addEventListener('mouseleave', () => window.panDesktop.setHovering(false));

els.hoverPill.addEventListener('click', () => void window.panDesktop.setExpanded(!isExpanded));
els.btnDockMic.addEventListener('click', () => void startListening());
els.btnCollapse.addEventListener('click', () => void window.panDesktop.setExpanded(false));

// Tabs
els.tabBrief.addEventListener('click', () => switchTab('brief'));
els.tabTalk.addEventListener('click', () => switchTab('talk'));
els.tabSkills.addEventListener('click', () => switchTab('skills'));
els.tabConnect.addEventListener('click', () => switchTab('connect'));
els.tabMoods.addEventListener('click', () => switchTab('moods'));

// Brief Tab Events
els.btnRunBriefing.addEventListener('click', async () => {
  els.btnRunBriefing.disabled = true;
  els.briefingSummary.textContent = 'Gathering Gmail, Facebook Pages, Quota & Tasks…';
  try {
    const report = await window.panDesktop.runBriefing();
    renderBriefing(report);
    triggerEmotion(report.emotion, 4000);
  } finally {
    els.btnRunBriefing.disabled = false;
  }
});

els.btnSpeakBriefing.addEventListener('click', () => {
  if (latestBriefingText) void speakNatural(latestBriefingText);
});

// Tasks Form
els.taskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = els.taskInput.value.trim();
  if (!title) return;
  els.taskInput.value = '';
  await window.panDesktop.addTask(title);
  void refreshSkillsAndTasks();
});

// Connect Tab Events
els.btnToggleSchedule.addEventListener('click', async () => {
  const cur = els.btnToggleSchedule.getAttribute('aria-pressed') === 'true';
  await window.panDesktop.updateBriefingSchedule({ enabled: !cur });
  void refreshConnectTab();
});

els.btnSaveSchedule.addEventListener('click', async () => {
  await window.panDesktop.updateBriefingSchedule({ timeHHMM: els.inputBriefTime.value || '08:00' });
  showBubble(`Briefing set for ${els.inputBriefTime.value}!`, 2400);
});

els.btnSyncFb.addEventListener('click', async () => {
  const token = els.inputFbToken.value.trim();
  if (!token) {
    els.fbPagesList.textContent = 'Paste a Meta User Access Token first.';
    return;
  }
  els.btnSyncFb.disabled = true;
  const res = await window.panDesktop.syncFacebook(token);
  els.btnSyncFb.disabled = false;
  if (res.ok) {
    els.inputFbToken.value = '';
    els.fbPagesList.textContent = `Synced: ${res.pages.map((p) => p.name).join(', ') || '0 pages'}`;
    void refreshConnectTab();
  } else {
    els.fbPagesList.textContent = res.error || 'Sync failed.';
  }
});

els.btnOpenAppPass.addEventListener('click', () => {
  void window.panDesktop.openExternal('https://myaccount.google.com/apppasswords');
});

els.btnSaveGmail.addEventListener('click', async () => {
  els.btnSaveGmail.disabled = true;
  els.gmailStatusNote.textContent = 'Testing Gmail TLS IMAP…';
  try {
    await window.panDesktop.saveConnectors({
      gmailEmail: els.inputGmailEmail.value.trim(),
      gmailAppPassword: els.inputGmailPass.value.trim(),
    });
    els.inputGmailPass.value = '';
    const res = await window.panDesktop.testGmail();
    els.gmailStatusNote.textContent = res.connected
      ? `Connected! ${res.unreadCount} unread emails.`
      : res.note || 'Not connected yet.';
    void refreshConnectTab();
  } finally {
    els.btnSaveGmail.disabled = false;
  }
});

els.btnOpenGroq.addEventListener('click', () => {
  void window.panDesktop.openExternal('https://console.groq.com/keys');
});

els.btnSaveGroq.addEventListener('click', async () => {
  const key = els.inputGroqKey.value.trim();
  if (!key) {
    els.sttStatusNote.textContent = 'Paste a Groq API key (gsk_...) first, or use free offline Whisper.';
    return;
  }
  els.btnSaveGroq.disabled = true;
  try {
    await window.panDesktop.saveConnectors({ groqApiKey: key });
    els.inputGroqKey.value = '';
    showBubble('Groq Whisper + AI key saved!', 2400);
    void refreshConnectTab();
  } finally {
    els.btnSaveGroq.disabled = false;
  }
});

els.btnToggleAutostart.addEventListener('click', async () => {
  const cur = els.btnToggleAutostart.getAttribute('aria-pressed') === 'true';
  const next = await window.panDesktop.setAutoStart(!cur);
  els.btnToggleAutostart.setAttribute('aria-pressed', String(next));
  els.btnToggleAutostart.textContent = next ? 'On' : 'Off';
});

els.btnHealthCheck.addEventListener('click', async () => {
  els.btnHealthCheck.disabled = true;
  els.healthSummary.classList.remove('hidden');
  els.healthSummary.textContent = 'Checking Whisper, Gmail, Calendar, Facebook & Quota…';
  try {
    const res = await window.panDesktop.runSkill('system-health');
    if (res) {
      els.healthSummary.textContent = res.text;
      showBubble(res.text, 5500);
    }
  } finally {
    els.btnHealthCheck.disabled = false;
  }
});

els.btnCheckOllama.addEventListener('click', () => void refreshConnectTab());
els.btnRefreshPerf.addEventListener('click', () => void refreshConnectTab());

// Pan Settings
els.btnToggleTaskbar.addEventListener('click', async () => {
  const cur = els.btnToggleTaskbar.getAttribute('aria-pressed') === 'true';
  renderSettings(await window.panDesktop.updateSettings({ dockTaskbar: !cur }));
});

els.btnToggleRoam.addEventListener('click', async () => {
  const cur = els.btnToggleRoam.getAttribute('aria-pressed') === 'true';
  renderSettings(await window.panDesktop.updateSettings({ roam: !cur }));
});

els.btnToggleAi.addEventListener('click', async () => {
  const cur = els.btnToggleAi.getAttribute('aria-pressed') === 'true';
  renderSettings(await window.panDesktop.updateSettings({ aiBrain: !cur }));
});

els.btnToggleSpacePtt.addEventListener('click', async () => {
  const cur = els.btnToggleSpacePtt.getAttribute('aria-pressed') === 'true';
  renderSettings(await window.panDesktop.updateSettings({ holdSpacePtt: !cur }));
});

els.selectVoice.addEventListener('change', async () => {
  renderSettings(await window.panDesktop.updateSettings({ voiceId: els.selectVoice.value }));
  void speakNatural("Hey! This is my new voice.");
});

document.querySelectorAll<HTMLButtonElement>('.size-opt').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const size = btn.dataset.size as 'tiny' | 'small' | 'medium';
    renderSettings(await window.panDesktop.updateSettings({ size }));
  });
});

els.btnModeLive.addEventListener('click', async () => {
  renderSnapshot(await window.panDesktop.getQuota({ mode: 'live' }));
});

els.btnModeSample.addEventListener('click', async () => {
  renderSnapshot(await window.panDesktop.getQuota({ mode: 'sample' }));
});

els.selectScenario.addEventListener('change', async () => {
  renderSnapshot(
    await window.panDesktop.getQuota({
      mode: 'sample',
      scenario: els.selectScenario.value as SampleScenarioId,
    }),
  );
});

els.btnRefresh.addEventListener('click', async () => {
  renderSnapshot(await window.panDesktop.getQuota({}));
  showBubble('Refreshed!', 1800);
});

els.btnTalk.addEventListener('click', () => void startListening());
els.btnCancelListening.addEventListener('click', () => {
  if (activeRecorderStop) {
    activeRecorderStop('cancel');
  } else {
    window.panDesktop.stopListening();
  }
  voiceState = 'idle';
  showBubble('Mic cancelled.', 1800);
  applyVisual();
});
els.btnCancelThinking.addEventListener('click', () => cancelThinking());
els.btnStopSpeaking.addEventListener('click', () => stopSpeaking());

els.btnNewChat.addEventListener('click', () => {
  window.panDesktop.resetChat();
  els.chatLog.innerHTML = '';
  appendChat('pan', 'Started a fresh chat! What would you like to ask?');
  triggerEmotion('joyful', 2500);
});

els.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = els.chatInput.value.trim();
  if (!q) return;
  els.chatInput.value = '';
  void handleAsk(q, true);
});

document.querySelectorAll<HTMLButtonElement>('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    if (chip.dataset.prompt) void handleAsk(chip.dataset.prompt, true);
  });
});

function buildScenarios(): void {
  els.selectScenario.innerHTML = '';
  for (const sc of SAMPLE_SCENARIOS) {
    const o = document.createElement('option');
    o.value = sc.id;
    o.textContent = sc.label;
    els.selectScenario.appendChild(o);
  }
}

function buildEmotions(): void {
  const src = els.petSprite.getAttribute('src') || '';
  els.emotionsGrid.innerHTML = '';
  for (const em of EMOTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'emotion-tile';
    btn.dataset.emotion = em.id;
    btn.title = em.description;
    btn.setAttribute('aria-pressed', 'false');

    const wrap = document.createElement('div');
    wrap.className = 'thumb-wrap';
    const img = document.createElement('img');
    img.className = 'pan-sprite';
    img.src = src;
    img.alt = em.label;
    img.style.setProperty('--col', String(em.col));
    img.style.setProperty('--row', String(em.row));
    wrap.appendChild(img);

    const lbl = document.createElement('span');
    lbl.textContent = em.label;
    btn.appendChild(wrap);
    btn.appendChild(lbl);

    btn.addEventListener('click', () => {
      triggerEmotion(em.id, 4500);
      showBubble(`${em.label}!`, 2600);
    });
    els.emotionsGrid.appendChild(btn);
  }
}

function updateEmotionSelection(): void {
  els.emotionsGrid.querySelectorAll<HTMLButtonElement>('.emotion-tile').forEach((t) => {
    t.setAttribute('aria-pressed', String(t.dataset.emotion === activeEmotion));
  });
}

// IPC listeners
window.panDesktop.onExpandedChanged((val) => {
  isExpanded = val;
  els.popupMenu.classList.toggle('hidden', !val);
  els.petDock.classList.toggle('is-menu-open', val);
});

window.panDesktop.onSettingsChanged((s) => renderSettings(s));

window.panDesktop.onBehaviorChanged(({ state, dir }) => {
  behaviorState = state;
  if (state === 'walking') facingDir = dir;
  applyVisual();
});

window.panDesktop.onDragMotion(({ dragging, landed, dir }) => {
  isDraggingActive = dragging;
  facingDir = dir;
  if (landed) {
    triggerEmotion('joyful', 900);
  } else {
    applyVisual();
  }
});

window.panDesktop.onCursorSide((dir) => {
  if (behaviorState !== 'walking') {
    facingDir = dir;
    applyVisual();
  }
});

window.panDesktop.onTriggerPet(() => petPan());
window.panDesktop.onTriggerListen(() => void startListening(false));
window.panDesktop.onPttStart(() => void startListening(true));
window.panDesktop.onPttStop(() => {
  if (voiceState === 'listening' && activeRecorderStop) {
    activeRecorderStop('send');
  }
});

// In-window long-press Spacebar Push-to-Talk (zero stray spaces when Pan is focused)
let localSpaceTimer: ReturnType<typeof setTimeout> | null = null;
let localSpaceActive = false;
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  e.preventDefault();
  if (localSpaceTimer || localSpaceActive) return;
  localSpaceTimer = setTimeout(() => {
    localSpaceTimer = null;
    localSpaceActive = true;
    void startListening(true);
  }, 260);
});
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Space') return;
  if (localSpaceTimer) {
    clearTimeout(localSpaceTimer);
    localSpaceTimer = null;
  }
  if (localSpaceActive) {
    localSpaceActive = false;
    if (voiceState === 'listening' && activeRecorderStop) {
      activeRecorderStop('send');
    }
  }
});
window.panDesktop.onSnapshotPushed((snap) => renderSnapshot(snap));
window.panDesktop.onBriefingReady((report) => renderBriefing(report));
window.panDesktop.onAnnounce(({ text, emotion, speak }) => {
  appendChat('pan', text);
  showBubble(text, 6000);
  triggerEmotion(emotion, 4800);
  if (speak) void speakNatural(text);
});

buildScenarios();
buildEmotions();

void Promise.all([window.panDesktop.getSettings(), window.panDesktop.getQuota({})]).then(
  ([s, snap]) => {
    renderSettings(s);
    renderSnapshot(snap, { isInitial: true });
    showBubble("Hey! Point at me for quota & mic!", 3800);
  },
);

// Natural awake blink every ~4.8s
setInterval(() => {
  if (
    voiceState !== 'idle' ||
    activeEmotion !== null ||
    behaviorState !== 'idle' ||
    currentQuotaPose !== 'calm' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }
  isBlinking = true;
  applyVisual();
  setTimeout(() => {
    isBlinking = false;
    applyVisual();
  }, 210);
}, 4800);

// Live countdown ticker every second
setInterval(() => {
  if (!currentSnapshot || currentSnapshot.status === 'unavailable') return;
  const b = getSelectedBucket(currentSnapshot);
  if (!b) return;
  const cd = formatCountdown(b.resetAt);
  els.quotaReset.textContent = `${b.window} · ${cd}`;
  els.pillText.textContent = cd === 'Reset time unavailable' ? formatRemaining(b) : `${formatRemaining(b)} · ${cd}`;
}, 1000);
