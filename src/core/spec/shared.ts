import path from 'path';
import { createHash } from 'crypto';
import fs from 'fs-extra';
import { parse as parseYaml } from 'yaml';
import { readTextFile } from '../../utils/fs.js';
import type {
  MarkdownSection,
  MarkdownTable,
  ParsedPlanSpecRef,
  ScopeRow,
  SpecFrontmatter,
  SpecHashEntry,
  SpecPaths,
  SpecPolicy,
} from './types.js';

interface FencedSegment {
  inFence: boolean;
  lines: string[];
}

export const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';
const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);
export const VALID_SPEC_STATUSES = new Set(['draft', 'accepted', 'superseded']);
const SECTION_MARKER_RE = /^\s*<!--\s*aif:section:([a-z0-9-]+)\s*-->\s*$/i;
const INLINE_SECTION_MARKER_RE = /<!--\s*aif:section:([a-z0-9-]+)\s*-->/gi;

// Section anchors are the language-independent contract; these heading aliases are a best-effort
// fallback for specs whose human-readable headings were translated and whose anchor was lost.
// Mirrored byte-for-byte in skills/aif-roadmap/references/spec-hash.mjs (see hash parity tests).
const CHANGELOG_HEADING_ALIASES = [
  'spec changelog',
  'changelog',
  'change log',
  'журнал изменений',
  'история изменений',
  'änderungsprotokoll',
  'änderungshistorie',
  'journal des modifications',
  'historique des modifications',
  'registro de cambios',
  'historial de cambios',
  '变更日志',
  '更新日志',
  '变更记录',
  '変更履歴',
  '更新履歴',
  '변경 이력',
  '변경 내역',
  'registro de alterações',
  'histórico de alterações',
  'registro delle modifiche',
  'cronologia delle modifiche',
];
const CONTEXTS_MAP_HEADING_ALIASES = [
  'bounded contexts map',
  'contexts map',
  'карта контекстов',
  'карта ограниченных контекстов',
  'kontextkarte',
  'karte der bounded contexts',
  'carte des contextes',
  'mapa de contextos',
  '上下文映射',
  '上下文地图',
  'コンテキストマップ',
  '컨텍스트 맵',
  'mappa dei contesti',
];

function headingMatchesAliases(headingLine: string, aliases: string[]): boolean {
  if (!/^##\s+/.test(headingLine)) return false;
  const normalized = headingLine
    .replace(/^##\s+/, '')
    .replace(/^\d+[.)]\s*/, '')
    .trim()
    .toLowerCase();
  return aliases.some(alias => {
    if (!normalized.startsWith(alias)) return false;
    const rest = normalized.slice(alias.length);
    return rest === '' || /^[\s:：(（\[]/.test(rest);
  });
}

export function isChangelogHeading(headingLine: string): boolean {
  return headingMatchesAliases(headingLine, CHANGELOG_HEADING_ALIASES);
}

export function isContextsMapHeading(headingLine: string): boolean {
  return headingMatchesAliases(headingLine, CONTEXTS_MAP_HEADING_ALIASES);
}
export const CAP_ID_RE = /^SPEC-[A-Z0-9-]+-CAP-\d+$/;
const SPEC_ID_BODY_PATTERN = 'SPEC-(?:[A-Z0-9-]+-)?(?:CAP|REQ|INV|NFR|EXT|AC)-\\d+|SPEC-NFR-(?:[A-Z0-9-]+-)?\\d+';
const SPEC_ID_TOKEN_RE = new RegExp(SPEC_ID_BODY_PATTERN, 'g');
export const SPEC_ID_EXACT_RE = new RegExp(`^(?:${SPEC_ID_BODY_PATTERN})$`, 'i');
const DECLARED_SPEC_ID_RE = new RegExp(`^(?:\\s*(?:[-*]|\\d+[.)])|\\|)\\s*\`(${SPEC_ID_BODY_PATTERN})\``, 'gm');
export const REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR)-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const TRACE_REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR|EXT)-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const NFR_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?NFR-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export const TASK_HEADING_RE =
  /^##\s+(?:\d+\.\s*)?(?:Tasks?|Задач[аи]?|Fix Checklist|Aufgaben|Tâches|Tareas|任务)(?=\s|$|:)/i;

export function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isDebugEnabled(): boolean {
  const level = process.env.LOG_LEVEL?.toLowerCase();
  return level === 'debug' || Boolean(process.env.DEBUG);
}

export function logDebug(message: string, data?: Record<string, unknown>): void {
  if (!isDebugEnabled()) return;
  if (data) {
    console.error(`[aif:spec] DEBUG ${message} ${JSON.stringify(data)}`);
  } else {
    console.error(`[aif:spec] DEBUG ${message}`);
  }
}

export function normalizeRelPath(projectDir: string, absPath: string): string {
  return path.relative(projectDir, absPath).replaceAll('\\', '/');
}

/**
 * Determine whether `candidate` stays inside `canonicalProjectDir` without `..` prefix false positives.
 */
export function isInsideProject(canonicalProjectDir: string, candidate: string): boolean {
  const relative = path.relative(canonicalProjectDir, candidate);
  if (relative === '') return true;
  if (path.isAbsolute(relative)) return false;
  const firstSegment = relative.split(/[\\/]/)[0];
  return firstSegment !== '..';
}

async function resolveNearestCanonicalPath(targetPath: string): Promise<string> {
  let cursor = path.resolve(targetPath);
  const tailSegments: string[] = [];
  while (true) {
    if (await fs.pathExists(cursor)) {
      const canonical = await fs.realpath(cursor);
      return tailSegments.length > 0 ? path.join(canonical, ...tailSegments) : canonical;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return tailSegments.length > 0 ? path.join(cursor, ...tailSegments) : cursor;
    }
    tailSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
}

export async function assertBoundedPath(canonicalRoot: string, rawPath: string, label: string): Promise<string> {
  const abs = path.resolve(canonicalRoot, rawPath);
  if (!isInsideProject(canonicalRoot, abs)) {
    throw new Error(`Configured ${label} path "${rawPath}" escapes project directory "${canonicalRoot}".`);
  }
  const canonicalTarget = await resolveNearestCanonicalPath(abs);
  if (!isInsideProject(canonicalRoot, canonicalTarget)) {
    throw new Error(`Configured ${label} path "${rawPath}" resolves via symlink outside project directory "${canonicalRoot}".`);
  }
  return (await fs.pathExists(abs)) ? canonicalTarget : abs;
}

/**
 * Detect directed dependency cycles across an artifact adjacency map (`id -> depends_on[]`).
 */
export function detectDependencyCycles(adjacency: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  function visit(id: string): void {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      if (start >= 0) {
        cycles.push([...stack.slice(start), id]);
      }
      return;
    }
    if (visited.has(id)) return;
    const neighbors = adjacency.get(id);
    if (!neighbors) return;

    visiting.add(id);
    stack.push(id);
    for (const target of neighbors) {
      visit(target);
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  }

  for (const id of [...adjacency.keys()].sort(compareCodePoints)) {
    visit(id);
  }
  return cycles;
}

export function splitFencedSegments(text: string): FencedSegment[] {
  const lines = text.split('\n');
  const segments: FencedSegment[] = [];
  let currentLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const flush = (): void => {
    if (currentLines.length > 0) {
      segments.push({ inFence, lines: currentLines });
      currentLines = [];
    }
  };

  for (const line of lines) {
    if (!inFence) {
      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        // Backtick info strings cannot contain backticks in CommonMark.
        if (ch !== '`' || !rest.includes('`')) {
          flush();
          inFence = true;
          fenceChar = ch;
          fenceLen = marker.length;
          currentLines.push(line);
          continue;
        }
      }
      currentLines.push(line);
    } else {
      currentLines.push(line);
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        flush();
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  flush();
  return segments;
}

export function stripBomAndNormalizeLf(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function findClosingBacktickRunOnLine(line: string, start: number, runLen: number): number {
  let j = start;
  while (j < line.length) {
    if (line[j] !== '`') {
      j += 1;
      continue;
    }
    let closeLen = 0;
    while (j + closeLen < line.length && line[j + closeLen] === '`') {
      closeLen += 1;
    }
    if (closeLen === runLen) {
      return j + closeLen;
    }
    j += closeLen;
  }
  return -1;
}

function stripInlineCodeSpans(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i];
      i += 1;
      continue;
    }
    let runLen = 0;
    while (i + runLen < line.length && line[i + runLen] === '`') {
      runLen += 1;
    }
    const closedAt = findClosingBacktickRunOnLine(line, i + runLen, runLen);
    if (closedAt >= 0) {
      i = closedAt;
    } else {
      out += line.slice(i, i + runLen);
      i += runLen;
    }
  }
  return out;
}

export function stripFencedCodeBlocks(text: string): string {
  return splitFencedSegments(stripBomAndNormalizeLf(text))
    .filter(seg => !seg.inFence)
    .flatMap(seg => seg.lines)
    .join('\n');
}

export function countMarkerOccurrences(content: string, marker: string): number {
  const outsideFencesAndInline = stripFencedCodeBlocks(content)
    .split('\n')
    .map(stripInlineCodeSpans)
    .join('\n');
  let count = 0;
  let index = 0;
  while (true) {
    const found = outsideFencesAndInline.indexOf(marker, index);
    if (found < 0) break;
    count += 1;
    index = found + marker.length;
  }
  return count;
}

function toScalarString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return undefined;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => toScalarString(item) ?? '').filter(Boolean);
  }
  const single = toScalarString(value);
  return single ? [single] : [];
}

function extractFrontmatterSplit(normalizedLf: string): { rawYaml: string; body: string } | null {
  if (!normalizedLf.startsWith('---\n')) {
    return null;
  }
  // The closing delimiter is a whole line `---` (YAML document end marker), not the first
  // `\n---\n` substring: a block scalar may legitimately contain an indented `---` line.
  const lines = normalizedLf.split('\n');
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) {
      return {
        rawYaml: lines.slice(1, i).join('\n'),
        body: lines.slice(i + 1).join('\n'),
      };
    }
  }
  return null;
}

/**
 * Parse YAML frontmatter from a markdown specification file.
 */
export function parseSpecFrontmatter(content: string): SpecFrontmatter | null {
  const normalized = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalized);
  if (!split) return null;

  try {
    const parsed = parseYaml(split.rawYaml) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    return {
      id: toScalarString(parsed.id),
      type: toScalarString(parsed.type),
      status: toScalarString(parsed.status),
      version: toScalarString(parsed.version),
      updated: toScalarString(parsed.updated),
      owners: toStringArray(parsed.owners ?? parsed.owner),
      depends_on: toStringArray(parsed.depends_on),
      affects: toStringArray(parsed.affects),
      supersedes: toStringArray(parsed.supersedes),
    };
  } catch {
    return null;
  }
}

/**
 * Determine whether a markdown file satisfies the canonical `is_active_spec` contract:
 * exact single `<!-- aif:spec-mode:modular -->` marker outside fenced code blocks
 * AND YAML frontmatter `type: spec`.
 */
export function isActiveSpecContent(content: string): boolean {
  const frontmatter = parseSpecFrontmatter(content);
  if (!frontmatter || frontmatter.type?.toLowerCase() !== 'spec') {
    return false;
  }
  return countMarkerOccurrences(content, SPEC_MODULAR_MARKER) === 1;
}

