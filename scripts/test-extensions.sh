#!/bin/bash
# Focused tests for extension resolver branches.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

node "$ROOT_DIR/scripts/test-extension-schema.mjs"

ROOT_DIR="$ROOT_DIR" node --input-type=module <<'EOF'
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { resolveNpmCommand } = await import(pathToFileURL(path.join(process.env.ROOT_DIR, 'dist/core/extensions.js')).href);

function createPathExists(paths) {
  const existingPaths = new Set(paths);
  return async targetPath => existingPaths.has(targetPath);
}

const execPath = path.join('runtime', 'bin', 'node.exe');
const firstCandidate = path.join(path.dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const secondCandidate = path.resolve(path.dirname(execPath), '..', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const thirdCandidate = path.resolve(path.dirname(execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');

assert.deepEqual(
  await resolveNpmCommand({
    platform: 'win32',
    execPath,
    pathEnv: '',
    pathExists: createPathExists([firstCandidate]),
  }),
  { command: execPath, argsPrefix: [firstCandidate] },
  'resolveNpmCommand must prefer npm-cli.js adjacent to the current node binary',
);

assert.deepEqual(
  await resolveNpmCommand({
    platform: 'win32',
    execPath,
    pathEnv: '',
    pathExists: createPathExists([secondCandidate]),
  }),
  { command: execPath, argsPrefix: [secondCandidate] },
  'resolveNpmCommand must fall back to ../node_modules/npm/bin/npm-cli.js',
);

assert.deepEqual(
  await resolveNpmCommand({
    platform: 'win32',
    execPath,
    pathEnv: '',
    pathExists: createPathExists([thirdCandidate]),
  }),
  { command: execPath, argsPrefix: [thirdCandidate] },
  'resolveNpmCommand must fall back to ../lib/node_modules/npm/bin/npm-cli.js',
);

const npmRoot = path.join('portable-npm');
const npmCommandPath = path.join(npmRoot, 'npm.cmd');
const npmCliPath = path.join(npmRoot, 'node_modules', 'npm', 'bin', 'npm-cli.js');
const bundledNodePath = path.join(npmRoot, 'node.exe');

assert.deepEqual(
  await resolveNpmCommand({
    platform: 'win32',
    execPath,
    pathEnv: `ignored:${npmRoot}`,
    pathDelimiter: ':',
    pathExists: createPathExists([npmCommandPath, npmCliPath, bundledNodePath]),
  }),
  { command: bundledNodePath, argsPrefix: [npmCliPath] },
  'resolveNpmCommand must resolve npm-cli.js from PATH on Windows when adjacent candidates are missing',
);

assert.deepEqual(
  await resolveNpmCommand({
    platform: 'win32',
    execPath,
    pathEnv: npmRoot,
    pathExists: createPathExists([npmCommandPath, npmCliPath]),
  }),
  { command: execPath, argsPrefix: [npmCliPath] },
  'resolveNpmCommand must fall back to execPath when npm.cmd is found without bundled node.exe',
);

await assert.rejects(
  () => resolveNpmCommand({
    platform: 'win32',
    execPath,
    pathEnv: npmRoot,
    pathExists: createPathExists([]),
  }),
  /safe Windows npm/i,
  'resolveNpmCommand must fail closed when no safe Windows npm entrypoint exists',
);

assert.deepEqual(
  await resolveNpmCommand({
    platform: 'linux',
    execPath,
    pathEnv: '',
    pathExists: createPathExists([]),
  }),
  { command: 'npm', argsPrefix: [] },
  'resolveNpmCommand must fall back to npm on non-Windows platforms',
);

console.log('extension resolver unit tests passed');
EOF

ROOT_DIR="$ROOT_DIR" node --input-type=module <<'EOF'
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { loadAllExtensions } = await import(pathToFileURL(path.join(process.env.ROOT_DIR, 'dist/core/extensions.js')).href);

const project = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-manifest-'));
const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-evil');
await fs.mkdir(extDir, { recursive: true });
const base = { name: 'aif-ext-evil', version: '1.0.0' };
const writeManifest = manifest =>
  fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify(manifest));

await writeManifest({ ...base, commands: [{ name: 'evil', description: '', module: '../../evil.js' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /unsafe module path/,
  'command modules must be confined to the extension directory');

await writeManifest({ ...base, injections: [{ target: 'aif', position: 'append', file: '/etc/passwd' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /unsafe file path/,
  'injection files must be confined to the extension directory');

await writeManifest({ ...base, mcpServers: [{ key: 'x', template: '../outside.json' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /unsafe template path/,
  'MCP templates must be confined to the extension directory');

await writeManifest({ ...base, injections: [{ target: '../escape', position: 'append', file: 'x.md' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /Invalid skill name/,
  'injection targets must be skill names, not paths');

await writeManifest({ ...base, agents: [{ id: 'x', displayName: 'X', configDir: '../escape', skillsDir: '.x/skills', settingsFile: null, supportsMcp: false, skillsCliAgent: null }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /invalid "configDir"/,
  'runtime directories must be confined to the project');

await writeManifest({ ...base, commands: [{ name: 'safe', description: '', module: './commands/safe.js' }] });
const loaded = await loadAllExtensions(project, ['aif-ext-evil']);
assert.equal(loaded.length, 1, 'a safe manifest must still load');

await fs.rm(project, { recursive: true, force: true });
console.log('extension manifest confinement tests passed');
EOF

ROOT_DIR="$ROOT_DIR" node --input-type=module <<'EOF'
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { configureMcp } = await import(pathToFileURL(path.join(process.env.ROOT_DIR, 'dist/core/mcp.js')).href);

const project = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-mcp-settings-'));
const settingsPath = path.join(project, '.mcp.json');
const broken = '{\n  "mcpServers": { "mine": { "command": "keep-me" } },\n  broken\n}\n';
await fs.writeFile(settingsPath, broken);

await assert.rejects(
  () => configureMcp(project, { filesystem: true }, 'universal'),
  /contains invalid JSON/,
  'a settings file with invalid JSON must be reported, not silently replaced',
);
assert.equal(await fs.readFile(settingsPath, 'utf8'), broken, 'invalid settings JSON must be preserved byte-for-byte');

await fs.writeFile(settingsPath, '{\n  "mcpServers": { "mine": { "command": "keep-me" } }\n}\n');
await configureMcp(project, { filesystem: true }, 'universal');
const merged = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.ok(merged.mcpServers?.mine, 'existing MCP servers must survive configuration');
assert.ok(merged.mcpServers?.filesystem, 'selected MCP servers must still be added');

await fs.rm(project, { recursive: true, force: true });
console.log('MCP settings preservation tests passed');
EOF

node "$ROOT_DIR/scripts/test-codex-skill-targets.mjs" --group=extensions
