import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { readJsonFile, writeJsonFile, getMcpDir, ensureDir, fileExists, readTextFile, writeTextFile } from '../utils/fs.js';
import { getAgentConfig } from './agents.js';
import {
  inspectCodexMcpServerBlock,
  isMcpFixDebugEnabled,
  removeExtensionCodexMcpServersToml,
  upsertCodexMcpServersToml,
} from './mcp-toml.js';

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

const KNOWN_MCP_TEMPLATE_KEYS = new Set(['command', 'args', 'env']);

export function validateMcpTemplate(template: unknown, key: string): asserts template is McpServerConfig {
  if (typeof template !== 'object' || template === null || Array.isArray(template)) {
    throw new Error(`MCP server "${key}": template must be an object`);
  }
  const t = template as Record<string, unknown>;
  const unknownKeys = Object.keys(t).filter(k => !KNOWN_MCP_TEMPLATE_KEYS.has(k));
  if (unknownKeys.length > 0) {
    throw new Error(`MCP server "${key}": template has unknown keys: ${unknownKeys.join(', ')}. Allowed keys: command, args, env`);
  }
  if (!t.command || typeof t.command !== 'string') {
    throw new Error(`MCP server "${key}": template must have a non-empty "command" string`);
  }
  if (t.args !== undefined && (!Array.isArray(t.args) || t.args.some(a => typeof a !== 'string'))) {
    throw new Error(`MCP server "${key}": template "args" must be an array of strings`);
  }
  if (
    t.env !== undefined && (
      typeof t.env !== 'object' ||
      t.env === null ||
      Array.isArray(t.env) ||
      Object.values(t.env).some(v => typeof v !== 'string')
    )
  ) {
    throw new Error(`MCP server "${key}": template "env" must be a record of strings`);
  }
}

interface OpenCodeMcpServerConfig {
  type: 'local';
  command: string[];
  environment?: Record<string, string>;
}

/** Stdio server shape shared by the JSON MCP settings of VS Code and ZCode. */
interface JsonStdioMcpServerConfig {
  type: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface McpOptions {
  github: boolean;
  filesystem: boolean;
  postgres: boolean;
  chromeDevtools: boolean;
  playwright: boolean;
}

type McpSettingsFormat = 'standard' | 'opencode' | 'vscode' | 'zcode' | 'codex-toml';

interface McpServerDefinition {
  key: keyof McpOptions;
  templateFile: string;
  instruction: string;
}

function toOpenCodeFormat(config: McpServerConfig): OpenCodeMcpServerConfig {
  const command = [config.command, ...(config.args || [])];
  const result: OpenCodeMcpServerConfig = { type: 'local', command };
  if (config.env) {
    result.environment = config.env;
  }
  return result;
}

function normalizeVsCodeEnvValue(value: string): string {
  const envRefMatch = value.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/);
  if (!envRefMatch) {
    return value;
  }
  return `\${env:${envRefMatch[1]}}`;
}

function toVsCodeFormat(config: McpServerConfig): JsonStdioMcpServerConfig {
  const result: JsonStdioMcpServerConfig = { type: 'stdio', command: config.command };

  if (config.args && config.args.length > 0) {
    result.args = [...config.args];
  }

  if (config.env && Object.keys(config.env).length > 0) {
    result.env = Object.fromEntries(
      Object.entries(config.env).map(([key, value]) => [key, normalizeVsCodeEnvValue(value)]),
    );
  }

  return result;
}

// ZCode does not expand `${VAR}` templates in configuration files and drops a
// server that has an unknown key. Stdio servers inherit the ZCode process
// environment, so a bare placeholder is passed through by omitting it instead
// of reaching the server as a literal string.
function toZCodeFormat(config: McpServerConfig): JsonStdioMcpServerConfig {
  const result: JsonStdioMcpServerConfig = { type: 'stdio', command: config.command };

  if (config.args && config.args.length > 0) {
    result.args = [...config.args];
  }

  if (config.env) {
    const env = Object.fromEntries(
      Object.entries(config.env).filter(([, value]) => !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value)),
    );
    if (Object.keys(env).length > 0) {
      result.env = env;
    }
  }

  return result;
}

