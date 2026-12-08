import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { EMOTIONS, type EmotionId } from '../emotions.js';
import { loadConnectorsConfig } from './connectors.js';
import { indexLocalProjects, listInstalledPlugins } from './jarvis-local.js';
import { OllamaLocalBrain } from './ollama.js';
import { recordTtsTelemetry, type TelemetryTier } from './telemetry.js';

export interface ListenResult {
  ok: boolean;
  transcript?: string;
  reason?: string;
}

export interface NeuralVoiceOption {
  id: string;
  label: string;
}

export const PAN_VOICES: readonly NeuralVoiceOption[] = [
  { id: 'en-US-BrianMultilingualNeural', label: 'Brian (Friendly Guy)' },
  { id: 'en-US-AndrewMultilingualNeural', label: 'Andrew (Calm Guy)' },
  { id: 'en-US-GuyNeural', label: 'Guy (Warm & Casual)' },
  { id: 'en-US-ChristopherNeural', label: 'Christopher (Smooth)' },
] as const;

function resolveAgyBinary(): string {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const candidate = path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'agy';
}

export function discoverAntigravityProjects(): { roots: string[]; summary: string } {
  const projects = indexLocalProjects();
  const roots = Array.from(
    new Set(
      projects.map((p) =>
        p.path.startsWith('C:\\Antigravity Files\\') ? 'C:\\Antigravity Files' : p.path,
      ),
    ),
  );
  const plugins = listInstalledPlugins();
  const projSummary =
    projects.length > 0
      ? `User's Antigravity projects: ${projects.map((p) => `${p.name} (${p.path})`).join('; ')}.`
      : 'No local Antigravity project folders found.';
  const pluginSummary =
    plugins.length > 0 ? `Installed plugins: ${plugins.join(', ')}.` : '';
  return { roots, summary: `${projSummary} ${pluginSummary}`.trim() };
}

// LRU Audio Cache (instant 0ms replay for repeated phrases + timeout guard!)
const ttsCache = new Map<string, string>();
const MAX_TTS_CACHE = 32;

export async function synthesizeNeuralSpeech(
  text: string,
  voiceId: string = PAN_VOICES[0].id,
): Promise<string | null> {
  const cleaned = text.replace(/[\u{1F300}-\u{1FAFF}]/gu, '').trim();
  if (!cleaned) return null;

  const cacheKey = `${voiceId}::${cleaned}`;
  const t0 = performance.now();
  const hit = ttsCache.get(cacheKey);
  if (hit) {
    ttsCache.delete(cacheKey);
    ttsCache.set(cacheKey, hit);
    recordTtsTelemetry(performance.now() - t0, true);
    return hit;
  }

  const tts = new MsEdgeTTS();
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    const synthesisPromise = (async () => {
      await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(cleaned);
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buf = Buffer.concat(chunks);
      if (buf.length < 256) return null;
      return `data:audio/mpeg;base64,${buf.toString('base64')}`;
    })();

    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 8000);
    });

    const result = await Promise.race([synthesisPromise, timeoutPromise]);
    if (result) {
      if (ttsCache.size >= MAX_TTS_CACHE) {
        const oldest = ttsCache.keys().next().value;
        if (oldest) ttsCache.delete(oldest);
      }
      ttsCache.set(cacheKey, result);
      recordTtsTelemetry(performance.now() - t0, false);
    }
    return result;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    try {
      tts.close();
    } catch {
      // ignore
    }
  }
}

export type TaskComplexity = 'simple' | 'medium' | 'deep';

/**
 * Jarvis-style adaptive task classifier:
 * - 'simple': short Q&A, definitions, quick facts, translations -> fastest model & minimal tokens
 * - 'medium': explanations, drafting, comparisons, summaries -> balanced model
 * - 'deep': skills (/letmemarket, /letmeoneshot, /letmecook), coding, audits, multi-step workspace work -> full power
 */
export function classifyTaskComplexity(question: string): TaskComplexity {
  const q = question.trim();
  const lower = q.toLowerCase();

  if (
    q.length > 160 ||
    /\b(letmemarket|letmeoneshot|letmecook|execute the antigravity skill)\b/.test(lower) ||
    /\b(refactor|debug|architecture|audit|write code|fix bug|build a|create a|implement|campaign|marketing plan|strategy|deep dive|step[- ]by[- ]step|analyze|codebase|pull request|deploy)\b/.test(
      lower,
    )
  ) {
    return 'deep';
  }

  const wordCount = q.split(/\s+/).filter(Boolean).length;
  if (
    q.length <= 95 &&
    wordCount <= 16 &&
    !/\b(explain|compare|versus|vs\.?|summarize|draft|write an email|write a post|difference between|pros and cons)\b/.test(
      lower,
    )
  ) {
    return 'simple';
  }

  return 'medium';
}

