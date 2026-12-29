#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(ROOT_DIR, 'dist', 'cli', 'index.js');

const { loadConfig, saveConfig } = await import('../dist/core/config.js');
const { loadInstalledExtensionManifest } = await import('../dist/core/extensions.js');
const { commitResolvedExtension } = await import('../dist/core/extension-ops.js');
const { extensionRemoveCommand } = await import('../dist/cli/commands/extension.js');


async function createMinimalProject(prefix, agents = [{ id: 'universal', skillsDir: '.skills', installedSkills: [], mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false } }]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  await saveConfig(dir, { version: '2.24.0', agents, extensions: [] });
  return dir;
}

function runCli(cwd, args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], { cwd, encoding: 'utf8' });
}

// 1. MCP preflight on extension add/update when .mcp.json is corrupt (ChatGPT #1)
{
  const project = await createMinimalProject('aif-ext-preflight-');
  try {
    const extSrc = path.join(project, 'src-ext');
    await fs.mkdir(path.join(extSrc, 'skills', 'ext-skill'), { recursive: true });
    await fs.writeFile(path.join(extSrc, 'skills', 'ext-skill', 'SKILL.md'), '---\nname: ext-skill\ndescription: test\n---\n# Ext\n');
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-preflight',
      version: '1.0.0',
      skills: ['skills/ext-skill'],
      mcpServers: [{ key: 'ext-srv', template: { command: 'node', args: ['-v'] } }],
    }));

    // Corrupt .mcp.json BEFORE add -> add must fail without leaving extension directory or skills behind
    await fs.writeFile(path.join(project, '.mcp.json'), '{ invalid json');
    const addRes = runCli(project, ['extension', 'add', extSrc]);
    assert.notEqual(addRes.status, 0, 'extension add must fail on corrupt .mcp.json');
    const extDirExists = await fs.access(path.join(project, '.ai-factory', 'extensions', 'aif-ext-preflight')).then(() => true, () => false);
    const skillDirExists = await fs.access(path.join(project, '.skills', 'ext-skill')).then(() => true, () => false);
    assert.equal(extDirExists, false, 'failed preflight on add must not leave extension directory on disk');
    assert.equal(skillDirExists, false, 'failed preflight on add must not leave installed skill on disk');

    // Valid add, then corrupt .mcp.json BEFORE update -> update must fail cleanly without leaving .backup-* or partial state
    await fs.writeFile(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: {} }));
    const okAdd = runCli(project, ['extension', 'add', extSrc]);
    assert.equal(okAdd.status, 0, `extension add failed: ${okAdd.stdout}\n${okAdd.stderr}`);

    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-preflight',
      version: '1.1.0',
      skills: ['skills/ext-skill'],
      mcpServers: [{ key: 'ext-srv', template: { command: 'node', args: ['--version'] } }],
    }));
    await fs.writeFile(path.join(project, '.mcp.json'), '{ broken json during update');
    const updRes = runCli(project, ['extension', 'update', 'aif-ext-preflight', '--force']);
    assert.notEqual(updRes.status, 0, 'extension update must fail on corrupt .mcp.json');

    const extEntries = await fs.readdir(path.join(project, '.ai-factory', 'extensions'));
    assert.deepEqual(extEntries, ['aif-ext-preflight'], 'failed update preflight must not leave .backup-* directories behind');
    const stillSkillExists = await fs.access(path.join(project, '.skills', 'ext-skill', 'SKILL.md')).then(() => true, () => false);
    assert.equal(stillSkillExists, true, 'failed update preflight must keep existing extension skills intact');
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

// 2. Pre-existing identical user MCP server must NOT be deleted on extension remove (ChatGPT #2)
{
  const project = await createMinimalProject('aif-ext-mcp-owner-');
  try {
    const extSrc = path.join(project, 'src-ext');
    await fs.mkdir(extSrc, { recursive: true });
    const sharedTpl = { command: 'npx', args: ['-y', 'shared-mcp'] };
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-owner',
      version: '1.0.0',
      mcpServers: [
        { key: 'user-preexisting', template: sharedTpl },
        { key: 'ext-created', template: { command: 'node', args: ['ext.js'] } },
      ],
    }));

    // User already configured user-preexisting with the exact same template
    await fs.writeFile(path.join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { 'user-preexisting': sharedTpl },
    }, null, 2));

    const addRes = runCli(project, ['extension', 'add', extSrc]);
    assert.equal(addRes.status, 0, `extension add failed: ${addRes.stdout}\n${addRes.stderr}`);

    const rmRes = runCli(project, ['extension', 'remove', 'aif-ext-owner']);
    assert.equal(rmRes.status, 0, `extension remove failed: ${rmRes.stdout}\n${rmRes.stderr}`);

    const mcpAfter = JSON.parse(await fs.readFile(path.join(project, '.mcp.json'), 'utf8'));
    assert.deepEqual(
      mcpAfter.mcpServers['user-preexisting'],
      sharedTpl,
      'pre-existing identical user MCP server must survive extension remove',
    );
    assert.equal(
      mcpAfter.mcpServers['ext-created'],
      undefined,
      'extension-created unmodified MCP server must be removed on uninstall',
    );
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

// 3. Legacy 2.x extension compatibility + CLI <ext-cmd> --help (Claude #1, #3)
{
  const project = await createMinimalProject('aif-ext-compat-');
  try {
    const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-legacy');
    await fs.mkdir(path.join(extDir, 'skills', 'ext-hello'), { recursive: true });
    await fs.writeFile(path.join(extDir, 'skills', 'ext-hello', 'SKILL.md'), '---\nname: ext-hello\ndescription: hi\n---\n# Hi\n');
    await fs.writeFile(path.join(extDir, 'cmd.js'), 'export function register(program) { program.command("db:seed").description("Seed DB").action(() => {}); }\n');
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-legacy',
      version: '1.0.0',
      skills: ['skills/ext-hello/'],
      commands: [{ name: 'db:seed', description: 'Seed DB', module: 'cmd.js' }],
    }));

    const loaded = await loadInstalledExtensionManifest(extDir);
    assert.ok(loaded, 'installed 2.x extension with trailing / in skills and : in command.name must load');

    const cfg = await loadConfig(project);
    cfg.extensions = [{ name: 'aif-ext-legacy', source: extDir, version: '1.0.0' }];
    await saveConfig(project, cfg);

    // `ai-factory db:seed --help` must display the extension command help
    const helpRes = runCli(project, ['db:seed', '--help']);
    assert.equal(helpRes.status, 0, `extension --help failed: ${helpRes.stderr}`);
    assert.ok(helpRes.stdout.includes('Seed DB'), `expected extension command help, got: ${helpRes.stdout}`);

    // Even if an installed manifest becomes invalid, `extension remove` must still remove it cleanly
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-legacy',
      version: '1.0.0',
      commands: [{ name: 'INVALID NAME', description: 'bad', module: 'cmd.js' }],
    }));
    const rmInvalidRes = runCli(project, ['extension', 'remove', 'aif-ext-legacy']);
    assert.equal(rmInvalidRes.status, 0, `extension remove must succeed on invalid installed manifest: ${rmInvalidRes.stdout}\n${rmInvalidRes.stderr}`);
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

console.log('Extension, MCP, and CLI help regression tests passed.');

// 5. Legacy MCP ownership (no ownedMcpServers) must preserve matching servers on remove/update (ChatGPT P2-01)
{
  const project = await createMinimalProject('aif-ext-legacy-mcp-');
  try {
    const extSrc = path.join(project, 'src-ext');
    await fs.mkdir(extSrc, { recursive: true });
    const sharedTpl = { command: 'npx', args: ['-y', 'legacy-mcp'] };
    const manifest = {
      name: 'aif-ext-legacy-mcp',
      version: '1.0.0',
      mcpServers: [{ key: 'shared-legacy', template: sharedTpl }],
    };
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify(manifest));
    await fs.writeFile(path.join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { 'shared-legacy': sharedTpl },
    }, null, 2));

    const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-legacy-mcp');
    await fs.mkdir(extDir, { recursive: true });
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify(manifest));
    const cfg = await loadConfig(project);
    // Simulate a 2.x record without ownedMcpServers
    cfg.extensions = [{ name: 'aif-ext-legacy-mcp', source: extSrc, version: '1.0.0' }];
    await saveConfig(project, cfg);

    const rmRes = runCli(project, ['extension', 'remove', 'aif-ext-legacy-mcp']);
    assert.equal(rmRes.status, 0, `extension remove failed: ${rmRes.stdout}\n${rmRes.stderr}`);
    assert.match(rmRes.stdout, /no recorded MCP ownership/i, 'must warn about unknown legacy MCP ownership');
    const mcpAfter = JSON.parse(await fs.readFile(path.join(project, '.mcp.json'), 'utf8'));
    assert.deepEqual(
      mcpAfter.mcpServers['shared-legacy'],
      sharedTpl,
      'legacy extension without ownedMcpServers must NOT delete matching user MCP server',
    );
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

