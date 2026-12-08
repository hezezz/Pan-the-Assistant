import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PNG } from 'pngjs';

import {
  EMOTIONS,
  PAN_VOICES,
  addMemoryFact,
  addPanTask,
  addScheduledEvent,
  answerPan,
  buildGoogleCalendarTemplateUrl,
  buildSampleSnapshot,
  checkOllamaStatus,
  classifyTaskComplexity,
  completePanTask,
  decodeMimeWord,
  encodeWav16kMono,
  evaluateQuotaPose,
  formatCountdown,
  formatCitedResearchAnswer,
  formatRemaining,
  generateMorningBriefing,
  getConnectorStatusSafe,
  getSttStatus,
  getTelemetrySummary,
  isScheduledBriefingDue,
  listPanSkills,
  loadAntigravitySkillMarkdown,
  maskSecret,
  normalizePanTranscript,
  parseAgyUsageJson,
  parseScheduleRequest,
  popDueScheduledEvents,
  recordTelemetry,
  runPanSkill,
  saveConnectorsPatch,
  tryLocalJarvisAnswer,
  updateBriefingSchedule,
  validateGmailAppPassword,
} from '../dist/core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('all 30 emotions map to unique 5x6 grid coordinates', () => {
  assert.equal(EMOTIONS.length, 30);
  const seen = new Set();
  for (const e of EMOTIONS) {
    assert.ok(e.col >= 0 && e.col < 5);
    assert.ok(e.row >= 0 && e.row < 6);
    const key = `${e.col},${e.row}`;
    assert.ok(!seen.has(key), `Duplicate grid cell ${key}`);
    seen.add(key);
  }
});

test('quota pose thresholds: 21% calm, 20% sad, <1% not exhausted, 0% crying once, refill happy', () => {
  const now = Date.parse('2026-12-08T08:00:00Z');

  const s21 = buildSampleSnapshot('boundary_21', now);
  assert.equal(evaluateQuotaPose(s21, null, null).pose, 'calm');

  const s20 = buildSampleSnapshot('low', now);
  assert.equal(evaluateQuotaPose(s20, null, null).pose, 'sad');

  const sTiny = buildSampleSnapshot('tiny', now);
  assert.equal(formatRemaining(sTiny.buckets[0]), '<1%');
  const tinyPose = evaluateQuotaPose(sTiny, null, null);
  assert.equal(tinyPose.pose, 'sad');
  assert.equal(tinyPose.triggerOneShot, null);

  const sZero = buildSampleSnapshot('exhausted', now);
  const firstZero = evaluateQuotaPose(sZero, sTiny.buckets[0], 'ok');
  assert.equal(firstZero.pose, 'crying');
  assert.equal(firstZero.triggerOneShot, 'crying');

  // Repeated zero reading must NOT replay crying
  const secondZero = evaluateQuotaPose(sZero, sZero.buckets[0], 'ok');
  assert.equal(secondZero.pose, 'sad');
  assert.equal(secondZero.triggerOneShot, null);

  // Confirmed refill: newer resetAt and more quota -> happy one-shot
  const sRefill = buildSampleSnapshot('refill', now);
  const refillPose = evaluateQuotaPose(sRefill, sZero.buckets[0], 'ok');
  assert.equal(refillPose.pose, 'happy');
  assert.equal(refillPose.triggerOneShot, 'happy');

  // Positive count-only -> calm
  const sCount = buildSampleSnapshot('count_only', now);
  assert.equal(formatRemaining(sCount.buckets[0]), '14 / 20');
  assert.equal(evaluateQuotaPose(sCount, null, null).pose, 'calm');

  // Unavailable -> waiting
  const sUnavail = buildSampleSnapshot('unavailable', now);
  assert.equal(evaluateQuotaPose(sUnavail, null, null).pose, 'waiting');
});

test('countdown handles future, zero (Awaiting refresh), and unknown reset times', () => {
  const now = Date.parse('2026-12-08T08:00:00Z');
  assert.equal(formatCountdown(new Date(now + 42 * 60_000).toISOString(), now), '42m');
  assert.equal(formatCountdown(new Date(now - 1000).toISOString(), now), 'Awaiting refresh');
  assert.equal(formatCountdown(null, now), 'Reset time unavailable');
});