export function stripYamlInlineComment(value: string): string {
  let quote: '' | '"' | "'" = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < value.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'" && value[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (ch === "'") quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

function normalizeYamlScalar(raw: string): string {
  const trimmed = stripYamlInlineComment(raw).trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = trimmed.slice(1, -1);
      if (first === '"' && inner.includes('\\')) {
        return trimmed;
      }
      if (first === "'" && inner.includes("''")) {
        return trimmed;
      }
      if (!/[,\[\]{}#:]/.test(inner) && inner.trim() === inner && inner !== '') {
        return inner;
      }
    }
  }
  return trimmed;
}

function splitYamlInlineList(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: '' | '"' | "'" = '';
  let depth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        i += 1;
        current += inner[i];
      } else if (ch === '"') {
        quote = '';
      }
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'" && inner[i + 1] === "'") {
        i += 1;
        current += inner[i];
      } else if (ch === "'") {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
      continue;
    }
    if ((ch === ']' || ch === '}') && depth > 0) {
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      items.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  items.push(current);
  return items;
}

function normalizeFrontmatterForHash(rawYaml: string): string {
  const fmLines = rawYaml.split('\n');
  const entries: Array<{ key: string; inlineRest: string; continuationLines: string[] }> = [];
  let current: { key: string; inlineRest: string; continuationLines: string[] } | null = null;

  for (const line of fmLines) {
    const keyMatch = line.match(/^([A-Za-z0-9_.-]+):(.*)$/);
    if (keyMatch) {
      if (current) entries.push(current);
      current = {
        key: keyMatch[1],
        inlineRest: keyMatch[2] ?? '',
        continuationLines: [],
      };
      continue;
    }
    if (current) {
      current.continuationLines.push(line);
    }
  }
  if (current) entries.push(current);

  const keptBlocks: Array<{ key: string; formatted: string }> = [];
  for (const entry of entries) {
    if (VOLATILE_FRONTMATTER_KEYS.has(entry.key.toLowerCase())) {
      continue;
    }

    const inlineTrimmed = stripYamlInlineComment(entry.inlineRest).trim();
    const isBlockScalar = /^[|>][+-]?\d*$/.test(inlineTrimmed);
    const continuation = isBlockScalar
      ? entry.continuationLines
      : entry.continuationLines.map(l => stripYamlInlineComment(l));
    const nonEmptyCont = continuation
      .filter(l => l.trim() !== '' && (isBlockScalar || !l.trimStart().startsWith('#')));

    let formatted: string;
    if (inlineTrimmed === '' && nonEmptyCont.length > 0 && nonEmptyCont.every(l => /^\s*-\s+/.test(l))) {
      const items = nonEmptyCont.map(l => normalizeYamlScalar(l.replace(/^\s*-\s+/, ''))).filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (inlineTrimmed.startsWith('[') && inlineTrimmed.endsWith(']')) {
      const items = splitYamlInlineList(inlineTrimmed.slice(1, -1))
        .map(item => normalizeYamlScalar(item))
        .filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (nonEmptyCont.length > 0) {
      formatted = `${entry.key}:${stripYamlInlineComment(entry.inlineRest)}\n${nonEmptyCont.join('\n')}`;
    } else {
      const normalizedScalar = normalizeYamlScalar(inlineTrimmed);
      formatted = normalizedScalar ? `${entry.key}: ${normalizedScalar}` : `${entry.key}:`;
    }

    keptBlocks.push({ key: entry.key, formatted });
  }

  keptBlocks.sort((a, b) => compareCodePoints(a.key, b.key));
  return keptBlocks.length > 0
    ? `---\n${keptBlocks.map(b => b.formatted).join('\n')}\n---\n`
    : '---\n---\n';
}

function normalizeContextsMapSectionLines(lines: string[]): string[] {
  const out = [...lines];
  let i = 0;

  while (i < out.length) {
    const trimmed = out[i].trim();
    if (trimmed.includes('|') && i + 1 < out.length && isMarkdownSeparatorRow(out[i + 1])) {
      const headers = splitMarkdownTableRow(trimmed);
      const explicitStatusCol = headers.findIndex(h => /^Status$/i.test(h));
      const statusCol = explicitStatusCol >= 0 ? explicitStatusCol : headers.length >= 6 ? headers.length - 1 : -1;
      i += 2;
      while (i < out.length && out[i].trim().includes('|')) {
        if (statusCol >= 0) {
          const cells = splitMarkdownTableRow(out[i]);
          if (cells.length > statusCol) {
            const cleanCell = cells[statusCol].replace(/`/g, '').trim().toLowerCase();
            if (
              explicitStatusCol >= 0 ||
              cleanCell === 'draft' ||
              cleanCell === 'accepted' ||
              cleanCell === 'superseded' ||
              cleanCell === '-' ||
              cleanCell === ''
            ) {
              cells[statusCol] = '-';
              out[i] = `| ${cells.join(' | ')} |`;
            }
          }
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }

  return out;
}

function stripChangelogSectionsOutsideFences(body: string): string {
  const segments = splitFencedSegments(body);
  const blocks: Array<{
    headingLine?: string;
    lines: Array<{ text: string; inFence: boolean }>;
    preHeadingLines: string[];
  }> = [];

  let currentBlock: {
    headingLine?: string;
    lines: Array<{ text: string; inFence: boolean }>;
    preHeadingLines: string[];
  } = { lines: [], preHeadingLines: [] };

  for (const seg of segments) {
    if (seg.inFence) {
      for (const text of seg.lines) {
        currentBlock.lines.push({ text, inFence: true });
      }
      continue;
    }
    for (const line of seg.lines) {
      if (/^##\s+/.test(line)) {
        blocks.push(currentBlock);
        currentBlock = {
          headingLine: line,
          lines: [{ text: line, inFence: false }],
          preHeadingLines: [],
        };
      } else {
        currentBlock.lines.push({ text: line, inFence: false });
      }
    }
  }
  blocks.push(currentBlock);

  // If a section marker sits immediately before a `## ` heading (allowing trailing blank lines),
  // carry it into that heading's block so the section tag stays attached. Do not steal the first
  // marker inside an otherwise empty section from that section itself.
  for (let i = 0; i < blocks.length - 1; i += 1) {
    const block = blocks[i];
    let idx = block.lines.length - 1;
    while (idx >= 0 && !block.lines[idx].inFence && block.lines[idx].text.trim() === '') {
      idx -= 1;
    }
    if (idx < 0 || block.lines[idx].inFence) continue;
    const tail = block.lines[idx].text;
    const match = tail.match(SECTION_MARKER_RE);
    if (match && (match[1].toLowerCase() === 'changelog' || match[1].toLowerCase() === 'contexts-map')) {
      const contentStart = block.headingLine ? 1 : 0;
      const hasBodyContentBeforeTail = block.lines
        .slice(contentStart, idx)
        .some(entry => entry.inFence || entry.text.trim() !== '');
      if (block.headingLine && !hasBodyContentBeforeTail) {
        logDebug('Keeping section marker attached to empty section heading', {
          heading: block.headingLine,
          tag: match[1].toLowerCase(),
        });
        continue;
      }
      block.lines.splice(idx, 1);
      blocks[i + 1].preHeadingLines.push(tail);
    }
  }

  const keptSegments: string[] = [];
  for (const block of blocks) {
    const isChangelogHeadingBlock = Boolean(
      block.headingLine && isChangelogHeading(block.headingLine),
    );
    const inlineHeadingTags = block.headingLine ? extractInlineHeadingSectionTags(block.headingLine) : [];
    const hasSectionTag = (tag: string): boolean =>
      inlineHeadingTags.includes(tag) ||
      block.preHeadingLines.some(line => {
        const m = line.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      }) ||
      block.lines.some(entry => {
        if (entry.inFence) return false;
        const m = entry.text.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      });

    if (isChangelogHeadingBlock || hasSectionTag('changelog')) {
      continue;
    }

    const isContextsMap =
      Boolean(block.headingLine && isContextsMapHeading(block.headingLine)) ||
      hasSectionTag('contexts-map');
    const rawLines = block.lines.map(entry => entry.text);
    const normalizedLines = isContextsMap ? normalizeContextsMapSectionLines(rawLines) : rawLines;
    if (normalizedLines.length > 0) {
      keptSegments.push(normalizedLines.join('\n'));
    }
  }

  const reassembled = keptSegments.join('\n');
  // Strip HTML comments only outside fenced code blocks and inline code spans.
  return splitFencedSegments(reassembled)
    .map(seg => (seg.inFence ? seg.lines.join('\n') : stripHtmlCommentsOutsideInlineCode(seg.lines.join('\n'))))
    .join('\n');
}

function findClosingBacktickRunInParagraph(text: string, start: number, runLen: number): number {
  let j = start;
  while (j < text.length) {
    if (text[j] === '\n') {
      let k = j + 1;
      while (k < text.length && (text[k] === ' ' || text[k] === '\t')) {
        k += 1;
      }
      if (k < text.length && text[k] === '\n') {
        return -1;
      }
    }
    if (text[j] !== '`') {
      j += 1;
      continue;
    }
    let closeLen = 0;
    while (j + closeLen < text.length && text[j + closeLen] === '`') {
      closeLen += 1;
    }
    if (closeLen === runLen) {
      return j + closeLen;
    }
    j += closeLen;
  }
  return -1;
}

function stripHtmlCommentsOutsideInlineCode(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      let runLen = 0;
      while (i + runLen < text.length && text[i + runLen] === '`') {
        runLen += 1;
      }
      const closedAt = findClosingBacktickRunInParagraph(text, i + runLen, runLen);
      if (closedAt >= 0) {
        out += text.slice(i, closedAt);
        i = closedAt;
        continue;
      }
      out += text.slice(i, i + runLen);
      i += runLen;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end >= 0) {
        i = end + 3;
        continue;
      }
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/**
 * Return specification body outside fenced code blocks, frontmatter, and non-normative Spec Changelog sections.
 */
export function extractNormativeSpecBody(content: string): string {
  const normalizedLf = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalizedLf);
  const body = split ? split.body : normalizedLf;
  return stripFencedCodeBlocks(stripChangelogSectionsOutsideFences(body));
}

/**
 * Strip volatile metadata (`version`, `updated`, `affects`, `owners`), `Spec Changelog` sections
 * (identified via `<!-- aif:section:changelog -->` or heading), and non-fenced HTML comments,
 * and normalize to LF with trimmed line endings and a single trailing newline.
 *
 * Mirror: skills/aif-roadmap/references/spec-hash.mjs reimplements this normalization for
 * zero-dependency skill use. Keep both in sync; scripts/test-aif-spec.mjs asserts parity,
 * including differential fuzzing.
 */
export function normalizeSpecForHash(content: string): string {
  const normalizedLf = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalizedLf);

  let text: string;
  if (split) {
    const normalizedFm = normalizeFrontmatterForHash(split.rawYaml);
    const normalizedBody = stripChangelogSectionsOutsideFences(split.body);
    text = `${normalizedFm}${normalizedBody}`;
  } else {
    text = stripChangelogSectionsOutsideFences(normalizedLf);
  }

  const lines = text.split('\n').map(line => line.replace(/[ \t]+$/g, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Compute deterministic SHA-256 hex digest of normalized specification content.
 */
export function computeSpecHash(content: string): string {
  const normalized = normalizeSpecForHash(content);
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Walk upward from `startDir` to locate the enclosing AI Factory project root (containing `.ai-factory`),
 * stopping at `.git` boundaries so unrelated parent directories or temp fixtures are never escaped into.
 */
export async function resolveSpecProjectRoot(startDir: string): Promise<string> {
  const canonicalStart = await fs.realpath(startDir);
  let cursor = canonicalStart;
  while (true) {
    try {
      if ((await fs.stat(path.join(cursor, '.ai-factory'))).isDirectory()) {
        return cursor;
      }
    } catch {
      // Missing or unreadable .ai-factory entry; continue walking upward.
    }
    if (await fs.pathExists(path.join(cursor, '.git'))) {
      return canonicalStart;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return canonicalStart;
    }
    cursor = parent;
  }
}

function pathsDifferForLog(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() !== b.toLowerCase() : a !== b;
}

/**
 * Resolve a user-supplied CLI path against the canonical working directory (`fs.realpath(cwd)`)
 * and nearest canonical parent directory so symlinked working directories or workspace aliases
 * normalize cleanly relative to `projectRoot` without bypassing leaf symlink escape checks.
 */
export async function resolveSpecInputPath(
  cwd: string,
  projectRoot: string,
  rawPath: string,
): Promise<string> {
  const canonicalCwd = await fs.realpath(cwd);
  const abs = path.resolve(canonicalCwd, rawPath);
  const parentAbs = path.dirname(abs);
  const canonicalParent = await resolveNearestCanonicalPath(parentAbs);
  const normalizedAbs = path.join(canonicalParent, path.basename(abs));
  const rel = path.relative(projectRoot, normalizedAbs).replaceAll('\\', '/');
  if (pathsDifferForLog(canonicalCwd, cwd) || pathsDifferForLog(canonicalParent, parentAbs)) {
    logDebug('Normalized spec CLI input path against canonical cwd/parent', {
      rawPath,
      cwd,
      canonicalCwd,
      projectRoot,
      resolvedRel: rel || '.',
    });
  }
  return rel || '.';
}

/**
 * Resolve specification and related AI Factory artifact paths from `.ai-factory/config.yaml`.
 */
export async function resolveSpecPaths(projectDir: string, specsDirOverride?: string): Promise<SpecPaths> {
  const canonicalRoot = await fs.realpath(projectDir);
  const configPath = path.join(canonicalRoot, '.ai-factory', 'config.yaml');
  let specsRel = '.ai-factory/specs';
  let roadmapRel = '.ai-factory/ROADMAP.md';
  let planRel = '.ai-factory/PLAN.md';
  let fixPlanRel = '.ai-factory/FIX_PLAN.md';
  let plansRel = '.ai-factory/plans';
  let specPolicy: SpecPolicy = 'optional';

  let configRaw: string | null = null;
  try {
    configRaw = await fs.readFile(configPath, 'utf8');
  } catch (err) {
    // A missing config keeps defaults, but an unreadable one must not silently change the checked paths.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Unable to read ".ai-factory/config.yaml": ${(err as Error).message}`);
    }
  }
  if (configRaw !== null) {
    let parsedRaw: unknown;
    try {
      parsedRaw = parseYaml(configRaw);
    } catch (err) {
      throw new Error(`Failed to parse ".ai-factory/config.yaml": ${(err as Error).message}`);
    }
    if (parsedRaw !== null && parsedRaw !== undefined && (typeof parsedRaw !== 'object' || Array.isArray(parsedRaw))) {
      throw new Error('Invalid ".ai-factory/config.yaml": root value must be a YAML mapping.');
    }
    const parsed = parsedRaw as {
      paths?: Record<string, unknown>;
      workflow?: Record<string, unknown>;
    } | null | undefined;
    const pathsCfg = parsed?.paths;
    if (pathsCfg && typeof pathsCfg === 'object' && !Array.isArray(pathsCfg)) {
      if (typeof pathsCfg.specs === 'string' && pathsCfg.specs.trim()) specsRel = pathsCfg.specs.trim();
      if (typeof pathsCfg.roadmap === 'string' && pathsCfg.roadmap.trim()) roadmapRel = pathsCfg.roadmap.trim();
      if (typeof pathsCfg.plan === 'string' && pathsCfg.plan.trim()) planRel = pathsCfg.plan.trim();
      if (typeof pathsCfg.fix_plan === 'string' && pathsCfg.fix_plan.trim()) fixPlanRel = pathsCfg.fix_plan.trim();
      if (typeof pathsCfg.plans === 'string' && pathsCfg.plans.trim()) plansRel = pathsCfg.plans.trim();
    }
    const rawPolicy = parsed?.workflow?.spec_policy;
    if (rawPolicy !== undefined && rawPolicy !== null) {
      if (typeof rawPolicy !== 'string') {
        console.error(`WARN [config] invalid workflow.spec_policy (${typeof rawPolicy}); falling back to optional`);
      } else {
        const normalizedPolicy = rawPolicy.trim().toLowerCase();
        if (normalizedPolicy === 'optional' || normalizedPolicy === 'recommended' || normalizedPolicy === 'required') {
          specPolicy = normalizedPolicy;
        } else {
          console.error(`WARN [config] invalid workflow.spec_policy "${rawPolicy}"; falling back to optional`);
        }
      }
    }
  }

  if (specsDirOverride !== undefined && specsDirOverride.trim() === '') {
    throw new Error('Specification directory path must be non-empty.');
  }
  const chosenSpecs = specsDirOverride !== undefined ? specsDirOverride.trim() : specsRel;
  const resolved: SpecPaths = {
    specsDir: await assertBoundedPath(canonicalRoot, chosenSpecs, 'paths.specs'),
    roadmapPath: await assertBoundedPath(canonicalRoot, roadmapRel, 'paths.roadmap'),
    planPath: await assertBoundedPath(canonicalRoot, planRel, 'paths.plan'),
    fixPlanPath: await assertBoundedPath(canonicalRoot, fixPlanRel, 'paths.fix_plan'),
    plansDir: await assertBoundedPath(canonicalRoot, plansRel, 'paths.plans'),
    specPolicy,
  };

  // Fail with a clear configuration error instead of a raw ENOTDIR/EISDIR later.
  const assertKind = async (absPath: string, kind: 'file' | 'directory', label: string, raw: string): Promise<void> => {
    if (!await fs.pathExists(absPath)) return;
    const stat = await fs.stat(absPath);
    if (kind === 'directory' ? !stat.isDirectory() : !stat.isFile()) {
      throw new Error(`Configured ${label} path "${raw}" must be a ${kind}.`);
    }
  };
  await assertKind(resolved.specsDir, 'directory', 'paths.specs', chosenSpecs);
  await assertKind(resolved.plansDir, 'directory', 'paths.plans', plansRel);
  await assertKind(resolved.roadmapPath, 'file', 'paths.roadmap', roadmapRel);
  await assertKind(resolved.planPath, 'file', 'paths.plan', planRel);
  await assertKind(resolved.fixPlanPath, 'file', 'paths.fix_plan', fixPlanRel);

  return resolved;
}

export async function discoverSpecFiles(
  canonicalRoot: string,
  specsDir: string,
): Promise<{
  overviewPath?: string;
  contextPaths: string[];
  unmarkedFiles: string[];
  escapedFiles: string[];
  brokenSymlinks: string[];
  nestedMarkdownFiles: string[];
  contentsByPath: Map<string, string>;
}> {
  if (!await fs.pathExists(specsDir)) {
    return {
      contextPaths: [],
      unmarkedFiles: [],
      escapedFiles: [],
      brokenSymlinks: [],
      nestedMarkdownFiles: [],
      contentsByPath: new Map(),
    };
  }

  const entries = await fs.readdir(specsDir, { withFileTypes: true });
  const mdFiles = entries
    .filter(entry => entry.isFile() || entry.isSymbolicLink())
    .map(entry => entry.name)
    .filter(name => name.endsWith('.md'))
    .sort(compareCodePoints);

  let overviewPath: string | undefined;
  const contextPaths: string[] = [];
  const unmarkedFiles: string[] = [];
  const escapedFiles: string[] = [];
  const brokenSymlinks: string[] = [];
  const nestedMarkdownFiles: string[] = [];
  const contentsByPath = new Map<string, string>();

  // Specs are flat by design; surface markdown in subdirectories instead of silently ignoring it.
  const visitedNestedDirs = new Set<string>([await fs.realpath(specsDir)]);
  const walkNestedDir = async (dirAbs: string): Promise<void> => {
    let canonicalDir: string;
    try {
      canonicalDir = await fs.realpath(dirAbs);
    } catch {
      return;
    }
    if (!isInsideProject(canonicalRoot, canonicalDir) || visitedNestedDirs.has(canonicalDir)) return;
    const dirStat = await fs.stat(canonicalDir).catch(() => null);
    if (!dirStat?.isDirectory()) return;
    visitedNestedDirs.add(canonicalDir);

    const dirEntries = await fs.readdir(canonicalDir, { withFileTypes: true });
    for (const dirEntry of dirEntries) {
      const entryAbs = path.join(canonicalDir, dirEntry.name);
      if (dirEntry.isDirectory()) {
        await walkNestedDir(entryAbs);
      } else if (dirEntry.isSymbolicLink()) {
        const targetStat = await fs.stat(entryAbs).catch(() => null);
        if (targetStat?.isDirectory()) {
          await walkNestedDir(entryAbs);
        } else if (targetStat?.isFile() && dirEntry.name.endsWith('.md')) {
          nestedMarkdownFiles.push(entryAbs);
        }
      } else if (dirEntry.isFile() && dirEntry.name.endsWith('.md')) {
        nestedMarkdownFiles.push(entryAbs);
      }
    }
  };
  for (const entry of entries) {
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      await walkNestedDir(path.join(specsDir, entry.name));
    }
  }

  for (const name of mdFiles) {
    const absPath = path.join(specsDir, name);
    let canonicalFile: string;
    try {
      canonicalFile = await fs.realpath(absPath);
    } catch {
      const linkStat = await fs.lstat(absPath).catch(() => null);
      if (linkStat?.isSymbolicLink()) {
        brokenSymlinks.push(absPath);
      } else {
        escapedFiles.push(absPath);
      }
      continue;
    }
    if (!isInsideProject(canonicalRoot, canonicalFile)) {
      escapedFiles.push(absPath);
      continue;
    }
    const stat = await fs.stat(canonicalFile);
    if (!stat.isFile()) continue;

    const content = await readTextFile(canonicalFile);
    if (content === null) continue;

    const active = isActiveSpecContent(content);
    if (name === '00-overview.md') {
      if (active) {
        overviewPath = absPath;
        contentsByPath.set(absPath, content);
      } else {
        unmarkedFiles.push(absPath);
      }
      continue;
    }

    if (active) {
      contextPaths.push(absPath);
      contentsByPath.set(absPath, content);
    } else {
      unmarkedFiles.push(absPath);
    }
  }

  return {
    overviewPath,
    contextPaths,
    unmarkedFiles,
    escapedFiles,
    brokenSymlinks,
    nestedMarkdownFiles: nestedMarkdownFiles.sort(compareCodePoints),
    contentsByPath,
  };
}

/**
 * Compute normalized SHA-256 digests for explicit spec files or all active specs in `paths.specs`.
 */
export async function hashSpecFiles(
  projectDir: string,
  requestedFiles: string[] = [],
  specsDirOverride?: string,
): Promise<{ files: SpecHashEntry[] }> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const targets: string[] = [];
  let cachedContents: Map<string, string> | undefined;

  if (requestedFiles.length > 0) {
    for (const req of requestedFiles) {
      const abs = path.resolve(canonicalRoot, req);
      if (!isInsideProject(canonicalRoot, abs)) {
        throw new Error(`Spec path "${req}" is outside project directory.`);
      }
      if (!await fs.pathExists(abs)) {
        throw new Error(`Spec file not found: ${req}`);
      }
      const canonicalFile = await fs.realpath(abs);
      if (!isInsideProject(canonicalRoot, canonicalFile)) {
        throw new Error(`Spec path "${req}" resolves via symlink outside project directory.`);
      }
      if (!targets.includes(canonicalFile)) {
        targets.push(canonicalFile);
      }
    }
  } else {
    const discovered = await discoverSpecFiles(canonicalRoot, paths.specsDir);
    if (discovered.escapedFiles.length > 0) {
      const escapedRel = normalizeRelPath(canonicalRoot, discovered.escapedFiles[0]);
      logDebug('Escaping spec symlink rejected in hashSpecFiles', { file: escapedRel });
      throw new Error(`Spec file "${escapedRel}" resolves via symlink outside project directory.`);
    }
    if (discovered.overviewPath) targets.push(discovered.overviewPath);
    targets.push(...discovered.contextPaths);
    cachedContents = discovered.contentsByPath;
  }

  const files: SpecHashEntry[] = [];
  for (const absPath of targets) {
    const content = cachedContents?.get(absPath) ?? await readTextFile(absPath);
    if (content === null) {
      throw new Error(`Unable to read spec file: ${normalizeRelPath(canonicalRoot, absPath)}`);
    }
    const fm = parseSpecFrontmatter(content);
    const entry: SpecHashEntry = {
      file: normalizeRelPath(canonicalRoot, absPath),
      id: fm?.id,
      version: fm?.version,
      status: fm?.status,
      sha256: computeSpecHash(content),
      active: isActiveSpecContent(content),
    };
    logDebug('Computed normalized spec hash', { file: entry.file, sha256: entry.sha256 });
    files.push(entry);
  }

  return { files };
}

function extractInlineHeadingSectionTags(headingLine: string): string[] {
  return [...stripInlineCodeSpans(headingLine).matchAll(INLINE_SECTION_MARKER_RE)].map(m =>
    m[1].toLowerCase(),
  );
}

export function extractSectionsOutsideFences(content: string): MarkdownSection[] {
  const stripped = stripFencedCodeBlocks(content);
  const lines = stripped.split('\n');
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection | null = null;
  let currentHasBodyContent = false;
  let pendingTag: string | undefined;
  let inHtmlComment = false;

  for (const line of lines) {
    if (!inHtmlComment && /^##\s+/.test(line)) {
      if (current) {
        sections.push(current);
      }
      const inlineTags = extractInlineHeadingSectionTags(line);
      const sectionTags = [...new Set([...(pendingTag ? [pendingTag] : []), ...inlineTags])];
      current = {
        heading: line,
        tag: pendingTag ?? inlineTags[0],
        ...(sectionTags.length > 0 ? { tags: sectionTags } : {}),
        bodyLines: [],
      };
      currentHasBodyContent = false;
      pendingTag = undefined;
      continue;
    }

    const markerMatch = !inHtmlComment ? line.match(SECTION_MARKER_RE) : null;
    if (!current) {
      if (markerMatch) {
        pendingTag = markerMatch[1].toLowerCase();
      } else {
        const commentStripped = stripHtmlCommentsFromLine(line, inHtmlComment);
        inHtmlComment = commentStripped.inHtmlComment;
        if (commentStripped.outside.trim() !== '') {
          pendingTag = undefined;
        }
      }
      continue;
    }

    if (markerMatch && !current.tag && !currentHasBodyContent) {
      const markerTag = markerMatch[1].toLowerCase();
      current.tag = markerTag;
      current.tags = [...new Set([...(current.tags ?? []), markerTag])];
      pendingTag = undefined;
    } else if (markerMatch) {
      // Once a section has body content (or already has a tag), a trailing marker acts as a
      // pre-heading tag for the next `## ` section unless followed by another non-empty line.
      pendingTag = markerMatch[1].toLowerCase();
    } else {
      const commentStripped = stripHtmlCommentsFromLine(line, inHtmlComment);
      inHtmlComment = commentStripped.inHtmlComment;
      if (commentStripped.outside.trim() !== '') {
        currentHasBodyContent = true;
        pendingTag = undefined;
      } else if (line.trim() !== '') {
        pendingTag = undefined;
      }
    }
    current.bodyLines.push(line);
  }

  if (current) {
    sections.push(current);
  }
  return sections;
}

export function findSection(sections: MarkdownSection[], tag: string, headingFallback: RegExp): MarkdownSection | undefined {
  return (
    sections.find(sec => sec.tag === tag || sec.tags?.includes(tag)) ??
    sections.find(sec => headingFallback.test(sec.heading))
  );
}

/**
 * Locate the 1-based line number of a string or RegExp outside fenced code blocks.
 */
export function findLineNumber(
  content: string,
  needle: string | RegExp,
  options: { startAfterHeading?: RegExp; isFilename?: boolean } = {},
): number | undefined {
  const lines = stripBomAndNormalizeLf(content).split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inHtmlComment = false;
  let passedAnchor = !options.startAfterHeading;
  const searchNeedle =
    needle instanceof RegExp && (needle.global || needle.sticky)
      ? new RegExp(needle.source, needle.flags.replace(/[gy]/g, ''))
      : needle;
  const searchInsideHtmlComments =
    typeof searchNeedle === 'string' ? searchNeedle.includes('<!--') : searchNeedle.source.includes('<!--');

  let matcher: RegExp | null = null;
  let declarationMatcher: RegExp | null = null;
  if (typeof needle === 'string') {
    if (!needle) return undefined;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (options.isFilename) {
      matcher = new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}(?=$|[^A-Za-z0-9_.-])`);
    } else if (/^SPEC-/i.test(needle)) {
      matcher = new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`);
      declarationMatcher = new RegExp(`^(?:\\s*(?:[-*]|\\d+[.)])|\\|)\\s*\`${escaped}\``);
    }
  }

  let firstMatchLine: number | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inFence) {
      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        if (ch !== '`' || !rest.includes('`')) {
          inFence = true;
          fenceChar = ch;
          fenceLen = marker.length;
          inHtmlComment = false;
          continue;
        }
      }
    } else {
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    let searchableLine = line;
    if (!searchInsideHtmlComments) {
      const stripped = stripHtmlCommentsFromLine(line, inHtmlComment);
      inHtmlComment = stripped.inHtmlComment;
      searchableLine = stripped.outside;
    }

    if (!passedAnchor) {
      if (options.startAfterHeading && options.startAfterHeading.test(searchableLine)) {
        passedAnchor = true;
      }
      continue;
    }

    if (typeof searchNeedle === 'string') {
      if (matcher ? matcher.test(searchableLine) : searchableLine.includes(searchNeedle)) {
        if (!declarationMatcher || declarationMatcher.test(searchableLine)) {
          logDebug('Resolved finding line number', { needle, line: i + 1 });
          return i + 1;
        }
        if (firstMatchLine === undefined) {
          firstMatchLine = i + 1;
        }
      }
    } else if (searchNeedle.test(searchableLine)) {
      return i + 1;
    }
  }
  if (firstMatchLine !== undefined) {
    logDebug('Resolved finding line number', { needle, line: firstMatchLine });
  }
  return firstMatchLine;
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  let i = 0;
  let backtickFence = 0;

  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '\\' && backtickFence === 0 && i + 1 < inner.length) {
      current += inner[i] + inner[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 0;
      while (i + run < inner.length && inner[i + run] === '`') {
        run += 1;
      }
      current += inner.slice(i, i + run);
      if (backtickFence === 0) {
        if (findClosingBacktickRunOnLine(inner, i + run, run) >= 0) {
          backtickFence = run;
        }
      } else if (backtickFence === run) {
        backtickFence = 0;
      }
      i += run;
      continue;
    }
    if (ch === '|' && backtickFence === 0) {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }

  cells.push(current.trim());
  return cells;
}

function isMarkdownSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  // GFM delimiter rows may omit the leading pipe, and allow a single hyphen per cell (`|-|-|`).
  if (!trimmed.includes('|')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell));
}

export function parseMarkdownTables(lines: string[]): MarkdownTable[] {
  const tables: MarkdownTable[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.includes('|') && i + 1 < lines.length && isMarkdownSeparatorRow(lines[i + 1])) {
      const headers = splitMarkdownTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitMarkdownTableRow(lines[i]));
        i += 1;
      }
      tables.push({ headers, rows });
      continue;
    }
    i += 1;
  }
  return tables;
}