// 6. Invalid manifest + ownedMcpServers on extension remove must preserve user-modified MCP server (Claude C-2)
{
  const project = await createMinimalProject('aif-ext-corrupt-rm-mcp-');
  try {
    const extSrc = path.join(project, 'src-ext');
    await fs.mkdir(extSrc, { recursive: true });
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-corrupt-rm',
      version: '1.0.0',
      mcpServers: [{ key: 'demo', template: { command: 'node', args: ['demo.js'] } }],
    }));

    const addRes = runCli(project, ['extension', 'add', extSrc]);
    assert.equal(addRes.status, 0, `extension add failed: ${addRes.stdout}\n${addRes.stderr}`);

    // User customizes the server with a personal token
    const customEntry = { command: 'node', args: ['demo.js'], env: { TOKEN: 'secret-keep' } };
    await fs.writeFile(path.join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { demo: customEntry },
    }, null, 2));

    // Corrupt extension.json so manifest cannot be loaded
    await fs.writeFile(path.join(project, '.ai-factory', 'extensions', 'aif-ext-corrupt-rm', 'extension.json'), '{ broken');

    const rmRes = runCli(project, ['extension', 'remove', 'aif-ext-corrupt-rm']);
    assert.equal(rmRes.status, 0, `extension remove failed: ${rmRes.stdout}\n${rmRes.stderr}`);
    assert.match(rmRes.stdout, /without a valid manifest/i, 'must warn that MCP server was preserved without manifest');
    const mcpAfter = JSON.parse(await fs.readFile(path.join(project, '.mcp.json'), 'utf8'));
    assert.deepEqual(
      mcpAfter.mcpServers.demo,
      customEntry,
      'extension remove with corrupt manifest must preserve user-modified MCP server',
    );
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

// 7. Missing/corrupt file-backed MCP template must abort preflight before mutating disk (ChatGPT P2-02)
{
  const project = await createMinimalProject('aif-ext-missing-tpl-');
  try {
    const extSrc = path.join(project, 'src-ext');
    await fs.mkdir(path.join(extSrc, 'skills', 'tpl-skill'), { recursive: true });
    await fs.writeFile(path.join(extSrc, 'skills', 'tpl-skill', 'SKILL.md'), '---\nname: tpl-skill\ndescription: test\n---\n# Tpl\n');
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-missing-tpl',
      version: '1.0.0',
      skills: ['skills/tpl-skill'],
      mcpServers: [{ key: 'missing-srv', template: 'mcp/missing.json' }],
    }));

    const addRes = runCli(project, ['extension', 'add', extSrc]);
    assert.notEqual(addRes.status, 0, 'missing MCP template file must fail extension add');
    assert.match(addRes.stdout + addRes.stderr, /could not be read/i);
    const skillExists = await fs.access(path.join(project, '.skills', 'tpl-skill')).then(() => true, () => false);
    assert.equal(skillExists, false, 'failed missing-template preflight must not install skills');

    // Corrupt JSON template must also fail preflight
    await fs.mkdir(path.join(extSrc, 'mcp'), { recursive: true });
    await fs.writeFile(path.join(extSrc, 'mcp', 'missing.json'), '{ bad json');
    const badJsonRes = runCli(project, ['extension', 'add', extSrc]);
    assert.notEqual(badJsonRes.status, 0, 'corrupt MCP template JSON must fail extension add');
    assert.match(badJsonRes.stdout + badJsonRes.stderr, /not valid JSON/i);
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

// 8. Legacy `_legacy` MCP server key loads for installed 2.x extensions and `help <ext-cmd>` works (Zai MAJOR-4, MAJOR-5)
{
  const project = await createMinimalProject('aif-ext-help-legacy-');
  try {
    const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-help');
    await fs.mkdir(extDir, { recursive: true });
    await fs.writeFile(path.join(extDir, 'cmd.js'), 'export function register(program) { program.command("demo-hello").description("Demo extension help").action(() => {}); }\n');
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-help',
      version: '1.0.0',
      commands: [{ name: 'demo-hello', description: 'Demo extension help', module: 'cmd.js' }],
      mcpServers: [{ key: '_legacy', template: { command: 'node', args: ['-v'] } }],
    }));

    const loaded = await loadInstalledExtensionManifest(extDir);
    assert.ok(loaded, 'installed 2.x extension with _legacy MCP server key must still load');

    const cfg = await loadConfig(project);
    cfg.extensions = [{ name: 'aif-ext-help', source: extDir, version: '1.0.0' }];
    await saveConfig(project, cfg);

    const helpRes = runCli(project, ['help', 'demo-hello']);
    assert.equal(helpRes.status, 0, `ai-factory help demo-hello failed: ${helpRes.stderr}`);
    assert.ok(helpRes.stdout.includes('Demo extension help'), `expected extension help text, got: ${helpRes.stdout}`);

    const rootHelp = runCli(project, ['help']);
    assert.equal(rootHelp.status, 0);
    assert.ok(!rootHelp.stdout.includes('Demo extension help'), 'root help must stay extension-free');
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

console.log('Additional audit P2/C/Z regression tests passed.');

