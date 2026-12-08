import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EmotionId } from '../emotions.js';
import type { QuotaSnapshot } from '../quota-shared.js';
import { generateMorningBriefing } from './briefing.js';
import {
  createCalendarEvent,
  fetchCalendarSummary,
  fetchFacebookPagesReport,
  fetchGmailSummary,
} from './connectors.js';
import { listMemoryFacts, listPanTasks } from './memory.js';
import { checkOllamaStatus } from './ollama.js';
import { formatCitedResearchAnswer } from './research.js';
import { getSttStatus } from './stt.js';
import { getTelemetrySummary } from './telemetry.js';

export interface PanSkillSpec {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  prompt?: string;
}

export interface PanSkillResult {
  text: string;
  emotion: EmotionId;
  citations?: string[];
  briefing?: Awaited<ReturnType<typeof generateMorningBriefing>>;
  delegatePrompt?: string;
  needsInputPrefix?: string;
  openUrl?: string;
}

const SKILLS_DIR = 'C:\\Pan the Assistant\\skills';
const USER_AGY_SKILLS_DIR = path.join(os.homedir(), '.gemini', 'config', 'skills');

export type AntigravityWorkflowSkillId = 'letmemarket' | 'letmeoneshot' | 'letmecook';

export function loadAntigravitySkillMarkdown(skillId: AntigravityWorkflowSkillId): string | null {
  const skillPath = path.join(USER_AGY_SKILLS_DIR, skillId, 'SKILL.md');
  try {
    if (!fs.existsSync(skillPath)) return null;
    const raw = fs.readFileSync(skillPath, 'utf8').trim();
    return raw ? raw.slice(0, 4500) : null;
  } catch {
    return null;
  }
}

const BUILTIN_SKILLS: readonly PanSkillSpec[] = [
  {
    id: 'letmemarket',
    name: 'Let Me Market (/letmemarket)',
    description: 'Anti-slop social copy, 3-second hooks, Canva polish & A.M. Aliman 3-page posting rules.',
    builtin: true,
  },
  {
    id: 'letmeoneshot',
    name: 'Let Me One-Shot (/letmeoneshot)',
    description: 'On-demand multi-model orchestration (Neon/Hydrogen/Carbon), Ponytail Ultra & Caveman mode.',
    builtin: true,
  },
  {
    id: 'letmecook',
    name: 'Let Me Cook (/letmecook)',
    description: '3-tier office pipeline: Design/Frontend -> Backend/Security -> Supervisor QA.',
    builtin: true,
  },
  {
    id: 'morning-briefing',
    name: 'Morning Briefing',
    description: 'Full daily report: Gmail, Facebook Pages, Quota, Projects & Tasks.',
    builtin: true,
  },
  {
    id: 'create-calendar-event',
    name: 'Schedule on Google Calendar',
    description: 'Create a calendar event & Pan reminder (e.g. "Schedule client call tomorrow at 3pm").',
    builtin: true,
  },
  {
    id: 'check-calendar',
    name: 'Check Google Calendar',
    description: "Review today's events, upcoming schedule, and any conflicts.",
    builtin: true,
  },
  {
    id: 'check-messages',
    name: 'Check Messages',
    description: 'Check unread Facebook Page messages and Gmail emails together.',
    builtin: true,
  },
  {
    id: 'check-inbox',
    name: 'Check Gmail Inbox',
    description: 'Summarize unread priority emails.',
    builtin: true,
  },
  {
    id: 'fb-page-report',
    name: 'Facebook Pages Report',
    description: 'Scheduled posts, latest engagement & unread messages across connected pages.',
    builtin: true,
  },
  {
    id: 'project-research',
    name: 'Research Projects',
    description: 'Search local docs & code with line-level citations.',
    builtin: true,
  },
  {
    id: 'task-checkin',
    name: 'Tasks & Memory Check',
    description: 'Review open tasks and saved memory notes.',
    builtin: true,
  },
  {
    id: 'perf-report',
    name: 'Performance Report',
    description: 'Check average response latency, local hit rate, and TTS cache stats.',
    builtin: true,
  },
  {
    id: 'system-health',
    name: 'System Health Check',
    description: 'Diagnose Whisper hearing, Gmail IMAP, Calendar, Facebook Pages, Quota & Ollama.',
    builtin: true,
  },
];

