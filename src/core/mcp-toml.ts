import { isDeepStrictEqual } from 'node:util';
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

function stripTomlInlineComment(line: string): string {
  let quote: '' | '"' | "'" = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'") quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlQuotedStringAt(input: string, start: number): { value: string; nextIndex: number } | null {
  const quote = input[start];
  if (quote !== '"' && quote !== "'") return null;
  let i = start + 1;
  let value = '';
  while (i < input.length) {
    const ch = input[i];
    if (quote === '"' && ch === '\\' && i + 1 < input.length) {
      const next = input[i + 1];
      if (next === 'n') value += '\n';
      else if (next === 't') value += '\t';
      else if (next === 'r') value += '\r';
      else if (next === 'b') value += '\b';
      else if (next === 'f') value += '\f';
      else if (next === '"' || next === '\\') value += next;
      else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
        value += String.fromCodePoint(Number.parseInt(input.slice(i + 2, i + 6), 16));
        i += 6;
        continue;
      } else if (next === 'U' && /^[0-9a-fA-F]{8}$/.test(input.slice(i + 2, i + 10))) {
        value += String.fromCodePoint(Number.parseInt(input.slice(i + 2, i + 10), 16));
        i += 10;
        continue;
      } else {
        return null;
      }
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { value, nextIndex: i + 1 };
    }
    value += ch;
    i += 1;
  }
  return null;
}

function parseTomlKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (!trimmed) return null;
  if (trimmed[0] === '"' || trimmed[0] === "'") {
    const parsed = parseTomlQuotedStringAt(trimmed, 0);
    if (!parsed || parsed.nextIndex !== trimmed.length) return null;
    return parsed.value;
  }
  return TOML_BARE_KEY_PATTERN.test(trimmed) ? trimmed : null;
}

function splitTopLevelTomlKeyValue(statement: string): { key: string; rawValue: string } | null {
  let quote: '' | '"' | "'" = '';
  for (let i = 0; i < statement.length; i += 1) {
    const ch = statement[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < statement.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'") quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '=') {
      const key = parseTomlKey(statement.slice(0, i));
      if (key === null) return null;
      return { key, rawValue: statement.slice(i + 1).trim() };
    }
  }
  return null;
}

function parseTomlStringValue(rawValue: string): string | null {
  if (!rawValue || rawValue.startsWith('"""') || rawValue.startsWith("'''")) return null;
  const parsed = parseTomlQuotedStringAt(rawValue, 0);
  if (!parsed || parsed.nextIndex !== rawValue.length) return null;
  return parsed.value;
}

function parseTomlStringArrayValue(rawValue: string): string[] | null {
  if (!rawValue.startsWith('[') || !rawValue.endsWith(']')) return null;
  const items: string[] = [];
  let i = 1;
  const end = rawValue.length - 1;
  while (i < end) {
    while (i < end && /\s/.test(rawValue[i])) i += 1;
    if (i >= end) break;
    if (rawValue.startsWith("'''", i) || rawValue.startsWith('"""', i)) return null;
    const parsed = parseTomlQuotedStringAt(rawValue, i);
    if (!parsed) return null;
    items.push(parsed.value);
    i = parsed.nextIndex;
    while (i < end && /\s/.test(rawValue[i])) i += 1;
    if (i < end) {
      if (rawValue[i] !== ',') return null;
      i += 1;
    }
  }
  return items;
}

function hasBalancedTopLevelBrackets(text: string): boolean {
  let quote: '' | '"' | "'" = '';
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'") quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return quote === '' && depth === 0;
}

export type CodexTomlServerInspection = 'missing' | 'matches' | 'modified';

/**
 * Inspect `[mcp_servers.<key>]` semantically so comments, whitespace, key order, and
 * TOML quoting differences match the template while real value/subtable edits are preserved.
 */