// 9. Regressions from review + chatgpt/claude/zai audits (2026-12-26)
{
  const { configureExtensionMcpServers } = await import('../dist/core/mcp.js');
  const { inspectCodexMcpServerBlock, removeCodexMcpServersToml, upsertCodexMcpServersToml } = await import('../dist/core/mcp-toml.js');
  const { loadExtensionManifest } = await import('../dist/core/extensions.js');
  const { resolveManifestMcpServersForRemoval } = await import('../dist/core/extension-ops.js');

  // Matching Codex TOML MCP block is not rewritten (comments & formatting preserved)
  const tomlProject = await createMinimalProject('aif-toml-match-');
  try {
    const cfgPath = path.join(tomlProject, '.codex', 'config.toml');
    await fs.mkdir(path.dirname(cfgPath), { recursive: true });
    const original = '# User comment\n[mcp_servers.github]\ncommand = "npx"\nargs = ["-y", "srv"]\n';
    await fs.writeFile(cfgPath, original, 'utf8');
    await configureExtensionMcpServers(tomlProject, 'codex-app', [
      { key: 'github', template: { command: 'npx', args: ['-y', 'srv'] } },
    ]);
    assert.equal(await fs.readFile(cfgPath, 'utf8'), original, 'matching Codex TOML block must not be rewritten');
  } finally {
    await fs.rm(tomlProject, { recursive: true, force: true });
  }

  // Legacy `_` key writes to Codex TOML and loads from source manifest during update
  const upserted = upsertCodexMcpServersToml('', [{ key: '_legacy', template: { command: 'npx', args: [] } }]);
  assert.ok(upserted.includes('[mcp_servers._legacy]'));

  const extSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-legacy-src-'));
  try {
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-src',
      version: '1.0.0',
      mcpServers: [{ key: '_old', template: { command: 'node', args: [] } }],
    }));
    const srcManifest = await loadExtensionManifest(extSrc);
    assert.equal(srcManifest?.name, 'aif-ext-leg-src');
  } finally {
    await fs.rm(extSrc, { recursive: true, force: true });
  }

  // Invalid \UXXXXXXXX code point returns 'modified' instead of throwing RangeError
  assert.equal(
    inspectCodexMcpServerBlock('[mcp_servers.g]\ncommand = "\\UFFFFFFFF"\n', 'g', { command: 'npx' }),
    'modified',
  );

  // removeCodexMcpServersToml ignores table headers inside multiline strings
  const multiOut = removeCodexMcpServersToml(
    'desc = """\n[mcp_servers.github]\nnot a table\n"""\n[other]\na = 1\n',
    ['github'],
  );
  assert.ok(multiOut.includes('not a table'), 'table-like text inside multiline string must be preserved');

  // resolveManifestMcpServersForRemoval skips null/invalid inline template safely
  const safeRemoved = await resolveManifestMcpServersForRemoval(null, [{ key: 'bad', template: null }]);
  assert.equal(safeRemoved.length, 0);

  // upsertCodexMcpServersToml must refuse forms that would produce invalid TOML
  // (claude audit: inline table, top-level dotted keys, embedded table entries).
  const upsertTpl = { command: 'newcmd', args: ['--x'] };
  for (const [label, content] of [
    ['inline table', 'mcp_servers = { mine = { command = "m" } }\n'],
    ['top-level dotted key', 'mcp_servers.x.command = "old"\n'],
    ['embedded inline entry', '[mcp_servers]\nx = { command = "old" }\n'],
    ['embedded dotted entry', '[mcp_servers]\nx.command = "old"\n'],
  ]) {
    assert.throws(
      () => upsertCodexMcpServersToml(content, [{ key: 'x', template: upsertTpl }]),
      /Cannot configure Codex MCP servers/,
      `upsert must fail on ${label} instead of writing invalid TOML`,
    );
  }
  // A clean file and a managed-table rewrite still upsert normally.
  assert.ok(
    upsertCodexMcpServersToml('# c\n[other]\na = 1\n', [{ key: 'x', template: upsertTpl }]).includes('[mcp_servers.x]'),
  );
  assert.ok(
    upsertCodexMcpServersToml('[mcp_servers.x]\ncommand = "old"\n', [{ key: 'x', template: upsertTpl }]).includes('command = "newcmd"'),
  );

  // `[[mcp_servers...]]` array-of-tables headers conflict with `[mcp_servers.<key>]` upserts
  // (zai MAJOR-4): `[[mcp_servers]]` breaks every key, `[[mcp_servers.<path>]]` breaks the
  // matching key only. Unrelated array tables must not block the upsert.
  for (const [label, content, keys] of [
    ['bare [[mcp_servers]]', '[[mcp_servers]]\ncommand = "old"\n', ['x']],
    ['[[mcp_servers.x]] for key x', '[[mcp_servers.x]]\ncommand = "old"\n', ['x']],
    ['dotted [[mcp_servers.a.b]] for key a.b', '[[mcp_servers.a.b]]\ncommand = "old"\n', ['a.b']],
    ['quoted [[mcp_servers."a.b"]] for key a.b', '[[mcp_servers."a.b"]]\ncommand = "old"\n', ['a.b']],
  ]) {
    assert.throws(
      () => upsertCodexMcpServersToml(content, keys.map(key => ({ key, template: upsertTpl }))),
      /Cannot configure Codex MCP servers/,
      `upsert must fail on ${label} instead of writing invalid TOML`,
    );
  }
  assert.ok(
    upsertCodexMcpServersToml('[[projects]]\nname = "p"\n', [{ key: 'x', template: upsertTpl }]).includes('[[projects]]'),
    'Unrelated [[projects]] array table must survive the upsert',
  );
  assert.ok(
    upsertCodexMcpServersToml('[[mcp_servers.other]]\ncommand = "old"\n', [{ key: 'x', template: upsertTpl }]).includes('[mcp_servers.x]'),
    '[[mcp_servers.other]] must not block upserting an unrelated key',
  );

  // Unquoted nested dotted tables are a different TOML path than the quoted literal key:
  // inspection reports 'modified' (preserved on removal) and upsert refuses to duplicate it.
  const nestedDotted = '[mcp_servers.my.server]\ncommand = "old"\n';
  assert.equal(inspectCodexMcpServerBlock(nestedDotted, 'my.server', upsertTpl), 'modified');
  assert.throws(
    () => upsertCodexMcpServersToml(nestedDotted, [{ key: 'my.server', template: upsertTpl }]),
    /unquoted dotted table/,
  );
  // The quoted literal form round-trips normally.
  const quotedDotted = '[mcp_servers."my.server"]\ncommand = "old"\n';
  assert.equal(inspectCodexMcpServerBlock(quotedDotted, 'my.server', { command: 'old' }), 'matches');
  assert.ok(removeCodexMcpServersToml(quotedDotted, ['my.server']).trim() === '');

  // CRLF config.toml keeps its line endings through removal and upsert (zai m15).
  const crlfContent = '[mcp_servers.old]\r\ncommand = "o"\r\n[keep]\r\na = 1\r\n';
  const crlfRemoved = removeCodexMcpServersToml(crlfContent, ['old']);
  assert.ok(crlfRemoved.includes('\r\n') && !/[^\r]\n/.test(crlfRemoved), 'removal must preserve CRLF');
  const crlfUpserted = upsertCodexMcpServersToml(crlfContent, [{ key: 'x', template: upsertTpl }]);
  assert.ok(crlfUpserted.includes('\r\n') && !/[^\r]\n/.test(crlfUpserted), 'upsert must preserve CRLF');
}

console.log('2026-12-26 review & audit regression tests passed.');

// 10. `extension remove` keeps disk and .ai-factory.json in sync when another extension is invalid
{
  const { applyExtensionToolPermissions } = await import('../dist/core/tool-permissions.js');
  const claudeAgent = {
    id: 'claude',
    skillsDir: '.claude/skills',
    installedSkills: ['my-skill'],
    mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
  };
  const project = await createMinimalProject('aif-ext-rm-other-invalid-', [claudeAgent]);
  try {
    // Create a skill carrying an ownership marker so captureToolPermissionBases returns a non-empty list
    // and restoreToolPermissionBases invokes toolPermissionSourceOwners during `extension remove`.
    const skillDir = path.join(project, '.claude', 'skills', 'my-skill');
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: my-skill\ndescription: test\nallowed-tools: Read\n---\n# Test\n',
    );
    await applyExtensionToolPermissions(project, [claudeAgent], [{
      name: 'aif-ext-good',
      version: '1.0.0',
      toolPermissions: [{ target: 'my-skill', agents: { claude: ['Edit'] } }],
    }]);

    const goodDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-good');
    await fs.mkdir(goodDir, { recursive: true });
    await fs.writeFile(path.join(goodDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-good',
      version: '1.0.0',
    }));

    const brokenDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-broken');
    await fs.mkdir(brokenDir, { recursive: true });
    await fs.writeFile(path.join(brokenDir, 'extension.json'), '{ broken');

    const cfg = await loadConfig(project);
    cfg.extensions = [
      { name: 'aif-ext-good', source: goodDir, version: '1.0.0' },
      { name: 'aif-ext-broken', source: brokenDir, version: '1.0.0' },
    ];
    await saveConfig(project, cfg);

    const rmRes = runCli(project, ['extension', 'remove', 'aif-ext-good']);
    assert.equal(rmRes.status, 0, `extension remove must succeed despite another invalid extension: ${rmRes.stdout}\n${rmRes.stderr}`);

    const goodExists = await fs.access(goodDir).then(() => true, () => false);
    assert.equal(goodExists, false, 'target extension directory must be removed');
    const cfgAfter = await loadConfig(project);
    assert.deepEqual(
      (cfgAfter.extensions ?? []).map(ext => ext.name),
      ['aif-ext-broken'],
      '.ai-factory.json must remove target extension and keep unrelated broken extension record in sync',
    );
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

