import { isDeepStrictEqual } from 'node:util';
import type { McpServerConfig } from './mcp.js';

interface CodexTomlServerConfig {
  command: string;
  args?: string[];
  envVars?: string[];
  env?: Record<string, string>;
}

const SERVER_KEY_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const TOML_BARE_KEY_PATTERN = /^[A-Za-z0-9_-]+$/;
const ENV_REF_PATTERN = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

function assertValidServerKey(key: string): void {
  if (!SERVER_KEY_PATTERN.test(key)) {
    throw new Error(
      `MCP server "${key}": Codex TOML server keys must contain only ASCII letters, digits, "_", "-", and "."`,
    );
  }
}

function formatTomlString(value: string): string {
  // JSON.stringify escapes C0 controls but not U+007F (DEL), which TOML 1.0 forbids raw.
  return JSON.stringify(value).replace(/\u007F/g, '\\u007F');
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
    const literalEnv: Record<string, string> = Object.create(null);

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
  const debugFix = rawDebug === '1';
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
      const parsed = parseTomlQuotedStringAt(trimmed, i);
      if (!parsed) return null;
      segments.push(parsed.value);
      i = parsed.nextIndex;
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

/**
 * A multi-segment `[mcp_servers.a.b]` header (or `a.b.c = ...` inside `[mcp_servers]`) defines a
 * *nested* TOML path, which is never the same key as the quoted literal `[mcp_servers."a.b"]`
 * the serializer writes. When the joined path equals a dotted server key, the file already
 * holds a conflicting definition the managed-table logic cannot see.
 */
function isNestedDottedServerPath(segments: string[], key: string): boolean {
  return (
    segments.length > 2 &&
    segments[0] === 'mcp_servers' &&
    segments.slice(1).join('.') === key
  );
}

/** Parse a (possibly dotted and/or quoted) TOML key into its segment values. */
function parseTomlDottedKeyPath(rawKey: string): string[] | null {
  const segments: string[] = [];
  let i = 0;
  while (i < rawKey.length) {
    while (i < rawKey.length && /\s/.test(rawKey[i])) i += 1;
    if (i >= rawKey.length) break;
    const ch = rawKey[i];
    if (ch === '"' || ch === "'") {
      const parsed = parseTomlQuotedStringAt(rawKey, i);
      if (!parsed) return null;
      segments.push(parsed.value);
      i = parsed.nextIndex;
    } else {
      const start = i;
      while (i < rawKey.length && /[A-Za-z0-9_-]/.test(rawKey[i])) i += 1;
      if (i === start) return null;
      segments.push(rawKey.slice(start, i));
    }
    while (i < rawKey.length && /\s/.test(rawKey[i])) i += 1;
    if (i < rawKey.length) {
      if (rawKey[i] !== '.') return null;
      i += 1;
    }
  }
  return segments.length > 0 ? segments : null;
}

/** Split `key.path = value` on the first top-level `=`; returns the raw key text. */
function splitTomlKeyStatement(statement: string): { rawKey: string; rawValue: string } | null {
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
      return { rawKey: statement.slice(0, i), rawValue: statement.slice(i + 1).trim() };
    }
  }
  return null;
}

/**
 * Appending `[mcp_servers.<key>]` produces invalid TOML when `mcp_servers` is already defined
 * as a value (inline table, string, ...) or when `<key>` was already defined inside
 * `[mcp_servers]` or via top-level dotted keys. Returns descriptions of every conflict found;
 * an empty array means the upsert is safe. Managed tables for the same keys are ignored
 * because upsert removes them before appending.
 */
