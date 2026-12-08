import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { promisify } from 'node:util';
import { addScheduledEvent, listUpcomingEvents, todayDateKey } from './memory.js';

const execFileAsync = promisify(execFile);

const DATA_DIR = path.join('C:\\Pan the Assistant', '.pan-data');
const CONNECTORS_FILE = path.join(DATA_DIR, 'connectors.json');

export interface FacebookPageMeta {
  id: string;
  name: string;
  fanCount?: number;
  accessToken?: string;
}

export interface ConnectorsConfig {
  gmail: {
    enabled: boolean;
    email?: string;
    appPassword?: string;
  };
  facebook: {
    enabled: boolean;
    userAccessToken?: string;
    pages: FacebookPageMeta[];
  };
  ai?: {
    groqApiKey?: string;
  };
}

export interface ConnectorsStatusSafe {
  gmail: {
    enabled: boolean;
    hasAppPassword: boolean;
    email: string | null;
    emailMasked: string | null;
  };
  facebook: {
    enabled: boolean;
    hasToken: boolean;
    tokenMasked: string | null;
    pages: FacebookPageMeta[];
  };
  groq: {
    hasKey: boolean;
    keyMasked: string | null;
  };
}

export interface GmailItem {
  from: string;
  subject: string;
  snippet: string;
}

export interface GmailSummary {
  connected: boolean;
  source: 'cli' | 'imap' | 'none';
  unreadCount: number;
  items: GmailItem[];
  note?: string;
}

export interface FacebookPageSummary {
  id: string;
  name: string;
  fanCount?: number;
  scheduledCount: number;
  nextScheduledAt: string | null;
  latestPostSummary: string | null;
  latestPostReactions: number;
  latestPostComments: number;
  unreadMessages: number;
}

export interface FacebookReport {
  connected: boolean;
  pages: FacebookPageSummary[];
  summaryText: string;
  error?: string;
}

export interface CalendarEventItem {
  summary: string;
  start: string;
  end?: string;
  location?: string;
}

export interface CalendarSummary {
  connected: boolean;
  todayCount: number;
  conflictsCount: number;
  events: CalendarEventItem[];
  note?: string;
}

function defaultConfig(): ConnectorsConfig {
  return {
    gmail: { enabled: true },
    facebook: { enabled: true, pages: [] },
    ai: {},
  };
}

export function loadConnectorsConfig(): ConnectorsConfig {
  try {
    if (!fs.existsSync(CONNECTORS_FILE)) return defaultConfig();
    const parsed = JSON.parse(fs.readFileSync(CONNECTORS_FILE, 'utf8')) as Partial<ConnectorsConfig>;
    return {
      gmail: {
        enabled: typeof parsed.gmail?.enabled === 'boolean' ? parsed.gmail.enabled : true,
        email: typeof parsed.gmail?.email === 'string' ? parsed.gmail.email : undefined,
        appPassword: typeof parsed.gmail?.appPassword === 'string' ? parsed.gmail.appPassword : undefined,
      },
      facebook: {
        enabled: typeof parsed.facebook?.enabled === 'boolean' ? parsed.facebook.enabled : true,
        userAccessToken:
          typeof parsed.facebook?.userAccessToken === 'string'
            ? parsed.facebook.userAccessToken
            : undefined,
        pages: Array.isArray(parsed.facebook?.pages) ? parsed.facebook.pages : [],
      },
      ai: {
        groqApiKey: typeof parsed.ai?.groqApiKey === 'string' ? parsed.ai.groqApiKey : undefined,
      },
    };
  } catch {
    return defaultConfig();
  }
}