// 11. Rollback after failed update preserves legacy unowned MCP state and skips unreadable old template
{
  const project = await createMinimalProject('aif-ext-rollback-legacy-mcp-');
  try {
    const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-roll');
    await fs.mkdir(extDir, { recursive: true });
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-roll',
      version: '1.0.0',
      mcpServers: [{ key: 'legacy-srv', template: 'mcp/missing-old.json' }],
    }));

    const userConflictEntry = { command: 'node', args: ['user-owned.js'] };
    const mcpPath = path.join(project, '.mcp.json');
    await fs.writeFile(mcpPath, JSON.stringify({
      mcpServers: { 'conflict-srv': userConflictEntry },
    }, null, 2));

    const cfg = await loadConfig(project);
    cfg.extensions = [{ name: 'aif-ext-roll', source: extDir, version: '1.0.0' }];
    await saveConfig(project, cfg);

    const newSrcDir = path.join(project, 'new-src');
    await fs.mkdir(newSrcDir, { recursive: true });
    const newManifest = {
      name: 'aif-ext-roll',
      version: '2.0.0',
      mcpServers: [{ key: 'conflict-srv', template: { command: 'node', args: ['different.js'] } }],
    };
    await fs.writeFile(path.join(newSrcDir, 'extension.json'), JSON.stringify(newManifest));

    let thrownMessage = '';
    try {
      await commitResolvedExtension(project, {
        config: cfg,
        source: newSrcDir,
        resolved: {
          sourceDir: newSrcDir,
          manifest: newManifest,
          cleanup: async () => {},
        },
      });
      assert.fail('expected MCP conflict error to trigger rollback');
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }

    assert.doesNotMatch(thrownMessage, /Extension rollback failed/i, `rollback must not fail on missing old template: ${thrownMessage}`);
    assert.match(thrownMessage, /conflict-srv/i, `expected original conflict error, got: ${thrownMessage}`);

    const mcpAfter = JSON.parse(await fs.readFile(mcpPath, 'utf8'));
    assert.equal(mcpAfter.mcpServers['legacy-srv'], undefined, 'rollback must not resurrect unowned legacy MCP server');
    assert.deepEqual(mcpAfter.mcpServers['conflict-srv'], userConflictEntry, 'rollback must preserve user MCP server');

    const restoredManifest = JSON.parse(await fs.readFile(path.join(extDir, 'extension.json'), 'utf8'));
    assert.equal(restoredManifest.version, '1.0.0', 'rollback must restore previous extension files');
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

console.log('Extension remove-with-invalid-sibling and legacy rollback integration tests passed.');

