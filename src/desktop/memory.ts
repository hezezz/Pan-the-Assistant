import fs from 'node:fs';
import path from 'node:path';

export interface MemoryFact {
  id: string;
  note: string;
  savedAt: string;
}

export interface PanTask {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
  doneAt?: string;
}

export interface BriefingSchedule {
  enabled: boolean;
  timeHHMM: string;
  lastRunDate: string | null;
}

export interface ScheduledEvent {
  id: string;
  title: string;
  startIso: string;
  endIso: string;
  createdAt: string;
  notified?: boolean;
}

export interface MemoryStore {
  facts: MemoryFact[];
  tasks: PanTask[];
  events: ScheduledEvent[];
  briefing: BriefingSchedule;
}

const DATA_DIR = path.join('C:\\Pan the Assistant', '.pan-data');
const STORE_PATH = path.join(DATA_DIR, 'memory-store.json');
const LEGACY_MEM_PATH = path.join(DATA_DIR, 'memory.json');

function defaultStore(): MemoryStore {
  return {
    facts: [],
    tasks: [],
    events: [],
    briefing: {
      enabled: true,
      timeHHMM: '08:00',
      lastRunDate: null,
    },
  };
}

export function loadMemoryStore(): MemoryStore {
  const base = defaultStore();
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<MemoryStore>;
      return {
        facts: Array.isArray(parsed.facts) ? parsed.facts : [],
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        events: Array.isArray(parsed.events) ? parsed.events : [],
        briefing: {
          enabled: typeof parsed.briefing?.enabled === 'boolean' ? parsed.briefing.enabled : true,
          timeHHMM:
            typeof parsed.briefing?.timeHHMM === 'string' && /^\d{2}:\d{2}$/.test(parsed.briefing.timeHHMM)
              ? parsed.briefing.timeHHMM
              : '08:00',
          lastRunDate: typeof parsed.briefing?.lastRunDate === 'string' ? parsed.briefing.lastRunDate : null,
        },
      };
    }
    if (fs.existsSync(LEGACY_MEM_PATH)) {
      const legacy = JSON.parse(fs.readFileSync(LEGACY_MEM_PATH, 'utf8'));
      if (Array.isArray(legacy)) {
        base.facts = legacy
          .filter((x) => x && typeof x.note === 'string')
          .map((x, i) => ({
            id: `f-${Date.now()}-${i}`,
            note: x.note,
            savedAt: x.savedAt || new Date().toISOString(),
          }));
      }
    }
  } catch {
    // ignore corrupt store
  }
  return base;
}

export function saveMemoryStore(store: MemoryStore): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

export function addMemoryFact(note: string): MemoryFact {
  const store = loadMemoryStore();
  const entry: MemoryFact = {
    id: `f-${Date.now()}`,
    note: note.trim(),
    savedAt: new Date().toISOString(),
  };
  store.facts.unshift(entry);
  store.facts = store.facts.slice(0, 50);
  saveMemoryStore(store);
  return entry;
}

export function listMemoryFacts(): MemoryFact[] {
  return loadMemoryStore().facts;
}

export function addPanTask(title: string): PanTask {
  const store = loadMemoryStore();
  const task: PanTask = {
    id: `t-${Date.now()}`,
    title: title.trim(),
    done: false,
    createdAt: new Date().toISOString(),
  };
  store.tasks.unshift(task);
  store.tasks = store.tasks.slice(0, 50);
  saveMemoryStore(store);
  return task;
}

export function completePanTask(matchText: string): PanTask | null {
  const store = loadMemoryStore();
  const lower = matchText.trim().toLowerCase();
  const target = store.tasks.find(
    (t) => !t.done && (t.id === matchText || t.title.toLowerCase().includes(lower)),
  );
  if (!target) return null;
  target.done = true;
  target.doneAt = new Date().toISOString();
  saveMemoryStore(store);
  return target;
}

export function listPanTasks(includeDone = false): PanTask[] {
  const tasks = loadMemoryStore().tasks;
  return includeDone ? tasks : tasks.filter((t) => !t.done);
}

export function addScheduledEvent(title: string, startIso: string, endIso: string): ScheduledEvent {
  const store = loadMemoryStore();
  const ev: ScheduledEvent = {
    id: `ev-${Date.now()}`,
    title: title.trim() || 'Scheduled Event',
    startIso,
    endIso,
    createdAt: new Date().toISOString(),
    notified: false,
  };
  store.events.push(ev);
  store.events.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));
  store.events = store.events.slice(-60);
  saveMemoryStore(store);
  return ev;
}

export function listUpcomingEvents(now: Date = new Date()): ScheduledEvent[] {
  const cutoff = now.getTime() - 30 * 60_000;
  return loadMemoryStore().events.filter((e) => Date.parse(e.startIso) >= cutoff);
}

export function popDueScheduledEvents(now: Date = new Date()): ScheduledEvent[] {
  const store = loadMemoryStore();
  const nowMs = now.getTime();
  const due: ScheduledEvent[] = [];
  let changed = false;
  for (const ev of store.events) {
    if (ev.notified) continue;
    const startMs = Date.parse(ev.startIso);
    if (Number.isNaN(startMs)) continue;
    // Trigger within 2 minutes before start up to 15 minutes after start
    if (nowMs >= startMs - 2 * 60_000 && nowMs <= startMs + 15 * 60_000) {
      ev.notified = true;
      due.push(ev);
      changed = true;
    }
  }
  if (changed) saveMemoryStore(store);
  return due;
}

export function updateBriefingSchedule(patch: Partial<BriefingSchedule>): BriefingSchedule {
  const store = loadMemoryStore();
  store.briefing = { ...store.briefing, ...patch };
  saveMemoryStore(store);
  return store.briefing;
}

export function todayDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isScheduledBriefingDue(now: Date = new Date()): boolean {
  const { briefing } = loadMemoryStore();
  if (!briefing.enabled) return false;
  const today = todayDateKey(now);
  if (briefing.lastRunDate === today) return false;
  const [hh, mm] = briefing.timeHHMM.split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(hh) || Number.isNaN(mm)) return false;
  const curMins = now.getHours() * 60 + now.getMinutes();
  const targetMins = hh * 60 + mm;
  return curMins >= targetMins;
}