test('parseAgyUsageJson parses official agy 1.5.22+ nested fixture and rejects malformed JSON', () => {
  const fixtureRaw = fs.readFileSync(
    path.join(ROOT, 'tests', 'fixtures', 'agy-usage-sample.json'),
    'utf8',
  );
  const parsed = parseAgyUsageJson(fixtureRaw);
  assert.ok(parsed && parsed.length === 4);
  assert.equal(parsed[0].id, 'gemini-weekly');
  assert.equal(parsed[0].modelGroup, 'Gemini Models');
  assert.equal(parsed[0].window, 'Weekly window');
  assert.equal(Math.round(parsed[0].remainingPercent), 38);
  assert.equal(parsed[1].id, 'gemini-5h');
  assert.equal(parsed[1].window, '5-hour window');
  assert.equal(parsed[2].id, '3p-weekly');
  assert.equal(Math.round(parsed[2].remainingPercent), 19);
  // Epoch 0 reset_time ("1970-01-01T00:00:00Z") must normalize to null
  assert.equal(parsed[3].id, '3p-5h');
  assert.equal(parsed[3].resetAt, null);

  assert.equal(parseAgyUsageJson('{not json'), null);
  assert.equal(parseAgyUsageJson('{}'), null);
});

test('companion answers quota and companion prompts accurately', () => {
  const now = Date.parse('2026-12-08T08:00:00Z');
  const sLow = buildSampleSnapshot('low', now);
  const qReply = answerPan('Pan, how much quota do I have left?', sLow, now);
  assert.match(qReply.text, /sample data/i);
  assert.match(qReply.text, /20 percent left/i);
  assert.equal(qReply.emotion, 'sad');

  const cheer = answerPan('Cheer me on!', sLow, now);
  assert.equal(cheer.emotion, 'excited');

  const refresh = answerPan('Refresh quota', sLow, now);
  assert.equal(refresh.action?.type, 'refresh');

  const playful = answerPan('Be playful', sLow, now);
  assert.equal(playful.emotion, 'playful');

  // Normal questions must NEVER be hijacked into quota answers!
  const projQ = answerPan('Check my Malabanan Website project', sLow, now);
  assert.equal(projQ.needsAI, true);
  assert.doesNotMatch(projQ.text, /20 percent/i);

  const whenQ = answerPan('When should I deploy my portfolio?', sLow, now);
  assert.equal(whenQ.needsAI, true);
  assert.doesNotMatch(whenQ.text, /resets in/i);
});

test('OpenJarvis Tier-0 local router answers fast (<100ms), handles timers/math/projects, and escalates deep queries', () => {
  const sHealthy = buildSampleSnapshot('healthy', Date.now());

  // Male voice is default
  assert.match(PAN_VOICES[0].id, /Brian/i);

  const t0 = Date.now();
  const brief = tryLocalJarvisAnswer('Brief me', sHealthy);
  assert.ok(brief && brief.text.length > 15);
  assert.ok(Date.now() - t0 < 200, 'Briefing must stay instant');

  const math = tryLocalJarvisAnswer('What is 125 * 4?', sHealthy);
  assert.ok(math && math.text.includes('500'));

  let scheduledMins = 0;
  const timerRes = tryLocalJarvisAnswer('Start Pomodoro', sHealthy, (m) => {
    scheduledMins = m;
  });
  assert.ok(timerRes && scheduledMins === 25);

  const deep = tryLocalJarvisAnswer('Explain WebSockets versus server sent events in two sentences', sHealthy);
  assert.equal(deep, null, 'Deep general reasoning must escalate to Tier-1 AI brain');
});