export function findCodexMcpUpsertConflicts(content: string, keys: string[]): string[] {
  const keySet = new Set(keys);
  const conflicts = new Set<string>();
  const lines = content.split(/\r?\n/);
  // 'top' = before any table header, 'mcp' = inside [mcp_servers], 'other' = any other table,
  // 'managed' = inside a [mcp_servers.<target>] block that upsert will remove anyway.
  let scope: 'top' | 'mcp' | 'other' | 'managed' = 'top';
  let multilineQuote: '' | '"""' | "'''" = '';

  const noteConflict = (description: string) => conflicts.add(description);

  for (const line of lines) {
    if (multilineQuote !== '') {
      multilineQuote = advanceTomlMultilineState(line, multilineQuote);
      continue;
    }
    // Advance multiline state *after* inspecting the current line: a key opening a multiline
    // string (`mcp_servers = """` or `github = """`) still defines that key on this line.
    const nextMultilineQuote = advanceTomlMultilineState(line, '');

    const table = parseTomlTableSegments(line);
    if (table) {
      if (table.isArrayTable) {
        if (table.segments[0] === 'mcp_servers') {
          if (table.segments.length === 1) {
            // `[[mcp_servers]]` makes mcp_servers an array of tables: no
            // `[mcp_servers.<key>]` table can be defined underneath it.
            for (const key of keys) {
              noteConflict(
                `"mcp_servers" is already defined as an array of tables ([[mcp_servers]]); ` +
                  `[mcp_servers.${formatTomlKey(key)}] cannot be added. Remove the [[mcp_servers]] entries first.`,
              );
            }
          } else {
            // `[[mcp_servers.<path>]]` conflicts with the server key equal to the joined
            // sub-path (covers both `[[mcp_servers.foo]]` and dotted `[[mcp_servers.a.b]]`).
            const arrayPath = table.segments.slice(1).join('.');
            const matchedKey = keys.find(key => key === arrayPath);
            if (matchedKey !== undefined) {
              noteConflict(
                `array-of-tables header "[[${table.segments.join('.')}]]" conflicts with server key ` +
                  `"${matchedKey}" (remove the [[...]] entry or choose a different key)`,
              );
            }
          }
        }
        scope = 'other';
      } else if (isManagedServerTable(table.segments, keySet)) {
        scope = 'managed';
      } else if (table.segments.length === 1 && table.segments[0] === 'mcp_servers') {
        scope = 'mcp';
      } else if (
        keys.some(key => isNestedDottedServerPath(table.segments, key))
      ) {
        scope = 'other';
        noteConflict(
          `unquoted dotted table "[${table.segments.join('.')}]"` +
            ` conflicts with server key "${keys.find(key => isNestedDottedServerPath(table.segments, key))}" ` +
            `(quote the key as a single segment, e.g. [mcp_servers."a.b"], or remove the stale entry)`,
        );
      } else {
        scope = 'other';
      }
      multilineQuote = nextMultilineQuote;
      continue;
    }

    if (scope === 'other' || scope === 'managed') {
      multilineQuote = nextMultilineQuote;
      continue;
    }
    const stripped = stripTomlInlineComment(line).trim();
    if (!stripped) {
      multilineQuote = nextMultilineQuote;
      continue;
    }
    const kv = splitTomlKeyStatement(stripped);
    if (!kv) {
      multilineQuote = nextMultilineQuote;
      continue;
    }
    const pathSegments = parseTomlDottedKeyPath(kv.rawKey);
    multilineQuote = nextMultilineQuote;
    if (!pathSegments) continue;

    if (scope === 'top') {
      if (pathSegments[0] !== 'mcp_servers') continue;
      if (pathSegments.length === 1) {
        // `mcp_servers = <anything>` at top level makes every `[mcp_servers.*]` header invalid.
        for (const key of keys) {
          noteConflict(
            `"mcp_servers" is already defined as a value at the top level; ` +
              `[mcp_servers.${formatTomlKey(key)}] cannot be added. Move the servers into a [mcp_servers] table or remove the inline definition.`,
          );
        }
        continue;
      }
      // `mcp_servers.<seg>... = ...`: conflicts the key whose serialized segment equals <seg>.
      const definedSegment = pathSegments[1];
      const rest = pathSegments.slice(1);
      for (const key of keys) {
        if (definedSegment === key) {
          noteConflict(
            `"mcp_servers.${key}" is already defined via a dotted key; ` +
              `[mcp_servers.${formatTomlKey(key)}] cannot be added. Remove the dotted definition first.`,
          );
          continue;
        }
        // Unquoted nested path matching a dotted key (e.g. mcp_servers.my.server.command = ...).
        if (!key.includes('.')) continue;
        for (let i = 1; i <= rest.length; i += 1) {
          if (rest.slice(0, i).join('.') === key) {
            noteConflict(
              `unquoted dotted key "mcp_servers.${rest.join('.')}" conflicts with server key "${key}" ` +
                `(quote the key as a single segment or remove the stale entry)`,
            );
            break;
          }
        }
      }
      continue;
    }

    // scope === 'mcp': key-value pairs inside [mcp_servers].
    const pathJoined = pathSegments.join('.');
    for (const key of keys) {
      if (pathSegments[0] === key) {
        noteConflict(
          `"${key}" is already defined inside [mcp_servers]; ` +
            `[mcp_servers.${formatTomlKey(key)}] cannot be added. Remove the existing entry first.`,
        );
        continue;
      }
      if (!key.includes('.')) continue;
      // Any statement whose path has the dotted key as a prefix defines that server.
      for (let i = 1; i <= pathSegments.length; i += 1) {
        if (pathSegments.slice(0, i).join('.') === key) {
          noteConflict(
            `unquoted dotted key "${pathJoined}" inside [mcp_servers] conflicts with server key "${key}" ` +
              `(quote the key as a single segment or remove the stale entry)`,
          );
          break;
        }
      }
    }
  }

  return [...conflicts];
}

