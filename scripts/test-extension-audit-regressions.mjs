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
const { updateSkills } = await import('../dist/core/installer.js');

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

// 4. KiloCode aif-roadmap directory -> flat workflow migration (Zai #1.1)
{
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'aif-kilo-migrate-'));
  try {
    const legacyDir = path.join(project, '.kilocode', 'skills', 'aif-roadmap');
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.writeFile(path.join(legacyDir, 'SKILL.md'), '# legacy 2.x roadmap dir');
    // Compute managed hash matching 2.x layout (hashManagedDirectory)
    const { createHash } = await import('node:crypto');
    const h = createHash('sha256');
    h.update('path:SKILL.md\n');
    h.update(Buffer.from('# legacy 2.x roadmap dir', 'utf8'));
    h.update('\n');
    const legacyHash = h.digest('hex');

    const agent = {
      id: 'kilocode',
      skillsDir: '.kilocode/skills',
      installedSkills: ['aif-roadmap'],
      managedSkills: {
        'aif-roadmap': {
          sourceHash: legacyHash,
          installedHash: legacyHash,
        },
      },
      mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
    };

    await updateSkills(agent, project);

    const flatExists = await fs.access(path.join(project, '.kilocode', 'workflows', 'aif-roadmap.md')).then(() => true, () => false);
    const oldDirExists = await fs.access(legacyDir).then(() => true, () => false);
    assert.equal(flatExists, true, 'KiloCode update must install flat workflows/aif-roadmap.md');
    assert.equal(oldDirExists, false, 'KiloCode update must remove unmodified legacy skills/aif-roadmap directory');
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
}

console.log('Extension, MCP, CLI help, and KiloCode migration regression tests passed.');