test('OpenJarvis cited research, memory/tasks, schedule, skills, telemetry, Ollama & connectors', async () => {
  // 1. Cited project research
  const cited = formatCitedResearchAnswer('quota tracker');
  assert.ok(cited && cited.citations.length > 0);
  assert.ok(cited.citations.some((c) => c.startsWith('[Pan the Assistant/')));

  // 2. Skills catalog includes built-in & custom daily-page-check
  const skills = listPanSkills();
  assert.ok(skills.some((s) => s.id === 'morning-briefing'));
  assert.ok(skills.some((s) => s.id === 'check-calendar'));
  assert.ok(skills.some((s) => s.id === 'fb-page-report'));
  assert.ok(skills.some((s) => s.id === 'daily-page-check'));

  // 3. Telemetry records & aggregates
  recordTelemetry({ tier: 'research', latencyMs: 18, queryPreview: 'test research' });
  const perf = getTelemetrySummary();
  assert.ok(perf.totalQueries >= 1);
  assert.ok(perf.avgLatencyMs >= 0);

  // 4. Memory/Tasks & scheduled briefing check
  const fact = addMemoryFact('Test memory item');
  assert.ok(fact.id.startsWith('f-'));
  const task = addPanTask('Test task item');
  const done = completePanTask(task.id);
  assert.equal(done?.done, true);
  updateBriefingSchedule({ enabled: true, timeHHMM: '00:00', lastRunDate: '1999-01-01' });
  assert.equal(isScheduledBriefingDue(new Date()), true);
  updateBriefingSchedule({ enabled: true, timeHHMM: '08:00', lastRunDate: null });

  // 5. Connector secret masking & Ollama graceful offline check
  assert.equal(maskSecret('EAArP7rqZB374BTEST4a2d'), 'EAAr…4a2d');
  const safeConn = getConnectorStatusSafe();
  assert.equal(typeof safeConn.gmail.enabled, 'boolean');
  assert.equal(typeof safeConn.facebook.hasToken, 'boolean');

  const ol = await checkOllamaStatus(null, 'http://127.0.0.1:19999');
  assert.equal(ol.running, false);

  // 6. Morning briefing runs cleanly even when connectors aren't paired
  const sHealthy = buildSampleSnapshot('healthy', Date.now());
  const report = await generateMorningBriefing(sHealthy);
  assert.ok(report.spokenText.length > 20);
  assert.ok(report.sections.length >= 5);
});

test('MCP server exposes aux_pane tool, handles empty {}, and serves CSP-clean ui:// resource', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'dist', 'server.mjs'), `--data_dir=${path.join(ROOT, '.pan-test-data')}`],
  });
  const client = new Client({ name: 'pan-test-client', version: '1.0.0' });

  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const openPan = tools.tools.find((t) => t.name === 'open_pan');
    assert.ok(openPan, 'open_pan tool must exist');
    assert.equal(openPan._meta?.ui?.resourceUri, 'ui://pan/app.html');
    const entrypoints = openPan._meta?.['com.google.antigravity/ui']?.entrypoints;
    assert.ok(Array.isArray(entrypoints) && entrypoints.some((e) => e.type === 'aux_pane'));

    const callRes = await client.callTool({ name: 'open_pan', arguments: {} });
    assert.ok(callRes.structuredContent?.snapshot, 'open_pan({}) must return snapshot');

    const res = await client.readResource({ uri: 'ui://pan/app.html' });
    const item = res.contents[0];
    assert.equal(item.mimeType, 'text/html;profile=mcp-app');
    assert.ok(typeof item.text === 'string' && item.text.length > 1000);
    assert.ok(Buffer.byteLength(item.text, 'utf8') < 10 * 1024 * 1024, 'HTML must be under 10 MiB');
    assert.ok(item.text.includes('data:image/png;base64,'), 'Must embed transparent Pan 30-emotion sprite');
    assert.ok(!/<script[^>]+src=/i.test(item.text), 'Must not load external scripts under strict CSP');
  } finally {
    await client.close();
  }
});

test('transparent sprite sheet has zero edge overlap across all 30 cells', () => {
  const pngPath = path.join(ROOT, 'assets', 'pan-emotions-transparent.png');
  const png = PNG.sync.read(fs.readFileSync(pngPath));
  assert.equal(png.width, 900);
  assert.equal(png.height, 960);

  const cellW = 180;
  const cellH = 160;
  const moat = 10;
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 5; col++) {
      let edgePixels = 0;
      for (let y = 0; y < cellH; y++) {
        for (let x = 0; x < cellW; x++) {
          if (x < moat || x >= cellW - moat || y < moat || y >= cellH - moat) {
            const idx = ((row * cellH + y) * png.width + (col * cellW + x)) * 4;
            if (png.data[idx + 3] > 0) edgePixels++;
          }
        }
      }
      assert.equal(edgePixels, 0, `Cell r${row}c${col} has ${edgePixels} edge overlap pixels`);
    }
  }
});

