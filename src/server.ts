import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { answerPan } from './companion.js';
import { generateMorningBriefing } from './desktop/briefing.js';
import {
  QuotaService,
  type QuotaMode,
  type QuotaSnapshot,
  type SampleScenarioId,
  buildSampleSnapshot,
  formatCountdown,
  formatRemaining,
} from './quota.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://pan/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

const SCENARIO_IDS = [
  'healthy',
  'boundary_21',
  'low',
  'tiny',
  'exhausted',
  'refill',
  'count_only',
  'unavailable',
] as const;

interface PanPrefs {
  mode: QuotaMode;
  scenario: SampleScenarioId;
  selectedBucketId: string | null;
  speakReplies: boolean;
}

function parseDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data_dir=')) {
      return arg.slice('--data_dir='.length);
    }
  }
  return process.env.PAN_DATA_DIR || path.join(__dirname, '..', '.pan-data');
}

const DATA_DIR = parseDataDir();
const PREFS_PATH = path.join(DATA_DIR, 'prefs.json');

function loadPrefs(): PanPrefs {
  const defaults: PanPrefs = {
    mode: 'live',
    scenario: 'healthy',
    selectedBucketId: null,
    speakReplies: true,
  };
  try {
    if (!fs.existsSync(PREFS_PATH)) return defaults;
    const parsed = JSON.parse(fs.readFileSync(PREFS_PATH, 'utf8')) as Partial<PanPrefs>;
    return {
      mode: parsed.mode === 'live' ? 'live' : 'sample',
      scenario: SCENARIO_IDS.includes(parsed.scenario as SampleScenarioId)
        ? (parsed.scenario as SampleScenarioId)
        : defaults.scenario,
      selectedBucketId: typeof parsed.selectedBucketId === 'string' ? parsed.selectedBucketId : null,
      speakReplies: typeof parsed.speakReplies === 'boolean' ? parsed.speakReplies : true,
    };
  } catch {
    return defaults;
  }
}

function savePrefs(prefs: PanPrefs): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PREFS_PATH, JSON.stringify(prefs, null, 2), 'utf8');
  } catch {
    // Non-fatal if storage directory is read-only
  }
}

function loadAppHtml(): string {
  const candidates = [
    process.env.PAN_APP_HTML,
    path.join(__dirname, 'app.html'),
    path.join(__dirname, '..', 'dist', 'app.html'),
  ].filter((p): p is string => Boolean(p));

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8');
    }
  }
  return '<!doctype html><html><body><p>Pan UI bundle not built yet. Run npm run build.</p></body></html>';
}

function summarizeSnapshot(snapshot: QuotaSnapshot): string {
  const modeLabel = snapshot.mode === 'sample' ? '[Sample data]' : '[Live]';
  if (snapshot.status === 'unavailable' || snapshot.buckets.length === 0) {
    return `${modeLabel} Quota unavailable.${snapshot.statusReason ? ' ' + snapshot.statusReason : ''}`;
  }
  const bucket =
    snapshot.buckets.find((b) => b.id === snapshot.selectedBucketId) ?? snapshot.buckets[0];
  const stale = snapshot.status === 'stale' ? ' (Stale data)' : '';
  return `${modeLabel}${stale} ${bucket.modelGroup} (${bucket.window}): ${formatRemaining(bucket)} remaining, reset: ${formatCountdown(bucket.resetAt)}.`;
}