export function saveConnectorsConfig(cfg: ConnectorsConfig): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CONNECTORS_FILE, JSON.stringify(cfg, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

export function maskSecret(value?: string | null): string | null {
  if (!value || value.trim().length < 6) return value ? '••••' : null;
  const s = value.trim();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export function getConnectorStatusSafe(): ConnectorsStatusSafe {
  const cfg = loadConnectorsConfig();
  const envFb = process.env.META_USER_TOKEN;
  const fbToken = cfg.facebook.userAccessToken || envFb;
  const groqKey = cfg.ai?.groqApiKey || process.env.GROQ_API_KEY;
  return {
    gmail: {
      enabled: cfg.gmail.enabled,
      hasAppPassword: Boolean(cfg.gmail.email && cfg.gmail.appPassword),
      email: cfg.gmail.email || null,
      emailMasked: cfg.gmail.email ? maskSecret(cfg.gmail.email) : null,
    },
    facebook: {
      enabled: cfg.facebook.enabled,
      hasToken: Boolean(fbToken),
      tokenMasked: maskSecret(fbToken),
      pages: cfg.facebook.pages.map(({ id, name, fanCount }) => ({ id, name, fanCount })),
    },
    groq: {
      hasKey: Boolean(groqKey),
      keyMasked: maskSecret(groqKey),
    },
  };
}

export function saveConnectorsPatch(patch: {
  gmailEnabled?: boolean;
  gmailEmail?: string;
  gmailAppPassword?: string;
  facebookEnabled?: boolean;
  facebookToken?: string;
  groqApiKey?: string;
}): ConnectorsStatusSafe {
  const cfg = loadConnectorsConfig();
  if (typeof patch.gmailEnabled === 'boolean') cfg.gmail.enabled = patch.gmailEnabled;
  if (typeof patch.gmailEmail === 'string' && patch.gmailEmail.trim()) {
    cfg.gmail.email = patch.gmailEmail.trim();
  }
  if (typeof patch.gmailAppPassword === 'string' && patch.gmailAppPassword.trim()) {
    cfg.gmail.appPassword = patch.gmailAppPassword.replace(/\s+/g, '').trim();
  }
  if (typeof patch.facebookEnabled === 'boolean') cfg.facebook.enabled = patch.facebookEnabled;
  if (typeof patch.facebookToken === 'string' && patch.facebookToken.trim()) {
    cfg.facebook.userAccessToken = patch.facebookToken.trim();
  }
  if (typeof patch.groqApiKey === 'string' && patch.groqApiKey.trim()) {
    cfg.ai = { ...(cfg.ai || {}), groqApiKey: patch.groqApiKey.trim() };
  }
  saveConnectorsConfig(cfg);
  return getConnectorStatusSafe();
}

export function validateGmailAppPassword(pass: string): {
  valid: boolean;
  cleaned: string;
  reason?: string;
} {
  const cleaned = (pass || '').replace(/\s+/g, '').trim();
  if (/^[a-zA-Z]{16}$/.test(cleaned)) {
    return { valid: true, cleaned };
  }
  return {
    valid: false,
    cleaned,
    reason:
      'Google requires a 16-letter App Password (with 2-Step Verification ON) instead of your regular Gmail password. Click "Get 16-char App Password ↗" below.',
  };
}

export function decodeMimeWord(input: string): string {
  if (!input) return '';
  // Collapse whitespace strictly between adjacent RFC 2047 encoded words
  const collapsed = input.replace(/\?=\s+=\?/g, '?==?');
  return collapsed
    .replace(/=\?([^?]+)\?([BQbq])\?([^?]*)\?=/g, (_full, charset: string, enc: string, payload: string) => {
      try {
        const encoding = enc.toUpperCase();
        const cs = charset.toLowerCase();
        let buf: Buffer;
        if (encoding === 'B') {
          buf = Buffer.from(payload, 'base64');
        } else {
          const bytes: number[] = [];
          const qp = payload.replace(/_/g, ' ');
          for (let i = 0; i < qp.length; i++) {
            if (qp[i] === '=' && i + 2 < qp.length && /^[0-9A-Fa-f]{2}$/.test(qp.slice(i + 1, i + 3))) {
              bytes.push(parseInt(qp.slice(i + 1, i + 3), 16));
              i += 2;
            } else {
              bytes.push(qp.charCodeAt(i) & 0xff);
            }
          }
          buf = Buffer.from(bytes);
        }
        return cs.includes('8859') ? buf.toString('latin1') : buf.toString('utf8');
      } catch {
        return payload;
      }
    })
    .trim();
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function resolvePluginBin(name: string): string {
  // Always invoke bare name first so Antigravity's authenticated PATH shim handles sign-in
  return name;
}

function imapQuote(str: string): string {
  return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function parseHeaderFieldsBlock(rawHeaders: string): { from: string; subject: string; snippet: string } {
  // Unfold RFC 5322 continuation lines
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, ' ');
  let from = 'Unknown sender';
  let subject = '(No subject)';
  let dateStr = '';

  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = decodeMimeWord(line.slice(idx + 1).trim());
    if (key === 'from' && val) {
      from = val.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || val;
    } else if (key === 'subject' && val) {
      subject = val;
    } else if (key === 'date' && val) {
      dateStr = val.replace(/\s+[+-]\d{4}.*$/, '').trim();
    }
  }
  return { from, subject, snippet: dateStr };
}

export async function fetchGmailViaImap(email: string, appPassword: string): Promise<GmailSummary> {
  return new Promise<GmailSummary>((resolve) => {
    let settled = false;
    const finish = (res: GmailSummary) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const sock = tls.connect({
      host: 'imap.gmail.com',
      port: 993,
      servername: 'imap.gmail.com',
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      finish({
        connected: false,
        source: 'imap',
        unreadCount: 0,
        items: [],
        note: 'Timed out connecting to Gmail IMAP (imap.gmail.com:993).',
      });
    }, 9000);

    let buffer = Buffer.alloc(0);
    let waitTag: string | null = '__GREETING__';
    let onTagResolved: ((status: string, lines: string[], literals: string[]) => void) | null = null;
    let linesAccum: string[] = [];
    let literalsAccum: string[] = [];

    const waitForTag = (tag: string): Promise<{ status: string; lines: string[]; literals: string[] }> =>
      new Promise((res) => {
        waitTag = tag;
        linesAccum = [];
        literalsAccum = [];
        onTagResolved = (status, lines, literals) => {
          waitTag = null;
          onTagResolved = null;
          res({ status, lines, literals });
        };
      });

    const pumpBuffer = () => {
      while (buffer.length > 0 && waitTag && onTagResolved) {
        const crlfIdx = buffer.indexOf('\r\n');
        if (crlfIdx === -1) break;

        const line = buffer.subarray(0, crlfIdx).toString('utf8');
        const litMatch = line.match(/\{(\d+)\}$/);
        if (litMatch) {
          const litLen = parseInt(litMatch[1], 10);
          const totalNeeded = crlfIdx + 2 + litLen;
          if (buffer.length < totalNeeded) break; // wait for complete literal payload
          const litText = buffer.subarray(crlfIdx + 2, totalNeeded).toString('utf8');
          buffer = buffer.subarray(totalNeeded);
          linesAccum.push(line);
          literalsAccum.push(litText);
          continue;
        }

        buffer = buffer.subarray(crlfIdx + 2);
        if (waitTag === '__GREETING__') {
          if (line.startsWith('* OK') || line.startsWith('* PREAUTH')) {
            const cb = onTagResolved;
            cb('OK', [line], []);
          } else if (line.startsWith('* BYE') || line.startsWith('* NO')) {
            const cb = onTagResolved;
            cb(`NO ${line}`, [line], []);
          }
          continue;
        }

        if (line.startsWith(`${waitTag} `)) {
          const rest = line.slice(waitTag.length + 1).trim();
          const cb = onTagResolved;
          cb(rest, [...linesAccum, line], [...literalsAccum]);
          break;
        } else {
          linesAccum.push(line);
        }
      }
    };

    sock.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      pumpBuffer();
    });

    sock.on('error', (err) => {
      finish({
        connected: false,
        source: 'imap',
        unreadCount: 0,
        items: [],
        note: `Could not reach Gmail IMAP: ${err.message}`,
      });
    });

    const greetingPromise = waitForTag('__GREETING__');

    (async () => {
      const greet = await greetingPromise;
      if (!greet.status.startsWith('OK')) {
        finish({
          connected: false,
          source: 'imap',
          unreadCount: 0,
          items: [],
          note: 'Gmail IMAP greeting was rejected.',
        });
        return;
      }

      const p1 = waitForTag('A001');
      sock.write(`A001 LOGIN ${imapQuote(email)} ${imapQuote(appPassword)}\r\n`);
      const r1 = await p1;
      if (!r1.status.toUpperCase().startsWith('OK')) {
        finish({
          connected: false,
          source: 'imap',
          unreadCount: 0,
          items: [],
          note: 'Gmail login rejected. Enable 2-Step Verification and generate a 16-letter App Password (not your regular Gmail password).',
        });
        return;
      }

      const p2 = waitForTag('A002');
      sock.write('A002 EXAMINE INBOX\r\n');
      const r2 = await p2;
      if (!r2.status.toUpperCase().startsWith('OK')) {
        finish({
          connected: false,
          source: 'imap',
          unreadCount: 0,
          items: [],
          note: 'Could not open Gmail INBOX (make sure IMAP access is enabled in Gmail settings).',
        });
        return;
      }

      const p3 = waitForTag('A003');
      sock.write('A003 SEARCH UNSEEN\r\n');
      const r3 = await p3;
      const searchLine = r3.lines.find((l) => l.startsWith('* SEARCH'));
      const ids = searchLine
        ? searchLine
            .replace('* SEARCH', '')
            .trim()
            .split(/\s+/)
            .filter((x) => /^\d+$/.test(x))
        : [];

      const items: GmailItem[] = [];
      if (ids.length > 0) {
        const latestIds = ids.slice(-5);
        const p4 = waitForTag('A004');
        sock.write(`A004 FETCH ${latestIds.join(',')} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])\r\n`);
        const r4 = await p4;
        for (const lit of r4.literals.reverse()) {
          if (items.length >= 5) break;
          items.push(parseHeaderFieldsBlock(lit));
        }
      }

      try {
        sock.write('A005 LOGOUT\r\n');
      } catch {
        // ignore
      }

      finish({
        connected: true,
        source: 'imap',
        unreadCount: ids.length,
        items,
      });
    })().catch((err) => {
      finish({
        connected: false,
        source: 'imap',
        unreadCount: 0,
        items: [],
        note: err instanceof Error ? err.message : 'Gmail IMAP error.',
      });
    });
  });
}

