import { EMOTIONS, type EmotionId } from './emotions.js';
import {
  type QuotaSnapshot,
  formatCountdownSpoken,
  formatRemainingSpoken,
  isBucketExhausted,
} from './quota.js';

export interface CompanionReply {
  text: string;
  emotion: EmotionId;
  suggestPrompt?: string;
  needsAI?: boolean;
  action?: {
    type: 'refresh' | 'select_bucket';
    bucketId?: string;
  };
}

export function answerPan(question: string, snapshot: QuotaSnapshot, nowMs: number = Date.now()): CompanionReply {
  const q = question.trim();
  const lower = q.toLowerCase();

  // 1. Explicit quota refresh command
  if (/\b(refresh|reload|sync|update)\b/.test(lower) && /\b(quota|usage|limit|credits)\b/.test(lower)) {
    return {
      text: 'Refreshing your quota right now!',
      emotion: 'focused',
      action: { type: 'refresh' },
    };
  }
  if (/^(refresh|refresh quota|reload quota)$/.test(lower)) {
    return {
      text: 'Refreshing your quota right now!',
      emotion: 'focused',
      action: { type: 'refresh' },
    };
  }

  // 2. Explicit emotion request ("be playful", "look angry", "show joyful")
  if (/^(pan[, ]+)?(be|look|act|show( me)?)\s+[a-z]+[!.]?$/.test(lower)) {
    const matchedEmotion = EMOTIONS.find((e) => lower.includes(e.id) || lower.includes(e.label.toLowerCase()));
    if (matchedEmotion) {
      return {
        text: `${matchedEmotion.label}! ${matchedEmotion.description}`,
        emotion: matchedEmotion.id,
      };
    }
  }

  // 3. STRICT quota & reset intent matching — NEVER hijack normal questions like "when..." or "check my project"!
  const mentionsQuotaWord = /\b(quota|usage|credits|rate limit|token limit|bucket|5[- ]?hour|weekly limit)\b/.test(lower);
  const asksResetExplicit =
    /\b(reset|refill)\b/.test(lower) &&
    (mentionsQuotaWord || /\b(when|does it|will it|time|window|countdown|next)\b/.test(lower));
  const asksModelBucketQuota =
    /\b(claude|gpt|gemini)\b/.test(lower) &&
    /\b(quota|usage|left|remaining|weekly|5h|5[- ]?hour|five hour|limit|reset)\b/.test(lower);

  if (mentionsQuotaWord || asksResetExplicit || asksModelBucketQuota) {
    const wantsClaude = /\b(claude|gpt|3p|third party)\b/.test(lower);
    const wantsGemini = /\b(gemini)\b/.test(lower);
    const wants5h = /\b(5h|5 hour|five hour|5-hour)\b/.test(lower);
    const wantsWeekly = /\b(week|weekly)\b/.test(lower);

    let targetBucket =
      snapshot.buckets.find((b) => b.id === snapshot.selectedBucketId) ??
      snapshot.buckets[0] ??
      null;
    let switchedBucketId: string | undefined;

    if (snapshot.buckets.length > 0 && (wantsClaude || wantsGemini || wants5h || wantsWeekly)) {
      const matched = snapshot.buckets.find((b) => {
        const grp = b.modelGroup.toLowerCase();
        const win = b.window.toLowerCase();
        if (wantsClaude && !grp.includes('claude') && !grp.includes('gpt')) return false;
        if (wantsGemini && !grp.includes('gemini')) return false;
        if (wants5h && !win.includes('5')) return false;
        if (wantsWeekly && !win.includes('week')) return false;
        return true;
      });
      if (matched) {
        targetBucket = matched;
        if (matched.id !== snapshot.selectedBucketId) {
          switchedBucketId = matched.id;
        }
      }
    }

    const modeNote =
      snapshot.mode === 'sample'
        ? ' (sample data)'
        : snapshot.status === 'stale'
          ? ' (stale data)'
          : '';

    if (snapshot.status === 'unavailable' || !targetBucket) {
      const detail = snapshot.statusReason ? ` ${snapshot.statusReason}` : '';
      return {
        text: `Quota is currently unavailable${modeNote}.${detail}`.trim(),
        emotion: 'worried',
      };
    }

    const rem = formatRemainingSpoken(targetBucket);
    const reset = formatCountdownSpoken(targetBucket.resetAt, nowMs);
    const prefix =
      snapshot.mode === 'sample'
        ? 'Using sample data, you'
        : snapshot.status === 'stale'
          ? 'From the last saved reading, you'
          : 'You';

    const action = switchedBucketId
      ? ({ type: 'select_bucket', bucketId: switchedBucketId } as const)
      : undefined;

    if (asksResetExplicit && !mentionsQuotaWord && !asksModelBucketQuota) {
      return {
        text: `${prefix} have ${targetBucket.modelGroup} (${targetBucket.window}), and ${reset}.`,
        emotion: isBucketExhausted(targetBucket) ? 'sad' : 'calm',
        action,
      };
    }

    const emotion: EmotionId = isBucketExhausted(targetBucket)
      ? 'crying'
      : targetBucket.unit === 'percent' &&
          targetBucket.remainingPercent !== null &&
          targetBucket.remainingPercent <= 20
        ? 'sad'
        : 'content';

    return {
      text: `${prefix} have ${rem} in ${targetBucket.modelGroup} (${targetBucket.window}). ${capitalize(reset)}.`,
      emotion,
      action,
    };
  }

  // 4. Short standalone greetings & quick companion micro-prompts (only when short & standalone)
  if (/^(hi|hey|hello|yo|good morning|good afternoon|good evening)(\s+pan)?[!.,?]*$/.test(lower)) {
    return {
      text: "Hi! I'm Pan, right here on your taskbar. Ask me anything about your projects, your quota, or just chat!",
      emotion: 'joyful',
    };
  }

  if (/^(thank you|thanks|ty)(\s+pan)?[!.,?]*$/.test(lower)) {
    return {
      text: "You're very welcome! Always right here if you need me.",
      emotion: 'grateful',
    };
  }

  if (/^(cheer me on|motivate me|hype me up)[!.,?]*$/.test(lower)) {
    return {
      text: "You've got this! One clean step at a time—I'm right here cheering you on.",
      emotion: 'excited',
    };
  }

  if (/^(focus mode|let's lock in|lock in)[!.,?]*$/.test(lower)) {
    return {
      text: "Focus mode on! I'll stay quiet and watch your quota while you build.",
      emotion: 'focused',
    };
  }

  // 5. Everything else — real questions, Antigravity project questions, general chat -> route to Antigravity AI!
  return {
    text: `Let me check on "${truncate(q, 55)}" for you—enable Smart AI Answers in my menu or ask in Antigravity chat!`,
    emotion: 'thoughtful',
    suggestPrompt: q,
    needsAI: true,
  };
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}