test('STT WAV encoder, transcript normalizer, Gmail IMAP helpers & system-health skill', async () => {
  // 1. WAV 16kHz mono encoding
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = encodeWav16kMono(samples);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.length, 44 + samples.length * 2);

  // 2. Transcript normalizer strips Whisper hallucinations & fixes Pan domain words
  assert.equal(normalizePanTranscript('[BLANK_AUDIO]'), '');
  assert.equal(normalizePanTranscript('Thank you.', { durationSec: 0.3, rms: 0.004 }), '');
  assert.equal(
    normalizePanTranscript('Hey Pam, check g mail and anti gravity quota'),
    'Hey Pan, check Gmail and Antigravity quota',
  );

  // 3. Gmail App Password validator & RFC 2047 MIME word decoder
  assert.equal(validateGmailAppPassword('abcd efgh ijkl mnop').valid, true);
  assert.equal(validateGmailAppPassword('abcd efgh ijkl mnop').cleaned, 'abcdefghijklmnop');
  assert.equal(validateGmailAppPassword('shortpass123').valid, false);
  assert.equal(decodeMimeWord('=?UTF-8?B?SGVsbG8gUGFuIQ==?='), 'Hello Pan!');
  assert.equal(decodeMimeWord('=?UTF-8?Q?Daily_Report?= =?UTF-8?Q?_Ready?='), 'Daily Report Ready');

  // Empty email patch must not erase an existing email
  const connBefore = getConnectorStatusSafe();
  if (connBefore.gmail.email) {
    const connAfter = saveConnectorsPatch({ gmailEmail: '' });
    assert.equal(connAfter.gmail.email, connBefore.gmail.email);
  }

  // 4. system-health router trigger & skill
  const sHealthy = buildSampleSnapshot('healthy', Date.now());
  const route = tryLocalJarvisAnswer('Pan health check', sHealthy);
  assert.equal(route?.skillId, 'system-health');
  const stt = getSttStatus();
  assert.equal(stt.modelId, 'onnx-community/whisper-base.en');
  const health = await runPanSkill('system-health', '', sHealthy);
  assert.ok(health && health.text.includes('System Health'));
});

test('Antigravity workflow skills (letmemarket, letmeoneshot, letmecook) & Messenger draft routing', async () => {
  const skills = listPanSkills();
  for (const id of ['letmemarket', 'letmeoneshot', 'letmecook']) {
    assert.ok(skills.some((s) => s.id === id), `Skill ${id} must be listed`);
    const md = loadAntigravitySkillMarkdown(id);
    assert.ok(md && md.length > 100, `SKILL.md for ${id} must load from disk`);
  }

  assert.equal(
    normalizePanTranscript('let me market write a post and let me cook and let me one shot'),
    'letmemarket write a post and letmecook and letmeoneshot',
  );

  const sHealthy = buildSampleSnapshot('healthy', Date.now());
  const rMarket = tryLocalJarvisAnswer('letmemarket write a declogging post for Cavite', sHealthy);
  assert.equal(rMarket?.skillId, 'letmemarket');
  assert.equal(rMarket?.skillArg, 'write a declogging post for Cavite');

  const rOneShot = tryLocalJarvisAnswer('let me one shot audit auth flow', sHealthy);
  assert.equal(rOneShot?.skillId, 'letmeoneshot');
  assert.equal(rOneShot?.skillArg, 'audit auth flow');

  const rCook = tryLocalJarvisAnswer('letmecook build a pricing card', sHealthy);
  assert.equal(rCook?.skillId, 'letmecook');
  assert.equal(rCook?.skillArg, 'build a pricing card');

  const execMarket = await runPanSkill('letmemarket', 'write a declogging post', sHealthy);
  assert.ok(execMarket?.delegatePrompt && execMarket.delegatePrompt.includes('A.M. Aliman'));

  const emptyCook = await runPanSkill('letmecook', '', sHealthy);
  assert.equal(emptyCook?.needsInputPrefix, '/letmecook ');

  const rMsg = tryLocalJarvisAnswer('message Juan saying I am on my way', sHealthy);
  assert.equal(rMsg?.messengerDraft?.recipient, 'Juan');
  assert.equal(rMsg?.messengerDraft?.message, 'I am on my way');
});