/**
 * Cancellable Antigravity AI Companion Brain with Jarvis-style adaptive task routing.
 * - Simple tasks -> fastest model (Groq llama-3.1-8b-instant / Gemini Flash-Lite / lightweight agy).
 * - Medium tasks -> balanced model (Groq llama-3.3-70b / Gemini Flash / agy low).
 * - Deep tasks -> full workspace + skill context (agy medium + workspace dirs).
 */
export class PanAntigravityBrain {
  private conversationId: string | null = null;
  private activeProc: ChildProcess | null = null;
  private answerCache = new Map<string, { text: string; emotion: EmotionId }>();
  private ollamaBrain = new OllamaLocalBrain();

  resetConversation(): void {
    this.cancel();
    this.conversationId = null;
    this.ollamaBrain.reset();
  }

  cancel(): void {
    if (this.activeProc && !this.activeProc.killed) {
      try {
        this.activeProc.kill();
      } catch {
        // ignore
      }
    }
    this.activeProc = null;
  }

  private parseModelReply(raw: string): { text: string; emotion: EmotionId } | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const inner = JSON.parse(jsonMatch[0]) as { text?: string; emotion?: string };
        if (inner.text && typeof inner.text === 'string') {
          const emotion = EMOTIONS.some((e) => e.id === inner.emotion)
            ? (inner.emotion as EmotionId)
            : 'joyful';
          return { text: inner.text.trim(), emotion };
        }
      } catch {
        // fall through
      }
    }

    const plain = trimmed.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();
    return plain ? { text: plain, emotion: 'joyful' } : null;
  }

  private async tryFastDirectApi(
    question: string,
    quotaSummary: string,
    projectsSummary: string,
    complexity: TaskComplexity,
  ): Promise<{ text: string; emotion: EmotionId } | null> {
    const validEmotions = EMOTIONS.map((e) => e.id).join(', ');
    const brevity =
      complexity === 'simple'
        ? 'Answer in 1 short, crisp natural spoken sentence (no markdown).'
        : complexity === 'medium'
          ? 'Answer in 1-2 short natural spoken sentences (no markdown).'
          : 'Answer concisely in 2-3 clear spoken sentences following any skill instructions (no markdown).';
    const sys = `You are Pan, a sharp, friendly male desktop companion (he/him) connected to Antigravity. ${complexity === 'deep' ? projectsSummary : ''} Live quota: ${quotaSummary}. ${brevity} Output ONLY JSON: {"text":"...","emotion":"one of ${validEmotions}"}`;

    const groqKey = loadConnectorsConfig().ai?.groqApiKey || process.env.GROQ_API_KEY;
    if (groqKey) {
      const groqModel = complexity === 'simple' ? 'llama-3.1-8b-instant' : 'llama-3.3-70b-versatile';
      const maxTokens = complexity === 'simple' ? 90 : complexity === 'medium' ? 180 : 320;
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${groqKey}`,
          },
          body: JSON.stringify({
            model: groqModel,
            temperature: complexity === 'simple' ? 0.3 : 0.4,
            max_tokens: maxTokens,
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: question },
            ],
          }),
          signal: AbortSignal.timeout(complexity === 'simple' ? 4500 : 7500),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const txt = data.choices?.[0]?.message?.content;
          if (txt) return this.parseModelReply(txt);
        }
      } catch {
        // fall through
      }
    }

    if (process.env.GEMINI_API_KEY) {
      const geminiModel = complexity === 'simple' ? 'gemini-2.5-flash-lite' : 'gemini-2.5-flash';
      const maxOutputTokens = complexity === 'simple' ? 90 : complexity === 'medium' ? 180 : 320;
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: [{ text: question }] }],
            generationConfig: { maxOutputTokens, temperature: complexity === 'simple' ? 0.3 : 0.4 },
          }),
          signal: AbortSignal.timeout(complexity === 'simple' ? 4500 : 7500),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const txt = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (txt) return this.parseModelReply(txt);
        }
      } catch {
        // fall through
      }
    }

    return null;
  }

  async ask(
    question: string,
    quotaSummary: string,
    preferredOllamaModel?: string | null,
  ): Promise<{
    text: string;
    emotion: EmotionId;
    tier?: TelemetryTier;
    latencyMs?: number;
    complexity?: TaskComplexity;
    cancelled?: boolean;
  } | null> {
    this.cancel();

    const complexity = classifyTaskComplexity(question);
    const normKey = question.trim().toLowerCase();
    const cached = this.answerCache.get(normKey);
    if (cached) return { ...cached, tier: 'local-jarvis', latencyMs: 1, complexity };

    const { roots, summary: projectsSummary } = discoverAntigravityProjects();

    // 1. OpenJarvis Local-First LLM (Ollama on localhost:11434 — 0ms skip if cached offline!)
    const ollamaMax = complexity === 'simple' ? 90 : complexity === 'medium' ? 160 : 280;
    const ollamaReply = await this.ollamaBrain.ask(
      question,
      `${complexity === 'deep' ? projectsSummary : ''} Live quota: ${quotaSummary}.`.trim(),
      preferredOllamaModel,
      undefined,
      ollamaMax,
    );
    if (ollamaReply) {
      this.answerCache.set(normKey, { text: ollamaReply.text, emotion: ollamaReply.emotion });
      return {
        text: ollamaReply.text,
        emotion: ollamaReply.emotion,
        tier: 'ollama',
        latencyMs: ollamaReply.latencyMs,
        complexity,
      };
    }

    // 2. Sub-second direct API path (Groq llama-3.1-8b-instant for simple, 70b for medium/deep; or Gemini Flash-Lite/Flash)
    const tApi = performance.now();
    const fast = await this.tryFastDirectApi(question, quotaSummary, projectsSummary, complexity);
    if (fast) {
      this.answerCache.set(normKey, fast);
      return {
        ...fast,
        tier: 'direct-api',
        latencyMs: Math.round(performance.now() - tApi),
        complexity,
      };
    }

    // 3. Cancellable Antigravity CLI (`agy -p`) scaled by task complexity
    const tCli = performance.now();
    const agyBin = resolveAgyBinary();
    const validEmotions = EMOTIONS.map((e) => e.id).join(', ');
    const isFirstTurn = !this.conversationId;
    const agyModel = complexity === 'deep' ? 'gemini-4-hydrogen-medium' : 'gemini-4-hydrogen-low';
    const agyEffort = complexity === 'deep' ? 'medium' : 'low';

    const prompt = isFirstTurn
      ? [
          "You are Pan, a concise male AI desktop companion (he/him) connected to the user's Antigravity workspace.",
          `Current live quota: ${quotaSummary}.`,
          complexity === 'simple' ? '' : projectsSummary,
          complexity === 'simple'
            ? 'Answer in 1 short natural spoken sentence (no markdown). Only mention quota if asked.'
            : 'Answer in 1 to 2 short natural spoken sentences (no markdown, no lists). Only mention quota if asked.',
          `Pick one emotion from: ${validEmotions}.`,
          'Output ONLY raw JSON: {"text":"...","emotion":"joyful"}',
          `User asks: ${question}`,
        ]
          .filter(Boolean)
          .join('\n')
      : [
          `User asks: ${question}`,
          `Output ONLY raw JSON: {"text":"1-2 short natural spoken sentences (no markdown)","emotion":"one of ${validEmotions}"}`,
        ].join('\n');

    const args = [
      '-p',
      prompt,
      '--model',
      agyModel,
      '--effort',
      agyEffort,
      '--output-format',
      'json',
      '--disable-slash-commands',
    ];

    if (this.conversationId) {
      args.push('--conversation', this.conversationId);
    } else if (complexity !== 'simple') {
      for (const root of roots) {
        args.push('--add-dir', root);
      }
    }

    return new Promise((resolve) => {
      const child = spawn(agyBin, args, {
        windowsHide: true,
        cwd: roots[0] || process.cwd(),
      });
      this.activeProc = child;

      let stdout = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill();
          } catch {}
          if (this.activeProc === child) this.activeProc = null;
          resolve(null);
        }
      }, 60000);

      child.stdout.on('data', (d) => {
        stdout += String(d);
      });

      child.on('error', () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          if (this.activeProc === child) this.activeProc = null;
          resolve(null);
        }
      });

      child.on('close', (_code, signal) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (this.activeProc === child) this.activeProc = null;

        if (signal) {
          resolve({ text: 'Cancelled!', emotion: 'calm', cancelled: true });
          return;
        }

        try {
          const outer = JSON.parse(stdout) as { conversation_id?: string; response?: string };
          if (outer.conversation_id) this.conversationId = outer.conversation_id;
          const parsed = this.parseModelReply(outer.response || '');
          if (parsed) {
            if (this.answerCache.size >= 24) {
              const first = this.answerCache.keys().next().value;
              if (first) this.answerCache.delete(first);
            }
            this.answerCache.set(normKey, parsed);
          }
          resolve(
            parsed
              ? { ...parsed, tier: 'agy-cli', latencyMs: Math.round(performance.now() - tCli), complexity }
              : null,
          );
        } catch {
          this.conversationId = null;
          resolve(null);
        }
      });
    });
  }
}

/**
 * Local, offline Windows speech recognition via System.Speech.Recognition.
 * Pure DictationGrammar so Pan hears what you actually say.
 */
export class WindowsVoiceEngine {
  private activeListenProc: ChildProcess | null = null;
  private activeSpeakProc: ChildProcess | null = null;

  stopListening(): void {
    if (this.activeListenProc && !this.activeListenProc.killed) {
      try {
        this.activeListenProc.kill();
      } catch {}
    }
    this.activeListenProc = null;
  }

  stopSpeaking(): void {
    if (this.activeSpeakProc && !this.activeSpeakProc.killed) {
      try {
        this.activeSpeakProc.kill();
      } catch {}
    }
    this.activeSpeakProc = null;
  }

  listenOnce(timeoutSec = 10): Promise<ListenResult> {
    this.stopSpeaking();
    this.stopListening();

    if (process.platform !== 'win32') {
      return Promise.resolve({ ok: false, reason: 'Local Windows speech engine requires Windows.' });
    }

    const psScript = `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Speech
      $eng = New-Object System.Speech.Recognition.SpeechRecognitionEngine([System.Globalization.CultureInfo]::GetCultureInfo('en-US'))
      $dict = New-Object System.Speech.Recognition.DictationGrammar
      $eng.LoadGrammar($dict)
      try {
        $eng.SetInputToDefaultAudioDevice()
      } catch {
        Write-Output 'ERR:NO_MIC'
        $eng.Dispose()
        exit 0
      }
      $eng.InitialSilenceTimeout = [TimeSpan]::FromSeconds(${Math.max(5, Math.min(15, Math.floor(timeoutSec)))})
      $eng.BabbleTimeout = [TimeSpan]::FromSeconds(5)
      $eng.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(1100)
      $res = $eng.Recognize([TimeSpan]::FromSeconds(${Math.max(6, Math.min(18, Math.floor(timeoutSec) + 4))}))
      $eng.Dispose()
      if ($null -ne $res -and $res.Text.Trim().Length -gt 0) {
        Write-Output ('OK:' + $res.Text.Trim())
      } else {
        Write-Output 'ERR:NO_SPEECH'
      }
    `;

    return new Promise<ListenResult>((resolve) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { windowsHide: true },
      );
      this.activeListenProc = child;

      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (result: ListenResult) => {
        if (settled) return;
        settled = true;
        if (this.activeListenProc === child) this.activeListenProc = null;
        resolve(result);
      };

      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });

      child.on('error', (err) => finish({ ok: false, reason: err.message }));

      child.on('close', (_code, signal) => {
        if (signal) {
          finish({ ok: false, reason: 'cancelled' });
          return;
        }
        const lines = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const okLine = lines.find((l) => l.startsWith('OK:'));
        if (okLine) {
          finish({ ok: true, transcript: okLine.slice(3).trim() });
          return;
        }
        if (lines.includes('ERR:NO_MIC')) {
          finish({ ok: false, reason: 'No default microphone detected on Windows.' });
          return;
        }
        if (lines.includes('ERR:NO_SPEECH')) {
          finish({ ok: false, reason: 'no-speech' });
          return;
        }
        finish({ ok: false, reason: stderr.trim() || 'Could not hear speech.' });
      });
    });
  }

  speakFallback(text: string): Promise<boolean> {
    this.stopListening();
    this.stopSpeaking();

    const cleaned = text.replace(/[^\x20-\x7E]/g, ' ').trim();
    if (!cleaned || process.platform !== 'win32') return Promise.resolve(false);

    const b64 = Buffer.from(cleaned, 'utf8').toString('base64');
    const psScript = `
      Add-Type -AssemblyName System.Speech
      $text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
      $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
      $david = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -like '*David*' } | Select-Object -First 1
      if ($david) { $s.SelectVoice($david.VoiceInfo.Name) }
      $s.Rate = 1
      $s.Speak($text)
      $s.Dispose()
    `;

    return new Promise<boolean>((resolve) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { windowsHide: true },
      );
      this.activeSpeakProc = child;
      child.on('close', () => {
        if (this.activeSpeakProc === child) this.activeSpeakProc = null;
        resolve(true);
      });
      child.on('error', () => {
        if (this.activeSpeakProc === child) this.activeSpeakProc = null;
        resolve(false);
      });
    });
  }
}