/**
 * List MCP server keys currently defined in a Codex `config.toml`: `[mcp_servers.<key>]`
 * tables (quoted literal keys included, env sub-tables resolve to their server key),
 * inline entries under `[mcp_servers]`, and top-level `mcp_servers.<key>...` dotted keys.
 * Array-of-tables `[[mcp_servers...]]` entries are not server keys and are ignored.
 */
export function listCodexMcpServerKeysToml(content: string): string[] {
  const keys = new Set<string>();
  let scope: 'top' | 'mcp' | 'other' = 'top';
  let multilineQuote: '' | '"""' | "'''" = '';

  for (const line of content.split(/\r?\n/)) {
    if (multilineQuote !== '') {
      multilineQuote = advanceTomlMultilineState(line, multilineQuote);
      continue;
    }
    const nextMultilineQuote = advanceTomlMultilineState(line, '');

    const table = parseTomlTableSegments(line);
    if (table) {
      if (table.isArrayTable) {
        scope = 'other';
      } else if (table.segments[0] === 'mcp_servers') {
        if (table.segments.length === 1) {
          scope = 'mcp';
        } else {
          keys.add(table.segments[1]);
          scope = 'other';
        }
      } else {
        scope = 'other';
      }
      multilineQuote = nextMultilineQuote;
      continue;
    }

    const stripped = stripTomlInlineComment(line).trim();
    if (!stripped) {
      multilineQuote = nextMultilineQuote;
      continue;
    }
    const kv = splitTomlKeyStatement(stripped);
    if (!kv) {
      multilineQuote = nextMultilineQuote;
      continue;
    }
    const pathSegments = parseTomlDottedKeyPath(kv.rawKey);
    multilineQuote = nextMultilineQuote;
    if (!pathSegments) continue;

    if (scope === 'mcp') {
      keys.add(pathSegments[0]);
    } else if (scope === 'top' && pathSegments[0] === 'mcp_servers' && pathSegments.length >= 2) {
      keys.add(pathSegments[1]);
    }
  }

  return [...keys];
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
        const codePoint = Number.parseInt(input.slice(i + 2, i + 10), 16);
        if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
          return null;
        }
        value += String.fromCodePoint(codePoint);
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
  let multilineQuote: '' | '"""' | "'''" = '';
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
    if (multilineQuote !== '') {
      if (activeScope !== null) {
        if (pendingStatement === '') return 'modified';
        pendingStatement += `\n${line}`;
        multilineQuote = advanceTomlMultilineState(line, multilineQuote);
        if (multilineQuote === '' && hasBalancedTopLevelBrackets(pendingStatement)) {
          if (!flushStatement()) return 'modified';
        }
      } else {
        multilineQuote = advanceTomlMultilineState(line, multilineQuote);
      }
      continue;
    }

    if (activeScope !== null && pendingStatement !== '') {
      multilineQuote = advanceTomlMultilineState(line, multilineQuote);
      const stripped = multilineQuote !== '' ? line : stripTomlInlineComment(line).trim();
      if (stripped) {
        pendingStatement += multilineQuote !== '' ? `\n${stripped}` : ` ${stripped}`;
      }
      if (multilineQuote === '' && hasBalancedTopLevelBrackets(pendingStatement)) {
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
      } else if (
        !table.isArrayTable &&
        isNestedDottedServerPath(table.segments, key)
      ) {
        // `[mcp_servers.my.server]` is a nested path, not the quoted literal key "my.server":
        // report it as modified so removal preserves it instead of silently orphaning it.
        return 'modified';
      } else {
        activeScope = null;
      }
      continue;
    }

    multilineQuote = advanceTomlMultilineState(line, multilineQuote);
    if (activeScope === null) continue;
    const stripped = multilineQuote !== '' ? line : stripTomlInlineComment(line).trim();
    if (!stripped) continue;
    pendingStatement = stripped;
    if (multilineQuote === '' && hasBalancedTopLevelBrackets(pendingStatement)) {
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

function advanceTomlMultilineState(line: string, state: '' | '"""' | "'''"): '' | '"""' | "'''" {
  let active: '' | '"""' | "'''" | '"' | "'" = state;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (active === '') {
      if (ch === '#') break;
      if (line.startsWith('"""', i)) {
        active = '"""';
        i += 2;
      } else if (line.startsWith("'''", i)) {
        active = "'''";
        i += 2;
      } else if (ch === '"' || ch === "'") {
        active = ch;
      }
    } else if (active === '"""') {
      if (ch === '\\') {
        i += 1;
      } else if (line.startsWith('"""', i)) {
        // TOML 1.0 allows 1-2 literal quotes immediately before the closing `"""` delimiter;
        // consume the full consecutive quote run so closing consumes the *last* 3 quotes.
        let end = i + 3;
        while (end < line.length && line[end] === '"') end += 1;
        i = end - 1;
        active = '';
      }
    } else if (active === "'''") {
      if (line.startsWith("'''", i)) {
        let end = i + 3;
        while (end < line.length && line[end] === "'") end += 1;
        i = end - 1;
        active = '';
      }
    } else if (active === '"') {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        active = '';
      }
    } else if (active === "'" && ch === "'") {
      active = '';
    }
  }
  return active === '"""' || active === "'''" ? active : '';
}