interface CustomSkillFile {
  id?: string;
  name?: string;
  description?: string;
  prompt?: string;
}

export function listPanSkills(): PanSkillSpec[] {
  const result: PanSkillSpec[] = [...BUILTIN_SKILLS];
  if (!fs.existsSync(SKILLS_DIR)) return result;

  try {
    for (const file of fs.readdirSync(SKILLS_DIR)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(SKILLS_DIR, file), 'utf8'),
        ) as CustomSkillFile;
        if (parsed.id && parsed.name && parsed.description) {
          result.push({
            id: parsed.id,
            name: parsed.name,
            description: parsed.description,
            prompt: parsed.prompt,
            builtin: false,
          });
        }
      } catch {
        // skip invalid skill json
      }
    }
  } catch {
    // ignore
  }
  return result;
}

export async function runPanSkill(
  skillId: string,
  arg: string,
  snapshot: QuotaSnapshot,
): Promise<PanSkillResult | null> {
  if (skillId === 'letmemarket' || skillId === 'letmeoneshot' || skillId === 'letmecook') {
    const labels: Record<AntigravityWorkflowSkillId, { title: string; askHint: string }> = {
      letmemarket: {
        title: 'Let Me Market',
        askHint: 'Tell me the post topic, promo, or campaign you want me to craft!',
      },
      letmeoneshot: {
        title: 'Let Me One-Shot',
        askHint: 'Give me the task or build goal to run with Neon, Ponytail Ultra & Caveman mode!',
      },
      letmecook: {
        title: 'Let Me Cook',
        askHint: 'Tell me what to design, build, or audit with the 3-tier office pipeline!',
      },
    };
    const meta = labels[skillId];
    const cleanArg = arg.trim();
    if (!cleanArg) {
      return {
        text: `${meta.title} is ready! ${meta.askHint}`,
        emotion: 'excited',
        needsInputPrefix: `/${skillId} `,
      };
    }

    const md = loadAntigravitySkillMarkdown(skillId);
    const delegatePrompt = [
      `Execute the Antigravity skill /${skillId} (${meta.title}) for the user's request.`,
      md ? `Skill rules from SKILL.md:\n${md}` : '',
      `User request: ${cleanArg}`,
      'Respond concisely and directly in natural language following the skill rules.',
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      text: `Running ${meta.title} on "${cleanArg}"…`,
      emotion: 'focused',
      delegatePrompt,
    };
  }

  if (skillId === 'morning-briefing') {
    const briefing = await generateMorningBriefing(snapshot);
    return {
      text: briefing.spokenText,
      emotion: briefing.emotion,
      briefing,
    };
  }

  if (skillId === 'create-calendar-event') {
    const cleanArg = arg.trim();
    if (!cleanArg) {
      return {
        text: 'Tell me what to schedule and when — for example: "Schedule Client Call tomorrow at 3pm".',
        emotion: 'curious',
        needsInputPrefix: 'Schedule ',
      };
    }
    const created = await createCalendarEvent(cleanArg);
    if (created.source === 'gcalendar') {
      return {
        text: `Scheduled "${created.title}" on your Google Calendar for ${created.displayWhen}!`,
        emotion: 'joyful',
      };
    }
    return {
      text: `Saved "${created.title}" for ${created.displayWhen} in my reminders and opened Google Calendar pre-filled — just click Save!`,
      emotion: 'joyful',
      openUrl: created.calendarUrl,
    };
  }

  if (skillId === 'check-messages') {
    const [fb, gmail] = await Promise.all([fetchFacebookPagesReport(), fetchGmailSummary()]);
    const parts: string[] = [];
    if (fb.connected) {
      const totalUnread = fb.pages.reduce((sum, p) => sum + p.unreadMessages, 0);
      if (totalUnread === 0) {
        parts.push(`Facebook Pages (${fb.pages.length}): zero unread messages.`);
      } else {
        const activePages = fb.pages
          .filter((p) => p.unreadMessages > 0)
          .map((p) => `${p.name} (${p.unreadMessages})`)
          .join(', ');
        parts.push(`Facebook Pages: ${totalUnread} unread message${totalUnread === 1 ? '' : 's'} on ${activePages}.`);
      }
    } else {
      parts.push(`Facebook Pages: ${fb.summaryText}`);
    }

    if (gmail.connected) {
      if (gmail.unreadCount === 0) {
        parts.push('Gmail: zero unread emails.');
      } else {
        const top = gmail.items
          .slice(0, 2)
          .map((m) => `${m.from} ("${m.subject}")`)
          .join('; ');
        parts.push(`Gmail: ${gmail.unreadCount} unread email${gmail.unreadCount === 1 ? '' : 's'} — ${top}.`);
      }
    } else {
      parts.push(`Gmail: ${gmail.note || 'Not connected yet.'}`);
    }

    return {
      text: parts.join(' '),
      emotion: fb.connected || gmail.connected ? 'focused' : 'worried',
    };
  }

  if (skillId === 'check-calendar') {
    const cal = await fetchCalendarSummary();
    if (!cal.connected) {
      return {
        text: cal.note || 'Google Calendar is linked in Antigravity—ask inside the Antigravity side panel for live events.',
        emotion: 'thoughtful',
      };
    }
    if (cal.todayCount === 0) {
      return {
        text: cal.events.length > 0
          ? `Your calendar is clear today! Next upcoming event: ${cal.events[0].summary}.`
          : 'Your Google Calendar is completely clear today!',
        emotion: 'relieved',
      };
    }
    const list = cal.events.slice(0, 3).map((e) => `${e.summary}${e.start ? ` (${e.start})` : ''}`).join('; ');
    return {
      text: `You have ${cal.todayCount} event${cal.todayCount === 1 ? '' : 's'} today${cal.conflictsCount > 0 ? ` with ${cal.conflictsCount} conflict` : ''}: ${list}.`,
      emotion: cal.conflictsCount > 0 ? 'worried' : 'focused',
    };
  }

  if (skillId === 'check-inbox') {
    const gmail = await fetchGmailSummary();
    if (!gmail.connected) {
      return {
        text: gmail.note || 'Gmail is not connected yet.',
        emotion: 'worried',
      };
    }
    if (gmail.unreadCount === 0) {
      return { text: 'Your Gmail inbox is clear — zero unread priority emails!', emotion: 'relieved' };
    }
    const top = gmail.items
      .slice(0, 3)
      .map((m) => `${m.from}: "${m.subject}"`)
      .join('; ');
    return {
      text: `You have ${gmail.unreadCount} unread emails. Top messages: ${top}.`,
      emotion: 'focused',
    };
  }

  if (skillId === 'fb-page-report') {
    const fb = await fetchFacebookPagesReport();
    if (!fb.connected) {
      return { text: fb.summaryText, emotion: 'worried' };
    }
    if (fb.pages.length === 0) {
      return { text: 'No Facebook Pages were returned on this account.', emotion: 'confused' };
    }
    const details = fb.pages
      .map((p) => {
        const fans = typeof p.fanCount === 'number' ? `${p.fanCount.toLocaleString()} followers, ` : '';
        const eng =
          p.latestPostSummary !== null
            ? `, latest post ${p.latestPostReactions} reactions / ${p.latestPostComments} comments`
            : '';
        return `${p.name}: ${fans}${p.scheduledCount} scheduled${p.nextScheduledAt ? ` (next ${p.nextScheduledAt})` : ''}, ${p.unreadMessages} unread msgs${eng}`;
      })
      .join(' | ');
    return { text: `${fb.summaryText} ${details}.`, emotion: 'proud' };
  }

  if (skillId === 'project-research') {
    const query = arg.trim() || 'Pan quota';
    const hit = formatCitedResearchAnswer(query);
    if (!hit) {
      return {
        text: `I didn't find local files matching "${query}". Try another keyword!`,
        emotion: 'confused',
      };
    }
    return { text: hit.text, emotion: 'focused', citations: hit.citations };
  }

  if (skillId === 'task-checkin') {
    const tasks = listPanTasks(false);
    const facts = listMemoryFacts();
    if (tasks.length === 0 && facts.length === 0) {
      return {
        text: 'No open tasks or saved notes yet. Say "add task..." or "remember that..." anytime!',
        emotion: 'content',
      };
    }
    const taskPart =
      tasks.length > 0
        ? `Open tasks (${tasks.length}): ${tasks.slice(0, 4).map((t) => t.title).join(', ')}.`
        : 'No open tasks.';
    const factPart = facts.length > 0 ? ` Latest note: ${facts[0].note}.` : '';
    return { text: `${taskPart}${factPart}`.trim(), emotion: 'proud' };
  }

  if (skillId === 'perf-report') {
    const s = getTelemetrySummary();
    if (s.totalQueries === 0) {
      return {
        text: 'No queries recorded yet—ask me a few questions and I will measure latency and local hit rate!',
        emotion: 'curious',
      };
    }
    return {
      text: `Across ${s.totalQueries} queries, average speed is ${s.avgLatencyMs}ms, ${s.localPercent}% ran locally, and TTS cache hit rate is ${s.ttsCacheHitRate}%.${s.slowestTier ? ` Slowest tier: ${s.slowestTier}.` : ''}`,
      emotion: 'proud',
    };
  }

  if (skillId === 'system-health') {
    const [calRes, gmailRes, fbRes, ollamaRes] = await Promise.allSettled([
      fetchCalendarSummary(),
      fetchGmailSummary(),
      fetchFacebookPagesReport(),
      checkOllamaStatus(),
    ]);
    const stt = getSttStatus();
    const cal = calRes.status === 'fulfilled' ? calRes.value : null;
    const gmail = gmailRes.status === 'fulfilled' ? gmailRes.value : null;
    const fb = fbRes.status === 'fulfilled' ? fbRes.value : null;
    const ollama = ollamaRes.status === 'fulfilled' ? ollamaRes.value : null;

    const sttText = stt.groqConfigured
      ? 'Groq Whisper + Local cached'
      : stt.localModelCached
        ? 'Whisper Local cached'
        : 'Whisper Local (downloads ~85MB on 1st mic use)';
    const gmailText = gmail?.connected
      ? `Connected via ${gmail.source.toUpperCase()} (${gmail.unreadCount} unread)`
      : 'Not connected';
    const calText = cal?.connected ? 'Connected' : 'Antigravity-only';
    const fbText = fb?.connected ? `${fb.pages.length} page${fb.pages.length === 1 ? '' : 's'}` : 'Not connected';
    const quotaText =
      snapshot.buckets.length > 0 && snapshot.status !== 'unavailable'
        ? `${snapshot.buckets[0].remainingPercent !== null ? `${Math.round(snapshot.buckets[0].remainingPercent)}%` : 'OK'} (${snapshot.mode})`
        : 'Unavailable';
    const ollamaText = ollama?.running ? ollama.selectedModel || 'Ready' : 'Offline';

    return {
      text: `System Health — Hearing: ${sttText}; Gmail: ${gmailText}; Calendar: ${calText}; Facebook: ${fbText}; Quota: ${quotaText}; Ollama: ${ollamaText}.`,
      emotion: gmail?.connected && stt.localModelCached ? 'proud' : 'focused',
    };
  }

  // Custom JSON skill fallback: run research or morning briefing if matching
  const custom = listPanSkills().find((s) => s.id === skillId && !s.builtin);
  if (custom) {
    if (custom.id === 'daily-page-check') {
      const [fb, gmail] = await Promise.all([fetchFacebookPagesReport(), fetchGmailSummary()]);
      const gmNote = gmail.connected
        ? `Gmail has ${gmail.unreadCount} unread.`
        : 'Gmail not connected.';
      return {
        text: `${fb.summaryText} ${gmNote}`,
        emotion: fb.connected ? 'proud' : 'worried',
      };
    }
    return {
      text: `${custom.name}: ${custom.description}`,
      emotion: 'thoughtful',
    };
  }

  return null;
}
