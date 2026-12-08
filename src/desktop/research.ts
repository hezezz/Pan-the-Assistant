import fs from 'node:fs';
import path from 'node:path';

export interface ResearchHit {
  project: string;
  relativePath: string;
  fullPath: string;
  line: number;
  snippet: string;
  score: number;
}

const SEARCH_EXTS = new Set([
  '.md',
  '.txt',
  '.json',
  '.ts',
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.css',
  '.py',
  '.yaml',
  '.yml',
]);
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.pan-data',
  '.pan-test-data',
  '__pycache__',
  '.venv',
]);
const MAX_FILE_BYTES = 200_000;
const MAX_FILES_SCANNED = 350;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'about',
  'what',
  'where',
  'when',
  'how',
  'does',
  'that',
  'this',
  'from',
  'into',
  'your',
  'have',
  'find',
  'search',
  'research',
  'docs',
  'files',
  'code',
  'project',
  'projects',
  'pan',
  'please',
  'can',
  'you',
  'show',
  'tell',
  'check',
  'look',
]);

function getSearchRoots(): Array<{ name: string; dir: string }> {
  const roots: Array<{ name: string; dir: string }> = [];
  if (fs.existsSync('C:\\Pan the Assistant')) {
    roots.push({ name: 'Pan the Assistant', dir: 'C:\\Pan the Assistant' });
  }
  const agyFiles = 'C:\\Antigravity Files';
  if (fs.existsSync(agyFiles)) {
    try {
      for (const e of fs.readdirSync(agyFiles, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.')) {
          roots.push({ name: e.name, dir: path.join(agyFiles, e.name) });
        }
      }
    } catch {
      // ignore
    }
  }
  return roots;
}

function collectFiles(dir: string, depth: number, out: string[]): void {
  if (depth > 3 || out.length >= MAX_FILES_SCANNED) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= MAX_FILES_SCANNED) break;
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      collectFiles(full, depth + 1, out);
    } else if (SEARCH_EXTS.has(path.extname(e.name).toLowerCase())) {
      out.push(full);
    }
  }
}

export function searchProjectDocs(query: string, maxResults = 4): ResearchHit[] {
  const terms = query
    .toLowerCase()
    .replace(/[^a-z0-9_.\-\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  if (terms.length === 0) return [];

  const roots = getSearchRoots();
  const hits: ResearchHit[] = [];

  for (const root of roots) {
    const files: string[] = [];
    collectFiles(root.dir, 0, files);

    for (const filePath of files) {
      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
        if (stat.size > MAX_FILE_BYTES || stat.size === 0) continue;
      } catch {
        continue;
      }

      const rel = path.relative(root.dir, filePath).replace(/\\/g, '/');
      let content: string;
      try {
        content = fs.readFileSync(filePath, 'utf8');
      } catch {
        continue;
      }

      const lowerContent = content.toLowerCase();
      let fileScore = 0;
      for (const t of terms) {
        if (rel.toLowerCase().includes(t)) fileScore += 3;
        if (lowerContent.includes(t)) fileScore += 2;
      }
      if (fileScore === 0) continue;

      const lines = content.split(/\r?\n/);
      let bestLine = 1;
      let bestLineScore = -1;
      let bestSnippet = '';

      for (let i = 0; i < lines.length; i++) {
        const lineLower = lines[i].toLowerCase();
        let ls = 0;
        for (const t of terms) {
          if (lineLower.includes(t)) ls += 2;
        }
        if (ls > bestLineScore) {
          bestLineScore = ls;
          bestLine = i + 1;
          bestSnippet = lines[i].trim().slice(0, 140);
        }
      }

      if (bestLineScore > 0 || fileScore >= 3) {
        hits.push({
          project: root.name,
          relativePath: rel,
          fullPath: filePath,
          line: bestLine,
          snippet: bestSnippet || lines[0]?.trim().slice(0, 140) || rel,
          score: fileScore + Math.max(0, bestLineScore),
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, maxResults);
}

export function readProjectFileByName(fileQuery: string): { citation: string; preview: string } | null {
  const q = fileQuery.toLowerCase().trim();
  if (!q) return null;

  for (const root of getSearchRoots()) {
    const files: string[] = [];
    collectFiles(root.dir, 0, files);
    const match = files.find((f) => {
      const base = path.basename(f).toLowerCase();
      const rel = path.relative(root.dir, f).replace(/\\/g, '/').toLowerCase();
      return base === q || rel.endsWith(q) || base.includes(q);
    });
    if (match) {
      try {
        const text = fs.readFileSync(match, 'utf8');
        const lines = text.split(/\r?\n/).slice(0, 22);
        const rel = path.relative(root.dir, match).replace(/\\/g, '/');
        return {
          citation: `${root.name}/${rel}:1-${lines.length}`,
          preview: lines.join('\n').slice(0, 600),
        };
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function formatCitedResearchAnswer(query: string): { text: string; citations: string[] } | null {
  const hits = searchProjectDocs(query, 3);
  if (hits.length === 0) return null;

  const citations = hits.map((h) => `[${h.project}/${h.relativePath}:${h.line}]`);
  const top = hits[0];
  const others = hits
    .slice(1)
    .map((h) => `${h.project}/${h.relativePath}:${h.line}`)
    .join(', ');
  const summary = `I found ${hits.length} matching reference${hits.length === 1 ? '' : 's'}. Top match in ${top.project}/${top.relativePath} line ${top.line}: "${top.snippet.replace(/"/g, "'")}"${others ? `. Also see ${others}.` : '.'}`;

  return { text: summary, citations };
}
