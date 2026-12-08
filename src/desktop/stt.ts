import fs from 'node:fs';
import path from 'node:path';
import { loadConnectorsConfig } from './connectors.js';

const MODELS_DIR = path.join('C:\\Pan the Assistant', '.pan-data', 'models');
const WHISPER_MODEL_ID = 'onnx-community/whisper-base.en';

export interface SttResult {
  ok: boolean;
  transcript?: string;
  engine?: 'groq-whisper' | 'whisper-local';
  latencyMs?: number;
  reason?: string;
}

export interface SttStatus {
  localModelCached: boolean;
  modelId: string;
  groqConfigured: boolean;
}

export function encodeWav16kMono(samples: Float32Array): Buffer {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.allocUnsafe(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(16000, 24); // Sample rate
  buf.writeUInt32LE(32000, 28); // Byte rate = 16000 * 1 * 2
  buf.writeUInt16LE(2, 32); // Block align
  buf.writeUInt16LE(16, 34); // Bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    const int16 = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, int16)), 44 + i * 2);
  }
  return buf;
}

export function normalizePanTranscript(
  raw: string,
  opts?: { durationSec?: number; rms?: number },
): string {
  let s = (raw || '')
    .replace(/\[(BLANK_AUDIO|NO_SPEECH|INAUDIBLE|MUSIC|SILENCE|APPLAUSE|LAUGHTER)\]/gi, ' ')
    .replace(/\((music|silence|clicking|sighs?|footsteps|applause|laughter|inaudible|no speech)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '';

  // Reject Whisper silence hallucinations on very short/quiet clips
  const dur = opts?.durationSec ?? 2;
  const rms = opts?.rms ?? 0.02;
  if (
    (dur < 0.7 || rms < 0.006) &&
    /^(thank you\.?|thanks for watching\.?|thanks\.?|you\.?|bye\.?|subtitles by.*)$/i.test(s)
  ) {
    return '';
  }

  // Domain vocabulary cleanup
  s = s
    .replace(/\banti[- ]?gravity\b/gi, 'Antigravity')
    .replace(/\bg[- ]?mail\b/gi, 'Gmail')
    .replace(/\bface book\b/gi, 'Facebook')
    .replace(/\blet\s+me\s+market\b/gi, 'letmemarket')
    .replace(/\blet\s+me\s+one\s*shot\b/gi, 'letmeoneshot')
    .replace(/\blet\s+me\s+cook\b/gi, 'letmecook')
    .replace(/^(hey\s+)?(pam|ban|pen|pawn|pun)\b([,!?\s])/i, (_m, hey: string | undefined, _w, punct: string) =>
      `${hey ? 'Hey ' : ''}Pan${punct}`,
    );

  return s.trim();
}

export function getSttStatus(): SttStatus {
  const cfg = loadConnectorsConfig();
  const groqConfigured = Boolean(cfg.ai?.groqApiKey || process.env.GROQ_API_KEY);
  const modelCacheDir = path.join(MODELS_DIR, 'onnx-community', 'whisper-base.en');
  let localModelCached = false;
  try {
    localModelCached = fs.existsSync(modelCacheDir) && fs.readdirSync(modelCacheDir).length > 0;
  } catch {
    localModelCached = false;
  }
  return {
    localModelCached,
    modelId: WHISPER_MODEL_ID,
    groqConfigured,
  };
}

let whisperPipelinePromise: Promise<(audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text?: string }>> | null =
  null;

async function getLocalWhisperPipeline() {
  if (!whisperPipelinePromise) {
    whisperPipelinePromise = (async () => {
      fs.mkdirSync(MODELS_DIR, { recursive: true });
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = MODELS_DIR;
      env.allowLocalModels = true;
      const pipe = await pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
        dtype: 'q8',
        device: 'cpu',
      });
      return pipe as unknown as (
        audio: Float32Array,
        opts?: Record<string, unknown>,
      ) => Promise<{ text?: string }>;
    })().catch((err) => {
      whisperPipelinePromise = null;
      throw err;
    });
  }
  return whisperPipelinePromise;
}

/**
 * Pre-warms the local Whisper ONNX model in RAM after boot (only when already cached on disk
 * and no Groq cloud Whisper key is configured) so the very first voice turn is ~1-2s instead of ~10s.
 */
export async function warmupLocalStt(): Promise<boolean> {
  const st = getSttStatus();
  if (!st.localModelCached || st.groqConfigured) return false;
  try {
    await getLocalWhisperPipeline();
    return true;
  } catch {
    return false;
  }
}

export async function transcribeAudioPcm(
  samples: Float32Array,
  opts?: { durationSec?: number },
): Promise<SttResult> {
  if (!samples || samples.length < 2400) {
    return { ok: false, reason: 'no-speech' };
  }

  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const durationSec = opts?.durationSec ?? samples.length / 16000;

  if (rms < 0.003) {
    return { ok: false, reason: 'no-speech' };
  }

  const t0 = performance.now();

  // Tier 1: Optional Groq Whisper Large v3 Turbo (<300ms when Groq key is configured)
  const groqKey = loadConnectorsConfig().ai?.groqApiKey || process.env.GROQ_API_KEY;
  if (groqKey) {
    try {
      const wav = encodeWav16kMono(samples);
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'pan-mic.wav');
      form.append('model', 'whisper-large-v3-turbo');
      form.append('response_format', 'json');
      form.append('temperature', '0');
      form.append(
        'prompt',
        'Pan, Antigravity, Gmail, Google Calendar, Facebook Pages, Messenger, letmemarket, letmeoneshot, letmecook, Malabanan, quota, morning briefing, tasks.',
      );

      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}` },
        body: form,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as { text?: string };
        const clean = normalizePanTranscript(data.text || '', { durationSec, rms });
        if (!clean) return { ok: false, reason: 'no-speech' };
        return {
          ok: true,
          transcript: clean,
          engine: 'groq-whisper',
          latencyMs: Math.round(performance.now() - t0),
        };
      }
    } catch {
      // Fall through cleanly to local offline Whisper ONNX
    }
  }

  // Tier 2: 100% Free Local Offline Whisper (onnx-community/whisper-base.en q8)
  try {
    const recognizer = await getLocalWhisperPipeline();
    const out = await recognizer(samples, {
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    const clean = normalizePanTranscript(out?.text || '', { durationSec, rms });
    if (!clean) {
      return { ok: false, reason: 'no-speech' };
    }
    return {
      ok: true,
      transcript: clean,
      engine: 'whisper-local',
      latencyMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Local Whisper transcription failed.',
    };
  }
}