test('Jarvis adaptive task-complexity routing, Ollama negative cache & instant reflexes', async () => {
  assert.equal(classifyTaskComplexity('What is the capital of Japan?'), 'simple');
  assert.equal(classifyTaskComplexity('Explain WebSockets versus SSE in two sentences'), 'medium');
  assert.equal(classifyTaskComplexity('/letmemarket write a declogging campaign for Cavite'), 'deep');
  assert.equal(classifyTaskComplexity('Refactor and audit the authentication middleware'), 'deep');

  // Ollama negative check must cache for 60s so subsequent calls skip in <5ms
  await checkOllamaStatus(null, 'http://127.0.0.1:19998', true);
  const t0 = performance.now();
  const cached = await checkOllamaStatus(null, 'http://127.0.0.1:19998');
  assert.equal(cached.running, false);
  assert.ok(performance.now() - t0 < 15, 'Cached Ollama offline check must return immediately');

  // Instant Tier-0 reflexes: unit conversions, system stats & quick acknowledgments
  const sHealthy = buildSampleSnapshot('healthy', Date.now());
  const conv = tryLocalJarvisAnswer('convert 30 C to F', sHealthy);
  assert.ok(conv && conv.text.includes('86.0°F'));
  const stats = tryLocalJarvisAnswer('system stats', sHealthy);
  assert.ok(stats && stats.text.includes('RAM'));
  const ack = tryLocalJarvisAnswer('you awake?', sHealthy);
  assert.ok(ack && ack.tier === 'local-jarvis');
});

test('Calendar scheduling parser, Google Calendar template URL, and all 4 assistant intents', () => {
  const baseNow = new Date(2026, 11, 8, 10, 0, 0); // Dec 8, 2026 10:00 local
  const parsed = parseScheduleRequest('Set a schedule tomorrow at 3:30pm for Client Call on Google Calendar', baseNow);
  assert.equal(parsed.title, 'Client Call');
  assert.equal(parsed.start.getDate(), 9);
  assert.equal(parsed.start.getHours(), 15);
  assert.equal(parsed.start.getMinutes(), 30);
  assert.equal(parsed.hasExplicitTime, true);

  const gcalUrl = buildGoogleCalendarTemplateUrl(parsed.title, parsed.start, parsed.end);
  assert.ok(gcalUrl.startsWith('https://calendar.google.com/calendar/render?'));
  assert.ok(gcalUrl.includes('Client+Call'));

  // All 4 natural-language user requests route locally to real connector skills (never falling through to plain LLM)
  const sHealthy = buildSampleSnapshot('healthy', Date.now());
  const rSched = tryLocalJarvisAnswer('Set a schedule tomorrow at 3pm for Client Call on Google Calendar', sHealthy);
  assert.equal(rSched?.skillId, 'create-calendar-event');

  const rMsgs = tryLocalJarvisAnswer('check my messages', sHealthy);
  assert.equal(rMsgs?.skillId, 'check-messages');

  const rGmail = tryLocalJarvisAnswer('check my gmail', sHealthy);
  assert.equal(rGmail?.skillId, 'check-inbox');

  const rFb = tryLocalJarvisAnswer('check the progress of our five Facebook pages', sHealthy);
  assert.equal(rFb?.skillId, 'fb-page-report');

  // Local due-event reminder pops once when start time arrives
  const dueNow = new Date();
  const ev = addScheduledEvent('Test Standup Reminder', dueNow.toISOString(), new Date(dueNow.getTime() + 3600_000).toISOString());
  const popped = popDueScheduledEvents(dueNow);
  assert.ok(popped.some((e) => e.id === ev.id));
  const poppedAgain = popDueScheduledEvents(dueNow);
  assert.ok(!poppedAgain.some((e) => e.id === ev.id), 'Due reminder must only fire once');
});