export function inspectCodexMcpServerBlock(
  content: string,
  key: string,
  template: McpServerConfig,
): CodexTomlServerInspection {
  const keySet = new Set([key]);
  const lines = content.split(/\r?\n/);
  let found = false;
  let sawRootTable = false;
  let sawEnvTable = false;
  let activeScope: 'root' | 'env' | null = null;
  let pendingStatement = '';
  const rootValues: Record<string, string | string[]> = Object.create(null);
  const envValues: Record<string, string> = Object.create(null);

  const flushStatement = (): boolean => {
    const trimmed = pendingStatement.trim();
    pendingStatement = '';
    if (!trimmed) return true;
    const kv = splitTopLevelTomlKeyValue(trimmed);
    if (!kv) return false;
    if (activeScope === 'root') {
      if (Object.hasOwn(rootValues, kv.key)) return false;
      if (kv.key === 'command') {
        const str = parseTomlStringValue(kv.rawValue);
        if (str === null) return false;
        rootValues.command = str;
        return true;
      }
      if (kv.key === 'args' || kv.key === 'env_vars') {
        const arr = parseTomlStringArrayValue(kv.rawValue);
        if (arr === null) return false;
        rootValues[kv.key] = arr;
        return true;
      }
      return false;
    }
    if (activeScope === 'env') {
      if (Object.hasOwn(envValues, kv.key)) return false;
      const str = parseTomlStringValue(kv.rawValue);
      if (str === null) return false;
      envValues[kv.key] = str;
      return true;
    }
    return true;
  };

  for (const line of lines) {
    if (activeScope !== null && pendingStatement !== '') {
      const stripped = stripTomlInlineComment(line).trim();
      if (stripped) {
        pendingStatement += ` ${stripped}`;
      }
      if (hasBalancedTopLevelBrackets(pendingStatement)) {
        if (!flushStatement()) return 'modified';
      }
      continue;
    }

    const table = parseTomlTableSegments(line);
    if (table) {
      if (pendingStatement !== '') return 'modified';
      if (isManagedServerTable(table.segments, keySet)) {
        found = true;
        if (table.isArrayTable || table.segments.length > 3) return 'modified';
        if (table.segments.length === 2) {
          if (sawRootTable) return 'modified';
          sawRootTable = true;
          activeScope = 'root';
        } else if (table.segments[2] === 'env') {
          if (sawEnvTable) return 'modified';
          sawEnvTable = true;
          activeScope = 'env';
        } else {
          return 'modified';
        }
      } else {
        activeScope = null;
      }
      continue;
    }

    if (activeScope === null) continue;
    const stripped = stripTomlInlineComment(line).trim();
    if (!stripped) continue;
    pendingStatement = stripped;
    if (hasBalancedTopLevelBrackets(pendingStatement)) {
      if (!flushStatement()) return 'modified';
    }
  }

  if (pendingStatement !== '') return 'modified';
  if (!found) return 'missing';
  if (!sawRootTable || typeof rootValues.command !== 'string') return 'modified';

  const expected = toCodexTomlFormat(template);
  if (rootValues.command !== expected.command) return 'modified';
  if (!isDeepStrictEqual(rootValues.args ?? [], expected.args ?? [])) return 'modified';
  if (!isDeepStrictEqual(rootValues.env_vars ?? [], expected.envVars ?? [])) return 'modified';
  const expectedEnv = expected.env ?? {};
  const envKeys = Object.keys(envValues);
  const expectedEnvKeys = Object.keys(expectedEnv);
  if (envKeys.length !== expectedEnvKeys.length) return 'modified';
  for (const envKey of expectedEnvKeys) {
    if (!Object.hasOwn(envValues, envKey) || envValues[envKey] !== expectedEnv[envKey]) {
      return 'modified';
    }
  }
  return 'matches';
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
      const inspection = inspectCodexMcpServerBlock(content, key, template);
      if (inspection === 'missing') continue;
      if (inspection === 'modified') {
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
