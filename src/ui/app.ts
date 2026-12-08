import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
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

interface CompanionReply {
  text: string;
  emotion: EmotionId;
  suggestPrompt?: string;
}

interface StructuredPayload {
  snapshot?: QuotaSnapshot;
  reply?: CompanionReply;
  prefs?: { speakReplies?: boolean };
}

// SpeechRecognition browser type shim
interface SpeechRecEvent {
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface SpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((e: SpeechRecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechRecCtor = new () => SpeechRec;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const els = {
  btnModeSample: $<HTMLButtonElement>('btn-mode-sample'),
  btnModeLive: $<HTMLButtonElement>('btn-mode-live'),
  panStage: $<HTMLDivElement>('pan-stage'),
  panMedallion: $<HTMLDivElement>('pan-medallion'),
  panMainSprite: $<HTMLImageElement>('pan-main-sprite'),
  badgeEmotion: $<HTMLSpanElement>('badge-emotion'),
  badgeState: $<HTMLSpanElement>('badge-state'),
  badgeMic: $<HTMLSpanElement>('badge-mic'),
  panReplyText: $<HTMLDivElement>('pan-reply-text'),
  panBubbleActions: $<HTMLDivElement>('pan-bubble-actions'),
  btnSendToChat: $<HTMLButtonElement>('btn-send-to-chat'),
  quotaValue: $<HTMLDivElement>('quota-value'),
  quotaReset: $<HTMLDivElement>('quota-reset'),
  progressTrack: $<HTMLDivElement>('progress-track'),
  progressFill: $<HTMLDivElement>('progress-fill'),
  selectBucket: $<HTMLSelectElement>('select-bucket'),
  sampleScenarioWrap: $<HTMLDivElement>('sample-scenario-wrap'),
  selectScenario: $<HTMLSelectElement>('select-scenario'),
  btnRefresh: $<HTMLButtonElement>('btn-refresh'),
  btnTalk: $<HTMLButtonElement>('btn-talk'),
  btnDoneListening: $<HTMLButtonElement>('btn-done-listening'),
  btnCancelListening: $<HTMLButtonElement>('btn-cancel-listening'),
  btnStopSpeaking: $<HTMLButtonElement>('btn-stop-speaking'),
  badgeSource: $<HTMLSpanElement>('badge-source'),
  labelLastChecked: $<HTMLSpanElement>('label-last-checked'),
  chatForm: $<HTMLFormElement>('chat-form'),
  chatInput: $<HTMLInputElement>('chat-input'),
  voiceNotice: $<HTMLDivElement>('voice-notice'),
  emotionsGrid: $<HTMLDivElement>('emotions-grid'),
};

let currentSnapshot: QuotaSnapshot | null = null;
let prevBucket: QuotaBucket | null = null;
let prevStatus: QuotaSnapshot['status'] | null = null;
let currentQuotaPose: QuotaPose = 'calm';
let currentQuotaLabel = 'Quota healthy';

let activeOverrideEmotion: EmotionId | null = null;
let overrideTimer: ReturnType<typeof setTimeout> | null = null;
let oneShotTimer: ReturnType<typeof setTimeout> | null = null;
let voiceState: 'idle' | 'listening' | 'thinking' | 'speaking' = 'idle';
let recognition: SpeechRec | null = null;
let latestTranscript = '';
let listeningCancelled = false;
let pendingSuggestPrompt: string | null = null;
let canSendMessage = false;
let refreshInFlight = false;

const app = new App({ name: 'Pan · Quota tracker', version: '1.0.0' }, {});

function getSelectedBucket(snapshot: QuotaSnapshot | null): QuotaBucket | null {
  if (!snapshot || snapshot.buckets.length === 0) return null;
  return (
    snapshot.buckets.find((b) => b.id === snapshot.selectedBucketId) ??
    snapshot.buckets[0] ??
    null
  );
}

function poseToEmotion(pose: QuotaPose): EmotionId {
  switch (pose) {
    case 'calm':
      return 'curious';
    case 'sad':
      return 'sad';
    case 'crying':
      return 'crying';
    case 'happy':
      return 'joyful';
    case 'waiting':
      return 'confused';
  }
}

function applyPanVisual(): void {
  let emotionId: EmotionId;
  let animClass: string;

  els.panStage.classList.remove('is-crying', 'is-happy', 'is-speaking');

  if (voiceState === 'listening') {
    emotionId = 'curious';
    animClass = 'anim-tilt';
  } else if (voiceState === 'thinking') {
    emotionId = 'thoughtful';
    animClass = 'anim-sway';
  } else if (voiceState === 'speaking') {
    emotionId = activeOverrideEmotion ?? poseToEmotion(currentQuotaPose);
    animClass = 'anim-speaking';
    els.panStage.classList.add('is-speaking');
  } else if (activeOverrideEmotion) {
    emotionId = activeOverrideEmotion;
    animClass = `anim-${EMOTION_MAP[emotionId].animation}`;
    if (emotionId === 'crying') els.panStage.classList.add('is-crying');
    if (emotionId === 'joyful' || emotionId === 'excited') els.panStage.classList.add('is-happy');
  } else {
    emotionId = poseToEmotion(currentQuotaPose);
    if (currentQuotaPose === 'happy') {
      animClass = 'anim-hop';
      els.panStage.classList.add('is-happy');
    } else if (currentQuotaPose === 'crying') {
      animClass = 'anim-sob';
      els.panStage.classList.add('is-crying');
    } else if (currentQuotaPose === 'sad') {
      animClass = 'anim-droop';
    } else if (currentQuotaPose === 'waiting') {
      animClass = 'anim-tilt';
    } else {
      animClass = 'anim-breathe';
    }
  }

  const spec = EMOTION_MAP[emotionId];
  els.panMainSprite.style.setProperty('--col', String(spec.col));
  els.panMainSprite.style.setProperty('--row', String(spec.row));
  els.panMedallion.className = `pan-medallion ${animClass}`;

  els.badgeEmotion.textContent =
    voiceState === 'listening'
      ? 'Listening'
      : voiceState === 'thinking'
        ? 'Thinking'
        : voiceState === 'speaking'
          ? `Speaking · ${spec.label}`
          : spec.label;

  els.badgeState.textContent = currentQuotaLabel;
  els.badgeState.className = 'pill';
  if (currentQuotaLabel === 'Quota exhausted') {
    els.badgeState.classList.add('pill-danger');
  } else if (currentQuotaLabel === 'Quota running low' || currentQuotaLabel === 'Stale data') {
    els.badgeState.classList.add('pill-warn');
  } else if (currentQuotaLabel === 'Quota refilled!') {
    els.badgeState.classList.add('pill-live');
  }
}

function triggerTemporaryEmotion(emotion: EmotionId, durationMs = 4200): void {
  if (overrideTimer) clearTimeout(overrideTimer);
  activeOverrideEmotion = emotion;
  applyPanVisual();
  overrideTimer = setTimeout(() => {
    activeOverrideEmotion = null;
    applyPanVisual();
    updateEmotionGridSelection();
  }, durationMs);
  updateEmotionGridSelection();
}

function renderSnapshot(snapshot: QuotaSnapshot, options?: { isBucketSwitch?: boolean; isInitialLoad?: boolean }): void {
  const incomingBucket = getSelectedBucket(snapshot);
  const canEvaluateOneShot = !options?.isBucketSwitch && !options?.isInitialLoad;

  const transition = evaluateQuotaPose(
    snapshot,
    canEvaluateOneShot ? prevBucket : null,
    canEvaluateOneShot ? prevStatus : null,
  );

  currentSnapshot = snapshot;
  prevBucket = incomingBucket;
  prevStatus = snapshot.status;

  if (oneShotTimer) {
    clearTimeout(oneShotTimer);
    oneShotTimer = null;
  }

  currentQuotaPose = transition.pose;
  currentQuotaLabel = transition.label;

  // One-shot celebration (800ms) or crying (~2.6s -> settle to Sad with Quota exhausted)
  if (transition.triggerOneShot === 'happy') {
    oneShotTimer = setTimeout(() => {
      const settled = evaluateQuotaPose(snapshot, incomingBucket, snapshot.status);
      currentQuotaPose = settled.pose === 'happy' ? 'calm' : settled.pose;
      currentQuotaLabel = settled.label === 'Quota refilled!' ? 'Quota healthy' : settled.label;
      applyPanVisual();
    }, 850);
  } else if (transition.triggerOneShot === 'crying') {
    oneShotTimer = setTimeout(() => {
      currentQuotaPose = 'sad';
      currentQuotaLabel = 'Quota exhausted';
      applyPanVisual();
    }, 2600);
  } else if (transition.pose === 'crying') {
    // On initial load into exhausted, hold sad after 2 sob cycles
    oneShotTimer = setTimeout(() => {
      currentQuotaPose = 'sad';
      currentQuotaLabel = 'Quota exhausted';
      applyPanVisual();
    }, 2600);
  }

  // Mode toggle state
  els.btnModeSample.setAttribute('aria-pressed', String(snapshot.mode === 'sample'));
  els.btnModeLive.setAttribute('aria-pressed', String(snapshot.mode === 'live'));
  els.sampleScenarioWrap.classList.toggle('hidden', snapshot.mode !== 'sample');
  if (snapshot.scenario) {
    els.selectScenario.value = snapshot.scenario;
  }

  // Source badge & timestamp
  if (snapshot.mode === 'sample') {
    els.badgeSource.textContent = 'Sample data';
    els.badgeSource.className = 'pill pill-sample';
  } else if (snapshot.status === 'stale') {
    els.badgeSource.textContent = 'Live · Stale data';
    els.badgeSource.className = 'pill pill-stale';
  } else if (snapshot.status === 'unavailable') {
    els.badgeSource.textContent = 'Live · Unavailable';
    els.badgeSource.className = 'pill pill-danger';
  } else {
    els.badgeSource.textContent = 'Live data';
    els.badgeSource.className = 'pill pill-live';
  }

  if (snapshot.refreshedAt) {
    const t = new Date(snapshot.refreshedAt);
    els.labelLastChecked.textContent = `Checked ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  } else {
    els.labelLastChecked.textContent = 'No live reading yet';
  }

  // Bucket selector
  els.selectBucket.innerHTML = '';
  if (snapshot.buckets.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No buckets available';
    els.selectBucket.appendChild(opt);
    els.selectBucket.disabled = true;
  } else {
    els.selectBucket.disabled = false;
    for (const b of snapshot.buckets) {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = `${b.modelGroup} · ${b.window}`;
      if (b.id === incomingBucket?.id) opt.selected = true;
      els.selectBucket.appendChild(opt);
    }
  }

  // Hero numbers & progress bar
  if (snapshot.status === 'unavailable' || !incomingBucket) {
    els.quotaValue.textContent = 'Unavailable';
    els.quotaReset.textContent = snapshot.statusReason || 'Reset time unavailable';
    els.progressFill.style.width = '0%';
    els.progressFill.className = 'progress-fill is-zero';
    els.progressTrack.setAttribute('aria-valuenow', '0');
  } else {
    els.quotaValue.textContent = formatRemaining(incomingBucket);
    els.quotaReset.textContent = formatCountdown(incomingBucket.resetAt);

    let pct = 0;
    if (incomingBucket.unit === 'percent' && incomingBucket.remainingPercent !== null) {
      pct = Math.max(0, Math.min(100, incomingBucket.remainingPercent));
    } else if (
      incomingBucket.unit === 'count' &&
      incomingBucket.remainingCount !== null &&
      incomingBucket.limitCount
    ) {
      pct = Math.max(0, Math.min(100, (incomingBucket.remainingCount / incomingBucket.limitCount) * 100));
    } else if (incomingBucket.remainingCount && incomingBucket.remainingCount > 0) {
      pct = 100;
    }

    // Tiny positive balance still shows a sliver so it doesn't look empty
    const barWidth = pct > 0 && pct < 2 ? 2 : pct;
    els.progressFill.style.width = `${barWidth}%`;
    els.progressTrack.setAttribute('aria-valuenow', String(Math.round(pct)));
    els.progressFill.className = 'progress-fill';
    if (pct <= 0) els.progressFill.classList.add('is-zero');
    else if (incomingBucket.unit === 'percent' && pct <= 20) els.progressFill.classList.add('is-low');
  }

  applyPanVisual();
}

function updateCountdownTick(): void {
  if (!currentSnapshot || currentSnapshot.status === 'unavailable') return;
  const bucket = getSelectedBucket(currentSnapshot);
  if (!bucket) return;
  els.quotaReset.textContent = formatCountdown(bucket.resetAt);
}

async function callRefresh(
  params: { mode?: QuotaMode; scenario?: SampleScenarioId; bucketId?: string },
  opts?: { isBucketSwitch?: boolean },
): Promise<void> {
  if (refreshInFlight) return;
  refreshInFlight = true;
  els.btnRefresh.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'pan_refresh_quota',
      arguments: params,
    });
    const data = res.structuredContent as StructuredPayload | undefined;
    if (data?.snapshot) {
      renderSnapshot(data.snapshot, opts);
    }
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Could not refresh quota.');
  } finally {
    refreshInFlight = false;
    els.btnRefresh.disabled = false;
  }
}

function setNotice(text: string | null): void {
  if (!text) {
    els.voiceNotice.textContent = '';
    els.voiceNotice.classList.add('hidden');
  } else {
    els.voiceNotice.textContent = text;
    els.voiceNotice.classList.remove('hidden');
  }
}

function showReply(reply: CompanionReply, speak: boolean): void {
  els.panReplyText.textContent = reply.text;
  pendingSuggestPrompt = reply.suggestPrompt ?? null;
  els.panBubbleActions.classList.toggle('hidden', !(pendingSuggestPrompt && canSendMessage));
  triggerTemporaryEmotion(reply.emotion, 4500);

  if (speak) {
    speakText(reply.text);
  }
}

async function askPanQuestion(question: string, speakReply: boolean): Promise<void> {
  const cleaned = question.trim();
  if (!cleaned) return;
  setNotice(null);
  voiceState = 'thinking';
  applyPanVisual();

  try {
    const res = await app.callServerTool({
      name: 'pan_ask',
      arguments: { question: cleaned },
    });
    const data = res.structuredContent as StructuredPayload | undefined;
    voiceState = 'idle';
    if (data?.reply) {
      showReply(data.reply, speakReply);
    } else {
      applyPanVisual();
    }
  } catch {
    voiceState = 'idle';
    applyPanVisual();
    setNotice('Could not reach Pan right now. Try refreshing the panel.');
  }
}

// Voice synthesis (TTS) — speaking animation ONLY while playback is active
function stopSpeaking(): void {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (voiceState === 'speaking') {
    voiceState = 'idle';
  }
  els.btnStopSpeaking.classList.add('hidden');
  applyPanVisual();
}

function speakText(text: string): void {
  if (!('speechSynthesis' in window)) {
    setNotice('Speech playback is not supported in this view; showing text reply.');
    return;
  }
  // Never keep mic active while Pan speaks
  stopListening(true);
  window.speechSynthesis.cancel();

  const utter = new SpeechSynthesisUtterance(text);
  utter.rate = 1.03;
  utter.pitch = 1.08;

  utter.onstart = () => {
    voiceState = 'speaking';
    els.btnStopSpeaking.classList.remove('hidden');
    applyPanVisual();
  };
  utter.onend = () => {
    voiceState = 'idle';
    els.btnStopSpeaking.classList.add('hidden');
    applyPanVisual();
  };
  utter.onerror = () => {
    voiceState = 'idle';
    els.btnStopSpeaking.classList.add('hidden');
    applyPanVisual();
  };

  window.speechSynthesis.speak(utter);
}

// Speech Recognition (STT) — explicit user activation only, never stores raw audio
function getSpeechRecognitionCtor(): SpeechRecCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecCtor;
    webkitSpeechRecognition?: SpeechRecCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function setListeningUi(active: boolean): void {
  els.badgeMic.classList.toggle('hidden', !active);
  els.btnDoneListening.classList.toggle('hidden', !active);
  els.btnCancelListening.classList.toggle('hidden', !active);
  els.btnTalk.classList.toggle('hidden', active);
}

function stopListening(cancel: boolean): void {
  listeningCancelled = cancel;
  if (recognition) {
    try {
      if (cancel) recognition.abort();
      else recognition.stop();
    } catch {
      // ignore
    }
    recognition = null;
  }
  setListeningUi(false);
  if (cancel && voiceState === 'listening') {
    voiceState = 'idle';
    applyPanVisual();
  }
}

function startListening(): void {
  stopSpeaking();
  setNotice(null);

  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    setNotice('Microphone speech recognition is unavailable in this side panel. You can type below or use Antigravity Voice mode.');
    return;
  }

  latestTranscript = '';
  listeningCancelled = false;

  const rec = new Ctor();
  rec.lang = navigator.language || 'en-US';
  rec.continuous = false;
  rec.interimResults = true;

  rec.onstart = () => {
    voiceState = 'listening';
    setListeningUi(true);
    applyPanVisual();
  };

  rec.onresult = (event) => {
    let combined = '';
    for (let i = 0; i < event.results.length; i++) {
      combined += event.results[i][0].transcript;
    }
    latestTranscript = combined.trim();
    if (latestTranscript) {
      els.panReplyText.textContent = `Hearing: "${latestTranscript}"`;
    }
  };

  rec.onerror = (event) => {
    recognition = null;
    setListeningUi(false);
    voiceState = 'idle';
    applyPanVisual();
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      setNotice('Microphone permission was blocked in this panel. Typed questions still work anytime.');
    } else if (event.error === 'no-speech') {
      setNotice("I didn't hear anything. Tap Talk to Pan to try again, or type your question.");
    } else if (!listeningCancelled) {
      setNotice(`Voice input paused (${event.error}). Typed questions still work.`);
    }
  };

  rec.onend = () => {
    recognition = null;
    setListeningUi(false);
    if (listeningCancelled) {
      voiceState = 'idle';
      applyPanVisual();
      return;
    }
    if (latestTranscript) {
      void askPanQuestion(latestTranscript, true);
    } else {
      voiceState = 'idle';
      applyPanVisual();
    }
  };

  recognition = rec;
  try {
    rec.start();
  } catch {
    recognition = null;
    setListeningUi(false);
    setNotice('Could not start microphone in this panel. Typed questions still work.');
  }
}

function buildScenarioSelect(): void {
  els.selectScenario.innerHTML = '';
  for (const sc of SAMPLE_SCENARIOS) {
    const opt = document.createElement('option');
    opt.value = sc.id;
    opt.textContent = sc.label;
    els.selectScenario.appendChild(opt);
  }
}

function buildEmotionGrid(): void {
  const spriteSrc = els.panMainSprite.getAttribute('src') || '';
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
    img.src = spriteSrc;
    img.alt = em.label;
    img.style.setProperty('--col', String(em.col));
    img.style.setProperty('--row', String(em.row));
    wrap.appendChild(img);

    const lbl = document.createElement('span');
    lbl.textContent = em.label;

    btn.appendChild(wrap);
    btn.appendChild(lbl);

    btn.addEventListener('click', () => {
      if (activeOverrideEmotion === em.id) {
        activeOverrideEmotion = null;
        if (overrideTimer) clearTimeout(overrideTimer);
        applyPanVisual();
        updateEmotionGridSelection();
      } else {
        els.panReplyText.textContent = `${em.label}: ${em.description}`;
        els.panBubbleActions.classList.add('hidden');
        triggerTemporaryEmotion(em.id, 4500);
      }
    });

    els.emotionsGrid.appendChild(btn);
  }
}

function updateEmotionGridSelection(): void {
  const tiles = els.emotionsGrid.querySelectorAll<HTMLButtonElement>('.emotion-tile');
  tiles.forEach((tile) => {
    tile.setAttribute('aria-pressed', String(tile.dataset.emotion === activeOverrideEmotion));
  });
}

// Event bindings
els.btnModeSample.addEventListener('click', () => {
  if (currentSnapshot?.mode === 'sample') return;
  void callRefresh({ mode: 'sample' });
});

els.btnModeLive.addEventListener('click', () => {
  if (currentSnapshot?.mode === 'live') return;
  void callRefresh({ mode: 'live' });
});

els.selectBucket.addEventListener('change', () => {
  const bucketId = els.selectBucket.value;
  if (bucketId) {
    void callRefresh({ bucketId }, { isBucketSwitch: true });
  }
});

els.selectScenario.addEventListener('change', () => {
  const scenario = els.selectScenario.value as SampleScenarioId;
  void callRefresh({ mode: 'sample', scenario });
});

els.btnRefresh.addEventListener('click', () => {
  void callRefresh({});
});

els.btnTalk.addEventListener('click', () => startListening());
els.btnDoneListening.addEventListener('click', () => stopListening(false));
els.btnCancelListening.addEventListener('click', () => stopListening(true));
els.btnStopSpeaking.addEventListener('click', () => stopSpeaking());

els.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = els.chatInput.value.trim();
  if (!q) return;
  els.chatInput.value = '';
  void askPanQuestion(q, false);
});

document.querySelectorAll<HTMLButtonElement>('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const prompt = chip.dataset.prompt;
    if (prompt) void askPanQuestion(prompt, false);
  });
});

els.btnSendToChat.addEventListener('click', async () => {
  if (!pendingSuggestPrompt || !canSendMessage) return;
  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: pendingSuggestPrompt }],
    });
    els.panBubbleActions.classList.add('hidden');
    els.panReplyText.textContent = 'Sent that right over to your conversation!';
    triggerTemporaryEmotion('grateful', 2500);
  } catch {
    setNotice('Could not send message to the active conversation.');
  }
});

// Stop mic and speech when leaving panel
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopListening(true);
    stopSpeaking();
  }
});
window.addEventListener('pagehide', () => {
  stopListening(true);
  stopSpeaking();
});

// MCP Apps SDK lifecycle: register handlers BEFORE connect()
buildScenarioSelect();
buildEmotionGrid();

app.ontoolresult = (result) => {
  const data = result.structuredContent as StructuredPayload | undefined;
  if (data?.snapshot) {
    renderSnapshot(data.snapshot, { isInitialLoad: currentSnapshot === null });
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init(): Promise<void> {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    const caps = app.getHostCapabilities();
    canSendMessage = Boolean(caps?.message);

    // If opened directly without an initial tool result yet, fetch snapshot once
    if (!currentSnapshot) {
      await callRefresh({});
    }
  } catch {
    // Standalone browser preview fallback (outside MCP host)
    setNotice('Running in standalone preview mode.');
  }

  setInterval(updateCountdownTick, 1000);
}

void init();