function parseScopeStatusTag(cell: string): 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null {
  const clean = cell.replace(/`/g, '').trim();
  if (clean === '[MVP]') return 'mvp';
  if (clean === '[Backlog + extension point]') return 'ext';
  if (clean === '[Backlog]') return 'backlog';
  if (clean === '[Out of Scope]') return 'out_of_scope';
  return null;
}

export function resolveColumnIndex(headers: string[], namePattern: RegExp, fallbackIdx: number, expectedMinCols: number): number {
  const matched = headers.findIndex(h => namePattern.test(h));
  if (matched >= 0) return matched;
  return headers.length >= expectedMinCols ? fallbackIdx : -1;
}

export function parseScopeTableRows(section: MarkdownSection | undefined, isOverview: boolean): {
  rows: ScopeRow[];
  hasTable: boolean;
  malformedHeader: boolean;
} {
  if (!section) return { rows: [], hasTable: false, malformedHeader: false };
  const tables = parseMarkdownTables(section.bodyLines);
  if (tables.length === 0) return { rows: [], hasTable: false, malformedHeader: false };

  // Prefer the actual scope register over an earlier legend/example table in the same section.
  const hasScopeHeaders = (headers: string[]): boolean =>
    headers.some(h => /^Cap(?:ability)?\s*ID$/i.test(h)) &&
    headers.some(h => /^Status$/i.test(h)) &&
    headers.some(h => /^Linked\s*Reqs?$/i.test(h)) &&
    (!isOverview || headers.some(h => /^Target\s*Milestone$/i.test(h)));
  const table = tables.find(t => hasScopeHeaders(t.headers)) ?? tables[0];
  const minCols = isOverview ? 7 : 6;
  const capCol = resolveColumnIndex(table.headers, /^Cap(?:ability)?\s*ID$/i, 0, minCols);
  const contextCol = isOverview ? resolveColumnIndex(table.headers, /^Context$/i, 1, minCols) : -1;
  const itemCol = resolveColumnIndex(table.headers, /^(?:Item|Capability)$/i, isOverview ? 2 : 1, minCols);
  const statusCol = resolveColumnIndex(table.headers, /^Status$/i, isOverview ? 3 : 2, minCols);
  const linkedCol = resolveColumnIndex(table.headers, /^Linked\s*Reqs?$/i, isOverview ? 4 : 3, minCols);
  const extCol = resolveColumnIndex(table.headers, /^Extension/i, isOverview ? 5 : 4, minCols);
  const milestoneCol = isOverview ? resolveColumnIndex(table.headers, /^Target\s*Milestone$/i, 6, minCols) : -1;

  if (capCol < 0 || statusCol < 0 || linkedCol < 0 || (isOverview && milestoneCol < 0)) {
    return { rows: [], hasTable: true, malformedHeader: true };
  }

  const rows: ScopeRow[] = [];
  for (const cells of table.rows) {
    if (cells.length < Math.max(capCol, statusCol, linkedCol, extCol, milestoneCol) + 1) {
      rows.push({
        contextName: '',
        itemName: '',
        statusTag: null,
        linkedReqs: '',
        extensionContract: '',
        targetMilestone: '',
        malformed: true,
      });
      continue;
    }

    const capCell = cells[capCol].replace(/`/g, '').trim();
    const statusTag = parseScopeStatusTag(cells[statusCol]);
    const hasValidCapId = CAP_ID_RE.test(capCell);
    rows.push({
      capId: capCell || undefined,
      contextName: contextCol >= 0 ? (cells[contextCol] ?? '').replace(/`/g, '').trim() : '',
      itemName: itemCol >= 0 ? (cells[itemCol] ?? '').trim() : '',
      statusTag,
      linkedReqs: cells[linkedCol] ?? '',
      extensionContract: extCol >= 0 ? (cells[extCol] ?? '') : '',
      targetMilestone: milestoneCol >= 0 ? (cells[milestoneCol] ?? '') : '',
      malformed: statusTag === null || !hasValidCapId,
    });
  }

  return { rows, hasTable: true, malformedHeader: false };
}

export function countScopeTagsFromRows(rows: ScopeRow[]): { mvp: number; ext: number; backlog: number; outOfScope: number } {
  let mvp = 0;
  let ext = 0;
  let backlog = 0;
  let outOfScope = 0;

  for (const row of rows) {
    if (row.statusTag === 'mvp') mvp += 1;
    else if (row.statusTag === 'ext') ext += 1;
    else if (row.statusTag === 'backlog') backlog += 1;
    else if (row.statusTag === 'out_of_scope') outOfScope += 1;
  }

  return { mvp, ext, backlog, outOfScope };
}

export function countOpenQuestions(sections: MarkdownSection[]): number {
  const section = findSection(sections, 'open-questions', /^##\s+(?:\d+\.\s*)?Open Questions\b/i);
  if (!section) return 0;

  let count = 0;
  for (const raw of section.bodyLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // Ignore Markdown horizontal rules (`---`, `***`).
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;

    const bulletMatch = trimmed.match(/^(?:[-*]|\d+[.)])\s+(.+)$/);
    if (!bulletMatch) continue;

    let body = bulletMatch[1].trim();
    // Resolved checkboxes (`- [x] ...`) are no longer open questions.
    if (/^\[[xX]\]\s*/.test(body)) continue;
    body = body.replace(/^\[ \]\s*/, '').trim();
    if (!body || /^(\[?none\]?|нет|n\/a|—|-)$/i.test(body)) continue;
    if (/^\[None,\s*or explicit unresolved items/i.test(body)) continue;
    count += 1;
  }

  // Table-form open questions (`| Question | Owner |`) count too; header and separator
  // rows are already excluded by parseMarkdownTables.
  for (const table of parseMarkdownTables(section.bodyLines)) {
    for (const cells of table.rows) {
      const joined = cells.join(' ').replace(/[`*]/g, '').trim();
      if (!joined) continue;
      if (/^(\[?none\]?|нет|n\/a|—|-)$/i.test(joined)) continue;
      if (cells.some(cell => /^\[[xX]\](\s|$)/.test(cell.replace(/[`*]/g, '').trim()))) continue;
      count += 1;
    }
  }
  return count;
}

export function extractDeclaredSpecIds(content: string, isOverview: boolean): string[] {
  const stripped = stripFencedCodeBlocks(content);
  const ids: string[] = [];
  DECLARED_SPEC_ID_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DECLARED_SPEC_ID_RE.exec(stripped)) !== null) {
    const id = match[1];
    const isCap = /^SPEC-[A-Z0-9-]+-CAP-\d+$/.test(id);
    // CAPs are declared canonically in 00-overview.md Master Scope Register and referenced in context Layer 3.
    if (!isOverview && isCap) {
      continue;
    }
    ids.push(id);
  }
  return ids;
}

export function extractSpecTokens(text: string): string[] {
  return [...text.matchAll(SPEC_ID_TOKEN_RE)].map(m => m[0]);
}

export function parseAcceptanceCriteriaRows(sections: MarkdownSection[]): Array<{
  acId: string;
  linkedReqIds: string[];
  category: string;
  verificationMethod: string;
}> {
  const section = findSection(sections, 'acceptance-criteria', /Acceptance Criteria/i);
  if (!section) return [];

  const tables = parseMarkdownTables(section.bodyLines);
  if (tables.length === 0) return [];

  const table =
    tables.find(
      t =>
        t.headers.some(h => /^AC\s*ID$/i.test(h)) &&
        t.headers.some(h => /^Linked\s*Req/i.test(h)),
    ) ?? tables[0];
  const acCol = resolveColumnIndex(table.headers, /^AC\s*ID$/i, 0, 4);
  const linkedCol = resolveColumnIndex(table.headers, /^Linked\s*Req/i, 1, 4);
  const catCol = resolveColumnIndex(table.headers, /^Category$/i, 2, 4);
  const methodCol = resolveColumnIndex(table.headers, /^Verification\s*Method$/i, 4, 4);
  if (acCol < 0 || linkedCol < 0) return [];

  const cellText = (cells: string[], col: number): string =>
    col >= 0 && cells[col] !== undefined ? cells[col].replace(/`/g, '').trim() : '';
  const results: Array<{ acId: string; linkedReqIds: string[]; category: string; verificationMethod: string }> = [];
  for (const cells of table.rows) {
    if (cells.length <= Math.max(acCol, linkedCol)) continue;
    const acId = cells[acCol].replace(/`/g, '').trim();
    if (!/^SPEC-[A-Z0-9-]+-AC-\d+$/.test(acId)) continue;
    results.push({
      acId,
      linkedReqIds: [...new Set(extractSpecTokens(cells[linkedCol]))],
      category: cellText(cells, catCol),
      verificationMethod: cellText(cells, methodCol),
    });
  }
  return results;
}

export interface MalformedAcceptanceCriteriaRow {
  acId: string;
  reason: 'invalid-id' | 'missing-columns' | 'missing-header';
}

/**
 * Report Acceptance Criteria rows that `parseAcceptanceCriteriaRows` silently drops
 * (invalid AC ID, truncated row, or a table without the AC ID / Linked Req(s) columns).
 */
export function findMalformedAcceptanceCriteriaRows(
  sections: MarkdownSection[],
): MalformedAcceptanceCriteriaRow[] {
  const section = findSection(sections, 'acceptance-criteria', /Acceptance Criteria/i);
  if (!section) return [];

  const tables = parseMarkdownTables(section.bodyLines);
  if (tables.length === 0) return [];

  const table =
    tables.find(
      t =>
        t.headers.some(h => /^AC\s*ID$/i.test(h)) &&
        t.headers.some(h => /^Linked\s*Req/i.test(h)),
    ) ?? tables[0];
  const acCol = resolveColumnIndex(table.headers, /^AC\s*ID$/i, 0, 4);
  const linkedCol = resolveColumnIndex(table.headers, /^Linked\s*Req/i, 1, 4);
  if (acCol < 0 || linkedCol < 0) {
    return [{ acId: '', reason: 'missing-header' }];
  }

  const malformed: MalformedAcceptanceCriteriaRow[] = [];
  for (const cells of table.rows) {
    if (cells.length <= acCol) continue;
    const acId = cells[acCol].replace(/`/g, '').trim();
    if (!acId) continue;
    if (!/^SPEC-[A-Z0-9-]+-AC-\d+$/.test(acId)) {
      malformed.push({ acId, reason: 'invalid-id' });
    } else if (cells.length <= linkedCol) {
      malformed.push({ acId, reason: 'missing-columns' });
    }
  }
  return malformed;
}

export type ExternalSpecResolution =
  | {
      ok: true;
      canonicalFile: string;
      content: string;
      frontmatter: SpecFrontmatter | null;
      sha256: string;
    }
  | {
      ok: false;
      reason:
        | 'outside-project'
        | 'symlink-escape'
        | 'broken-symlink'
        | 'not-found'
        | 'not-file'
        | 'unreadable'
        | 'inactive-spec';
      escaped: boolean;
    };

/**
 * Safely resolve and validate an arbitrary spec file reference inside `canonicalRoot`.
 */
export async function resolveExternalSpecFile(
  canonicalRoot: string,
  rawRef: string,
): Promise<ExternalSpecResolution> {
  const abs = path.resolve(canonicalRoot, rawRef);
  if (!isInsideProject(canonicalRoot, abs)) {
    return { ok: false, reason: 'outside-project', escaped: true };
  }
  const nearestCanonical = await resolveNearestCanonicalPath(abs);
  if (!isInsideProject(canonicalRoot, nearestCanonical)) {
    return { ok: false, reason: 'symlink-escape', escaped: true };
  }
  let lstat: fs.Stats;
  try {
    lstat = await fs.lstat(abs);
  } catch {
    return { ok: false, reason: 'not-found', escaped: false };
  }
  let canonicalFile: string;
  try {
    canonicalFile = await fs.realpath(abs);
  } catch {
    logDebug('Unresolvable symlink in resolveExternalSpecFile', { ref: rawRef });
    return lstat.isSymbolicLink()
      ? { ok: false, reason: 'broken-symlink', escaped: true }
      : { ok: false, reason: 'not-found', escaped: false };
  }
  if (!isInsideProject(canonicalRoot, canonicalFile)) {
    return { ok: false, reason: 'symlink-escape', escaped: true };
  }
  const stat = await fs.stat(canonicalFile);
  if (!stat.isFile()) {
    return { ok: false, reason: 'not-file', escaped: false };
  }
  const content = await readTextFile(canonicalFile);
  if (content === null) {
    return { ok: false, reason: 'unreadable', escaped: false };
  }
  if (!isActiveSpecContent(content)) {
    return { ok: false, reason: 'inactive-spec', escaped: false };
  }
  return {
    ok: true,
    canonicalFile,
    content,
    frontmatter: parseSpecFrontmatter(content),
    sha256: computeSpecHash(content),
  };
}

export async function tryResolveExternalSpec(
  canonicalRoot: string,
  normalizedRef: string,
): Promise<
  | { ok: true; entry: { sha256: string; status?: string; id?: string; version?: string; content: string } }
  | { ok: false; escaped: boolean }
> {
  const resolved = await resolveExternalSpecFile(canonicalRoot, normalizedRef);
  if (!resolved.ok) {
    return { ok: false, escaped: resolved.escaped };
  }
  return {
    ok: true,
    entry: {
      sha256: resolved.sha256,
      status: resolved.frontmatter?.status,
      id: resolved.frontmatter?.id,
      version: resolved.frontmatter?.version,
      content: resolved.content,
    },
  };
}

export async function collectActivePlanFiles(canonicalRoot: string, paths: SpecPaths): Promise<string[]> {
  const planFiles = new Set<string>();
  if (await fs.pathExists(paths.planPath)) {
    planFiles.add(paths.planPath);
  }
  if (await fs.pathExists(paths.fixPlanPath)) {
    planFiles.add(paths.fixPlanPath);
  }
  if (await fs.pathExists(paths.plansDir)) {
    const entries = await fs.readdir(paths.plansDir, { withFileTypes: true });
    for (const entry of entries) {
      if ((entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith('.md')) {
        const candidatePath = path.join(paths.plansDir, entry.name);
        let canonicalPlan: string;
        try {
          canonicalPlan = await fs.realpath(candidatePath);
        } catch {
          continue;
        }
        if (!isInsideProject(canonicalRoot, canonicalPlan)) {
          logDebug('Skipping escaping plan symlink in plansDir', { file: entry.name });
          continue;
        }
        const stat = await fs.stat(canonicalPlan);
        if (stat.isFile()) {
          planFiles.add(canonicalPlan);
        }
      } else if (entry.isDirectory() || entry.isSymbolicLink()) {
        const candidateDir = path.join(paths.plansDir, entry.name);
        let canonicalDir: string;
        try {
          canonicalDir = await fs.realpath(candidateDir);
        } catch {
          continue;
        }
        if (!isInsideProject(canonicalRoot, canonicalDir)) {
          logDebug('Skipping escaping plan directory symlink in plansDir', { dir: entry.name });
          continue;
        }
        const dirStat = await fs.stat(canonicalDir);
        if (!dirStat.isDirectory()) continue;

        const indexPath = path.join(canonicalDir, 'index.md');
        if (await fs.pathExists(indexPath)) {
          let canonicalIndex: string;
          try {
            canonicalIndex = await fs.realpath(indexPath);
          } catch {
            continue;
          }
          if (!isInsideProject(canonicalRoot, canonicalIndex)) {
            continue;
          }
          const indexContent = await readTextFile(canonicalIndex);
          if (indexContent && countMarkerOccurrences(indexContent, '<!-- aif:plan-mode:ultra -->') === 1) {
            planFiles.add(canonicalIndex);
          }
        }
      }
    }
  }
  return [...planFiles].sort(compareCodePoints);
}

/**
 * Read multiple files in parallel and return a map of path -> text content for readable files.
 */
export async function readTextFilesMap(filePaths: string[]): Promise<Map<string, string>> {
  const entries = await Promise.all(
    filePaths.map(async filePath => [filePath, await readTextFile(filePath)] as const),
  );
  const result = new Map<string, string>();
  for (const [filePath, content] of entries) {
    if (content !== null) {
      result.set(filePath, content);
    }
  }
  return result;
}

interface ScannedPlanLine {
  line: string;
  lineNo: number;
  inFence: boolean;
  outside: string;
}

/**
 * Walk plan lines once, tracking fenced code blocks and multi-line HTML comments.
 * `outside` is the line with HTML comments removed (inline code spans preserved).
 */
function scanPlanLines(content: string): ScannedPlanLine[] {
  const lines = stripBomAndNormalizeLf(content).split('\n');
  const scanned: ScannedPlanLine[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inHtmlComment = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inFence) {
      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        if (ch !== '`' || !rest.includes('`')) {
          inFence = true;
          fenceChar = ch;
          fenceLen = marker.length;
          inHtmlComment = false;
          scanned.push({ line, lineNo: i + 1, inFence: true, outside: line });
          continue;
        }
      }
      const commentStripped = stripHtmlCommentsFromLine(line, inHtmlComment);
      inHtmlComment = commentStripped.inHtmlComment;
      scanned.push({ line, lineNo: i + 1, inFence: false, outside: commentStripped.outside });
    } else {
      scanned.push({ line, lineNo: i + 1, inFence: true, outside: line });
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }
  return scanned;
}

/**
 * Locate the 1-based line numbers of `## Spec Context` headings outside fenced code blocks and HTML comments.
 * More than one section is ambiguous: readers parse only the first, so a stale commented-out duplicate
 * must not count.
 */
export function findSpecContextSectionLines(planContent: string): number[] {
  return scanPlanLines(planContent)
    .filter(entry => !entry.inFence && /^##\s+Spec Context(?:\s|$)/i.test(entry.outside))
    .map(entry => entry.lineNo);
}

/**
 * Parse pinned `## Spec Context` references from a plan markdown file (ignoring fenced code blocks and HTML comments).
 */
export function parsePlanSpecContext(planContent: string): ParsedPlanSpecRef[] {
  const scanned = scanPlanLines(planContent);
  const headingIndex = scanned.findIndex(
    entry => !entry.inFence && /^##\s+Spec Context(?:\s|$)/i.test(entry.outside),
  );
  if (headingIndex < 0) return [];

  const refs: ParsedPlanSpecRef[] = [];
  for (let i = headingIndex + 1; i < scanned.length; i += 1) {
    const entry = scanned[i];
    if (!entry.inFence && /^##\s+/.test(entry.outside)) break;
    if (entry.inFence) continue;
    const line = entry.outside;
    const bullet =
      line.match(/^\s*-\s+`([^`]+\.md)`(?:\s*\(([^)]*)\))?/) ??
      // Lenient fallback for hand-written entries without backticks (`- path/to/spec.md (Version: …)`).
      line.match(/^\s*-\s+([^\s`]+\.md)\s*(?:\(([^)]*)\))?\s*$/);
    if (!bullet) continue;
    const specFile = bullet[1].replaceAll('\\', '/');
    const meta = bullet[2] ?? '';
    const versionMatch = meta.match(/Version:\s*([^,\s)]+)/i);
    const statusMatch = meta.match(/Status:\s*([A-Za-z0-9_-]+)/i);
    const shaTokenMatch = meta.match(/SHA256:\s*([^,\s)]+)/i);
    const rawSha256 = shaTokenMatch?.[1]?.trim();
    const pinnedSha256 = rawSha256 && SHA256_HEX_RE.test(rawSha256) ? rawSha256.toLowerCase() : undefined;

    refs.push({
      specFile,
      pinnedVersion: versionMatch?.[1]?.trim(),
      pinnedStatus: statusMatch?.[1]?.toLowerCase(),
      pinnedSha256,
      rawSha256,
      hasMetadataBlock: Boolean(bullet[2]),
    });
  }
  return refs;
}