function removeCodexMcpServersTomlWithFlag(content: string, keys: string[]): { content: string; removed: boolean } {
  const keySet = new Set(keys);
  // Preserve the file's dominant line ending: rewriting a CRLF config.toml as LF produces a
  // whole-file diff on Windows for what should be a surgical edit.
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const kept: string[] = [];
  let skipping = false;
  let removed = false;
  let multilineQuote: '' | '"""' | "'''" = '';

  for (const line of lines) {
    if (multilineQuote === '') {
      const table = parseTomlTableSegments(line);
      if (table) {
        const wasSkipping = skipping;
        skipping = isManagedServerTable(table.segments, keySet);
        if (skipping) removed = true;
        if (wasSkipping && !skipping && isMcpFixDebugEnabled()) {
          console.log('[FIX] Stopped skipping Codex TOML block at table boundary', {
            boundaryTable: table.segments.join('.'),
            isArrayTable: table.isArrayTable,
          });
        }
      }
    }

    multilineQuote = advanceTomlMultilineState(line, multilineQuote);
    if (!skipping) {
      kept.push(line);
    }
  }

  const trimmed = kept.join(eol).trimEnd();
  return { content: trimmed ? `${trimmed}${eol}` : '', removed };
}

export function removeCodexMcpServersToml(content: string, keys: string[]): string {
  return removeCodexMcpServersTomlWithFlag(content, keys).content;
}

export function removeExtensionCodexMcpServersTomlWithKeys(
  content: string,
  servers: Array<{ key: string; template?: McpServerConfig | string }>,
  options: { onPreserved?: (key: string) => void } = {},
): { content: string; removedKeys: string[] } {
  const keysToRemove: string[] = [];
  for (const { key, template } of servers) {
    if (template !== undefined && typeof template !== 'string') {
      const inspection = inspectCodexMcpServerBlock(content, key, template);
      if (inspection === 'missing') continue;
      if (inspection === 'modified') {
        options.onPreserved?.(key);
        if (isMcpFixDebugEnabled()) {
          console.log('[FIX] Preserving user-modified Codex TOML MCP server on uninstall', { key });
        }
        continue;
      }
    }
    keysToRemove.push(key);
  }
  if (keysToRemove.length === 0) {
    return { content, removedKeys: [] };
  }
  let current = content;
  const removedKeys: string[] = [];
  for (const key of keysToRemove) {
    const res = removeCodexMcpServersTomlWithFlag(current, [key]);
    if (res.removed) {
      removedKeys.push(key);
      current = res.content;
    }
  }
  return { content: current, removedKeys };
}

export function upsertCodexMcpServersToml(
  content: string,
  servers: { key: string; template: McpServerConfig }[],
): string {
  const keys = servers.map(server => server.key);
  // Appending `[mcp_servers.<key>]` is invalid TOML (or silently duplicates an unseen nested
  // definition) when the file already declares the key via inline tables or dotted keys.
  // Fail before touching the file instead of writing a config Codex cannot parse.
  const conflicts = findCodexMcpUpsertConflicts(content, keys);
  if (conflicts.length > 0) {
    throw new Error(
      `Cannot configure Codex MCP servers: ${conflicts.join(' ')}`,
    );
  }
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const base = removeCodexMcpServersToml(content, keys).trimEnd();
  const blocks = servers
    .map(server => serializeCodexMcpServer(server.key, server.template).replace(/\n/g, eol))
    .join(`${eol}${eol}`);

  if (!blocks) {
    return base ? `${base}${eol}` : '';
  }

  return base ? `${base}${eol}${eol}${blocks}${eol}` : `${blocks}${eol}`;
}