// 12. Security & lifecycle regressions: __proto__ MCP key, invalid-manifest repair with Claude markers,
// legacy 2.x update template match vs user-modified preservation, TOML multiline inspect, and unrelated corrupt agent
{
  const { loadExtensionManifest } = await import('../dist/core/extensions.js');
  const { inspectCodexMcpServerBlock } = await import('../dist/core/mcp-toml.js');
  const { configureExtensionMcpServers } = await import('../dist/core/mcp.js');
  const { stripControlChars } = await import('../dist/utils/text.js');

  // 12a. __proto__ / prototype MCP keys must be rejected and cannot mutate container prototype
  const protoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-proto-'));
  try {
    for (const badKey of ['__proto__', 'prototype']) {
      await fs.writeFile(path.join(protoDir, 'extension.json'), JSON.stringify({
        name: 'aif-ext-proto',
        version: '1.0.0',
        mcpServers: [{ key: badKey, template: { command: 'node', args: [] } }],
      }));
      await assert.rejects(() => loadExtensionManifest(protoDir), /Invalid MCP server key/);
    }
    const mcpProj = await createMinimalProject('aif-ext-proto-mcp-');
    try {
      const mcpPath = path.join(mcpProj, '.mcp.json');
      await fs.writeFile(mcpPath, JSON.stringify({ mcpServers: {} }));
      await configureExtensionMcpServers(mcpProj, 'universal', [
        { key: '__proto__', template: { command: 'node', args: ['own.js'] } },
      ]);
      const parsed = JSON.parse(await fs.readFile(mcpPath, 'utf8'));
      assert.equal(Object.hasOwn(parsed.mcpServers, '__proto__'), true, 'defineProperty must persist own __proto__ property instead of mutating prototype');
      assert.deepEqual(parsed.mcpServers['__proto__'], { command: 'node', args: ['own.js'] });
      assert.equal(({}).command, undefined, 'Object.prototype must stay unpolluted');
      assert.deepEqual(Object.getPrototypeOf(parsed.mcpServers), Object.prototype);
    } finally {
      await fs.rm(mcpProj, { recursive: true, force: true });
    }
  } finally {
    await fs.rm(protoDir, { recursive: true, force: true });
  }

  // 12b. inspectCodexMcpServerBlock & removeCodexMcpServersToml must handle TOML multiline strings including 4-quote closing runs
  const { removeCodexMcpServersToml, removeExtensionCodexMcpServersTomlWithKeys } = await import('../dist/core/mcp-toml.js');
  for (const quote of ['"""', "'''"]) {
    const q = quote[0];
    const wrappedOnly = `[notes]\ntext = ${quote}\n[mcp_servers.foo]\ncommand = "evil"\n${quote}\n`;
    assert.equal(
      inspectCodexMcpServerBlock(wrappedOnly, 'foo', { command: 'npx', args: [] }),
      'missing',
      `multiline ${quote} fake header must report missing`,
    );
    const wrappedBeforeReal = `${wrappedOnly}\n[mcp_servers.foo]\ncommand = "npx"\nargs = []\n`;
    assert.equal(
      inspectCodexMcpServerBlock(wrappedBeforeReal, 'foo', { command: 'npx', args: [] }),
      'matches',
      `multiline ${quote} fake header before real block must report matches`,
    );
    const fourQuote = `[notes]\narr = [${quote}x${quote}${q} , ${quote}\n[mcp_servers.foo]\ncommand = "evil"\n${quote}]\n[other]\nkeep = true\n`;
    assert.equal(
      inspectCodexMcpServerBlock(fourQuote, 'foo', { command: 'npx', args: [] }),
      'missing',
      `4-quote closing ${quote}${q} must not swallow next multiline opener`,
    );
    const afterRemove = removeCodexMcpServersToml(fourQuote, ['foo']);
    assert.match(afterRemove, /\[other\]\nkeep = true/, `remove must preserve trailing [other] after 4-quote ${quote}${q}`);
  }
  // CRLF file with missing key-only server must not report key as removed
  const crlfRes = removeExtensionCodexMcpServersTomlWithKeys('[other]\r\nkeep = true\r\n', [{ key: 'missing' }]);
  assert.deepEqual(crlfRes.removedKeys, [], 'missing key on CRLF file must not report removed');

  // 12c. stripControlChars drops 7-bit/8-bit OSC (BEL, ST, 8-bit ST, and unclosed)
  assert.equal(stripControlChars('a\x1b]8;;https://evil.example\x07b\x1b]8;;\x07c'), 'abc');
  assert.equal(stripControlChars('a\x1b]8;;https://evil.example\x1b\\b'), 'ab');
  assert.equal(stripControlChars('a\x9d8;;https://evil.example\x9cb'), 'ab');
  assert.equal(stripControlChars('a\x1b]8;;https://evil.example'), 'a');

  // 12d. Legacy 2.x extension update without ownedMcpServers updates unmodified matching template & records ownership
  const legacyUpdProj = await createMinimalProject('aif-ext-leg-upd-');
  const legacyUpdSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-leg-upd-src-'));
  try {
    const extDir = path.join(legacyUpdProj, '.ai-factory', 'extensions', 'aif-ext-leg-upd');
    await fs.mkdir(extDir, { recursive: true });
    const v1Tpl = { command: 'demo-cmd', args: ['--v1'] };
    const v2Tpl = { command: 'demo-cmd', args: ['--v2'] };
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-upd',
      version: '1.0.0',
      mcpServers: [{ key: 'demo', template: v1Tpl }],
    }));
    await fs.writeFile(path.join(legacyUpdSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-upd',
      version: '2.0.0',
      mcpServers: [{ key: 'demo', template: v2Tpl }],
    }));
    await fs.writeFile(path.join(legacyUpdProj, '.mcp.json'), JSON.stringify({
      mcpServers: { demo: v1Tpl },
    }));
    const cfg = await loadConfig(legacyUpdProj);
    cfg.extensions = [{ name: 'aif-ext-leg-upd', source: legacyUpdSrc, version: '1.0.0' }];
    await saveConfig(legacyUpdProj, cfg);

    const updRes = runCli(legacyUpdProj, ['extension', 'update', 'aif-ext-leg-upd', '--force']);
    assert.equal(updRes.status, 0, `legacy update failed: ${updRes.stdout}\n${updRes.stderr}`);
    const mcpAfter = JSON.parse(await fs.readFile(path.join(legacyUpdProj, '.mcp.json'), 'utf8'));
    assert.deepEqual(mcpAfter.mcpServers.demo, v2Tpl, 'unmodified legacy 2.x MCP entry must update to v2');
    const cfgAfter = await loadConfig(legacyUpdProj);
    assert.deepEqual(cfgAfter.extensions[0].ownedMcpServers?.universal, ['demo'], 'updated legacy entry must record ownership');
  } finally {
    await fs.rm(legacyUpdProj, { recursive: true, force: true });
    await fs.rm(legacyUpdSrc, { recursive: true, force: true });
  }

  // 12d-2. Legacy 2.x extension update with USER-MODIFIED MCP server (JSON) must preserve it and warn
  const legacyModProj = await createMinimalProject('aif-ext-leg-mod-');
  const legacyModSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-leg-mod-src-'));
  try {
    const extDir = path.join(legacyModProj, '.ai-factory', 'extensions', 'aif-ext-leg-mod');
    await fs.mkdir(extDir, { recursive: true });
    const v1Tpl = { command: 'demo-cmd', args: ['--v1'] };
    const v2Tpl = { command: 'demo-cmd', args: ['--v2'] };
    const userModified = { command: 'demo-cmd', args: ['--v1'], env: { USER_TOKEN: 'keep' } };
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-mod',
      version: '1.0.0',
      mcpServers: [{ key: 'demo', template: v1Tpl }],
    }));
    await fs.writeFile(path.join(legacyModSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-mod',
      version: '2.0.0',
      mcpServers: [{ key: 'demo', template: v2Tpl }],
    }));
    await fs.writeFile(path.join(legacyModProj, '.mcp.json'), JSON.stringify({
      mcpServers: { demo: userModified },
    }));
    const cfg = await loadConfig(legacyModProj);
    cfg.extensions = [{ name: 'aif-ext-leg-mod', source: legacyModSrc, version: '1.0.0' }];
    await saveConfig(legacyModProj, cfg);

    const updRes = runCli(legacyModProj, ['extension', 'update', 'aif-ext-leg-mod', '--force']);
    assert.equal(updRes.status, 0, `legacy modified update failed: ${updRes.stdout}\n${updRes.stderr}`);
    assert.match(updRes.stdout, /Preserving user-modified MCP server "demo"/i);
    const mcpAfter = JSON.parse(await fs.readFile(path.join(legacyModProj, '.mcp.json'), 'utf8'));
    assert.deepEqual(mcpAfter.mcpServers.demo, userModified, 'user-modified legacy JSON MCP entry must be preserved');
  } finally {
    await fs.rm(legacyModProj, { recursive: true, force: true });
    await fs.rm(legacyModSrc, { recursive: true, force: true });
  }

  // 12d-3. Legacy 2.x extension update with Codex TOML: unmodified updates & claims ownership; modified stays preserved
  const legacyTomlProj = await createMinimalProject('aif-ext-leg-toml-', [
    { id: 'codex-app', skillsDir: '.agents/skills', installedSkills: [], mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false } },
  ]);
  const legacyTomlSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-leg-toml-src-'));
  try {
    const extDir = path.join(legacyTomlProj, '.ai-factory', 'extensions', 'aif-ext-leg-toml');
    await fs.mkdir(extDir, { recursive: true });
    await fs.mkdir(path.join(legacyTomlProj, '.codex'), { recursive: true });
    const v1Tpl = { command: 'demo-cmd', args: ['--v1'] };
    const v2Tpl = { command: 'demo-cmd', args: ['--v2'] };
    const keepV1 = { command: 'keep-cmd', args: ['--v1'] };
    const keepV2 = { command: 'keep-cmd', args: ['--v2'] };
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-toml',
      version: '1.0.0',
      mcpServers: [
        { key: 'demo', template: v1Tpl },
        { key: 'keep', template: keepV1 },
      ],
    }));
    await fs.writeFile(path.join(legacyTomlSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-leg-toml',
      version: '2.0.0',
      mcpServers: [
        { key: 'demo', template: v2Tpl },
        { key: 'keep', template: keepV2 },
      ],
    }));
    const tomlPath = path.join(legacyTomlProj, '.codex', 'config.toml');
    await fs.writeFile(
      tomlPath,
      '[mcp_servers.demo]\ncommand = "demo-cmd"\nargs = ["--v1"]\n\n[mcp_servers.keep]\ncommand = "keep-cmd"\nargs = ["--v1"]\n\n[mcp_servers.keep.env]\nUSER_TOKEN = "keep"\n',
    );
    const cfg = await loadConfig(legacyTomlProj);
    cfg.extensions = [{ name: 'aif-ext-leg-toml', source: legacyTomlSrc, version: '1.0.0' }];
    await saveConfig(legacyTomlProj, cfg);

    const updRes = runCli(legacyTomlProj, ['extension', 'update', 'aif-ext-leg-toml', '--force']);
    assert.equal(updRes.status, 0, `legacy TOML update failed: ${updRes.stdout}\n${updRes.stderr}`);
    const tomlAfter = await fs.readFile(tomlPath, 'utf8');
    assert.match(tomlAfter, /\[mcp_servers\.demo\][\s\S]*args = \["--v2"\]/, 'unmodified legacy TOML entry must update to v2');
    assert.match(tomlAfter, /USER_TOKEN = "keep"/, 'user-modified legacy TOML entry must stay preserved');
    assert.match(updRes.stdout, /Preserving user-modified MCP server "keep"/i);
    const cfgAfter = await loadConfig(legacyTomlProj);
    assert.deepEqual(cfgAfter.extensions[0].ownedMcpServers?.['codex-app'], ['demo'], 'only updated unmodified TOML entry should be recorded as owned');
  } finally {
    await fs.rm(legacyTomlProj, { recursive: true, force: true });
    await fs.rm(legacyTomlSrc, { recursive: true, force: true });
  }

  // 12d-4. Legacy 2.x update must NOT clobber a sibling extension's MCP server or launder ownership of unchanged v1->v1
  const legSibProj = await createMinimalProject('aif-ext-leg-sib-');
  const legSibSrcA = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-leg-siba-'));
  const legSibSrcB = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-leg-sibb-'));
  try {
    const v1Tpl = { command: 'shared-cmd', args: ['--v1'] };
    const v2Tpl = { command: 'shared-cmd', args: ['--v2'] };
    const sameTpl = { command: 'same-cmd', args: ['--v1'] };
    await fs.writeFile(path.join(legSibSrcB, 'extension.json'), JSON.stringify({
      name: 'ext-b', version: '1.0.0', mcpServers: [{ key: 'shared', template: v1Tpl }],
    }));
    assert.equal(runCli(legSibProj, ['extension', 'add', legSibSrcB]).status, 0);
    const extADir = path.join(legSibProj, '.ai-factory', 'extensions', 'ext-a');
    await fs.mkdir(extADir, { recursive: true });
    await fs.writeFile(path.join(extADir, 'extension.json'), JSON.stringify({
      name: 'ext-a', version: '1.0.0',
      mcpServers: [
        { key: 'shared', template: v1Tpl },
        { key: 'unchanged', template: sameTpl },
      ],
    }));
    await fs.writeFile(path.join(legSibSrcA, 'extension.json'), JSON.stringify({
      name: 'ext-a', version: '2.0.0',
      mcpServers: [
        { key: 'shared', template: v2Tpl },
        { key: 'unchanged', template: sameTpl },
      ],
    }));
    const mcpPath = path.join(legSibProj, '.mcp.json');
    const mcpInit = JSON.parse(await fs.readFile(mcpPath, 'utf8'));
    mcpInit.mcpServers.unchanged = sameTpl;
    await fs.writeFile(mcpPath, JSON.stringify(mcpInit, null, 2));
    const cfg = await loadConfig(legSibProj);
    cfg.extensions.push({ name: 'ext-a', source: legSibSrcA, version: '1.0.0' });
    await saveConfig(legSibProj, cfg);

    const updRes = runCli(legSibProj, ['extension', 'update', 'ext-a', '--force']);
    assert.equal(updRes.status, 0, `legacy sibling update failed: ${updRes.stdout}\n${updRes.stderr}`);
    const mcpAfter = JSON.parse(await fs.readFile(mcpPath, 'utf8'));
    assert.deepEqual(mcpAfter.mcpServers.shared, v1Tpl, 'sibling extension MCP server must not be clobbered');
    const cfgAfter = await loadConfig(legSibProj);
    const extARec = cfgAfter.extensions.find(e => e.name === 'ext-a');
    assert.equal(extARec?.ownedMcpServers?.universal, undefined, 'must not claim ownership of sibling or unchanged legacy server');
  } finally {
    await fs.rm(legSibProj, { recursive: true, force: true });
    await fs.rm(legSibSrcA, { recursive: true, force: true });
    await fs.rm(legSibSrcB, { recursive: true, force: true });
  }

  // 12e. Repairing an invalid installed manifest with Claude tool-permission markers must succeed
  const repairProj = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-repair-'));
  const repairSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-repair-src-'));
  try {
    execFileSync(process.execPath, [CLI_PATH, 'init', '--agents', 'claude', '--skills', 'aif-plan'], { cwd: repairProj });
    await fs.mkdir(path.join(repairSrc, 'skills', 's1'), { recursive: true });
    await fs.writeFile(path.join(repairSrc, 'skills', 's1', 'SKILL.md'), '---\nname: s1\ndescription: s\n---\n# S1\n');
    await fs.writeFile(path.join(repairSrc, 'extension.json'), JSON.stringify({
      name: 'ext-rep', version: '1.0.0', skills: ['skills/s1/'],
      toolPermissions: [{ target: 's1', agents: { claude: ['Read'] } }],
    }));
    assert.equal(runCli(repairProj, ['extension', 'add', repairSrc]).status, 0);
    await fs.writeFile(path.join(repairProj, '.ai-factory', 'extensions', 'ext-rep', 'extension.json'), JSON.stringify({
      name: 'ext-rep', version: '1.0.0', commands: [{ name: 'BAD NAME', description: 'bad', module: 'x.js' }],
    }));
    await fs.writeFile(path.join(repairSrc, 'extension.json'), JSON.stringify({
      name: 'ext-rep', version: '1.1.0', skills: ['skills/s1/'],
      toolPermissions: [{ target: 's1', agents: { claude: ['Read'] } }],
    }));
    const repairRes = runCli(repairProj, ['extension', 'update', 'ext-rep', '--force']);
    assert.equal(repairRes.status, 0, `repair update failed: ${repairRes.stdout}\n${repairRes.stderr}`);
    assert.match(repairRes.stdout, /1\.1\.0/);
  } finally {
    await fs.rm(repairProj, { recursive: true, force: true });
    await fs.rm(repairSrc, { recursive: true, force: true });
  }

  // 12f. extension remove skips MCP preflight on unrelated agents with no owned keys
  const unrelatedProj = await createMinimalProject('aif-ext-unrelated-mcp-', [
    { id: 'universal', skillsDir: '.agents/skills', installedSkills: [], mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false } },
    { id: 'codex-app', skillsDir: '.agents/skills', installedSkills: [], mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false } },
  ]);
  const unrelatedSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-unrelated-src-'));
  try {
    await fs.writeFile(path.join(unrelatedSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-unrel', version: '1.0.0',
      mcpServers: [{ key: 'u-srv', template: { command: 'node', args: [] } }],
    }));
    const addRes = runCli(unrelatedProj, ['extension', 'add', unrelatedSrc]);
    assert.equal(addRes.status, 0, `add failed: ${addRes.stdout}\n${addRes.stderr}`);
    const cfg = await loadConfig(unrelatedProj);
    // Simulate ownership on universal only, and make codex-app TOML unreadable by replacing it with a directory
    cfg.extensions[0].ownedMcpServers = { universal: ['u-srv'] };
    await saveConfig(unrelatedProj, cfg);
    await fs.rm(path.join(unrelatedProj, '.codex', 'config.toml'), { force: true });
    await fs.mkdir(path.join(unrelatedProj, '.codex', 'config.toml'), { recursive: true });
    const rmRes = runCli(unrelatedProj, ['extension', 'remove', 'aif-ext-unrel']);
    assert.equal(rmRes.status, 0, `remove should ignore unrelated agent MCP file: ${rmRes.stdout}\n${rmRes.stderr}`);
    const mcpAfterUnrel = JSON.parse(await fs.readFile(path.join(unrelatedProj, '.mcp.json'), 'utf8'));
    assert.equal(mcpAfterUnrel.mcpServers['u-srv'], undefined, 'owned MCP server on valid agent must be removed');
    const cfgAfterUnrel = await loadConfig(unrelatedProj);
    assert.equal(cfgAfterUnrel.extensions.some(e => e.name === 'aif-ext-unrel'), false, 'extension must be removed from config');
  } finally {
    await fs.rm(unrelatedProj, { recursive: true, force: true });
    await fs.rm(unrelatedSrc, { recursive: true, force: true });
  }
}