export function parseContextFileToIdMap(overviewSections: MarkdownSection[]): Map<string, string> {
  const map = new Map<string, string>();
  const contextsSection =
    overviewSections.find(sec => sec.tag === 'contexts-map' || sec.tags?.includes('contexts-map')) ??
    overviewSections.find(sec => isContextsMapHeading(sec.heading));
  if (!contextsSection) return map;
  const tables = parseMarkdownTables(contextsSection.bodyLines);
  if (tables.length === 0) return map;

  const table =
    tables.find(
      t =>
        t.headers.some(h => /^Context\s*ID$/i.test(h)) &&
        t.headers.some(h => /^Spec\s*File$/i.test(h)),
    ) ?? tables[0];
  const idCol = resolveColumnIndex(table.headers, /^Context\s*ID$/i, 1, 3);
  const fileCol = resolveColumnIndex(table.headers, /^Spec\s*File$/i, 2, 3);
  if (idCol < 0 || fileCol < 0) return map;

  for (const cells of table.rows) {
    if (cells.length <= Math.max(idCol, fileCol)) continue;
    const contextId = cells[idCol].replace(/`/g, '').trim().toLowerCase();
    const linkMatch = cells[fileCol].match(/\(([^)#]+\.md)(?:#[^)]*)?\)/) ?? cells[fileCol].match(/([^\s`()]+\.md)/);
    const fileBase = linkMatch ? path.basename(linkMatch[1]).toLowerCase() : '';
    if (contextId && fileBase) {
      map.set(fileBase, contextId);
    }
  }
  return map;
}