const MCP_SERVERS: McpServerDefinition[] = [
  {
    key: 'github',
    templateFile: 'github.json',
    instruction: 'GitHub MCP: Set GITHUB_TOKEN environment variable with your GitHub personal access token',
  },
  {
    key: 'filesystem',
    templateFile: 'filesystem.json',
    instruction: 'Filesystem MCP: No additional configuration needed. Server provides file access tools.',
  },
  {
    key: 'postgres',
    templateFile: 'postgres.json',
    instruction: 'Postgres MCP: Set DATABASE_URL environment variable with your PostgreSQL connection string',
  },
  {
    key: 'chromeDevtools',
    templateFile: 'chrome-devtools.json',
    instruction: 'Chrome Devtools MCP: No additional configuration needed. Server provides your coding agent control and inspect a live Chrome browser.',
  },
  {
    key: 'playwright',
    templateFile: 'playwright.json',
    instruction: 'Playwright MCP: No additional configuration needed. Server provides browser automation via accessibility tree for web testing and interaction.',
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function ensureNestedRecord(object: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = object[key];
  if (isRecord(value)) {
    return value;
  }
  const next: Record<string, unknown> = {};
  object[key] = next;
  return next;
}

async function loadSettings(settingsPath: string): Promise<Record<string, unknown>> {
  if (!(await fileExists(settingsPath))) {
    return {};
  }

  const content = await readTextFile(settingsPath);
  if (content === null) {
    // An existing file that cannot be read must never be replaced by a fresh settings object.
    throw new Error(
      `Cannot update MCP settings: "${settingsPath}" exists but could not be read. Fix its permissions or remove the file, then retry.`,
    );
  }
  // An empty (or whitespace-only) file holds no user data: treat it as an empty document
  // instead of blocking configuration with a JSON parse error.
  if (content.trim() === '') {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    // Returning {} here made configureMcp overwrite a user file with one stray comma.
    throw new Error(
      `Cannot update MCP settings: "${settingsPath}" contains invalid JSON. Fix or remove the file, then retry.`,
    );
  }
  if (!isRecord(parsed)) {
    const found = Array.isArray(parsed) ? 'an array' : parsed === null ? 'null' : `a ${typeof parsed}`;
    // Merging into {} and writing back silently discarded the original document.
    throw new Error(
      `Cannot update MCP settings: "${settingsPath}" must contain a JSON object at the root (found ${found}). Fix or remove the file, then retry.`,
    );
  }
  return parsed;
}

function resolveMcpSettingsFormat(agentId: string): McpSettingsFormat {
  if (agentId === 'codex-app') {
    return 'codex-toml';
  }
  if (agentId === 'opencode') {
    return 'opencode';
  }
  if (agentId === 'zcode') {
    return 'zcode';
  }
  if (agentId === 'copilot') {
    return 'vscode';
  }
  return 'standard';
}

/**
 * Directory path of the server container for each JSON settings format. Write and removal
 * share it so a format can never be written under one key and removed from another.
 */
function getServerContainerPath(format: Exclude<McpSettingsFormat, 'codex-toml'>): string[] {
  switch (format) {
    case 'opencode':
      return ['mcp'];
    case 'zcode':
      return ['mcp', 'servers'];
    case 'vscode':
      return ['servers'];
    default:
      return ['mcpServers'];
  }
}

function ensureServerContainer(
  settings: Record<string, unknown>,
  format: Exclude<McpSettingsFormat, 'codex-toml'>,
): Record<string, unknown> {
  let cursor = settings;
  for (const key of getServerContainerPath(format)) {
    cursor = ensureNestedRecord(cursor, key);
  }
  return cursor;
}

function readServerContainer(
  settings: Record<string, unknown>,
  format: Exclude<McpSettingsFormat, 'codex-toml'>,
): Record<string, unknown> | undefined {
  let cursor: unknown = settings;
  for (const key of getServerContainerPath(format)) {
    if (!isRecord(cursor)) return undefined;
    cursor = cursor[key];
  }
  return isRecord(cursor) ? cursor : undefined;
}

function renderServerConfig(
  format: Exclude<McpSettingsFormat, 'codex-toml'>,
  template: McpServerConfig,
): unknown {
  if (format === 'opencode') return toOpenCodeFormat(template);
  if (format === 'zcode') return toZCodeFormat(template);
  if (format === 'vscode') return toVsCodeFormat(template);
  return template;
}

function applyServerConfig(
  settings: Record<string, unknown>,
  format: Exclude<McpSettingsFormat, 'codex-toml'>,
  key: string,
  template: McpServerConfig,
): void {
  const container = ensureServerContainer(settings, format);
  container[key] = renderServerConfig(format, template);
}

async function writeCodexTomlMcpSettings(
  settingsPath: string,
  servers: { key: string; template: McpServerConfig }[],
): Promise<void> {
  try {
    const exists = await fileExists(settingsPath);
    const currentSettings = await readTextFile(settingsPath);
    if (exists && currentSettings === null) {
      // An existing file that cannot be read must never be replaced by a fresh document.
      throw new Error(
        `Cannot update MCP settings: "${settingsPath}" exists but could not be read. Fix its permissions or remove the file, then retry.`,
      );
    }
    await writeTextFile(settingsPath, upsertCodexMcpServersToml(currentSettings ?? '', servers));
  } catch (error) {
    const keys = servers.map(server => server.key).join(', ');
    throw new Error(`Failed to write Codex MCP TOML settings at ${settingsPath} for MCP server key(s) ${keys}: ${(error as Error).message}`);
  }
}

async function removeCodexTomlMcpSettings(
  settingsPath: string,
  servers: Array<{ key: string; template?: McpServerConfig | string }>,
  options: { onPreserved?: (key: string) => void } = {},
): Promise<void> {
  const keys = servers.map(server => server.key);
  try {
    const exists = await fileExists(settingsPath);
    const currentSettings = await readTextFile(settingsPath);
    if (exists && currentSettings === null) {
      throw new Error(
        `Cannot update MCP settings: "${settingsPath}" exists but could not be read. Fix its permissions or remove the file, then retry.`,
      );
    }
    if (currentSettings === null) {
      return;
    }
    const nextSettings = removeExtensionCodexMcpServersToml(currentSettings, servers, options);
    if (nextSettings !== currentSettings) {
      await writeTextFile(settingsPath, nextSettings);
    }
  } catch (error) {
    throw new Error(`Failed to remove Codex MCP TOML settings at ${settingsPath} for MCP server key(s) ${keys.join(', ')}: ${(error as Error).message}`);
  }
}

export async function configureMcp(projectDir: string, options: McpOptions, agentId: string = 'claude'): Promise<string[]> {
  const agent = getAgentConfig(agentId);

  if (!agent.supportsMcp || !agent.settingsFile) {
    return [];
  }

  const format = resolveMcpSettingsFormat(agentId);
  const settingsPath = path.join(projectDir, agent.settingsFile);
  const settingsDir = path.dirname(settingsPath);

  await ensureDir(settingsDir);

  const mcpTemplatesDir = path.join(getMcpDir(), 'templates');
  const selectedServers: { key: string; template: McpServerConfig }[] = [];

  for (const server of MCP_SERVERS) {
    if (!options[server.key]) {
      continue;
    }

    const template = await readJsonFile<McpServerConfig>(path.join(mcpTemplatesDir, server.templateFile));
    if (!template) {
      continue;
    }

    selectedServers.push({ key: server.key, template });
  }

  if (selectedServers.length === 0) {
    return [];
  }

  if (format === 'codex-toml') {
    await writeCodexTomlMcpSettings(settingsPath, selectedServers);
  } else {
    const settings = await loadSettings(settingsPath);
    for (const server of selectedServers) {
      applyServerConfig(settings, format, server.key, server.template);
    }
    await writeJsonFile(settingsPath, settings);
  }

  return selectedServers.map(server => server.key);
}

export function getMcpInstructions(servers: string[]): string[] {
  const selected = new Set(servers);
  return MCP_SERVERS
    .filter(server => selected.has(server.key))
    .map(server => server.instruction);
}

export interface ConfigureExtensionMcpOptions {
  /** Keys owned by an earlier version of this extension (or rollback target) whose user-edited config must be preserved instead of failing. */
  preserveKeys?: ReadonlySet<string>;
  onPreserved?: (key: string) => void;
  /** Called for keys newly created by this extension (not pre-existing identical user entries). */
  onCreated?: (key: string) => void;
}

export interface RemoveExtensionMcpOptions {
  onPreserved?: (key: string) => void;
}

export async function configureExtensionMcpServers(
  projectDir: string,
  agentId: string,
  servers: { key: string; template: McpServerConfig }[],
  options: ConfigureExtensionMcpOptions = {},
): Promise<string[]> {
  const agent = getAgentConfig(agentId);
  if (!agent.supportsMcp || !agent.settingsFile) {
    return [];
  }

  const format = resolveMcpSettingsFormat(agentId);
  const settingsPath = path.join(projectDir, agent.settingsFile);
  await ensureDir(path.dirname(settingsPath));
  const configured: string[] = [];

  if (format === 'codex-toml') {
    const exists = await fileExists(settingsPath);
    const currentSettings = await readTextFile(settingsPath);
    if (exists && currentSettings === null) {
      throw new Error(
        `Cannot update MCP settings: "${settingsPath}" exists but could not be read. Fix its permissions or remove the file, then retry.`,
      );
    }
    const serversToWrite: { key: string; template: McpServerConfig }[] = [];
    for (const server of servers) {
      const inspection = currentSettings !== null
        ? inspectCodexMcpServerBlock(currentSettings, server.key, server.template)
        : 'missing';
      if (inspection === 'modified') {
        if (options.preserveKeys?.has(server.key)) {
          options.onPreserved?.(server.key);
          continue;
        }
        throw new Error(
          `MCP server key "${server.key}" already exists in "${settingsPath}" with a different configuration; rename the extension server or remove the existing entry before installing.`,
        );
      }
      if (inspection === 'missing') {
        options.onCreated?.(server.key);
      } else if (isMcpFixDebugEnabled()) {
        console.log('[FIX] Reusing pre-existing identical Codex TOML MCP server without claiming ownership', {
          agentId,
          key: server.key,
        });
      }
      serversToWrite.push(server);
      configured.push(server.key);
    }
    if (serversToWrite.length > 0) {
      await writeCodexTomlMcpSettings(settingsPath, serversToWrite);
    }
    return configured;
  }

  const settings = await loadSettings(settingsPath);

  const container = readServerContainer(settings, format);
  for (const { key, template } of servers) {
    const rendered = renderServerConfig(format, template);
    const existing = container && Object.hasOwn(container, key) ? container[key] : undefined;
    if (existing !== undefined && !isDeepStrictEqual(existing, rendered)) {
      if (options.preserveKeys?.has(key)) {
        // User customized an MCP server previously installed by this extension: keep their
        // configuration intact during update or rollback instead of overwriting or failing.
        options.onPreserved?.(key);
        continue;
      }
      // Never overwrite a server the extension did not write: uninstall would delete it.
      throw new Error(
        `MCP server key "${key}" already exists in "${settingsPath}" with a different configuration; rename the extension server or remove the existing entry before installing.`,
      );
    }
    if (existing === undefined) {
      options.onCreated?.(key);
    } else if (isMcpFixDebugEnabled()) {
      console.log('[FIX] Reusing pre-existing identical JSON MCP server without claiming ownership', {
        agentId,
        key,
      });
    }
    applyServerConfig(settings, format, key, template);
    configured.push(key);
  }

  if (configured.length > 0) {
    await writeJsonFile(settingsPath, settings);
  }

  return configured;
}

export async function assertExtensionMcpSettingsRemovable(
  projectDir: string,
  agents: { id: string }[],
): Promise<void> {
  for (const agentInfo of agents) {
    const agent = getAgentConfig(agentInfo.id);
    if (!agent.supportsMcp || !agent.settingsFile) continue;
    const format = resolveMcpSettingsFormat(agentInfo.id);
    const settingsPath = path.join(projectDir, agent.settingsFile);
    if (format === 'codex-toml') {
      const exists = await fileExists(settingsPath);
      const currentSettings = await readTextFile(settingsPath);
      if (exists && currentSettings === null) {
        throw new Error(
          `Cannot update MCP settings: "${settingsPath}" exists but could not be read. Fix its permissions or remove the file, then retry.`,
        );
      }
    } else {
      await loadSettings(settingsPath);
    }
  }
}

export async function removeExtensionMcpServers(
  projectDir: string,
  agentId: string,
  servers: Array<{ key: string; template?: McpServerConfig | string } | string>,
  options: RemoveExtensionMcpOptions = {},
): Promise<void> {
  const normalizedServers = servers.map(server =>
    typeof server === 'string' ? { key: server } : server,
  );
  const agent = getAgentConfig(agentId);
  if (!agent.supportsMcp || !agent.settingsFile) {
    return;
  }

  const format = resolveMcpSettingsFormat(agentId);
  const settingsPath = path.join(projectDir, agent.settingsFile);

  if (format === 'codex-toml') {
    await removeCodexTomlMcpSettings(settingsPath, normalizedServers, options);
    return;
  }

  const settings = await loadSettings(settingsPath);
  const container = readServerContainer(settings, format);

  if (!container) return;

  let changed = false;
  for (const { key, template } of normalizedServers) {
    if (!Object.hasOwn(container, key)) continue;
    // Delete only the entry the extension installed: a user-edited or user-created server
    // under the same key must survive uninstall. A string template (file reference) cannot be
    // compared here, and a key-only caller keeps the previous delete-by-key behavior.
    if (
      template !== undefined &&
      typeof template !== 'string' &&
      !isDeepStrictEqual(container[key], renderServerConfig(format, template))
    ) {
      options.onPreserved?.(key);
      if (isMcpFixDebugEnabled()) {
        console.log('[FIX] Preserving user-modified MCP server on uninstall', { agentId, key });
      }
      continue;
    }
    delete container[key];
    changed = true;
  }

  if (changed) {
    await writeJsonFile(settingsPath, settings);
  }
}