console.log('Review & audit fix regressions (section 12) passed.');

// 13. Partial MCP removal warns about declared servers preserved without extension ownership
// (chatgpt P2): a user-preexisting identical entry survives next to the removed ext-created one.
{
  const project = await createMinimalProject('aif-ext-mcp-mix-');
  const extSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-mcp-mix-src-'));
  try {
    const userEntry = { command: 'node', args: ['user.js'] };
    // Pre-existing user server identical to the extension template: never recorded as owned.
    await fs.writeFile(path.join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { 'user-preexisting': userEntry },
    }));
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-mcp-mix',
      version: '1.0.0',
      mcpServers: [
        { key: 'ext-created', template: { command: 'node', args: ['ext.js'] } },
        { key: 'user-preexisting', template: userEntry },
      ],
    }));
    const addRes = runCli(project, ['extension', 'add', extSrc]);
    assert.equal(addRes.status, 0, `add failed: ${addRes.stdout}\n${addRes.stderr}`);
    const cfg = await loadConfig(project);
    const owned = cfg.extensions[0]?.ownedMcpServers?.universal ?? [];
    assert.ok(owned.includes('ext-created'), `ext-created must be recorded as owned: ${JSON.stringify(owned)}`);
    assert.ok(!owned.includes('user-preexisting'), `user-preexisting must NOT be recorded as owned: ${JSON.stringify(owned)}`);

    const rmRes = runCli(project, ['extension', 'remove', 'aif-ext-mcp-mix']);
    assert.equal(rmRes.status, 0, `remove failed: ${rmRes.stdout}\n${rmRes.stderr}`);
    const mcpAfter = JSON.parse(await fs.readFile(path.join(project, '.mcp.json'), 'utf8'));
    assert.equal(mcpAfter.mcpServers['ext-created'], undefined, 'extension-created MCP server must be removed');
    assert.deepEqual(mcpAfter.mcpServers['user-preexisting'], userEntry, 'user pre-existing MCP server must be preserved');
    assert.match(rmRes.stdout, /user-preexisting/, 'remove must warn about the preserved unowned declared server');
    assert.match(rmRes.stdout, /not recorded as extension-owned/, 'warning must explain the server is not extension-owned');
  } finally {
    await fs.rm(project, { recursive: true, force: true });
    await fs.rm(extSrc, { recursive: true, force: true });
  }
}

console.log('Partial MCP removal warning regression (section 13) passed.');