export function createPanServer(): McpServer {
  const server = new McpServer({
    name: 'pan-quota-tracker',
    version: '1.0.0',
  });

  const quotaService = new QuotaService();
  let prefs = loadPrefs();
  let currentSnapshot: QuotaSnapshot = buildSampleSnapshot(
    prefs.scenario,
    Date.now(),
    prefs.selectedBucketId,
  );

  async function resolveSnapshot(opts?: {
    mode?: QuotaMode;
    scenario?: SampleScenarioId;
    selectedBucketId?: string | null;
    speakReplies?: boolean;
  }): Promise<QuotaSnapshot> {
    if (opts?.mode) prefs.mode = opts.mode;
    if (opts?.scenario) prefs.scenario = opts.scenario;
    if (opts?.selectedBucketId !== undefined) prefs.selectedBucketId = opts.selectedBucketId;
    if (opts?.speakReplies !== undefined) prefs.speakReplies = opts.speakReplies;

    if (prefs.mode === 'live') {
      currentSnapshot = await quotaService.fetchLive(prefs.selectedBucketId);
    } else {
      currentSnapshot = buildSampleSnapshot(prefs.scenario, Date.now(), prefs.selectedBucketId);
    }

    if (currentSnapshot.selectedBucketId) {
      prefs.selectedBucketId = currentSnapshot.selectedBucketId;
    }
    savePrefs(prefs);
    return currentSnapshot;
  }

  server.registerResource(
    'pan-app',
    APP_URI,
    {
      title: 'Pan · Quota tracker',
      description: 'Interactive side panel for Pan companion, 30 emotions, voice Q&A, and Antigravity quota tracking.',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: loadAppHtml(),
        },
      ],
    }),
  );

  server.registerTool(
    'open_pan',
    {
      title: 'Pan · Quota tracker',
      description: 'Open Pan in the Antigravity side panel to track quota, interact with Pan, and preview all 30 emotions.',
      inputSchema: {
        mode: z.enum(['sample', 'live']).optional(),
        scenario: z.enum(SCENARIO_IDS).optional(),
        bucketId: z.string().optional(),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Pan · Quota tracker' },
          ],
        },
      },
    },
    async (args) => {
      const snapshot = await resolveSnapshot({
        mode: args?.mode,
        scenario: args?.scenario,
        selectedBucketId: args?.bucketId,
      });
      return {
        content: [{ type: 'text', text: summarizeSnapshot(snapshot) }],
        structuredContent: {
          snapshot,
          prefs,
        },
      };
    },
  );

  server.registerTool(
    'get_pan_quota',
    {
      title: 'Get Pan quota status',
      description: 'Read-only quota status for Antigravity conversation and Voice mode. Never switches live errors to sample data.',
      inputSchema: {
        mode: z.enum(['sample', 'live']).optional(),
        scenario: z.enum(SCENARIO_IDS).optional(),
        bucketId: z.string().optional(),
      },
    },
    async (args: { mode?: QuotaMode; scenario?: SampleScenarioId; bucketId?: string } = {}) => {
      const snapshot = await resolveSnapshot({
        mode: args.mode,
        scenario: args.scenario,
        selectedBucketId: args.bucketId,
      });
      return {
        content: [{ type: 'text', text: summarizeSnapshot(snapshot) }],
        structuredContent: {
          snapshot,
          prefs,
        },
      };
    },
  );

  server.registerTool(
    'pan_refresh_quota',
    {
      title: 'Refresh Pan quota',
      description: 'App-only tool to refresh quota or switch mode/scenario/bucket.',
      inputSchema: {
        mode: z.enum(['sample', 'live']).optional(),
        scenario: z.enum(SCENARIO_IDS).optional(),
        bucketId: z.string().optional(),
        speakReplies: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const snapshot = await resolveSnapshot({
        mode: args?.mode,
        scenario: args?.scenario,
        selectedBucketId: args?.bucketId,
        speakReplies: args?.speakReplies,
      });
      return {
        content: [{ type: 'text', text: summarizeSnapshot(snapshot) }],
        structuredContent: {
          snapshot,
          prefs,
        },
      };
    },
  );

  server.registerTool(
    'pan_ask',
    {
      title: 'Ask Pan',
      description: 'App-only tool to ask Pan a spoken or typed question using current quota data.',
      inputSchema: {
        question: z.string().min(1).max(500),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async ({ question }) => {
      const reply = answerPan(question, currentSnapshot);
      if (reply.action?.type === 'refresh') {
        await resolveSnapshot({});
      } else if (reply.action?.type === 'select_bucket' && reply.action.bucketId) {
        await resolveSnapshot({ selectedBucketId: reply.action.bucketId });
      }
      return {
        content: [{ type: 'text', text: reply.text }],
        structuredContent: {
          reply,
          snapshot: currentSnapshot,
        },
      };
    },
  );

  server.registerTool(
    'pan_morning_briefing',
    {
      title: 'Run Pan Morning Briefing',
      description: 'Generate Pan daily briefing across Gmail inbox, Facebook Pages, Antigravity quota, active projects, and open tasks.',
      inputSchema: {},
    },
    async () => {
      const snapshot = await resolveSnapshot({});
      const report = await generateMorningBriefing(snapshot);
      return {
        content: [{ type: 'text', text: report.spokenText }],
        structuredContent: {
          report,
          snapshot,
        },
      };
    },
  );

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const server = createPanServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
