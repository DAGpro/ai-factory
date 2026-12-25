import type { McpServerConfig } from './mcp.js';

interface CodexTomlServerConfig {
  command: string;
  args?: string[];
  envVars?: string[];
  env?: Record<string, string>;
}

const SERVER_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const TOML_BARE_KEY_PATTERN = /^[A-Za-z0-9_-]+$/;
const ENV_REF_PATTERN = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

function assertValidServerKey(key: string): void {
  if (!SERVER_KEY_PATTERN.test(key)) {
    throw new Error(
      `MCP server "${key}": Codex TOML server keys must start with an ASCII letter/digit and contain only letters, digits, "_", "-", and "."`,
    );
  }
}

function formatTomlString(value: string): string {
  return JSON.stringify(value);
}

function formatTomlKey(value: string): string {
  return TOML_BARE_KEY_PATTERN.test(value) ? value : formatTomlString(value);
}

function formatTomlArray(values: string[]): string {
  return `[${values.map(formatTomlString).join(', ')}]`;
}

function toCodexTomlFormat(template: McpServerConfig): CodexTomlServerConfig {
  const result: CodexTomlServerConfig = { command: template.command };

  if (template.args && template.args.length > 0) {
    result.args = [...template.args];
  }

  if (template.env && Object.keys(template.env).length > 0) {
    const envVars: string[] = [];
    const literalEnv: Record<string, string> = {};

    for (const [key, value] of Object.entries(template.env)) {
      const envRef = value.match(ENV_REF_PATTERN);
      if (envRef) {
        envVars.push(envRef[1]);
      } else {
        literalEnv[key] = value;
      }
    }

    if (envVars.length > 0) {
      result.envVars = envVars;
    }
    if (Object.keys(literalEnv).length > 0) {
      result.env = literalEnv;
    }
  }

  return result;
}

function serializeCodexMcpServer(key: string, template: McpServerConfig): string {
  assertValidServerKey(key);
  const formattedServerKey = formatTomlKey(key);
  const server = toCodexTomlFormat(template);
  const lines = [
    `[mcp_servers.${formattedServerKey}]`,
    `command = ${formatTomlString(server.command)}`,
  ];

  if (server.args) {
    lines.push(`args = ${formatTomlArray(server.args)}`);
  }

  if (server.envVars) {
    lines.push(`env_vars = ${formatTomlArray(server.envVars)}`);
  }

  if (server.env) {
    lines.push('', `[mcp_servers.${formattedServerKey}.env]`);
    for (const [envKey, envValue] of Object.entries(server.env)) {
      lines.push(`${formatTomlKey(envKey)} = ${formatTomlString(envValue)}`);
    }
  }

  if (formattedServerKey !== key && isMcpFixDebugEnabled()) {
    console.log('[FIX] Quoted non-bare Codex TOML MCP server key', { key, formattedServerKey });
  }

  return lines.join('\n');
}

export function isMcpFixDebugEnabled(): boolean {
  const level = process.env.LOG_LEVEL?.trim().toLowerCase();
  const rawDebug = process.env.DEBUG_FIX?.trim().toLowerCase();
  const debugFix = Boolean(rawDebug) && rawDebug !== '0' && rawDebug !== 'false';
  return level === 'debug' || debugFix;
}

function parseTomlTableSegments(line: string): { segments: string[]; isArrayTable: boolean } | null {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('[')) return null;
  const isArrayTable = trimmed.startsWith('[[');
  let i = isArrayTable ? 2 : 1;
  const segments: string[] = [];

  while (i < trimmed.length) {
    while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) i += 1;
    if (i >= trimmed.length) return null;

    const ch = trimmed[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let value = '';
      let closed = false;
      while (i < trimmed.length) {
        const cur = trimmed[i];
        if (quote === '"' && cur === '\\' && i + 1 < trimmed.length) {
          const next = trimmed[i + 1];
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
          i += 2;
          continue;
        }
        if (cur === quote) {
          i += 1;
          closed = true;
          break;
        }
        value += cur;
        i += 1;
      }
      if (!closed) return null;
      segments.push(value);
    } else {
      const start = i;
      while (i < trimmed.length && /[A-Za-z0-9_-]/.test(trimmed[i])) i += 1;
      if (i === start) return null;
      segments.push(trimmed.slice(start, i));
    }

    while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) i += 1;
    if (trimmed[i] === '.') {
      i += 1;
      continue;
    }
    const closing = isArrayTable ? ']]' : ']';
    if (trimmed.startsWith(closing, i)) {
      const rest = trimmed.slice(i + closing.length).trim();
      if (rest === '' || rest.startsWith('#')) {
        return { segments, isArrayTable };
      }
      return null;
    }
    return null;
  }

  return null;
}

