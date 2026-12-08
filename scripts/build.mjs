import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

fs.mkdirSync(DIST, { recursive: true });

// 1. Bundle MCP server to dist/server.mjs
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: path.join(DIST, 'server.mjs'),
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});

// 1b. Bundle pure core exports for tests and desktop main
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/emotions.ts';
      export * from './src/quota.ts';
      export * from './src/companion.ts';
      export * from './src/desktop/jarvis-local.ts';
      export * from './src/desktop/voice.ts';
      export * from './src/desktop/stt.ts';
      export * from './src/desktop/ollama.ts';
      export * from './src/desktop/memory.ts';
      export * from './src/desktop/telemetry.ts';
      export * from './src/desktop/research.ts';
      export * from './src/desktop/connectors.ts';
      export * from './src/desktop/briefing.ts';
      export * from './src/desktop/skills.ts';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['msedge-tts', '@huggingface/transformers', 'onnxruntime-node'],
  outfile: path.join(DIST, 'core.mjs'),
});

// 2. Bundle UI script to IIFE in memory
const uiBuild = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'ui', 'app.ts')],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  minify: true,
  write: false,
});

const jsCode = uiBuild.outputFiles[0].text;
const cssCode = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'styles.css'), 'utf8');
const htmlTemplate = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'index.html'), 'utf8');
const spriteBase64 = fs
  .readFileSync(path.join(ROOT, 'assets', 'pan-emotions-transparent.png'))
  .toString('base64');
const spriteDataUri = `data:image/png;base64,${spriteBase64}`;

const finalHtml = htmlTemplate
  .replace('/*__INLINE_CSS__*/', () => cssCode)
  .replace('__PAN_SPRITE_DATA_URI__', () => spriteDataUri)
  .replace('/*__INLINE_JS__*/', () => jsCode);

const htmlPath = path.join(DIST, 'app.html');
fs.writeFileSync(htmlPath, finalHtml, 'utf8');

// 3. Bundle floating desktop companion UI (dist/pet.html)
const petBuild = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'desktop', 'renderer.ts')],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  minify: true,
  write: false,
});

const petJs = petBuild.outputFiles[0].text;
const petCss = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'pet.css'), 'utf8');
const petTemplate = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'pet.html'), 'utf8');

const finalPetHtml = petTemplate
  .replace('/*__PET_CSS__*/', () => petCss)
  .replace('__PAN_TRANSPARENT_DATA_URI__', () => spriteDataUri)
  .replace('/*__PET_JS__*/', () => petJs);

const petPath = path.join(DIST, 'pet.html');
fs.writeFileSync(petPath, finalPetHtml, 'utf8');

const sizeKb = (Buffer.byteLength(finalHtml, 'utf8') / 1024).toFixed(1);
const petKb = (Buffer.byteLength(finalPetHtml, 'utf8') / 1024).toFixed(1);
console.log(`Built dist/server.mjs, dist/app.html (${sizeKb} KB), and dist/pet.html (${petKb} KB)`);