export interface ParsedSchedule {
  title: string;
  start: Date;
  end: Date;
  hasExplicitTime: boolean;
}

export interface CreateCalendarEventResult {
  ok: boolean;
  source: 'gcalendar' | 'local+web';
  title: string;
  startIso: string;
  endIso: string;
  displayWhen: string;
  calendarUrl?: string;
  note?: string;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseScheduleRequest(raw: string, now: Date = new Date()): ParsedSchedule {
  const input = raw.trim();
  const base = new Date(now.getTime());
  const target = new Date(base.getFullYear(), base.getMonth(), base.getDate(), base.getHours() + 1, 0, 0, 0);
  let hasExplicitTime = false;
  let working = input;

  // Strip leading intent phrases
  working = working
    .replace(
      /^(?:pan[, ]+)?(?:please\s+)?(?:can you\s+)?(?:set(?:\s+up)?|create|add|book|schedule|put)\b(?:\s+(?:a|an|my))?(?:\s+(?:schedule|event|meeting|appointment|reminder))?(?:\s+(?:on|to|in)\s+(?:my\s+)?(?:google\s+)?calendar)?(?:\s+(?:for|about)|[:\-])?\s*/i,
      '',
    )
    .replace(/\b(?:on|to|in)\s+(?:my\s+)?(?:google\s+)?calendar\b/gi, '')
    .trim();

  // 1. Date parsing
  let dateFound = false;
  if (/\btomorrow\b/i.test(working)) {
    target.setDate(target.getDate() + 1);
    working = working.replace(/\b(?:for\s+|on\s+)?tomorrow\b/gi, ' ');
    dateFound = true;
  } else if (/\b(today|tonight)\b/i.test(working)) {
    if (/\btonight\b/i.test(working)) {
      target.setHours(19, 0, 0, 0);
      hasExplicitTime = true;
    }
    working = working.replace(/\b(?:for\s+|on\s+)?(today|tonight)\b/gi, ' ');
    dateFound = true;
  }

  if (!dateFound) {
    const wdRegex = /\b(?:on\s+|this\s+|next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i;
    const wdMatch = working.match(wdRegex);
    if (wdMatch) {
      const wantDay = WEEKDAYS.indexOf(wdMatch[1].toLowerCase());
      const curDay = base.getDay();
      let delta = (wantDay - curDay + 7) % 7;
      if (delta === 0 || /\bnext\s+/i.test(wdMatch[0])) delta = delta === 0 ? 7 : delta;
      target.setDate(target.getDate() + delta);
      working = working.replace(wdRegex, ' ');
      dateFound = true;
    }
  }

  if (!dateFound) {
    const monRegex =
      /\b(?:on\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i;
    const monMatch = working.match(monRegex);
    if (monMatch) {
      const mIdx = MONTHS.indexOf(monMatch[1].slice(0, 3).toLowerCase());
      const dayNum = parseInt(monMatch[2], 10);
      if (mIdx >= 0 && dayNum >= 1 && dayNum <= 31) {
        target.setMonth(mIdx, dayNum);
        if (target.getTime() < base.getTime() - 12 * 3600_000) {
          target.setFullYear(target.getFullYear() + 1);
        }
        working = working.replace(monRegex, ' ');
        dateFound = true;
      }
    }
  }

  // 2. Time parsing (e.g. "3pm", "3:30 pm", "at 14:30", "at 9", "noon")
  const time12 = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i;
  const time24 = /\b(?:at\s+)(\d{1,2}):(\d{2})\b/i;
  const atHour = /\bat\s+(\d{1,2})\b/i;
  const t12 = working.match(time12);
  const t24 = !t12 ? working.match(time24) : null;
  const tAt = !t12 && !t24 ? working.match(atHour) : null;

  if (t12) {
    let hr = parseInt(t12[1], 10);
    const min = t12[2] ? parseInt(t12[2], 10) : 0;
    const mer = t12[3].toLowerCase().startsWith('p') ? 'pm' : 'am';
    if (mer === 'pm' && hr < 12) hr += 12;
    if (mer === 'am' && hr === 12) hr = 0;
    target.setHours(hr, min, 0, 0);
    hasExplicitTime = true;
    working = working.replace(time12, ' ');
  } else if (t24) {
    const hr = parseInt(t24[1], 10);
    const min = parseInt(t24[2], 10);
    if (hr >= 0 && hr <= 23 && min >= 0 && min <= 59) {
      target.setHours(hr, min, 0, 0);
      hasExplicitTime = true;
      working = working.replace(time24, ' ');
    }
  } else if (/\bnoon\b/i.test(working)) {
    target.setHours(12, 0, 0, 0);
    hasExplicitTime = true;
    working = working.replace(/\b(?:at\s+)?noon\b/gi, ' ');
  } else if (tAt) {
    let hr = parseInt(tAt[1], 10);
    if (hr >= 1 && hr <= 12) {
      if (hr < 8) hr += 12; // e.g., "at 3" -> 3 PM
      target.setHours(hr, 0, 0, 0);
      hasExplicitTime = true;
      working = working.replace(atHour, ' ');
    }
  } else if (dateFound) {
    // Default to 9:00 AM when a future date is given without a specific clock time
    target.setHours(9, 0, 0, 0);
  }

  // Clean leftover connectors from title
  const cleanTitle = working
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:for|about|called|named|titled|with|to|on|at|:|-)+\s+/i, '')
    .replace(/\s+(?:for|on|at|to|in)$/i, '')
    .trim();

  const start = target;
  const end = new Date(start.getTime() + 60 * 60_000);
  return {
    title: cleanTitle || 'Scheduled Event',
    start,
    end,
    hasExplicitTime,
  };
}

function toGCalUtcStamp(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export function buildGoogleCalendarTemplateUrl(title: string, start: Date, end: Date): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${toGCalUtcStamp(start)}/${toGCalUtcStamp(end)}`,
    details: 'Scheduled via Pan Desktop Assistant',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export async function createCalendarEvent(rawRequest: string): Promise<CreateCalendarEventResult> {
  const parsed = parseScheduleRequest(rawRequest);
  const startIso = parsed.start.toISOString();
  const endIso = parsed.end.toISOString();
  const displayWhen = parsed.start.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  // Always save locally so Pan's reminder monitor + briefing tracks it immediately
  addScheduledEvent(parsed.title, startIso, endIso);

  // 1. Try Antigravity's authenticated gcalendar CLI directly (works inside Antigravity runtime)
  const bin = resolvePluginBin('gcalendar');
  try {
    const cliArgs = parsed.hasExplicitTime
      ? ['mutate', 'create', '--summary', parsed.title, '--start', startIso, '--end', endIso, '--json']
      : ['mutate', 'quick-add', rawRequest.trim(), '--json'];
    await execFileAsync(bin, cliArgs, {
      timeout: 8000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return {
      ok: true,
      source: 'gcalendar',
      title: parsed.title,
      startIso,
      endIso,
      displayWhen,
    };
  } catch {
    // Standalone Electron does not inherit Antigravity's temp plugin PATH shim;
    // return official Google Calendar 1-click pre-filled template URL.
  }

  return {
    ok: true,
    source: 'local+web',
    title: parsed.title,
    startIso,
    endIso,
    displayWhen,
    calendarUrl: buildGoogleCalendarTemplateUrl(parsed.title, parsed.start, parsed.end),
    note: 'Saved to Pan reminders and opened Google Calendar pre-filled—just click Save!',
  };
}

export async function fetchCalendarSummary(): Promise<CalendarSummary> {
  const bin = resolvePluginBin('gcalendar');
  const buildLocalFallback = (note: string): CalendarSummary => {
    const upcoming = listUpcomingEvents();
    const todayKey = todayDateKey();
    const todayItems = upcoming.filter((e) => e.startIso.slice(0, 10) === todayKey);
    const mapped: CalendarEventItem[] = (todayItems.length > 0 ? todayItems : upcoming)
      .slice(0, 5)
      .map((e) => ({
        summary: e.title,
        start: new Date(e.startIso).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }),
      }));
    return {
      connected: mapped.length > 0,
      todayCount: todayItems.length,
      conflictsCount: 0,
      events: mapped,
      note,
    };
  };

  try {
    const [todayRes, upcomingRes, conflictRes] = await Promise.allSettled([
      execFileAsync(bin, ['readonly', 'today', '--json'], {
        timeout: 7000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      }),
      execFileAsync(bin, ['readonly', 'events', '--max', '5', '--json'], {
        timeout: 7000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      }),
      execFileAsync(bin, ['readonly', 'conflicts', '--json'], {
        timeout: 7000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      }),
    ]);

    if (todayRes.status !== 'fulfilled' && upcomingRes.status !== 'fulfilled') {
      return buildLocalFallback(
        'Showing Pan local schedule. Say "schedule [event] tomorrow at 3pm" to add an event to Google Calendar!',
      );
    }

    const parseEvents = (raw?: string): CalendarEventItem[] => {
      if (!raw) return [];
      const arr = JSON.parse(raw) as Array<{
        summary?: string;
        title?: string;
        start?: string | { dateTime?: string; date?: string };
        end?: string | { dateTime?: string; date?: string };
        location?: string;
      }>;
      if (!Array.isArray(arr)) return [];
      return arr.slice(0, 5).map((ev) => {
        const startRaw =
          typeof ev.start === 'string'
            ? ev.start
            : (ev.start?.dateTime ?? ev.start?.date ?? '');
        const endRaw =
          typeof ev.end === 'string'
            ? ev.end
            : (ev.end?.dateTime ?? ev.end?.date ?? '');
        return {
          summary: (ev.summary || ev.title || 'Untitled event').trim(),
          start: startRaw,
          end: endRaw || undefined,
          location: ev.location || undefined,
        };
      });
    };

    const todayEvents = todayRes.status === 'fulfilled' ? parseEvents(todayRes.value.stdout) : [];
    const upcomingEvents =
      upcomingRes.status === 'fulfilled' ? parseEvents(upcomingRes.value.stdout) : [];
    const conflicts =
      conflictRes.status === 'fulfilled' ? parseEvents(conflictRes.value.stdout) : [];

    return {
      connected: true,
      todayCount: todayEvents.length,
      conflictsCount: conflicts.length,
      events: todayEvents.length > 0 ? todayEvents : upcomingEvents,
    };
  } catch {
    return buildLocalFallback(
      'Showing Pan local schedule. Say "schedule [event] tomorrow at 3pm" to add an event to Google Calendar!',
    );
  }
}

export async function fetchGmailSummary(): Promise<GmailSummary> {
  const cfg = loadConnectorsConfig();
  if (!cfg.gmail.enabled) {
    return { connected: false, source: 'none', unreadCount: 0, items: [], note: 'Gmail connector is disabled.' };
  }

  // 1. Try Antigravity's managed gmail CLI shim first (works inside Antigravity MCP runtime)
  try {
    const gmailBin = resolvePluginBin('gmail');
    const { stdout } = await execFileAsync(
      gmailBin,
      ['readonly', 'read', 'is:unread -category:promotions -category:social', '--max', '5', '--json'],
      { timeout: 6000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    );
    const arr = JSON.parse(stdout) as Array<{
      snippet?: string;
      payload?: { headers?: Array<{ name?: string; value?: string }> };
    }>;
    if (Array.isArray(arr)) {
      const items: GmailItem[] = arr.slice(0, 5).map((m) => {
        const headers = m.payload?.headers ?? [];
        const fromRaw = headers.find((h) => h.name?.toLowerCase() === 'from')?.value ?? 'Unknown sender';
        const from = fromRaw.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || fromRaw;
        const subject =
          headers.find((h) => h.name?.toLowerCase() === 'subject')?.value ?? '(No subject)';
        const snippet = decodeXmlEntities((m.snippet ?? '').slice(0, 120));
        return { from, subject, snippet };
      });
      return {
        connected: true,
        source: 'cli',
        unreadCount: items.length,
        items,
      };
    }
  } catch {
    // Fall through to standalone TLS IMAP if App Password is saved
  }

  // 2. Standalone desktop Pan: Real TLS IMAP (imap.gmail.com:993) with 16-letter Google App Password
  if (cfg.gmail.email && cfg.gmail.appPassword) {
    const check = validateGmailAppPassword(cfg.gmail.appPassword);
    if (!check.valid) {
      return {
        connected: false,
        source: 'imap',
        unreadCount: 0,
        items: [],
        note: check.reason,
      };
    }
    return fetchGmailViaImap(cfg.gmail.email, check.cleaned);
  }

  return {
    connected: false,
    source: 'none',
    unreadCount: 0,
    items: [],
    note: 'Enter your Gmail address + 16-letter Google App Password in the Connect tab for live desktop inbox reports.',
  };
}

interface RawGraphAccount {
  id: string;
  name: string;
  fan_count?: number;
  access_token?: string;
}

export async function syncFacebookPages(userAccessToken: string): Promise<{
  ok: boolean;
  pages: FacebookPageMeta[];
  error?: string;
}> {
  const token = userAccessToken.trim();
  if (!token) return { ok: false, pages: [], error: 'Missing Facebook user access token.' };

  try {
    const url = `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,fan_count,access_token&limit=25&access_token=${encodeURIComponent(token)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    const data = (await res.json()) as {
      data?: RawGraphAccount[];
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      return {
        ok: false,
        pages: [],
        error: data.error?.message || `Facebook API error (HTTP ${res.status})`,
      };
    }

    const pages: FacebookPageMeta[] = (data.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      fanCount: p.fan_count,
      accessToken: p.access_token,
    }));

