import { EMOTIONS, type EmotionId } from '../emotions.js';

export interface OllamaStatus {
  running: boolean;
  baseUrl: string;
  models: string[];
  selectedModel: string | null;
}

const DEFAULT_OLLAMA_URL = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const PREFERRED_MODELS = [
  'qwen2.5:3b',
  'llama3.2:3b',
  'gemma3:4b',
  'phi3:mini',
  'qwen2.5:7b',
  'llama3.1:8b',
  'mistral',
];

let cachedOllama: { at: number; url: string; status: OllamaStatus } | null = null;
const OLLAMA_CACHE_TTL_MS = 60_000;

export async function checkOllamaStatus(
  preferredModel?: string | null,
  baseUrl: string = DEFAULT_OLLAMA_URL,
  force = false,
): Promise<OllamaStatus> {
  const normUrl = baseUrl.replace(/\/$/, '');
  if (
    !force &&
    cachedOllama &&
    cachedOllama.url === normUrl &&
    Date.now() - cachedOllama.at < OLLAMA_CACHE_TTL_MS
  ) {
    return cachedOllama.status;
  }

  try {
    const res = await fetch(`${normUrl}/api/tags`, {
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) {
      const down: OllamaStatus = { running: false, baseUrl, models: [], selectedModel: null };
      cachedOllama = { at: Date.now(), url: normUrl, status: down };
      return down;
    }
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = (data.models ?? [])
      .map((m) => m.name)
      .filter((n): n is string => Boolean(n));

    let selectedModel: string | null = null;
    if (preferredModel && models.includes(preferredModel)) {
      selectedModel = preferredModel;
    } else {
      const prefMatch = PREFERRED_MODELS.find((pref) => models.some((m) => m.startsWith(pref)));
      selectedModel = prefMatch
        ? (models.find((m) => m.startsWith(prefMatch)) ?? models[0] ?? null)
        : (models[0] ?? null);
    }

    const up: OllamaStatus = { running: true, baseUrl, models, selectedModel };
    cachedOllama = { at: Date.now(), url: normUrl, status: up };
    return up;
  } catch {
    const down: OllamaStatus = { running: false, baseUrl, models: [], selectedModel: null };
    cachedOllama = { at: Date.now(), url: normUrl, status: down };
    return down;
  }
}

export class OllamaLocalBrain {
  private history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  reset(): void {
    this.history = [];
  }

  async ask(
    question: string,
    context: string,
    preferredModel?: string | null,
    baseUrl: string = DEFAULT_OLLAMA_URL,
    maxTokens = 160,
  ): Promise<{ text: string; emotion: EmotionId; model: string; latencyMs: number } | null> {
    const status = await checkOllamaStatus(preferredModel, baseUrl);
    if (!status.running || !status.selectedModel) return null;

    const validEmotions = EMOTIONS.map((e) => e.id).join(', ');
    const sys = [
      'You are Pan, a friendly, reliable male AI desktop companion (he/him) running locally via Ollama.',
      context,
      'Answer concisely in 1 to 3 natural spoken sentences (no markdown or bullet lists).',
      `Output ONLY JSON: {"text":"...","emotion":"one of ${validEmotions}"}`,
    ].join('\n');

    const messages = [
      { role: 'system', content: sys },
      ...this.history.slice(-6),
      { role: 'user', content: question },
    ];

    const t0 = performance.now();
    try {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: status.selectedModel,
          stream: false,
          format: 'json',
          options: { temperature: 0.4, num_predict: maxTokens },
          messages,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;

      const data = (await res.json()) as { message?: { content?: string } };
      const raw = (data.message?.content ?? '').trim();
      if (!raw) return null;

      let text = raw;
      let emotion: EmotionId = 'joyful';
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]) as { text?: string; emotion?: string };
          if (parsed.text) text = parsed.text.trim();
          if (parsed.emotion && EMOTIONS.some((e) => e.id === parsed.emotion)) {
            emotion = parsed.emotion as EmotionId;
          }
        } catch {
          text = raw.replace(/[*_`#]/g, '').trim();
        }
      }

      this.history.push({ role: 'user', content: question });
      this.history.push({ role: 'assistant', content: text });
      if (this.history.length > 10) this.history = this.history.slice(-10);

      return {
        text,
        emotion,
        model: status.selectedModel,
        latencyMs: Math.round(performance.now() - t0),
      };
    } catch {
      return null;
    }
  }
}
