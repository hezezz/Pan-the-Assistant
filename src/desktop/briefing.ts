import type { EmotionId } from '../emotions.js';
import {
  type QuotaSnapshot,
  formatCountdownSpoken,
  formatRemaining,
  formatRemainingSpoken,
} from '../quota-shared.js';
import { fetchCalendarSummary, fetchFacebookPagesReport, fetchGmailSummary } from './connectors.js';
import { indexLocalProjects } from './jarvis-local.js';
import { listMemoryFacts, listPanTasks } from './memory.js';
import { checkOllamaStatus } from './ollama.js';

export interface BriefingSection {
  id: 'calendar' | 'gmail' | 'facebook' | 'quota' | 'projects' | 'tasks' | 'ollama';
  title: string;
  badge: string;
  summary: string;
  items: string[];
}

export interface MorningBriefingReport {
  generatedAt: string;
  emotion: EmotionId;
  spokenText: string;
  sections: BriefingSection[];
}

export async function generateMorningBriefing(
  snapshot: QuotaSnapshot,
): Promise<MorningBriefingReport> {
  const [calRes, gmailRes, fbRes, ollamaRes] = await Promise.allSettled([
    fetchCalendarSummary(),
    fetchGmailSummary(),
    fetchFacebookPagesReport(),
    checkOllamaStatus(),
  ]);

  const projects = indexLocalProjects();
  const pendingTasks = listPanTasks(false);
  const facts = listMemoryFacts();

  const cal = calRes.status === 'fulfilled' ? calRes.value : null;
  const gmail = gmailRes.status === 'fulfilled' ? gmailRes.value : null;
  const fb = fbRes.status === 'fulfilled' ? fbRes.value : null;
  const ollama = ollamaRes.status === 'fulfilled' ? ollamaRes.value : null;

  const sections: BriefingSection[] = [];
  const speechParts: string[] = [];

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning!' : hour < 18 ? 'Good afternoon!' : 'Good evening!';
  speechParts.push(greeting);

  // 0. Google Calendar section
  if (cal?.connected) {
    const items = cal.events.map((e) => `${e.summary}${e.start ? ` (${e.start})` : ''}`);
    const badge =
      cal.conflictsCount > 0
        ? `${cal.todayCount} today · ${cal.conflictsCount} conflict`
        : `${cal.todayCount} today`;
    const summary =
      cal.todayCount === 0
        ? cal.events.length > 0
          ? `Calendar is clear today. Next upcoming: ${cal.events[0].summary}.`
          : 'Your Google Calendar is completely clear today.'
        : `You have ${cal.todayCount} event${cal.todayCount === 1 ? '' : 's'} today${cal.conflictsCount > 0 ? ` (${cal.conflictsCount} overlap)` : ''}: ${cal.events[0]?.summary}.`;
    sections.push({ id: 'calendar', title: 'Google Calendar', badge, summary, items });
    if (cal.todayCount > 0) {
      speechParts.push(
        `On your calendar, you have ${cal.todayCount} event${cal.todayCount === 1 ? '' : 's'} today, starting with ${cal.events[0]?.summary}.`,
      );
    } else {
      speechParts.push('Your calendar is clear today.');
    }
  } else {
    sections.push({
      id: 'calendar',
      title: 'Google Calendar',
      badge: 'Antigravity',
      summary: cal?.note || 'Google Calendar is linked in Antigravity.',
      items: [],
    });
  }

  // 1. Gmail section
  if (gmail?.connected) {
    const items = gmail.items.map((m) => `${m.from}: ${m.subject}`);
    const badge = `${gmail.unreadCount} unread`;
    const summary =
      gmail.unreadCount === 0
        ? 'Inbox is clear — no unread primary emails.'
        : `${gmail.unreadCount} unread email${gmail.unreadCount === 1 ? '' : 's'}. Top: ${gmail.items[0]?.from} — "${gmail.items[0]?.subject}".`;
    sections.push({ id: 'gmail', title: 'Gmail Inbox', badge, summary, items });
    speechParts.push(
      gmail.unreadCount === 0
        ? 'Your inbox is clear.'
        : `You have ${gmail.unreadCount} unread emails, led by ${gmail.items[0]?.from} about ${gmail.items[0]?.subject}.`,
    );
  } else {
    sections.push({
      id: 'gmail',
      title: 'Gmail Inbox',
      badge: 'Not connected',
      summary: gmail?.note || 'Connect Gmail in the Connect tab for inbox briefings.',
      items: [],
    });
  }

  // 2. Facebook Pages section
  if (fb?.connected) {
    const items = fb.pages.map((p) => {
      const next = p.nextScheduledAt ? `next: ${p.nextScheduledAt}` : 'no upcoming post';
      return `${p.name} — ${p.scheduledCount} scheduled (${next}), ${p.unreadMessages} unread msgs, ${p.latestPostReactions} reactions / ${p.latestPostComments} comments on latest`;
    });
    const totalUnread = fb.pages.reduce((s, p) => s + p.unreadMessages, 0);
    const totalSched = fb.pages.reduce((s, p) => s + p.scheduledCount, 0);
    sections.push({
      id: 'facebook',
      title: 'Facebook Pages',
      badge: `${fb.pages.length} page${fb.pages.length === 1 ? '' : 's'}`,
      summary: fb.summaryText,
      items,
    });
    if (fb.pages.length > 0) {
      speechParts.push(
        `Across ${fb.pages.length} Facebook ${fb.pages.length === 1 ? 'page' : 'pages'}, you have ${totalSched} scheduled posts and ${totalUnread} unread messages.`,
      );
    }
  } else {
    sections.push({
      id: 'facebook',
      title: 'Facebook Pages',
      badge: 'Not connected',
      summary: fb?.summaryText || 'Add your Meta token in Connect to monitor your Facebook Pages.',
      items: [],
    });
  }

  // 3. Antigravity Quota section
  const activeBucket =
    snapshot.buckets.find((b) => b.id === snapshot.selectedBucketId) ?? snapshot.buckets[0] ?? null;
  if (snapshot.buckets.length > 0 && activeBucket) {
    const lowBuckets = snapshot.buckets.filter(
      (b) => b.unit === 'percent' && b.remainingPercent !== null && b.remainingPercent <= 20,
    );
    const items = snapshot.buckets.map(
      (b) => `${b.modelGroup} (${b.window}): ${formatRemaining(b)}`,
    );
    sections.push({
      id: 'quota',
      title: 'Antigravity Quota',
      badge: formatRemaining(activeBucket),
      summary: `${activeBucket.modelGroup} is at ${formatRemaining(activeBucket)} (${snapshot.mode}).`,
      items,
    });
    if (lowBuckets.length > 0) {
      speechParts.push(
        `Heads up: ${lowBuckets[0].modelGroup} ${lowBuckets[0].window} is at ${formatRemainingSpoken(lowBuckets[0])}.`,
      );
    } else {
      speechParts.push(
        `Your ${activeBucket.modelGroup} quota is healthy at ${formatRemainingSpoken(activeBucket)}, and ${formatCountdownSpoken(activeBucket.resetAt)}.`,
      );
    }
  } else {
    sections.push({
      id: 'quota',
      title: 'Antigravity Quota',
      badge: 'Offline',
      summary: snapshot.statusReason || 'Quota currently unavailable.',
      items: [],
    });
  }

  // 4. Projects & Tasks section
  const topProject = projects[0];
  const projItems = projects
    .slice(0, 4)
    .map((p) => `${p.name}${p.lastModifiedFile ? ` (recent: ${p.lastModifiedFile})` : ''}`);
  sections.push({
    id: 'projects',
    title: 'Active Projects',
    badge: `${projects.length} total`,
    summary: topProject
      ? `Most active: ${topProject.name}${topProject.lastModifiedFile ? ` (${topProject.lastModifiedFile})` : ''}.`
      : 'No local projects indexed.',
    items: projItems,
  });

  const taskItems = pendingTasks.slice(0, 5).map((t) => `• ${t.title}`);
  if (facts.length > 0) taskItems.push(`Memory note: ${facts[0].note}`);
  sections.push({
    id: 'tasks',
    title: 'Tasks & Memory',
    badge: `${pendingTasks.length} open`,
    summary:
      pendingTasks.length > 0
        ? `${pendingTasks.length} pending task${pendingTasks.length === 1 ? '' : 's'} tracked.`
        : 'No pending tasks right now.',
    items: taskItems,
  });
  if (pendingTasks.length > 0) {
    speechParts.push(`You also have ${pendingTasks.length} pending task${pendingTasks.length === 1 ? '' : 's'}, starting with ${pendingTasks[0].title}.`);
  } else if (topProject) {
    speechParts.push(`Your latest active project is ${topProject.name}.`);
  }

  // 5. Local AI status
  sections.push({
    id: 'ollama',
    title: 'Local AI (Ollama)',
    badge: ollama?.running ? ollama.selectedModel || 'Ready' : 'Offline',
    summary: ollama?.running
      ? `Running locally on ${ollama.selectedModel || 'Ollama'}.`
      : 'Ollama not detected — Pan uses fast local routing + Antigravity AI.',
    items: ollama?.models.slice(0, 4) ?? [],
  });

  const emotion: EmotionId =
    activeBucket && activeBucket.unit === 'percent' && (activeBucket.remainingPercent ?? 100) <= 20
      ? 'worried'
      : 'proud';

  return {
    generatedAt: new Date().toISOString(),
    emotion,
    spokenText: speechParts.join(' '),
    sections,
  };
}