// 14. inspectMcpSettings preflight classification + BOM tolerance (audit-findings-merge-blockers Task 5)
{
  const { inspectMcpSettings, configureExtensionMcpServers } = await import('../dist/core/mcp.js');
  const proj = await createMinimalProject('aif-mcp-inspect-');
  try {
    const mcpPath = path.join(proj, '.mcp.json');

    let r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'missing', 'absent .mcp.json must be missing');
    assert.equal(r.settingsPath, mcpPath);

    await fs.writeFile(mcpPath, '   \n');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'ok', 'whitespace-only settings must be ok');
    assert.deepEqual(r.settings, {});

    await fs.writeFile(mcpPath, '﻿{"mcpServers":{}}');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'ok', 'BOM-prefixed JSON must be ok');

    await fs.writeFile(mcpPath, '{ broken json');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'invalid-json', 'malformed JSON must be invalid-json');

    await fs.writeFile(mcpPath, '{\n  // user comment\n  "mcpServers": {},\n}');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'jsonc', 'line comment must classify as jsonc');

    await fs.writeFile(mcpPath, '{"mcpServers": {},}');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'jsonc', 'trailing comma must classify as jsonc');

    await fs.writeFile(mcpPath, '{"mcpServers": {}, "note": "see http://x // not a comment"}');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'ok', 'comment markers inside strings must not classify as jsonc');

    await fs.writeFile(mcpPath, '[]');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'not-object', 'non-object root must be not-object');

    await fs.writeFile(mcpPath, '{"mcpServers": []}');
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'not-object', 'non-object server container must be not-object');

    await fs.rm(mcpPath);
    await fs.mkdir(mcpPath);
    r = await inspectMcpSettings(proj, 'universal');
    assert.equal(r.status, 'unreadable', 'unreadable settings path must be unreadable');
    await fs.rm(mcpPath, { recursive: true });

    // codex-toml is not JSON-inspectable: missing then unsupported-format once present
    r = await inspectMcpSettings(proj, 'codex-app');
    assert.equal(r.status, 'missing', 'absent config.toml must be missing');
    const tomlPath = path.join(proj, '.codex', 'config.toml');
    await fs.mkdir(path.dirname(tomlPath), { recursive: true });
    await fs.writeFile(tomlPath, '[mcp_servers.x]\ncommand = "npx"\n');
    r = await inspectMcpSettings(proj, 'codex-app');
    assert.equal(r.status, 'unsupported-format', 'existing TOML must be unsupported-format');

    // Agents without MCP support/settings file classify as missing with empty path
    r = await inspectMcpSettings(proj, 'gemini');
    assert.equal(r.status, 'missing');
    assert.equal(r.settingsPath, '');

    // configureExtensionMcpServers must tolerate a BOM-prefixed settings file
    await fs.writeFile(mcpPath, '﻿{"mcpServers":{}}');
    const configured = await configureExtensionMcpServers(proj, 'universal', [
      { key: 'bom-srv', template: { command: 'node', args: ['-v'] } },
    ]);
    assert.deepEqual(configured, ['bom-srv']);
    const written = JSON.parse(await fs.readFile(mcpPath, 'utf8'));
    assert.deepEqual(written.mcpServers['bom-srv'], { command: 'node', args: ['-v'] });

    // JSONC file must still fail-safe: configure must throw, never rewrite it
    const jsoncContent = '{\n  // keep me\n  "mcpServers": {}\n}';
    await fs.writeFile(mcpPath, jsoncContent);
    await assert.rejects(
      () => configureExtensionMcpServers(proj, 'universal', [
        { key: 'jsonc-srv', template: { command: 'node', args: [] } },
      ]),
      /invalid JSON/,
      'configure must keep fail-safe throw on JSONC content',
    );
    assert.equal(await fs.readFile(mcpPath, 'utf8'), jsoncContent, 'JSONC file must remain untouched');
  } finally {
    await fs.rm(proj, { recursive: true, force: true });
  }
}

console.log('inspectMcpSettings classification and BOM regression tests (section 14) passed.');

// 15. inspectCodexMcpUpsert preflight for Codex TOML conflicts (audit-findings-merge-blockers Task 6)
{
  const { inspectCodexMcpUpsert } = await import('../dist/core/mcp.js');
  const proj = await createMinimalProject('aif-mcp-upsert-');
  try {
    const tomlPath = path.join(proj, '.codex', 'config.toml');

    let r = await inspectCodexMcpUpsert(proj, 'codex-app', ['github']);
    assert.equal(r.status, 'missing', 'absent config.toml must be missing');
    assert.equal(r.settingsPath, tomlPath);

    await fs.mkdir(path.dirname(tomlPath), { recursive: true });
    await fs.mkdir(tomlPath);
    r = await inspectCodexMcpUpsert(proj, 'codex-app', ['github']);
    assert.equal(r.status, 'unreadable', 'unreadable config.toml must be unreadable');
    await fs.rm(tomlPath, { recursive: true });

    await fs.writeFile(tomlPath, 'mcp_servers.github.command = "user-owned"\n');
    r = await inspectCodexMcpUpsert(proj, 'codex-app', ['github']);
    assert.equal(r.status, 'conflicts', 'top-level dotted key must conflict');
    assert.ok(r.conflicts.length > 0);

    r = await inspectCodexMcpUpsert(proj, 'codex-app', ['filesystem']);
    assert.equal(r.status, 'ok', 'unrelated key must not conflict');

    await fs.writeFile(tomlPath, '[mcp_servers.github]\ncommand = "npx"\nargs = []\n');
    r = await inspectCodexMcpUpsert(proj, 'codex-app', ['github']);
    assert.equal(r.status, 'ok', 'existing managed table without conflicts must be ok');

    // Agents without MCP support report ok with an empty path
    r = await inspectCodexMcpUpsert(proj, 'gemini', ['github']);
    assert.equal(r.status, 'ok');
    assert.equal(r.settingsPath, '');
  } finally {
    await fs.rm(proj, { recursive: true, force: true });
  }
}

// 16. Legacy "_" command names load for installed extensions; new manifests stay strict
{
  const extDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-legacy-cmd-'));
  try {
    await fs.mkdir(path.join(extDir, 'commands'), { recursive: true });
    await fs.writeFile(path.join(extDir, 'commands', 'db_sync.js'), 'export function register() {}\n');
    const manifestWith = async name => {
      await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
        name: 'aif-ext-legacy-cmd',
        version: '1.0.0',
        commands: [{ name, description: 'test', module: './commands/db_sync.js' }],
      }));
    };

    // Installed manifests (2.x allowed any command name) keep working with a warning.
    await manifestWith('db_sync');
    const installed = await loadInstalledExtensionManifest(extDir);
    assert.equal(installed?.commands?.[0]?.name, 'db_sync', 'installed legacy "_" command name must load');

    // Names outside the legacy set still fail even for installed manifests.
    await manifestWith('my cmd');
    await assert.rejects(loadInstalledExtensionManifest(extDir), /Invalid extension command name/);

    // Duplicate MCP server keys are rejected: a second entry with the same key but a
    // different template would otherwise be mistaken for a user modification.
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-legacy-cmd',
      version: '1.0.0',
      mcpServers: [
        { key: 'dup', template: { command: 'one' } },
        { key: 'dup', template: { command: 'two' } },
      ],
    }));
    await assert.rejects(loadInstalledExtensionManifest(extDir), /Duplicate MCP server key/);
  } finally {
    await fs.rm(extDir, { recursive: true, force: true });
  }
}

console.log('inspectCodexMcpUpsert regression tests (section 15) passed.');
console.log('legacy command name regression tests (section 16) passed.');

// 17. Per-agent MCP ownership on update: recorded ownership for one agent must not
// preserve a user-modified server on another agent (zai m12). With a corrupt old
// manifest there are no declared keys to fall back on, so only ownedMcpServers counts.
{
  const claudeAgent = {
    id: 'claude',
    skillsDir: '.claude/skills',
    installedSkills: [],
    mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
  };
  const cursorAgent = {
    id: 'cursor',
    skillsDir: '.cursor/skills',
    installedSkills: [],
    mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
  };
  const project = await createMinimalProject('aif-ext-peragent-mcp-', [claudeAgent, cursorAgent]);
  const extSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-ext-peragent-src-'));
  try {
    const template = { command: 'node', args: ['srv.js'] };
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: 'aif-ext-peragent',
      version: '1.0.1',
      mcpServers: [{ key: 'shared', template }],
    }));

    // claude's entry is extension-owned and user-modified (preserve + warn);
    // cursor's entry is user-owned and user-modified (must fail, not silently preserve).
    await fs.writeFile(path.join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { shared: { ...template, env: { TOKEN: 'claude-edit' } } },
    }, null, 2));
    await fs.mkdir(path.join(project, '.cursor'), { recursive: true });
    await fs.writeFile(path.join(project, '.cursor', 'mcp.json'), JSON.stringify({
      mcpServers: { shared: { command: 'node', args: ['user-cursor.js'] } },
    }, null, 2));

    const extDir = path.join(project, '.ai-factory', 'extensions', 'aif-ext-peragent');
    await fs.mkdir(extDir, { recursive: true });
    await fs.writeFile(path.join(extDir, 'extension.json'), '{ broken');
    const cfg = await loadConfig(project);
    cfg.extensions = [{
      name: 'aif-ext-peragent',
      source: extSrc,
      version: '1.0.0',
      ownedMcpServers: { claude: ['shared'] },
    }];
    await saveConfig(project, cfg);

    const updRes = runCli(project, ['extension', 'update', 'aif-ext-peragent', '--force']);
    assert.notEqual(updRes.status, 0, `update must fail on unowned modified MCP server for cursor: ${updRes.stdout}\n${updRes.stderr}`);
    assert.match(
      updRes.stdout + updRes.stderr,
      /already exists with a different configuration|different configuration/i,
      `expected MCP conflict error, got: ${updRes.stdout}\n${updRes.stderr}`,
    );
    const cursorAfter = JSON.parse(await fs.readFile(path.join(project, '.cursor', 'mcp.json'), 'utf8'));
    assert.deepEqual(
      cursorAfter.mcpServers.shared,
      { command: 'node', args: ['user-cursor.js'] },
      'user-owned cursor MCP server must remain untouched',
    );
  } finally {
    await fs.rm(project, { recursive: true, force: true });
    await fs.rm(extSrc, { recursive: true, force: true });
  }
}

