import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EmotionId } from '../emotions.js';
import {
  type QuotaSnapshot,
  formatCountdownSpoken,
  formatRemaining,
  formatRemainingSpoken,
} from '../quota-shared.js';
import {
  addMemoryFact,
  addPanTask,
  completePanTask,
  listMemoryFacts,
  listPanTasks,
} from './memory.js';
import { formatCitedResearchAnswer, readProjectFileByName } from './research.js';
import { listPanSkills } from './skills.js';
import type { TelemetryTier } from './telemetry.js';

export interface ProjectInfo {
  name: string;
  path: string;
  lastModifiedMs: number;
  lastModifiedFile: string | null;
  summary: string | null;
  topEntries: string[];
  gitBranch: string | null;
}

export interface LocalJarvisResult {
  text: string;
  emotion: EmotionId;
  tier: TelemetryTier;
  citations?: string[];
  skillId?: string;
  skillArg?: string;
  messengerDraft?: {
    recipient: string;
    message: string;
  };
}

let cachedProjects: { at: number; items: ProjectInfo[] } | null = null;

function readFirstSummaryLine(dir: string): string | null {
  const pkgPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { description?: string };
      if (pkg.description && pkg.description.trim()) return pkg.description.trim();
    } catch {
      // ignore
    }
  }
  for (const doc of ['README.md', 'VIDEO_BRIEF.md', 'Pan-Antigravity-plan.md']) {
    const p = path.join(dir, doc);
    if (fs.existsSync(p)) {
      try {
        const lines = fs
          .readFileSync(p, 'utf8')
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, '').trim())
          .filter((l) => l.length > 4 && !l.startsWith('!'));
        if (lines[0]) return lines[0].slice(0, 110);
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function inspectProjectDir(name: string, dir: string): ProjectInfo {
  let lastModifiedMs = 0;
  let lastModifiedFile: string | null = null;
  const topEntries: string[] = [];

  try {
    const stat = fs.statSync(dir);
    lastModifiedMs = stat.mtimeMs;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'dist') continue;
      if (topEntries.length < 8) topEntries.push(e.isDirectory() ? `${e.name}/` : e.name);
      const full = path.join(dir, e.name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs > lastModifiedMs) {
          lastModifiedMs = st.mtimeMs;
          lastModifiedFile = e.name;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  let gitBranch: string | null = null;
  const gitHeadPath = path.join(dir, '.git', 'HEAD');
  if (fs.existsSync(gitHeadPath)) {
    try {
      const head = fs.readFileSync(gitHeadPath, 'utf8').trim();
      const refMatch = head.match(/^ref:\s*refs\/heads\/(.+)$/);
      gitBranch = refMatch ? refMatch[1] : head.slice(0, 7);
    } catch {
      // ignore
    }
  }

  return {
    name,
    path: dir,
    lastModifiedMs,
    lastModifiedFile,
    summary: readFirstSummaryLine(dir),
    topEntries,
    gitBranch,
  };
}

/**
 * OpenJarvis-inspired fast local workspace indexer (<25ms, cached for 20s).
 */
export function indexLocalProjects(force = false): ProjectInfo[] {
  const now = Date.now();
  if (!force && cachedProjects && now - cachedProjects.at < 20_000) {
    return cachedProjects.items;
  }

  const items: ProjectInfo[] = [];
  if (fs.existsSync('C:\\Pan the Assistant')) {
    items.push(inspectProjectDir('Pan the Assistant', 'C:\\Pan the Assistant'));
  }

  const agyFiles = 'C:\\Antigravity Files';
  if (fs.existsSync(agyFiles)) {
    try {
      for (const e of fs.readdirSync(agyFiles, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.')) {
          items.push(inspectProjectDir(e.name, path.join(agyFiles, e.name)));
        }
      }
    } catch {
      // ignore
    }
  }

  items.sort((a, b) => b.lastModifiedMs - a.lastModifiedMs);
  cachedProjects = { at: now, items };
  return items;
}

export function listInstalledPlugins(): string[] {
  const pluginsDir = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  try {
    if (!fs.existsSync(pluginsDir)) return [];
    return fs
      .readdirSync(pluginsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/**
 * OpenJarvis Tier-0 Local-First Router:
 * Handles ~85%+ of personal assistant, Antigravity project, research, briefing, memory,
 * tasks, connectors, skills, time, math, and companion questions locally!
 */
export function tryLocalJarvisAnswer(
  question: string,
  snapshot: QuotaSnapshot,
  onScheduleTimer?: (minutes: number, label: string) => void,
): LocalJarvisResult | null {
  const q = question.trim();
  const lower = q.toLowerCase();

  // 0. User's Antigravity Workflow Skills (/letmemarket, /letmeoneshot, /letmecook)
  const marketMatch = q.match(/^(?:pan[, ]+)?(?:\/?let\s*me\s*market|\/?letmemarket)\b[:,\s-]*(.*)$/i);
  if (marketMatch) {
    return {
      text: 'Launching Let Me Market…',
      emotion: 'excited',
      tier: 'skill',
      skillId: 'letmemarket',
      skillArg: (marketMatch[1] || '').trim(),
    };
  }

  const oneshotMatch = q.match(/^(?:pan[, ]+)?(?:\/?let\s*me\s*one\s*shot|\/?letmeoneshot)\b[:,\s-]*(.*)$/i);
  if (oneshotMatch) {
    return {
      text: 'Launching Let Me One-Shot…',
      emotion: 'excited',
      tier: 'skill',
      skillId: 'letmeoneshot',
      skillArg: (oneshotMatch[1] || '').trim(),
    };
  }

  const cookMatch = q.match(/^(?:pan[, ]+)?(?:\/?let\s*me\s*cook|\/?letmecook)\b[:,\s-]*(.*)$/i);
  if (cookMatch) {
    return {
      text: 'Launching Let Me Cook…',
      emotion: 'excited',
      tier: 'skill',
      skillId: 'letmecook',
      skillArg: (cookMatch[1] || '').trim(),
    };
  }

  // 0b. Safe Personal Messenger Quick-Draft (copies message to clipboard + opens messenger.com)
  const msgMatch =
    q.match(
      /^(?:pan[, ]+)?(?:send\s+(?:a\s+)?(?:messenger|fb\s+message|message)\s+to|message)\s+([a-zA-Z0-9 .'-]{2,40}?)\s*(?:saying|that|:|-)\s+(.+)$/i,
    ) ||
    q.match(/^(?:pan[, ]+)?open\s+messenger\s+for\s+([a-zA-Z0-9 .'-]{2,40})$/i);
  if (msgMatch) {
    const recipient = (msgMatch[1] || '').trim();
    const message = (msgMatch[2] || '').trim();
    return {
      text: message
        ? `Copied "${message}" for ${recipient} and opened Messenger—just pick ${recipient} and press Ctrl+V + Enter!`
        : `Opened Messenger for ${recipient}!`,
      emotion: 'joyful',
      tier: 'connector',
      messengerDraft: { recipient, message },
    };
  }

  // 1. Morning Briefing / Daily Report skill trigger
  if (
    /\b(morning briefing|morning report|daily briefing|daily report|daily digest|morning digest|run briefing|full report)\b/.test(
      lower,
    )
  ) {
    return {
      text: 'Preparing your Morning Briefing…',
      emotion: 'proud',
      tier: 'skill',
      skillId: 'morning-briefing',
    };
  }

  // Quick workspace brief ("brief me" / "catch me up")
  if (/\b(brief me|workspace summary|catch me up|sitrep)\b/.test(lower)) {
    const projects = indexLocalProjects();
    const latest = projects[0];
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const bucket = snapshot.buckets.find((b) => b.id === snapshot.selectedBucketId) ?? snapshot.buckets[0];
    const quotaPart = bucket
      ? `Your ${bucket.modelGroup} ${bucket.window} has ${formatRemainingSpoken(bucket)}, and ${formatCountdownSpoken(bucket.resetAt)}.`
      : 'Live quota is currently offline.';
    const projPart = latest
      ? `Your most active project is ${latest.name}${latest.lastModifiedFile ? `, most recently touching ${latest.lastModifiedFile}` : ''}.`
      : '';
    return {
      text: `${greeting}! ${projPart} ${quotaPart}`.trim(),
      emotion: 'proud',
      tier: 'local-jarvis',
    };
  }

  // 2. Google Calendar (Create & Read), Gmail, Messages & Facebook Pages Connectors
  const isCreateScheduleIntent =
    /\b(set(?:\s+up)?\s+(?:a\s+|an\s+|my\s+)?schedule|schedule\s+(?:a\s+|an\s+|my\s+)?|add\s+.+\s+to\s+(?:my\s+)?(?:google\s+)?calendar|put\s+.+\s+on\s+(?:my\s+)?(?:google\s+)?calendar|create\s+(?:a\s+|an\s+)?(?:calendar\s+)?(?:event|meeting|schedule)|book\s+(?:a\s+|an\s+)?(?:meeting|appointment|call|schedule))\b/i.test(
      lower,
    ) && !/\b(check|show|what(?:'s| is)|any|list)\b.*\b(schedule|calendar|meetings|events)\b/i.test(lower);

  if (isCreateScheduleIntent) {
    return {
      text: 'Setting your schedule on Google Calendar…',
      emotion: 'focused',
      tier: 'connector',
      skillId: 'create-calendar-event',
      skillArg: q,
    };
  }

  if (
    /\b(calendar|my schedule|today's schedule|any meetings|upcoming events|schedule conflicts|what's on today|check( my)? schedule)\b/.test(
      lower,
    )
  ) {
    return {
      text: 'Checking your Google Calendar…',
      emotion: 'focused',
      tier: 'connector',
      skillId: 'check-calendar',
    };
  }

  if (
    /\b(check(\s+my)?\s+(?:unread\s+)?messages?|any(\s+new)?\s+messages?|unread\s+messages?|do i have(\s+any)?\s+messages?|read(\s+my)?\s+messages?)\b/.test(
      lower,
    )
  ) {
    return {
      text: 'Checking your messages across Facebook Pages and Gmail…',
      emotion: 'focused',
      tier: 'connector',
      skillId: 'check-messages',
    };
  }

  if (
    /\b(check(\s+my)?\s+(?:g?mail|e-?mails?)|read(\s+my)?\s+(?:g?mail|e-?mails?)|unread\s+(?:g?mail|e-?mails?)|my\s+inbox|check\s+inbox|gmail\s+report|any(\s+new)?\s+(?:g?mail|e-?mails?))\b/.test(
      lower,
    )
  ) {
    return {
      text: 'Checking your Gmail inbox…',
      emotion: 'focused',
      tier: 'connector',
      skillId: 'check-inbox',
    };
  }

  if (
    /\b(check(\s+my|\s+our)?\s+(?:five\s+|5\s+)?(?:facebook|fb)|facebook\s+(?:report|progress|pages?|stats|update)|fb\s+(?:report|progress|pages?|stats)|progress\s+of\s+(?:my|our)\s+(?:five\s+|5\s+)?(?:facebook\s+|fb\s+)?pages?|how\s+are\s+(?:my|our)\s+(?:five\s+|5\s+)?(?:facebook\s+|fb\s+)?pages?|my\s+(?:five\s+|5\s+)?pages|our\s+(?:five\s+|5\s+)?(?:facebook\s+|fb\s+)?pages|scheduled\s+posts)\b/.test(
      lower,
    )
  ) {
    return {
      text: 'Checking the progress of your connected Facebook Pages…',
      emotion: 'focused',
      tier: 'connector',
      skillId: 'fb-page-report',
    };
  }

  // 3. Performance Telemetry, Health Check & Skills List
  if (/\b(system check|health check|run diagnostics|diagnose pan|pan health|test connectors)\b/.test(lower)) {
    return {
      text: 'Running Pan system health check…',
      emotion: 'focused',
      tier: 'skill',
      skillId: 'system-health',
    };
  }

  if (/\b(performance report|how fast are you|telemetry|latency stats|benchmark)\b/.test(lower)) {
    return {
      text: 'Checking performance telemetry…',
      emotion: 'proud',
      tier: 'skill',
      skillId: 'perf-report',
    };
  }

  if (/^(list skills|what skills|show skills|my skills)\??$/.test(lower)) {
    const skills = listPanSkills();
    return {
      text: `I have ${skills.length} reusable skills ready: ${skills.map((s) => s.name).join(', ')}.`,
      emotion: 'proud',
      tier: 'skill',
    };
  }

  // 4. Structured Persistent Memory & Tasks
  const remMatch = q.match(
    /^(?:pan[, ]+)?(?:remember(?: that)?|save (?:a )?note(?: that)?|note to self)[: ]+(.+)$/i,
  );
  if (remMatch && remMatch[1]) {
    const saved = addMemoryFact(remMatch[1]);
    return {
      text: `Got it—I saved "${saved.note}" in my persistent memory for you!`,
      emotion: 'grateful',
      tier: 'local-jarvis',
    };
  }

  if (/\b(what did i (tell|ask) you to remember|my notes|show my memory|what do you remember)\b/.test(lower)) {
    const mems = listMemoryFacts();
    if (mems.length === 0) {
      return {
        text: "You haven't asked me to remember any notes yet. Just say 'remember that...' anytime!",
        emotion: 'curious',
        tier: 'local-jarvis',
      };
    }
    const top = mems.slice(0, 3).map((m) => m.note).join('; ');
    return {
      text: `Here is what I have in your memory: ${top}.`,
      emotion: 'proud',
      tier: 'local-jarvis',
    };
  }

  const addTaskMatch = q.match(/^(?:pan[, ]+)?(?:add task|new task|todo|remind me to)[: ]+(.+)$/i);
  if (addTaskMatch && addTaskMatch[1] && !/\bin\s+\d+\s*(min|sec)/i.test(addTaskMatch[1])) {
    const t = addPanTask(addTaskMatch[1]);
    return {
      text: `Added task: "${t.title}". I'll keep track of it for your daily briefings!`,
      emotion: 'focused',
      tier: 'local-jarvis',
    };
  }

  const doneTaskMatch = q.match(/^(?:pan[, ]+)?(?:complete task|finish task|done with|mark done)[: ]+(.+)$/i);
  if (doneTaskMatch && doneTaskMatch[1]) {
    const completed = completePanTask(doneTaskMatch[1]);
    return completed
      ? {
          text: `Nice work! Marked "${completed.title}" as done.`,
          emotion: 'joyful',
          tier: 'local-jarvis',
        }
      : {
          text: `I couldn't find an open task matching "${doneTaskMatch[1].trim()}".`,
          emotion: 'confused',
          tier: 'local-jarvis',
        };
  }

  if (/\b(my tasks|show tasks|todo list|open tasks|what do i need to do)\b/.test(lower)) {
    const open = listPanTasks(false);
    return open.length > 0
      ? {
          text: `You have ${open.length} open task${open.length === 1 ? '' : 's'}: ${open
            .slice(0, 4)
            .map((t) => t.title)
            .join('; ')}.`,
          emotion: 'focused',
          tier: 'local-jarvis',
        }
      : {
          text: 'Your task list is clear! Say "add task..." anytime to track something.',
          emotion: 'relieved',
          tier: 'local-jarvis',
        };
  }

  // 5. Timers & Pomodoro
  const timerMatch = lower.match(
    /\b(?:timer|remind me|pomodoro)(?:.*?\b(\d+)\s*(min|minute|minutes|sec|second|seconds))?/,
  );
  if (timerMatch && /\b(set|start|remind|pomodoro|timer)\b/.test(lower)) {
    const isPomodoro = lower.includes('pomodoro') && !timerMatch[1];
    const rawNum = isPomodoro ? 25 : timerMatch[1] ? parseInt(timerMatch[1], 10) : 0;
    if (rawNum > 0) {
      const unit = timerMatch[2] || 'minutes';
      const mins = unit.startsWith('sec') ? rawNum / 60 : rawNum;
      const label = isPomodoro ? '25-minute Pomodoro' : `${rawNum} ${unit}`;
      onScheduleTimer?.(mins, label);
      return {
        text: `Timer set for ${label}! I'll pop up and let you know when time is up.`,
        emotion: 'focused',
        tier: 'local-jarvis',
      };
    }
  }

  // 6. Cited Project Research & Coding File Reader
  const researchMatch = q.match(
    /^(?:pan[, ]+)?(?:search docs for|research|find in projects|look up in docs)[: ]+(.+)$/i,
  );
  if (researchMatch && researchMatch[1]) {
    const cited = formatCitedResearchAnswer(researchMatch[1]);
    return cited
      ? {
          text: cited.text,
          emotion: 'focused',
          tier: 'research',
          citations: cited.citations,
        }
      : {
          text: `I scanned your project docs for "${researchMatch[1].trim()}" and didn't find a direct match.`,
          emotion: 'confused',
          tier: 'research',
        };
  }

  const readFileMatch = q.match(/^(?:pan[, ]+)?(?:read file|inspect file|open file)[: ]+(.+)$/i);
  if (readFileMatch && readFileMatch[1]) {
    const hit = readProjectFileByName(readFileMatch[1]);
    return hit
      ? {
          text: `Here is ${hit.citation}: ${hit.preview.replace(/\s+/g, ' ').slice(0, 180)}`,
          emotion: 'focused',
          tier: 'research',
          citations: [`[${hit.citation}]`],
        }
      : {
          text: `I couldn't find a project file named "${readFileMatch[1].trim()}".`,
          emotion: 'confused',
          tier: 'research',
        };
  }

  // 7. Specific Antigravity Project Inspection
  const projects = indexLocalProjects();
  const matchedProject = projects.find((p) => {
    const clean = p.name.toLowerCase();
    if (lower.includes(clean)) return true;
    const words = clean
      .split(/[\s-]+/)
      .filter(
        (w) => w.length >= 5 && w !== 'website' && w !== 'project' && w !== 'projects' && w !== 'assistant',
      );
    return words.some((w) => lower.includes(w));
  });

  if (matchedProject && !/\b(how to|write code|refactor|fix bug in)\b/.test(lower)) {
    const filesNote =
      matchedProject.topEntries.length > 0
        ? `Key items inside include ${matchedProject.topEntries.slice(0, 5).join(', ')}.`
        : '';
    const gitNote = matchedProject.gitBranch ? `It's on git branch ${matchedProject.gitBranch}.` : '';
    const recNote = matchedProject.lastModifiedFile
      ? `Most recently updated item is ${matchedProject.lastModifiedFile}.`
      : '';
    const descNote = matchedProject.summary ? `${matchedProject.summary}.` : '';
    return {
      text: `${matchedProject.name} is located in ${matchedProject.path}. ${descNote} ${recNote} ${gitNote || filesNote}`
        .replace(/\s+/g, ' ')
        .trim(),
      emotion: 'focused',
      tier: 'local-jarvis',
    };
  }

  // 8. General Antigravity Projects / Recent Work / Plugins List
  if (
    /\b(what projects|my projects|list projects|antigravity projects|folders|workspaces|what was i working on|recent project|last project)\b/.test(
      lower,
    )
  ) {
    if (projects.length === 0) {
      return {
        text: "I couldn't find any local Antigravity project folders yet.",
        emotion: 'confused',
        tier: 'local-jarvis',
      };
    }
    if (/\b(working on|recent|last|latest)\b/.test(lower)) {
      const p = projects[0];
      return {
        text: `Your most recently active project is ${p.name}${p.lastModifiedFile ? ` (last touched ${p.lastModifiedFile})` : ''}, followed by ${projects
          .slice(1, 3)
          .map((x) => x.name)
          .join(' and ')}.`,
        emotion: 'thoughtful',
        tier: 'local-jarvis',
      };
    }
    const names = projects.map((p) => p.name).join(', ');
    return {
      text: `You have ${projects.length} Antigravity projects: ${names}. Ask me about any of them for details!`,
      emotion: 'joyful',
      tier: 'local-jarvis',
    };
  }

  if (/\b(what plugins|my plugins|installed plugins|mcp servers)\b/.test(lower)) {
    const plugins = listInstalledPlugins();
    return {
      text:
        plugins.length > 0
          ? `You have ${plugins.length} Antigravity plugins installed, including ${plugins.slice(0, 8).join(', ')}${plugins.length > 8 ? ', and more' : ''}.`
          : 'No plugins found in your Antigravity plugins folder.',
      emotion: 'proud',
      tier: 'local-jarvis',
    };
  }

  // 9. Time, Date, Unit Conversions, System Stats & Arithmetic (<5ms local reflex)
  if (/\b(what time is it|current time|tell me the time)\b/.test(lower)) {
    const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return { text: `It's currently ${t}.`, emotion: 'content', tier: 'local-jarvis' };
  }
  if (/\b(what day is it|today's date|what is the date|what date is today)\b/.test(lower)) {
    const d = new Date().toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
    return { text: `Today is ${d}.`, emotion: 'content', tier: 'local-jarvis' };
  }

  if (/\b(system stats|ram usage|memory usage|laptop stats|pc stats|computer uptime|how much ram)\b/.test(lower)) {
    const totalGb = (os.totalmem() / 1024 ** 3).toFixed(1);
    const freeGb = (os.freemem() / 1024 ** 3).toFixed(1);
    const usedPct = Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100);
    const upHrs = (os.uptime() / 3600).toFixed(1);
    return {
      text: `Your laptop is using ${usedPct}% RAM (${freeGb} GB free of ${totalGb} GB), with ${os.cpus().length} CPU threads and ${upHrs} hours uptime.`,
      emotion: 'focused',
      tier: 'local-jarvis',
    };
  }

  const convMatch = lower.match(
    /(?:convert\s+)?(-?\d+(?:\.\d+)?)\s*(c|celsius|f|fahrenheit|kg|kilograms?|lbs?|pounds?|km|kilometers?|mi|miles?|cm|in|inches?|gb|mb)\s+(?:to|in)\s+(c|celsius|f|fahrenheit|kg|kilograms?|lbs?|pounds?|km|kilometers?|mi|miles?|cm|in|inches?|gb|mb)\b/,
  );
  if (convMatch) {
    const val = parseFloat(convMatch[1]);
    const u1 = convMatch[2][0] === 'c' && convMatch[2] !== 'cm' ? 'c' : convMatch[2].replace(/s$/, '');
    const u2 = convMatch[3][0] === 'c' && convMatch[3] !== 'cm' ? 'c' : convMatch[3].replace(/s$/, '');
    let out: string | null = null;
    if (u1 === 'c' && (u2 === 'f' || u2 === 'fahrenheit')) out = `${((val * 9) / 5 + 32).toFixed(1)}°F`;
    else if ((u1 === 'f' || u1 === 'fahrenheit') && u2 === 'c') out = `${(((val - 32) * 5) / 9).toFixed(1)}°C`;
    else if ((u1 === 'kg' || u1 === 'kilogram') && (u2 === 'lb' || u2 === 'pound')) out = `${(val * 2.20462).toFixed(2)} lbs`;
    else if ((u1 === 'lb' || u1 === 'pound') && (u2 === 'kg' || u2 === 'kilogram')) out = `${(val / 2.20462).toFixed(2)} kg`;
    else if ((u1 === 'km' || u1 === 'kilometer') && (u2 === 'mi' || u2 === 'mile')) out = `${(val * 0.621371).toFixed(2)} miles`;
    else if ((u1 === 'mi' || u1 === 'mile') && (u2 === 'km' || u2 === 'kilometer')) out = `${(val * 1.60934).toFixed(2)} km`;
    else if (u1 === 'cm' && (u2 === 'in' || u2 === 'inche')) out = `${(val / 2.54).toFixed(2)} inches`;
    else if ((u1 === 'in' || u1 === 'inche') && u2 === 'cm') out = `${(val * 2.54).toFixed(2)} cm`;
    else if (u1 === 'gb' && u2 === 'mb') out = `${Math.round(val * 1024)} MB`;
    else if (u1 === 'mb' && u2 === 'gb') out = `${(val / 1024).toFixed(2)} GB`;
    if (out) {
      return { text: `That's ${out}.`, emotion: 'proud', tier: 'local-jarvis' };
    }
  }

  if (/^(pan[, ]+)?(ok|okay|nice|cool|awesome|got it|sounds good|good job|great|sweet|bet|noted|copy that|you awake|are you there|what'?s up|sup)[!.,?]*$/.test(lower)) {
    const replies = [
      'Right here and ready whenever you need me!',
      'Got it—standing by on your taskbar.',
      'Always awake and watching everything for you!',
    ];
    return {
      text: replies[Math.floor(Math.random() * replies.length)],
      emotion: 'joyful',
      tier: 'local-jarvis',
    };
  }

  const mathMatch = lower.match(
    /^(?:what is|what's|calculate|compute)?\s*(-?\d+(?:\.\d+)?)\s*([+\-*/x×÷])\s*(-?\d+(?:\.\d+)?)\s*\??$/,
  );
  if (mathMatch) {
    const a = parseFloat(mathMatch[1]);
    const op = mathMatch[2];
    const b = parseFloat(mathMatch[3]);
    let ans: number | null = null;
    if (op === '+') ans = a + b;
    else if (op === '-') ans = a - b;
    else if (op === '*' || op === 'x' || op === '×') ans = a * b;
    else if ((op === '/' || op === '÷') && b !== 0) ans = Number((a / b).toFixed(4));
    if (ans !== null && Number.isFinite(ans)) {
      return { text: `That comes out to ${ans}.`, emotion: 'proud', tier: 'local-jarvis' };
    }
  }

  // 10. Rich Natural Companion Chat (he/him)
  if (/\b(how are you|how's it going|how do you feel|you doing okay)\b/.test(lower)) {
    const b = snapshot.buckets[0];
    const extra = b ? ` Your ${b.modelGroup} quota is sitting at ${formatRemaining(b)}.` : '';
    return {
      text: `I'm wide awake and feeling great right here on your taskbar!${extra} How's your day going?`,
      emotion: 'joyful',
      tier: 'local-jarvis',
    };
  }

  if (/\b(who are you|what's your name|introduce yourself|who made you)\b/.test(lower)) {
    return {
      text: "I'm Pan—your floating desktop companion, live Antigravity quota tracker, and daily briefing assistant!",
      emotion: 'proud',
      tier: 'local-jarvis',
    };
  }

  if (/\b(what can you do|help me|your commands|features)\b/.test(lower)) {
    return {
      text: 'I sit on your taskbar, track your live quota, run morning briefings for your Gmail and Facebook Pages, research your projects with citations, track tasks, and run local or cloud AI!',
      emotion: 'excited',
      tier: 'local-jarvis',
    };
  }

  if (/\b(tell me a joke|make me laugh|something funny)\b/.test(lower)) {
    const jokes = [
      'Why do programmers prefer dark mode? Because light attracts bugs!',
      'I tried to catch some fog earlier... I mist!',
      'There are 10 types of people in the world: those who understand binary, and those who do not!',
    ];
    return {
      text: jokes[Math.floor(Math.random() * jokes.length)],
      emotion: 'playful',
      tier: 'local-jarvis',
    };
  }

  if (/\b(tired|exhausted|sleepy|burnout|need a break|overwhelmed|stressed)\b/.test(lower)) {
    return {
      text: "Sounds like a good time to rest your eyes and grab some water. I'll sit right here on the taskbar and watch everything for you!",
      emotion: 'empathetic',
      tier: 'local-jarvis',
    };
  }

  if (/\b(good night|going to sleep|logging off|see you tomorrow|bye pan|goodbye)\b/.test(lower)) {
    return {
      text: 'Good night! Get some great rest, and I will have your morning briefing ready tomorrow.',
      emotion: 'affectionate',
      tier: 'local-jarvis',
    };
  }

  if (/\b(love you|you're cute|so cute|adorable|good boy|best buddy|best pet|awesome guy)\b/.test(lower)) {
    return {
      text: 'Aww, thank you! You just made my little golden halo glow brighter.',
      emotion: 'affectionate',
      tier: 'local-jarvis',
    };
  }

  return null;
}