function isManagedServerTable(segments: string[], keys: Set<string>): boolean {
  return segments.length >= 2 && segments[0] === 'mcp_servers' && keys.has(segments[1]);
}

export function serializeCodexMcpServerBlock(key: string, template: McpServerConfig): string {
  return serializeCodexMcpServer(key, template)
    .split('\n')
    .filter(line => line.trim() !== '')
    .join('\n');
}

export function extractCodexMcpServerBlock(content: string, key: string): string | null {
  const keySet = new Set([key]);
  const lines = content.split(/\r?\n/);
  const blockLines: string[] = [];
  let collecting = false;
  let found = false;

  for (const line of lines) {
    const table = parseTomlTableSegments(line);
    if (table) {
      const wasCollecting = collecting;
      collecting = isManagedServerTable(table.segments, keySet);
      if (collecting) {
        found = true;
        if (isMcpFixDebugEnabled()) {
          console.log('[FIX] Matched Codex TOML table block', {
            key,
            table: table.segments.join('.'),
            isArrayTable: table.isArrayTable,
          });
        }
      } else if (wasCollecting && isMcpFixDebugEnabled()) {
        console.log('[FIX] Ended Codex TOML server block at table boundary', {
          key,
          boundaryTable: table.segments.join('.'),
          isArrayTable: table.isArrayTable,
        });
      }
    }
    if (collecting && line.trim() !== '') {
      blockLines.push(line.trimEnd());
    }
  }

  return found ? blockLines.join('\n') : null;
}

export function removeCodexMcpServersToml(content: string, keys: string[]): string {
  const keySet = new Set(keys);
  const lines = content.split(/\r?\n/);
  const kept: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const table = parseTomlTableSegments(line);
    if (table) {
      const wasSkipping = skipping;
      skipping = isManagedServerTable(table.segments, keySet);
      if (wasSkipping && !skipping && isMcpFixDebugEnabled()) {
        console.log('[FIX] Stopped skipping Codex TOML block at table boundary', {
          boundaryTable: table.segments.join('.'),
          isArrayTable: table.isArrayTable,
        });
      }
    }

    if (!skipping) {
      kept.push(line);
    }
  }

  const trimmed = kept.join('\n').trimEnd();
  return trimmed ? `${trimmed}\n` : '';
}

export function removeExtensionCodexMcpServersToml(
  content: string,
  servers: Array<{ key: string; template?: McpServerConfig | string }>,
): string {
  const keysToRemove: string[] = [];
  for (const { key, template } of servers) {
    if (template !== undefined && typeof template !== 'string') {
      const existing = extractCodexMcpServerBlock(content, key);
      if (existing === null) continue;
      if (existing !== serializeCodexMcpServerBlock(key, template)) {
        if (isMcpFixDebugEnabled()) {
          console.log('[FIX] Preserving user-modified Codex TOML MCP server on uninstall', { key });
        }
        continue;
      }
    }
    keysToRemove.push(key);
  }
  return keysToRemove.length > 0 ? removeCodexMcpServersToml(content, keysToRemove) : content;
}

export function upsertCodexMcpServersToml(
  content: string,
  servers: { key: string; template: McpServerConfig }[],
): string {
  const keys = servers.map(server => server.key);
  const base = removeCodexMcpServersToml(content, keys).trimEnd();
  const blocks = servers
    .map(server => serializeCodexMcpServer(server.key, server.template))
    .join('\n\n');

  if (!blocks) {
    return base ? `${base}\n` : '';
  }

  return base ? `${base}\n\n${blocks}\n` : `${blocks}\n`;
}