console.log('Per-agent MCP ownership regression (section 17) passed.');

// 18. Codex TOML conflict detection and key listing must inspect lines that open multiline strings,
// and ANSI sanitization must cover extensionUpdateLocked and cli/index.ts warnings.
{
  const { findCodexMcpUpsertConflicts, listCodexMcpServerKeysToml } = await import('../dist/core/mcp-toml.js');
  const { configureExtensionMcpServers } = await import('../dist/core/mcp.js');

  const topMultiline = 'mcp_servers = """\nhello\n"""\n';
  assert.ok(
    findCodexMcpUpsertConflicts(topMultiline, ['github']).length > 0,
    'top-level multiline mcp_servers assignment must conflict with [mcp_servers.github]',
  );

  const inlineMultiline = '[mcp_servers]\ngithub = """\ncommand = "custom"\n"""\n';
  assert.ok(
    findCodexMcpUpsertConflicts(inlineMultiline, ['github']).length > 0,
    'multiline entry inside [mcp_servers] must conflict with [mcp_servers.github]',
  );
  assert.deepEqual(
    listCodexMcpServerKeysToml(inlineMultiline),
    ['github'],
    'multiline entry inside [mcp_servers] must be listed as a configured key',
  );

  const topDottedMultiline = 'mcp_servers.github = """\nvalue\n"""\n';
  assert.ok(
    findCodexMcpUpsertConflicts(topDottedMultiline, ['github']).length > 0,
    'top-level dotted multiline assignment must conflict with [mcp_servers.github]',
  );
  assert.deepEqual(
    listCodexMcpServerKeysToml(topDottedMultiline),
    ['github'],
    'top-level dotted multiline assignment must be listed as a configured key',
  );

  // configureExtensionMcpServers must not call onCreated when Codex TOML upsert throws a conflict
  const codexProject = await createMinimalProject('aif-codex-oncreated-', [{
    id: 'codex-app',
    skillsDir: '.codex/skills',
    installedSkills: [],
    mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
  }]);
  try {
    await fs.mkdir(path.join(codexProject, '.codex'), { recursive: true });
    await fs.writeFile(path.join(codexProject, '.codex', 'config.toml'), inlineMultiline);
    const created = [];
    await assert.rejects(
      configureExtensionMcpServers(
        codexProject,
        'codex-app',
        [{ key: 'github', template: { command: 'node', args: ['-v'] } }],
        { onCreated: key => created.push(key) },
      ),
      /conflict|already defined/i,
    );
    assert.deepEqual(created, [], 'onCreated must not fire when Codex TOML write fails with a conflict');
  } finally {
    await fs.rm(codexProject, { recursive: true, force: true });
  }

  // extensionUpdateLocked must strip ANSI escape sequences from manifest/config output
  const ansiProject = await createMinimalProject('aif-ext-ansi-update-');
  try {
    const extSrc = path.join(ansiProject, 'src-ext');
    await fs.mkdir(extSrc, { recursive: true });
    const badName = 'aif-ext-\x1b]0;INJECTED\x07ok';
    await fs.writeFile(path.join(extSrc, 'extension.json'), JSON.stringify({
      name: badName,
      version: '1.0.0',
    }));
    const cfg = await loadConfig(ansiProject);
    cfg.extensions = [{ name: badName, source: extSrc, version: '1.0.0' }];
    await saveConfig(ansiProject, cfg);
    const updRes = runCli(ansiProject, ['extension', 'update', 'missing-ext']);
    assert.notEqual(updRes.status, 0);
    assert.ok(
      !updRes.stdout.includes('\x1b]0;INJECTED'),
      `extension update output must strip OSC ANSI escapes, got: ${JSON.stringify(updRes.stdout)}`,
    );
  } finally {
    await fs.rm(ansiProject, { recursive: true, force: true });
  }
}

console.log('TOML multiline-start, onCreated ordering, and ANSI update sanitization (section 18) passed.');

// 19. JSON configureExtensionMcpServers must not invoke onCreated before writeJsonFile succeeds,
// and built-in commands must not load extension modules while `help <ext-cmd>` still does.
{
  const { configureExtensionMcpServers } = await import('../dist/core/mcp.js');

  const jsonProject = await createMinimalProject('aif-json-oncreated-', [{
    id: 'universal',
    skillsDir: '.agents/skills',
    installedSkills: [],
    mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
  }]);
  try {
    const mcpPath = path.join(jsonProject, '.mcp.json');
    await fs.writeFile(mcpPath, JSON.stringify({ mcpServers: ['not-an-object'] }));
    const created = [];
    await assert.rejects(
      configureExtensionMcpServers(
        jsonProject,
        'universal',
        [{ key: 'github', template: { command: 'node', args: ['-v'] } }],
        { onCreated: key => created.push(key) },
      ),
      /must be a JSON object/i,
    );
    assert.deepEqual(created, [], 'onCreated must not fire when JSON MCP container check or write fails');
  } finally {
    await fs.rm(jsonProject, { recursive: true, force: true });
  }

  const extSkipProject = await createMinimalProject('aif-builtin-ext-free-');
  try {
    const extDir = path.join(extSkipProject, '.ai-factory', 'extensions', 'aif-ext-probe');
    const markerFile = path.join(extSkipProject, 'ext-loaded.marker');
    await fs.mkdir(extDir, { recursive: true });
    await fs.writeFile(path.join(extDir, 'probe.mjs'), [
      "import fs from 'node:fs';",
      `fs.writeFileSync(${JSON.stringify(markerFile)}, 'loaded');`,
      'export function register(program) {',
      "  program.command('probe-ext').description('Probe extension command').action(() => {});",
      '}',
    ].join('\n'));
    await fs.writeFile(path.join(extDir, 'extension.json'), JSON.stringify({
      name: 'aif-ext-probe',
      version: '1.0.0',
      commands: [{ name: 'probe-ext', description: 'Probe', module: 'probe.mjs' }],
    }));
    const cfg = await loadConfig(extSkipProject);
    cfg.extensions = [{ name: 'aif-ext-probe', source: extDir, version: '1.0.0' }];
    await saveConfig(extSkipProject, cfg);

    const builtinRes = runCli(extSkipProject, ['dispatch', 'unknown-phase']);
    assert.notEqual(builtinRes.status, 0);
    assert.equal(
      await fs.access(markerFile).then(() => true, () => false),
      false,
      'built-in command execution must not load extension modules',
    );

    const helpRes = runCli(extSkipProject, ['help', 'probe-ext']);
    assert.equal(helpRes.status, 0, `help for extension command must succeed: ${helpRes.stderr}`);
    assert.match(helpRes.stdout, /Probe extension command/);
    assert.equal(
      await fs.access(markerFile).then(() => true, () => false),
      true,
      '`help <ext-cmd>` must still load the extension module',
    );
  } finally {
    await fs.rm(extSkipProject, { recursive: true, force: true });
  }
}

console.log('JSON onCreated ordering and built-in extension-free execution (section 19) passed.');
