import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PLUGIN_NAME = 'pan-assistant';
const PLUGIN_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_NAME);

fs.mkdirSync(path.join(PLUGIN_DIR, 'dist'), { recursive: true });
fs.mkdirSync(path.join(PLUGIN_DIR, 'assets'), { recursive: true });

const pluginJson = {
  name: PLUGIN_NAME,
  version: '1.0.0',
  description: 'Pan — Antigravity companion, assistant, 30-emotion animator, voice Q&A, and quota tracker side panel.',
  logo: 'assets/logo.svg',
};

const mcpConfigJson = {
  mcpServers: {
    pan: {
      command: 'node',
      args: ['${PLUGIN_ROOT}/dist/server.mjs', '--data_dir=${PLUGIN_DATA}'],
    },
  },
};

fs.writeFileSync(path.join(PLUGIN_DIR, 'plugin.json'), JSON.stringify(pluginJson, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(PLUGIN_DIR, 'mcp_config.json'), JSON.stringify(mcpConfigJson, null, 2) + '\n', 'utf8');

fs.copyFileSync(path.join(ROOT, 'dist', 'server.mjs'), path.join(PLUGIN_DIR, 'dist', 'server.mjs'));
fs.copyFileSync(path.join(ROOT, 'dist', 'app.html'), path.join(PLUGIN_DIR, 'dist', 'app.html'));
fs.copyFileSync(path.join(ROOT, 'assets', 'logo.svg'), path.join(PLUGIN_DIR, 'assets', 'logo.svg'));

console.log(`Installed Antigravity plugin to: ${PLUGIN_DIR}`);