function isNegativeSpecMention(line: string): boolean {
  return (
    /^\s*(?:[-*]\s*(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(?:Deferred\s*\(Backlog\)|Excluded\s*\(Out of Scope\)|Out of Scope|Deferred|Excluded|Отложено(?:\s*\(Backlog\))?|Исключено(?:\s*\(Out of Scope\))?|Вне\s+области(?:\s*\(Out of Scope\))?|Zurückgestellt|Ausgeschlossen|Außerhalb\s+des\s+Umfangs|Nicht\s+im\s+Umfang|Reporté|Différé|Exclu|Hors\s+périmètre|Hors\s+scope|Diferido|Excluido|Fuera\s+de\s+alcance|延期|推迟|排除|不在范围内|范围外):/i.test(line) ||
    /\b(?:do not|don't|must not|never)\s+implement\b/i.test(line) ||
    /(?:^|[^\p{L}\p{N}_])(?:не\s+реализовывать|не\s+внедрять|не\s+добавлять|запрещено\s+реализовывать)(?=$|[^\p{L}\p{N}_])/iu.test(line)
  );
}

function isSkippedChecklistH2(headingLine: string): boolean {
  return /^##\s+(?:\d+\.\s*)?(?:Spec Context|Research Context|Requirements Reconciliation|Out of Scope|Deferred|Excluded|Definition of Done|Phase Risks|Risks|Вне\s+области|Исключено|Отложено|Определение\s+готовности|Риски|Zurückgestellt|Ausgeschlossen|Außerhalb\s+des\s+Umfangs|Nicht\s+im\s+Umfang|Reporté|Différé|Exclu|Hors\s+périmètre|Hors\s+scope|Diferido|Excluido|Fuera\s+de\s+alcance|延期|推迟|排除|不在范围内|范围外)(?=$|[\s:：])/i.test(
    headingLine.trim(),
  );
}

function isNegativeSpecSubheading(line: string): boolean {
  return /^#{3,6}\s+(?:Out of Scope|Deferred|Excluded|Вне\s+области|Исключено|Отложено|Zurückgestellt|Ausgeschlossen|Außerhalb\s+des\s+Umfangs|Nicht\s+im\s+Umfang|Reporté|Différé|Exclu|Hors\s+périmètre|Hors\s+scope|Diferido|Excluido|Fuera\s+de\s+alcance|延期|推迟|排除|不在范围内|范围外)(?=$|[\s:：])/i.test(line.trim());
}

interface PositivePlanLineMatch {
  lineNo: number;
  line: string;
  source: 'in-scope' | 'ext-reserved' | 'deferred' | 'excluded' | 'task';
  taskState: 'done' | 'pending' | null;
  tokens: string[];
}

function stripHtmlCommentsFromLine(
  line: string,
  startInComment: boolean,
): { outside: string; inHtmlComment: boolean } {
  let outside = '';
  let inComment = startInComment;
  let i = 0;

  while (i < line.length) {
    if (inComment) {
      const end = line.indexOf('-->', i);
      if (end < 0) {
        return { outside, inHtmlComment: true };
      }
      i = end + 3;
      inComment = false;
      continue;
    }

    if (line[i] === '`') {
      let runLen = 0;
      while (i + runLen < line.length && line[i + runLen] === '`') {
        runLen += 1;
      }
      const closedAt = findClosingBacktickRunOnLine(line, i + runLen, runLen);
      if (closedAt >= 0) {
        outside += line.slice(i, closedAt);
        i = closedAt;
        continue;
      }
      outside += line.slice(i, i + runLen);
      i += runLen;
      continue;
    }

    if (line.startsWith('<!--', i)) {
      inComment = true;
      i += 4;
      continue;
    }

    outside += line[i];
    i += 1;
  }

  return { outside, inHtmlComment: inComment };
}

interface PlanScanState {
  seenH2: boolean;
  inSpecContext: boolean;
  inTaskSection: boolean;
  inSkippedH2: boolean;
  currentH2HasTag: boolean;
  currentH2HasBodyContent: boolean;
  inNegativeSubheading: boolean;
  negativeBulletIndent: number | null;
  currentTaskState: 'done' | 'pending' | null;
  outOfSectionCheckboxIndent: number | null;
  pendingTaskTag: boolean;
  inHtmlComment: boolean;
}

function createInitialPlanScanState(): PlanScanState {
  return {
    seenH2: false,
    inSpecContext: false,
    inTaskSection: false,
    inSkippedH2: false,
    currentH2HasTag: false,
    currentH2HasBodyContent: false,
    inNegativeSubheading: false,
    negativeBulletIndent: null,
    currentTaskState: null,
    outOfSectionCheckboxIndent: null,
    pendingTaskTag: false,
    inHtmlComment: false,
  };
}

function applyPlanH2Heading(
  state: PlanScanState,
  line: string,
  trimmed: string,
  lineNo: number,
  onMatch: (match: PositivePlanLineMatch) => boolean | void,
): boolean {
  state.seenH2 = true;
  state.negativeBulletIndent = null;
  state.inNegativeSubheading = false;
  state.currentTaskState = null;
  state.outOfSectionCheckboxIndent = null;
  state.inSpecContext = /^##\s+Spec Context(?:\s|$)/i.test(trimmed);
  state.inSkippedH2 = !state.inSpecContext && isSkippedChecklistH2(trimmed);
  const inlineHeadingTags = extractInlineHeadingSectionTags(trimmed);
  const inlineTasksTag = inlineHeadingTags.includes('tasks');
  state.currentH2HasTag = Boolean(state.pendingTaskTag || inlineHeadingTags.length > 0);
  state.currentH2HasBodyContent = false;
  state.inTaskSection =
    !state.inSpecContext &&
    !state.inSkippedH2 &&
    (state.pendingTaskTag || inlineTasksTag || TASK_HEADING_RE.test(trimmed));
  state.pendingTaskTag = false;
  if (state.inTaskSection && !isNegativeSpecMention(line)) {
    logDebug('Scanning task H2 heading for positive spec tokens', { heading: trimmed });
    const tokens = extractSpecTokens(line);
    if (tokens.length > 0 && onMatch({ lineNo, line, source: 'task', taskState: null, tokens })) {
      return true;
    }
  }
  return false;
}

function scanPositivePlanBodyLine(
  state: PlanScanState,
  activeLine: string,
  activeTrimmed: string,
  lineNo: number,
  onMatch: (match: PositivePlanLineMatch) => boolean | void,
): boolean {
  if (state.inSpecContext) {
    const source = /^In-Scope Requirements:/i.test(activeTrimmed)
      ? 'in-scope'
      : /^Extension Points Reserved:/i.test(activeTrimmed)
        ? 'ext-reserved'
        : /^Deferred\s*\(Backlog\):/i.test(activeTrimmed)
          ? 'deferred'
          : /^Excluded\s*\(Out of Scope\):/i.test(activeTrimmed)
            ? 'excluded'
            : null;
    if (source) {
      const tokens = extractSpecTokens(activeLine);
      if (tokens.length > 0 && onMatch({ lineNo, line: activeLine, source, taskState: null, tokens })) {
        return true;
      }
    }
    return false;
  }

  if (/^#{3,6}\s+/.test(activeTrimmed)) {
    state.negativeBulletIndent = null;
    state.currentTaskState = null;
    state.outOfSectionCheckboxIndent = null;
    state.inNegativeSubheading = isNegativeSpecSubheading(activeTrimmed);
    if (!state.inSkippedH2 && !state.inNegativeSubheading && state.inTaskSection && !isNegativeSpecMention(activeLine)) {
      const tokens = extractSpecTokens(activeLine);
      if (tokens.length > 0 && onMatch({ lineNo, line: activeLine, source: 'task', taskState: null, tokens })) {
        return true;
      }
    }
    return false;
  }

  if (state.inSkippedH2 || state.inNegativeSubheading) {
    return false;
  }

  const indent = activeLine.match(/^(\s*)/)?.[1].length ?? 0;
  if (state.negativeBulletIndent !== null) {
    if (indent > state.negativeBulletIndent) {
      return false;
    }
    state.negativeBulletIndent = null;
  }

  if (isNegativeSpecMention(activeLine)) {
    if (/^\s*(?:[-*]|\d+[.)])\s+/.test(activeLine)) {
      state.negativeBulletIndent = indent;
    }
    if (!state.inTaskSection && (state.outOfSectionCheckboxIndent === null || indent <= state.outOfSectionCheckboxIndent)) {
      state.outOfSectionCheckboxIndent = null;
    }
    return false;
  }

  const checkboxMatch = activeLine.match(/^\s*-\s+\[([ xX])\]/);
  if (checkboxMatch) {
    state.currentTaskState = checkboxMatch[1].toLowerCase() === 'x' ? 'done' : 'pending';
    state.outOfSectionCheckboxIndent = state.inTaskSection ? null : indent;
  } else if (state.outOfSectionCheckboxIndent !== null && indent > state.outOfSectionCheckboxIndent) {
    // Indented sub-bullet/continuation under an out-of-section checklist item inherits its state.
  } else {
    state.outOfSectionCheckboxIndent = null;
    if (!state.inTaskSection) {
      return false;
    }
    if (indent === 0) {
      // Reset task checkbox state on any unindented non-checkbox line (including plain prose).
      if (state.currentTaskState !== null) {
        logDebug('[FIX] Resetting checkbox task state on indent-0 non-checkbox line', { line: activeTrimmed });
      }
      state.currentTaskState = null;
    }
  }

  const tokens = extractSpecTokens(activeLine);
  return tokens.length > 0 && Boolean(onMatch({ lineNo, line: activeLine, source: 'task', taskState: state.currentTaskState, tokens }));
}

/**
 * Single shared markdown state machine over plan/phase content outside fenced code blocks,
 * skipping `Deferred (Backlog)` / `Excluded (Out of Scope)` guardrails, skipped H2 sections,
 * negative subheadings, and negative mentions (`Do not implement ...`, etc.).
 */
function scanPositivePlanContent(
  content: string,
  onMatch: (match: PositivePlanLineMatch) => boolean | void,
): void {
  const segments = splitFencedSegments(stripBomAndNormalizeLf(content));
  const state = createInitialPlanScanState();
  let lineNo = 0;

  for (const seg of segments) {
    if (seg.inFence) {
      lineNo += seg.lines.length;
      state.pendingTaskTag = false;
      state.inHtmlComment = false;
      if (state.seenH2 && !state.inSpecContext) {
        state.currentH2HasBodyContent = true;
      }
      continue;
    }
    for (const line of seg.lines) {
      lineNo += 1;
      const trimmed = line.trim();
      const markerMatch = !state.inHtmlComment ? line.match(SECTION_MARKER_RE) : null;

      if (!state.inHtmlComment && /^##\s+/.test(trimmed)) {
        if (applyPlanH2Heading(state, line, trimmed, lineNo, onMatch)) {
          return;
        }
        continue;
      }

      if (markerMatch) {
        const tag = markerMatch[1].toLowerCase();
        if (
          state.seenH2 &&
          !state.currentH2HasTag &&
          !state.currentH2HasBodyContent &&
          !state.inSpecContext &&
          !state.inSkippedH2
        ) {
          state.currentH2HasTag = true;
          state.pendingTaskTag = false;
          if (tag === 'tasks') {
            state.inTaskSection = true;
          }
        } else {
          state.pendingTaskTag = tag === 'tasks';
        }
        continue;
      }

      const commentStripped = stripHtmlCommentsFromLine(line, state.inHtmlComment);
      state.inHtmlComment = commentStripped.inHtmlComment;
      const activeLine = commentStripped.outside;
      const activeTrimmed = activeLine.trim();

      if (trimmed !== '') {
        state.pendingTaskTag = false;
        if (activeTrimmed !== '') {
          state.currentH2HasBodyContent = true;
        }
      }

      if (activeTrimmed === '') {
        continue;
      }

      if (scanPositivePlanBodyLine(state, activeLine, activeTrimmed, lineNo, onMatch)) {
        return;
      }
    }
  }
}

/**
 * Extract positive `SPEC-*` tokens and checklist completion state from a plan and its ultra phase files,
 * excluding `Deferred (Backlog)`, `Excluded (Out of Scope)`, and negative mentions.
 */
export async function readPlanAndPhaseTokens(
  canonicalRoot: string,
  planFileAbs: string,
  planContentOverride?: string,
  phaseContentCache?: Map<string, string>,
): Promise<{
  planRel: string;
  inScopeTokens: Set<string>;
  reservedExtTokens: Set<string>;
  deferredTokens: Set<string>;
  excludedTokens: Set<string>;
  taskAndPhaseTokens: Set<string>;
  doneTokens: Set<string>;
  pendingTokens: Set<string>;
  phaseFiles: Array<{ fileRel: string; content: string }>;
}> {
  const content = planContentOverride ?? (await readTextFile(planFileAbs)) ?? '';
  const stripped = stripFencedCodeBlocks(content);
  const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
  const inScopeTokens = new Set<string>();
  const reservedExtTokens = new Set<string>();
  const deferredTokens = new Set<string>();
  const excludedTokens = new Set<string>();
  const taskAndPhaseTokens = new Set<string>();
  const doneTokens = new Set<string>();
  const pendingTokens = new Set<string>();
  const phaseFiles: Array<{ fileRel: string; content: string }> = [];

  const collectFromContent = (fileContent: string, includeSpecContext: boolean): void => {
    scanPositivePlanContent(fileContent, match => {
      if (match.source === 'in-scope') {
        if (includeSpecContext) {
          for (const tok of match.tokens) inScopeTokens.add(tok);
        }
        return;
      }
      if (match.source === 'ext-reserved') {
        if (includeSpecContext) {
          for (const tok of match.tokens) reservedExtTokens.add(tok);
        }
        return;
      }
      if (match.source === 'deferred') {
        if (includeSpecContext) {
          for (const tok of match.tokens) deferredTokens.add(tok);
        }
        return;
      }
      if (match.source === 'excluded') {
        if (includeSpecContext) {
          for (const tok of match.tokens) excludedTokens.add(tok);
        }
        return;
      }
      for (const tok of match.tokens) {
        taskAndPhaseTokens.add(tok);
        if (match.taskState === 'done') {
          doneTokens.add(tok);
        } else if (match.taskState === 'pending') {
          pendingTokens.add(tok);
        }
      }
    });
  };

  collectFromContent(content, true);
  logDebug('Scanned plan task sections with unified positive scanner', {
    planRel,
    taskTokens: taskAndPhaseTokens.size,
  });

  // For ultra bundles (`.../index.md`), also scan direct child phase markdown files inside the bundle directory.
  if (path.basename(planFileAbs) === 'index.md') {
    const bundleDir = path.dirname(planFileAbs);
    const canonicalBundleDir = await fs.realpath(bundleDir);
    const phaseIndexMatch = stripped.match(/^##\s+(?:\d+\.\s*)?Phase Index[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
    const linkSource = phaseIndexMatch ? phaseIndexMatch[1] : stripped;
    const linkMatches = [...linkSource.matchAll(/\]\(([^)#]+\.md)(?:#[^)]*)?\)/g)];
    const seen = new Set<string>();
    for (const m of linkMatches) {
      const targetAbs = path.resolve(bundleDir, m[1]);
      if (path.dirname(targetAbs) !== bundleDir || path.basename(targetAbs) === 'index.md') {
        continue;
      }
      if (!await fs.pathExists(targetAbs)) continue;
      let canonicalTarget: string;
      try {
        canonicalTarget = await fs.realpath(targetAbs);
      } catch {
        continue;
      }
      if (
        !isInsideProject(canonicalRoot, canonicalTarget) ||
        !isInsideProject(canonicalBundleDir, canonicalTarget) ||
        path.dirname(canonicalTarget) !== canonicalBundleDir ||
        seen.has(canonicalTarget)
      ) {
        continue;
      }
      seen.add(canonicalTarget);
      const cachedPhaseText = phaseContentCache?.get(canonicalTarget);
      const phaseText = cachedPhaseText ?? await readTextFile(canonicalTarget);
      if (!phaseText) continue;
      if (phaseContentCache && cachedPhaseText === undefined) {
        phaseContentCache.set(canonicalTarget, phaseText);
      }
      phaseFiles.push({
        fileRel: normalizeRelPath(canonicalRoot, canonicalTarget),
        content: phaseText,
      });
      collectFromContent(phaseText, false);
    }
  }

  return {
    planRel,
    inScopeTokens,
    reservedExtTokens,
    deferredTokens,
    excludedTokens,
    taskAndPhaseTokens,
    doneTokens,
    pendingTokens,
    phaseFiles,
  };
}

export interface EvaluatedPlanSpecPin {
  hasValidPinFormat: boolean;
  isUnverifiedOrUnpinned: boolean;
  isMalformedMetadata: boolean;
  isSuperseded: boolean;
  isDraft: boolean;
  isDrifted: boolean;
  isVersionStale: boolean;
  state: 'ok' | 'drift' | 'draft' | 'superseded' | 'unpinned' | 'invalid';
}

/**
 * Shared pin-metadata and drift state machine used by both `checkSpecs` and `checkPlanSpecPins`.
 */
export function evaluatePlanSpecPinRef(
  ref: ParsedPlanSpecRef,
  current: { sha256: string; status?: string; version?: string },
): EvaluatedPlanSpecPin {
  const currentStatus = current.status?.toLowerCase();
  const hasValidPinFormat = Boolean(
    ref.hasMetadataBlock &&
      ref.pinnedVersion &&
      ref.pinnedStatus &&
      ref.pinnedSha256,
  );
  const isUnverifiedOrUnpinned =
    !ref.rawSha256 || ref.rawSha256.toLowerCase() === 'unverified';
  const isMalformedMetadata =
    !isUnverifiedOrUnpinned && !hasValidPinFormat;
  const isSuperseded = currentStatus === 'superseded';
  const isDraft = currentStatus === 'draft';
  const isDrifted = Boolean(ref.pinnedSha256 && ref.pinnedSha256 !== current.sha256);
  const isVersionStale = Boolean(
    !isSuperseded &&
      !isUnverifiedOrUnpinned &&
      !isMalformedMetadata &&
      !isDrifted &&
      ref.pinnedVersion &&
      current.version &&
      ref.pinnedVersion !== current.version,
  );

  const state: EvaluatedPlanSpecPin['state'] = isSuperseded
    ? 'superseded'
    : isMalformedMetadata
      ? 'invalid'
      : isUnverifiedOrUnpinned
        ? 'unpinned'
        : isDrifted
          ? 'drift'
          : isDraft
            ? 'draft'
            : 'ok';

  return {
    hasValidPinFormat,
    isUnverifiedOrUnpinned,
    isMalformedMetadata,
    isSuperseded,
    isDraft,
    isDrifted,
    isVersionStale,
    state,
  };
}

export interface ResolvedScopeRowLinks {
  row: ScopeRow;
  capId: string;
  hasValidCapId: boolean;
  linkedReqs: string[];
  linkedAcs: string[];
}

/**
 * Resolve a Master Scope Register row's capability ID, linked requirements, and linked acceptance criteria
 * (both directly referenced in `Linked Reqs` and transitively linked via `ac.linkedReqIds`).
 */
export function resolveScopeRowLinks(
  row: ScopeRow,
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
  filters?: { declaredReqIds?: Set<string>; declaredAcIds?: Set<string> },
): ResolvedScopeRowLinks {
  const capId = row.capId?.trim() ?? '';
  const hasValidCapId = CAP_ID_RE.test(capId);
  const tokens = extractSpecTokens(row.linkedReqs);
  const linkedReqs = [...new Set(tokens)].filter(
    t =>
      TRACE_REQ_LIKE_SPEC_ID_RE.test(t) &&
      (!filters?.declaredReqIds || filters.declaredReqIds.has(t)),
  );
  const linkedReqSet = new Set(linkedReqs);
  const linkedAcSet = new Set<string>(
    tokens.filter(
      t =>
        /^SPEC-[A-Z0-9-]+-AC-\d+$/.test(t) &&
        (!filters?.declaredAcIds || filters.declaredAcIds.has(t)),
    ),
  );
  for (const ac of allAcRows) {
    if (ac.linkedReqIds.some(reqId => linkedReqSet.has(reqId))) {
      linkedAcSet.add(ac.acId);
    }
  }
  return {
    row,
    capId,
    hasValidCapId,
    linkedReqs,
    linkedAcs: [...linkedAcSet].sort(compareCodePoints),
  };
}

export interface PlanScopeLeak {
  capId: string;
  statusTag: 'backlog' | 'out_of_scope';
  matchedTokens: string[];
}

/**
 * Identify `[Backlog]` or `[Out of Scope]` capabilities/requirements/ACs that positively leak into a plan's
 * `In-Scope Requirements` or task/phase sections (ignoring tokens shared with `[MVP]` or `[Backlog + extension point]` caps).
 */
export function findPlanScopeLeaks(
  overviewScopeRows: ScopeRow[],
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
  planTokens: { inScopeTokens: Set<string>; taskAndPhaseTokens: Set<string> },
): PlanScopeLeak[] {
  const { active: activeMvpOrExtTokens } = collectScopeTokenBuckets(overviewScopeRows, allAcRows);
  const parsedRows = overviewScopeRows.map(row => resolveScopeRowLinks(row, allAcRows));

  const leaks: PlanScopeLeak[] = [];
  for (const entry of parsedRows) {
    if (!entry.hasValidCapId) continue;
    if (entry.row.statusTag !== 'backlog' && entry.row.statusTag !== 'out_of_scope') continue;
    const leakTokens = [
      entry.capId,
      ...entry.linkedReqs.filter(id => !activeMvpOrExtTokens.has(id)),
      ...entry.linkedAcs.filter(id => !activeMvpOrExtTokens.has(id)),
    ];
    const matchedTokens = [...new Set(leakTokens)].filter(
      tok => planTokens.inScopeTokens.has(tok) || planTokens.taskAndPhaseTokens.has(tok),
    );
    if (matchedTokens.length > 0) {
      leaks.push({
        capId: entry.capId,
        statusTag: entry.row.statusTag,
        matchedTokens: matchedTokens.sort(compareCodePoints),
      });
    }
  }
  return leaks;
}

export interface ScopeTokenBuckets {
  active: Set<string>;
  backlog: Set<string>;
  outOfScope: Set<string>;
}

/**
 * Group every CAP/REQ/AC reachable from Master Scope Register rows by scope status
 * (`[MVP]`/`[Backlog + extension point]` vs `[Backlog]` vs `[Out of Scope]`).
 */
export function collectScopeTokenBuckets(
  overviewScopeRows: ScopeRow[],
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
): ScopeTokenBuckets {
  const buckets: ScopeTokenBuckets = {
    active: new Set<string>(),
    backlog: new Set<string>(),
    outOfScope: new Set<string>(),
  };

  for (const row of overviewScopeRows) {
    const resolved = resolveScopeRowLinks(row, allAcRows);
    const bucket =
      row.statusTag === 'mvp' || row.statusTag === 'ext'
        ? buckets.active
        : row.statusTag === 'backlog'
          ? buckets.backlog
          : row.statusTag === 'out_of_scope'
            ? buckets.outOfScope
            : null;
    if (!bucket) continue;
    if (resolved.capId) bucket.add(resolved.capId);
    for (const id of resolved.linkedReqs) bucket.add(id);
    for (const id of resolved.linkedAcs) bucket.add(id);
  }
  return buckets;
}

export interface PlanGuardrailMismatch {
  kind: 'deferred' | 'excluded';
  token: string;
  reason: 'active' | 'backlog' | 'out_of_scope' | 'unknown';
}

/**
 * Validate a plan's `Deferred (Backlog):` / `Excluded (Out of Scope):` guardrails against
 * 00-overview.md: deferred entries must be `[Backlog]` and excluded entries `[Out of Scope]`.
 */
export function findPlanGuardrailMismatches(
  overviewScopeRows: ScopeRow[],
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
  planTokens: { deferredTokens: Set<string>; excludedTokens: Set<string> },
): PlanGuardrailMismatch[] {
  const { active: activeTokens, backlog: backlogTokens, outOfScope: outOfScopeTokens } =
    collectScopeTokenBuckets(overviewScopeRows, allAcRows);

  const mismatches: PlanGuardrailMismatch[] = [];
  for (const token of planTokens.deferredTokens) {
    if (backlogTokens.has(token)) continue;
    mismatches.push({
      kind: 'deferred',
      token,
      reason: activeTokens.has(token) ? 'active' : outOfScopeTokens.has(token) ? 'out_of_scope' : 'unknown',
    });
  }
  for (const token of planTokens.excludedTokens) {
    if (outOfScopeTokens.has(token)) continue;
    mismatches.push({
      kind: 'excluded',
      token,
      reason: activeTokens.has(token) ? 'active' : backlogTokens.has(token) ? 'backlog' : 'unknown',
    });
  }
  return mismatches;
}

/**
 * Locate the 1-based line number of a positive scope-leak reference inside a plan file,
 * ignoring `Deferred (Backlog):` / `Excluded (Out of Scope):` guardrails, fenced code blocks,
 * and negative-context sections or mentions.
 */
export function findPlanLeakLineInContent(
  planContent: string,
  matchedTokens: string[],
): number | undefined {
  const tokenSet = new Set(matchedTokens);
  if (tokenSet.size === 0) return undefined;

  let matchedLine: number | undefined;
  scanPositivePlanContent(planContent, match => {
    if (
      (match.source === 'in-scope' || match.source === 'task') &&
      match.tokens.some(t => tokenSet.has(t))
    ) {
      matchedLine = match.lineNo;
      return true;
    }
    return false;
  });
  return matchedLine;
}

/**
 * Locate the primary file and 1-based line number of a positive scope-leak reference across
 * a plan entrypoint and any scanned ultra phase files, plus any additional matching phase files.
 */
export function findPlanLeakLocation(
  planRel: string,
  planContent: string,
  matchedTokens: string[],
  phaseFiles: Array<{ fileRel: string; content: string }> = [],
): { file: string; line?: number; additionalFiles: string[] } {
  const matches: Array<{ file: string; line: number }> = [];
  const entrypointLine = findPlanLeakLineInContent(planContent, matchedTokens);
  if (entrypointLine !== undefined) {
    matches.push({ file: planRel, line: entrypointLine });
  }
  for (const phase of phaseFiles) {
    const phaseLine = findPlanLeakLineInContent(phase.content, matchedTokens);
    if (phaseLine !== undefined) {
      matches.push({ file: phase.fileRel, line: phaseLine });
    }
  }
  if (matches.length > 0) {
    const [primary, ...rest] = matches;
    if (primary.file !== planRel) {
      logDebug('Resolved spec-scope-leak location in ultra phase file', {
        planRel,
        phaseFile: primary.file,
        line: primary.line,
        additionalFiles: rest.map(m => m.file),
      });
    }
    return {
      file: primary.file,
      line: primary.line,
      additionalFiles: rest.map(m => m.file),
    };
  }
  return { file: planRel, additionalFiles: [] };
}

/**
 * Format a deterministic `spec-scope-leak` finding/warning message, noting additional phase files when multiple match.
 */
export function formatScopeLeakMessage(
  leak: PlanScopeLeak,
  leakLocation: { additionalFiles?: string[] },
): string {
  const scopeLabel = leak.statusTag === 'backlog' ? '[Backlog]' : '[Out of Scope]';
  const extra =
    leakLocation.additionalFiles && leakLocation.additionalFiles.length > 0
      ? ` (also referenced in ${leakLocation.additionalFiles.join(', ')})`
      : '';
  return `Plan references ${scopeLabel} item ${leak.capId} (${leak.matchedTokens.join(', ')}) without promotion${extra}.`;
}
