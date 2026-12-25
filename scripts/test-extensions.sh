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
const { installExtensionSkills } = await import(pathToFileURL(path.join(process.env.ROOT_DIR, 'dist/core/installer.js')).href);

const project = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-manifest-'));
const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-evil');
await fs.mkdir(extDir, { recursive: true });
const base = { name: 'aif-ext-evil', version: '1.0.0' };
const writeManifest = manifest =>
  fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify(manifest));

await writeManifest({ ...base, commands: [{ name: 'evil', description: '', module: '../../evil.js' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /unsafe module path/,
  'command modules must be confined to the extension directory');

// Windows path forms are rejected lexically on every platform, including drive-relative paths.
for (const unsafeModule of ['C:\\evil.js', '\\\\server\\share\\evil.js', '..\\evil.js', 'C:evil.js']) {
  await writeManifest({ ...base, commands: [{ name: 'evil', description: '', module: unsafeModule }] });
  await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /unsafe module path/,
    `command module ${JSON.stringify(unsafeModule)} must be confined to the extension directory`);
}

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

await writeManifest({ ...base, skills: ['skills/.'] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /unsafe/,
  'skill paths ending in "." must be rejected before basename resolves to "."');

await writeManifest({ ...base, commands: [{ name: 'safe', description: '', module: './commands/safe.js' }] });
const loaded = await loadAllExtensions(project, ['aif-ext-evil']);
assert.equal(loaded.length, 1, 'a safe manifest must still load');

// Symlinked assets must not escape the extension directory (junction works without privileges on Windows).
const outsideAssets = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-outside-assets-'));
await fs.writeFile(path.join(outsideAssets, 'context.md'), 'outside content');
const insideAssets = path.join(extDir, 'inside-assets');
await fs.mkdir(insideAssets, { recursive: true });
await fs.writeFile(path.join(insideAssets, 'context.md'), 'inside content');
const linkType = process.platform === 'win32' ? 'junction' : 'dir';
await fs.symlink(outsideAssets, path.join(extDir, 'escape-assets'), linkType);
await fs.symlink(insideAssets, path.join(extDir, 'internal-assets'), linkType);

await writeManifest({ ...base, injections: [{ target: 'aif', position: 'append', file: 'escape-assets/context.md' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
  'injection files reached through a symlink must not escape the extension directory');

await writeManifest({ ...base, mcpServers: [{ key: 'x', template: 'escape-assets/context.md' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
  'MCP templates reached through a symlink must not escape the extension directory');

await fs.writeFile(path.join(outsideAssets, 'evil.js'), 'export function register() {}');
await writeManifest({ ...base, commands: [{ name: 'evil', description: '', module: 'escape-assets/evil.js' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
  'command modules reached through a symlink must not escape the extension directory');

await writeManifest({ ...base, agentFiles: [{ runtime: 'claude', source: 'escape-assets/context.md', target: 'escape-agent.md' }] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
  'agent file sources reached through a symlink must not escape the extension directory');

await writeManifest({ ...base, skills: ['escape-assets'] });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
  'skill roots reached through a symlink must not escape the extension directory');

await writeManifest({ ...base, replaces: { 'escape-assets': 'aif-plan' } });
await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
  'replacement skill roots reached through a symlink must not escape the extension directory');

if (process.platform !== 'win32') {
  await fs.symlink(path.join(outsideAssets, 'context.md'), path.join(extDir, 'escape-file.md'));
  await writeManifest({ ...base, injections: [{ target: 'aif', position: 'append', file: 'escape-file.md' }] });
  await assert.rejects(() => loadAllExtensions(project, ['aif-ext-evil']), /resolves outside the extension directory/,
    'a single-file symlink must not escape the extension directory');
}

await writeManifest({ ...base, injections: [{ target: 'aif', position: 'append', file: 'internal-assets/context.md' }] });
const loadedInternal = await loadAllExtensions(project, ['aif-ext-evil']);
assert.equal(loadedInternal.length, 1, 'a symlink that stays inside the extension directory must still load');

// Skill *contents* are validated before any write: a link inside a skill tree must fail the
// install without creating the target skill directory (renderSkillFiles runs first).
const linkedSkillDir = path.join(extDir, 'linked-skill');
await fs.mkdir(linkedSkillDir, { recursive: true });
await fs.writeFile(path.join(linkedSkillDir, 'SKILL.md'), '# Linked Skill\n');
await fs.symlink(outsideAssets, path.join(linkedSkillDir, 'leak'), linkType);
const installedLinked = await installExtensionSkills(
  project,
  { id: 'claude', skillsDir: '.claude/skills', installedSkills: [] },
  extDir,
  ['linked-skill'],
);
assert.deepEqual(installedLinked, [], 'a skill whose contents link outside must not be installed');
const linkedTargetExists = await fs.access(path.join(project, '.claude', 'skills', 'linked-skill')).then(() => true, () => false);
assert.equal(linkedTargetExists, false, 'no skill directory may be written when the source tree contains a link');

await fs.rm(outsideAssets, { recursive: true, force: true });
await fs.rm(project, { recursive: true, force: true });
console.log('extension manifest confinement tests passed');
EOF

ROOT_DIR="$ROOT_DIR" node --input-type=module <<'EOF'
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { configureMcp, configureExtensionMcpServers, removeExtensionMcpServers } = await import(pathToFileURL(path.join(process.env.ROOT_DIR, 'dist/core/mcp.js')).href);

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

await fs.writeFile(settingsPath, '');
await configureMcp(project, { filesystem: true }, 'universal');
const fromEmpty = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.ok(fromEmpty.mcpServers?.filesystem, 'an empty settings file is treated as an empty document, not invalid JSON');

for (const [label, raw] of [['an array', '[]'], ['null', 'null'], ['a string', '"keep-me"']]) {
  await fs.writeFile(settingsPath, raw);
  await assert.rejects(
    () => configureMcp(project, { filesystem: true }, 'universal'),
    /must contain a JSON object at the root/,
    `a settings file whose root is ${label} must be reported, not silently replaced`,
  );
  assert.equal(await fs.readFile(settingsPath, 'utf8'), raw, `settings file with ${label} root must be preserved`);
}

if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
  const guarded = '{\n  "mcpServers": { "mine": { "command": "keep-me" } }\n}\n';
  await fs.writeFile(settingsPath, guarded);
  await fs.chmod(settingsPath, 0o000);
  try {
    await assert.rejects(
      () => configureMcp(project, { filesystem: true }, 'universal'),
      /exists but could not be read/,
      'an unreadable settings file must be reported, not silently replaced',
    );
  } finally {
    await fs.chmod(settingsPath, 0o644);
  }
  assert.equal(await fs.readFile(settingsPath, 'utf8'), guarded, 'unreadable settings JSON must be preserved');

  const codexSettingsPath = path.join(project, '.codex', 'config.toml');
  await fs.mkdir(path.dirname(codexSettingsPath), { recursive: true });
  const guardedToml = '[mcp_servers.mine]\ncommand = "keep-me"\n';
  await fs.writeFile(codexSettingsPath, guardedToml);
  await fs.chmod(codexSettingsPath, 0o000);
  try {
    await assert.rejects(
      () => configureMcp(project, { filesystem: true }, 'codex-app'),
      /exists but could not be read/,
      'an unreadable Codex TOML settings file must be reported, not silently replaced',
    );
  } finally {
    await fs.chmod(codexSettingsPath, 0o644);
  }
  assert.equal(await fs.readFile(codexSettingsPath, 'utf8'), guardedToml, 'unreadable Codex TOML settings must be preserved');
} else {
  console.log('WARN: unreadable settings-file test requires POSIX permissions; skipped');
}

await fs.writeFile(settingsPath, '{\n  "mcpServers": { "mine": { "command": "keep-me" } }\n}\n');
await configureMcp(project, { filesystem: true }, 'universal');
const merged = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.ok(merged.mcpServers?.mine, 'existing MCP servers must survive configuration');
assert.ok(merged.mcpServers?.filesystem, 'selected MCP servers must still be added');

// Extension servers never overwrite a user entry, and uninstall never deletes one.
const extServer = { key: 'shared-server', template: { command: 'ext-cmd', args: [] } };
await fs.writeFile(settingsPath, '{\n  "mcpServers": { "shared-server": { "command": "user-cmd" } }\n}\n');
await assert.rejects(
  () => configureExtensionMcpServers(project, 'universal', [extServer]),
  /already exists/,
  'an extension server key colliding with a user entry must be rejected',
);
const afterCollision = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.deepEqual(afterCollision.mcpServers['shared-server'], { command: 'user-cmd' }, 'the user entry must be preserved');

await fs.writeFile(settingsPath, '{}\n');
await configureExtensionMcpServers(project, 'universal', [extServer]);
await configureExtensionMcpServers(project, 'universal', [extServer]);
const installedExt = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.deepEqual(installedExt.mcpServers['shared-server'], { command: 'ext-cmd', args: [] }, 're-install must be idempotent');
await removeExtensionMcpServers(project, 'universal', [extServer]);
const afterRemoval = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.equal(afterRemoval.mcpServers?.['shared-server'], undefined, 'uninstall removes the extension-owned entry');

await configureExtensionMcpServers(project, 'universal', [extServer]);
const editedSettings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
editedSettings.mcpServers['shared-server'].args = ['--user'];
await fs.writeFile(settingsPath, JSON.stringify(editedSettings, null, 2) + '\n');
await removeExtensionMcpServers(project, 'universal', [extServer]);
const afterEditedRemoval = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.deepEqual(afterEditedRemoval.mcpServers['shared-server'], { command: 'ext-cmd', args: ['--user'] }, 'a user-edited entry must survive uninstall');

// Object.hasOwn guards prevent prototype keys like "constructor" from triggering false collisions.
await fs.writeFile(settingsPath, '{\n  "mcpServers": {}\n}\n');
await configureExtensionMcpServers(project, 'universal', [{ key: 'constructor', template: { command: 'ctor-cmd', args: [] } }]);
const afterCtor = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.equal(afterCtor.mcpServers.constructor.command, 'ctor-cmd', 'constructor MCP key must install without colliding with Object.prototype');

// Codex TOML MCP servers reject collisions and preserve user-edited entries on uninstall.
const codexExtServer = { key: 'shared_toml', template: { command: 'ext-cmd', args: ['--a'] } };
await configureExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const codexTomlPath = path.join(project, '.codex', 'config.toml');
await fs.writeFile(codexTomlPath, '[mcp_servers.shared_toml]\ncommand = "user-cmd"\nargs = ["--user"]\n');
await assert.rejects(
  () => configureExtensionMcpServers(project, 'codex-app', [codexExtServer]),
  /already exists/,
  'an extension Codex TOML server colliding with a user entry must be rejected',
);
await removeExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const afterTomlRemoval = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(afterTomlRemoval.includes('user-cmd'), 'a user-edited Codex TOML entry must survive uninstall');

// Quoted or spaced Codex TOML headers must still be detected as collisions and preserved.
await fs.writeFile(codexTomlPath, '[ mcp_servers . "shared_toml" ]\ncommand = "user-quoted"\n');
await assert.rejects(
  () => configureExtensionMcpServers(project, 'codex-app', [codexExtServer]),
  /already exists/,
  'a quoted/spaced Codex TOML table header must still be detected as a collision',
);
await removeExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const afterQuotedTomlRemoval = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(afterQuotedTomlRemoval.includes('user-quoted'), 'a quoted/spaced Codex TOML entry must survive uninstall');

// TOML [[array_of_tables]] headers after a managed [mcp_servers.<key>] block must terminate
// extraction and removal rather than being swallowed or deleted.
await fs.writeFile(
  codexTomlPath,
  '[mcp_servers.shared_toml]\ncommand = "ext-cmd"\nargs = ["--a"]\n\n[[projects]]\npath = "/repo"\n',
);
await configureExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const afterArrayTableReinstall = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(
  afterArrayTableReinstall.includes('[[projects]]') && afterArrayTableReinstall.includes('path = "/repo"'),
  '[[projects]] array-of-tables section must survive Codex TOML upsert',
);
await removeExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const afterArrayTableRemoval = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(
  !afterArrayTableRemoval.includes('[mcp_servers.shared_toml]') &&
    afterArrayTableRemoval.includes('[[projects]]') &&
    afterArrayTableRemoval.includes('path = "/repo"'),
  'uninstalling an unmodified Codex TOML server must remove the server and preserve trailing [[projects]] sections',
);

// Quoted array-of-tables headers with trailing comments terminate the block while nested
// subtables of the same server stay grouped with it.
await fs.writeFile(
  codexTomlPath,
  '[mcp_servers.shared_toml]\ncommand = "ext-cmd"\n\n[[mcp_servers.shared_toml.tools]]\nname = "t1"\n\n[[ projects."/my/path" ]] # keep\npath = "/my/path"\n',
);
await assert.rejects(
  () => configureExtensionMcpServers(project, 'codex-app', [codexExtServer]),
  /already exists/,
  'a server block with an extra [[mcp_servers.<key>.*]] subtable must still detect user modification',
);
await removeExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const afterSubtablePreserve = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(
  afterSubtablePreserve.includes('[[mcp_servers.shared_toml.tools]]') &&
    afterSubtablePreserve.includes('[[ projects."/my/path" ]]'),
  'modified subtable and trailing quoted array-of-tables must both survive uninstall',
);

// Dotted MCP server keys accepted by extension manifests must quote cleanly in Codex TOML.
const dottedCodexServer = { key: 'org.tool', template: { command: 'org-cmd', env: { API_KEY: 'literal' } } };
await fs.writeFile(codexTomlPath, '');
await configureExtensionMcpServers(project, 'codex-app', [dottedCodexServer]);
await configureExtensionMcpServers(project, 'codex-app', [dottedCodexServer]);
const afterDottedInstall = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(afterDottedInstall.includes('[mcp_servers."org.tool"]'), 'dotted Codex server key must be TOML-quoted');
await removeExtensionMcpServers(project, 'codex-app', [dottedCodexServer]);
const afterDottedRemoval = await fs.readFile(codexTomlPath, 'utf8');
assert.equal(afterDottedRemoval.trim(), '', 'unmodified dotted Codex TOML server must uninstall cleanly');

// Multi-runtime dotted key lifecycle (`universal` JSON + `codex-app` TOML).
const multiMcpJsonPath = path.join(project, '.mcp.json');
await fs.writeFile(multiMcpJsonPath, JSON.stringify({ mcpServers: {} }, null, 2));
await configureExtensionMcpServers(project, 'universal', [dottedCodexServer]);
await configureExtensionMcpServers(project, 'codex-app', [dottedCodexServer]);
const multiJsonInstalled = JSON.parse(await fs.readFile(multiMcpJsonPath, 'utf8'));
const multiTomlInstalled = await fs.readFile(codexTomlPath, 'utf8');
assert.deepEqual(
  multiJsonInstalled.mcpServers['org.tool'],
  dottedCodexServer.template,
  'universal runtime must store dotted org.tool MCP key in JSON',
);
assert.ok(
  multiTomlInstalled.includes('[mcp_servers."org.tool"]'),
  'codex-app runtime must store dotted org.tool MCP key quoted in TOML',
);
await removeExtensionMcpServers(project, 'universal', [dottedCodexServer]);
await removeExtensionMcpServers(project, 'codex-app', [dottedCodexServer]);
const multiJsonRemoved = JSON.parse(await fs.readFile(multiMcpJsonPath, 'utf8'));
const multiTomlRemoved = await fs.readFile(codexTomlPath, 'utf8');
assert.equal(multiJsonRemoved.mcpServers['org.tool'], undefined, 'universal dotted org.tool must uninstall cleanly');
assert.equal(multiTomlRemoved.trim(), '', 'codex-app dotted org.tool must uninstall cleanly');

// Missing or unreadable string template during removal must skip deletion instead of wiping a user server by key.
const { resolveManifestMcpServersForRemoval } = await import(pathToFileURL(path.join(process.env.ROOT_DIR, 'dist/core/extension-ops.js')).href);
await fs.writeFile(settingsPath, '{\n  "mcpServers": { "user-owned": { "command": "keep-me" } }\n}\n');
const resolvedMissing = await resolveManifestMcpServersForRemoval(
  path.join(project, '.ai-factory', 'extensions', 'ext-missing-tpl'),
  [{ key: 'user-owned', template: 'mcp/missing.json' }],
);
await removeExtensionMcpServers(project, 'universal', resolvedMissing);
const afterMissingTemplate = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.deepEqual(afterMissingTemplate.mcpServers['user-owned'], { command: 'keep-me' }, 'missing string template must not fall back to key-only deletion');

// Codex TOML semantic comparison ignores comments, key ordering, single quotes, and spacing.
await fs.writeFile(
  codexTomlPath,
  [
    '# Leading note',
    '[mcp_servers.shared_toml]',
    '# Inline comment inside table',
    "args=['--a']",
    'command = "ext-cmd" # trailing comment',
  ].join('\n') + '\n',
);
await configureExtensionMcpServers(project, 'codex-app', [codexExtServer]);
await removeExtensionMcpServers(project, 'codex-app', [codexExtServer]);
const afterSemanticTomlRemoval = await fs.readFile(codexTomlPath, 'utf8');
assert.ok(
  !afterSemanticTomlRemoval.includes('[mcp_servers.shared_toml]'),
  'semantically equivalent Codex TOML server with comments/spacing/single quotes must uninstall cleanly',
);

// preserveKeys keeps user-edited JSON and Codex TOML entries intact while still rejecting unowned keys.
await fs.writeFile(settingsPath, '{\n  "mcpServers": { "shared-server": { "command": "ext-cmd", "env": { "TOKEN": "123" } } }\n}\n');
let preservedJson = false;
await configureExtensionMcpServers(project, 'universal', [extServer], {
  preserveKeys: new Set(['shared-server']),
  onPreserved: key => {
    if (key === 'shared-server') preservedJson = true;
  },
});
assert.equal(preservedJson, true, 'preserveKeys must trigger onPreserved for modified JSON server');
const afterPreservedJson = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
assert.equal(afterPreservedJson.mcpServers['shared-server'].env.TOKEN, '123', 'user-modified JSON MCP server must survive update');

await fs.writeFile(codexTomlPath, '[mcp_servers.shared_toml]\ncommand = "ext-cmd"\nargs = ["--user"]\n');
let preservedToml = false;
await configureExtensionMcpServers(project, 'codex-app', [codexExtServer], {
  preserveKeys: new Set(['shared_toml']),
  onPreserved: key => {
    if (key === 'shared_toml') preservedToml = true;
  },
});
assert.equal(preservedToml, true, 'preserveKeys must trigger onPreserved for modified Codex TOML server');
assert.ok((await fs.readFile(codexTomlPath, 'utf8')).includes('--user'), 'user-modified Codex TOML MCP server must survive update');

await fs.rm(project, { recursive: true, force: true });
console.log('MCP settings preservation tests passed');
EOF

node "$ROOT_DIR/scripts/test-codex-skill-targets.mjs" --group=extensions