    const cfg = loadConnectorsConfig();
    cfg.facebook.enabled = true;
    cfg.facebook.userAccessToken = token;
    cfg.facebook.pages = pages;
    saveConnectorsConfig(cfg);

    return { ok: true, pages };
  } catch (err) {
    return {
      ok: false,
      pages: [],
      error: err instanceof Error ? err.message : 'Failed to connect to Facebook Graph API.',
    };
  }
}

export async function fetchFacebookPagesReport(): Promise<FacebookReport> {
  const cfg = loadConnectorsConfig();
  if (!cfg.facebook.enabled) {
    return {
      connected: false,
      pages: [],
      summaryText: 'Facebook Pages connector is disabled.',
    };
  }

  const token = cfg.facebook.userAccessToken || process.env.META_USER_TOKEN;
  if (!token) {
    return {
      connected: false,
      pages: [],
      summaryText: 'Connect your Facebook User Access Token in the Connect tab to track your pages.',
    };
  }

  try {
    const accUrl = `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,fan_count,access_token&limit=25&access_token=${encodeURIComponent(token)}`;
    const accRes = await fetch(accUrl, { signal: AbortSignal.timeout(7000) });
    const accData = (await accRes.json()) as {
      data?: RawGraphAccount[];
      error?: { message?: string };
    };
    let rawPages: RawGraphAccount[] = [];
    let usedStoredPageTokens = false;
    if (!accRes.ok || accData.error) {
      // Fallback: if the user token expired, try any stored per-page tokens before failing
      const savedWithTokens = cfg.facebook.pages.filter((p) => p.accessToken);
      if (savedWithTokens.length === 0) {
        const errMsg = accData.error?.message || `HTTP ${accRes.status}`;
        const expired = /expired|session/i.test(errMsg);
        return {
          connected: false,
          pages: [],
          summaryText: expired
            ? 'Your Facebook token expired — paste a fresh Meta User Access Token in Pan Connect tab and click Save & Sync Pages.'
            : `Facebook token needs attention: ${errMsg}`,
          error: errMsg,
        };
      }
      usedStoredPageTokens = true;
      rawPages = savedWithTokens.slice(0, 5).map((p) => ({
        id: p.id,
        name: p.name,
        fan_count: p.fanCount,
        access_token: p.accessToken,
      }));
    } else {
      rawPages = (accData.data ?? []).slice(0, 5);
      cfg.facebook.pages = rawPages.map((p) => ({
        id: p.id,
        name: p.name,
        fanCount: p.fan_count,
        accessToken: p.access_token,
      }));
      saveConnectorsConfig(cfg);
    }

    let validDataCalls = 0;
    const summaries = await Promise.all(
      rawPages.map(async (p): Promise<FacebookPageSummary> => {
        const pt = p.access_token || token;
        const [schedRes, pubRes, convRes] = await Promise.allSettled([
          fetch(
            `https://graph.facebook.com/v21.0/${p.id}/scheduled_posts?fields=id,scheduled_publish_time,message&limit=10&access_token=${encodeURIComponent(pt)}`,
            { signal: AbortSignal.timeout(6000) },
          ).then((r) => r.json() as Promise<{ data?: Array<{ scheduled_publish_time?: number }> }>),
          fetch(
            `https://graph.facebook.com/v21.0/${p.id}/published_posts?fields=id,message,created_time,comments.summary(true),reactions.summary(true)&limit=3&access_token=${encodeURIComponent(pt)}`,
            { signal: AbortSignal.timeout(6000) },
          ).then((r) =>
            r.json() as Promise<{
              data?: Array<{
                message?: string;
                comments?: { summary?: { total_count?: number } };
                reactions?: { summary?: { total_count?: number } };
              }>;
            }>,
          ),
          fetch(
            `https://graph.facebook.com/v21.0/${p.id}/conversations?fields=id,unread_count&limit=10&access_token=${encodeURIComponent(pt)}`,
            { signal: AbortSignal.timeout(6000) },
          ).then((r) => r.json() as Promise<{ data?: Array<{ unread_count?: number }> }>),
        ]);

        let scheduledCount = 0;
        let nextScheduledAt: string | null = null;
        if (schedRes.status === 'fulfilled' && Array.isArray(schedRes.value.data)) {
          validDataCalls++;
          const list = schedRes.value.data;
          scheduledCount = list.length;
          const times = list
            .map((x) => x.scheduled_publish_time)
            .filter((t): t is number => typeof t === 'number' && t > 0)
            .sort((a, b) => a - b);
          if (times[0]) {
            nextScheduledAt = new Date(times[0] * 1000).toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            });
          }
        }

        let latestPostSummary: string | null = null;
        let latestPostReactions = 0;
        let latestPostComments = 0;
        if (pubRes.status === 'fulfilled' && Array.isArray(pubRes.value.data)) {
          validDataCalls++;
          if (pubRes.value.data[0]) {
            const top = pubRes.value.data[0];
            latestPostSummary = top.message ? top.message.replace(/\s+/g, ' ').slice(0, 70) : 'Recent post';
            latestPostReactions = top.reactions?.summary?.total_count ?? 0;
            latestPostComments = top.comments?.summary?.total_count ?? 0;
          }
        }

        let unreadMessages = 0;
        if (convRes.status === 'fulfilled' && Array.isArray(convRes.value.data)) {
          validDataCalls++;
          unreadMessages = convRes.value.data.reduce((sum, c) => sum + (c.unread_count ?? 0), 0);
        }

        return {
          id: p.id,
          name: p.name,
          fanCount: p.fan_count,
          scheduledCount,
          nextScheduledAt,
          latestPostSummary,
          latestPostReactions,
          latestPostComments,
          unreadMessages,
        };
      }),
    );

    if (usedStoredPageTokens && validDataCalls === 0) {
      return {
        connected: false,
        pages: [],
        summaryText:
          'Your Facebook token expired — paste a fresh Meta User Access Token in Pan Connect tab and click Save & Sync Pages.',
        error: accData.error?.message || 'Facebook session expired',
      };
    }

    const totalScheduled = summaries.reduce((s, p) => s + p.scheduledCount, 0);
    const totalUnread = summaries.reduce((s, p) => s + p.unreadMessages, 0);
    const summaryText =
      summaries.length === 0
        ? 'No Facebook Pages found on this account.'
        : `${summaries.length} Facebook Page${summaries.length === 1 ? '' : 's'}: ${totalScheduled} scheduled post${totalScheduled === 1 ? '' : 's'}, ${totalUnread} unread message${totalUnread === 1 ? '' : 's'}.`;

    return { connected: true, pages: summaries, summaryText };
  } catch (err) {
    return {
      connected: false,
      pages: [],
      summaryText: 'Could not reach Facebook Graph API right now.',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

/**
 * Official Meta Graph API reply for connected Facebook Pages (requires `pages_messaging` scope).
 * Note: Meta does NOT offer an official API for personal Facebook Messenger friend DMs.
 */
export async function sendFacebookPageReply(
  pageId: string,
  recipientPsid: string,
  messageText: string,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = loadConnectorsConfig();
  const userToken = cfg.facebook.userAccessToken || process.env.META_USER_TOKEN;
  if (!userToken) {
    return { ok: false, error: 'Connect your Meta User Access Token in Pan Connect tab first.' };
  }
  const text = messageText.trim();
  if (!pageId.trim() || !recipientPsid.trim() || !text) {
    return { ok: false, error: 'Missing pageId, recipientPsid, or messageText.' };
  }

  try {
    const accUrl = `https://graph.facebook.com/v21.0/me/accounts?fields=id,access_token&limit=25&access_token=${encodeURIComponent(userToken)}`;
    const accRes = await fetch(accUrl, { signal: AbortSignal.timeout(7000) });
    const accData = (await accRes.json()) as {
      data?: RawGraphAccount[];
      error?: { message?: string };
    };
    const page = accData.data?.find((p) => p.id === pageId.trim());
    const pageToken = page?.access_token;
    if (!pageToken) {
      return { ok: false, error: `Page ${pageId} not found or token lacks access.` };
    }

    const sendRes = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId.trim())}/messages?access_token=${encodeURIComponent(pageToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_type: 'RESPONSE',
          recipient: { id: recipientPsid.trim() },
          message: { text },
        }),
        signal: AbortSignal.timeout(7000),
      },
    );
    const sendData = (await sendRes.json()) as { message_id?: string; error?: { message?: string } };
    if (!sendRes.ok || sendData.error) {
      return {
        ok: false,
        error: sendData.error?.message || `Meta Page Messenger error (HTTP ${sendRes.status})`,
      };
    }
    return { ok: true, messageId: sendData.message_id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to reach Meta Graph API.',
    };
  }
}
