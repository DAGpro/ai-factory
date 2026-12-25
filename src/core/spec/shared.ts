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

const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';
const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);
export const VALID_SPEC_STATUSES = new Set(['draft', 'accepted', 'superseded']);
const SECTION_MARKER_RE = /^\s*<!--\s*aif:section:([a-z0-9-]+)\s*-->\s*$/i;
export const CAP_ID_RE = /^SPEC-[A-Z0-9-]+-CAP-\d+$/;
const SPEC_ID_BODY_PATTERN = 'SPEC-(?:[A-Z0-9-]+-)?(?:CAP|REQ|INV|NFR|EXT|AC)-\\d+|SPEC-NFR-(?:[A-Z0-9-]+-)?\\d+';
const SPEC_ID_TOKEN_RE = new RegExp(SPEC_ID_BODY_PATTERN, 'g');
export const SPEC_ID_EXACT_RE = new RegExp(`^(?:${SPEC_ID_BODY_PATTERN})$`, 'i');
const DECLARED_SPEC_ID_RE = new RegExp(`^(?:\\s*(?:[-*]|\\d+[.)])|\\|)\\s*\`(${SPEC_ID_BODY_PATTERN})\``, 'gm');
export const REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR)-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const TRACE_REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR|EXT)-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const NFR_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?NFR-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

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
  while (true) {
    if (await fs.pathExists(cursor)) {
      return await fs.realpath(cursor);
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return cursor;
    }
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
    let j = i + runLen;
    let closedAt = -1;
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
        closedAt = j + closeLen;
        break;
      }
      j += closeLen;
    }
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
  const endIndex = normalizedLf.indexOf('\n---\n', 4);
  if (endIndex >= 0) {
    return {
      rawYaml: normalizedLf.slice(4, endIndex),
      body: normalizedLf.slice(endIndex + 5),
    };
  }
  if (normalizedLf.endsWith('\n---')) {
    return {
      rawYaml: normalizedLf.slice(4, normalizedLf.length - 4),
      body: '',
    };
  }
  if (normalizedLf === '---\n---') {
    return { rawYaml: '', body: '' };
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

function stripYamlInlineComment(value: string): string {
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
    const nonEmptyCont = entry.continuationLines
      .map(l => stripYamlInlineComment(l))
      .filter(l => l.trim() !== '' && !l.trimStart().startsWith('#'));

    let formatted: string;
    if (inlineTrimmed === '' && nonEmptyCont.length > 0 && nonEmptyCont.every(l => /^\s*-\s+/.test(l))) {
      const items = nonEmptyCont.map(l => normalizeYamlScalar(l.replace(/^\s*-\s+/, ''))).filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (inlineTrimmed.startsWith('[') && inlineTrimmed.endsWith(']')) {
      const items = inlineTrimmed
        .slice(1, -1)
        .split(',')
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
    if (trimmed.startsWith('|') && i + 1 < out.length && isMarkdownSeparatorRow(out[i + 1])) {
      const headers = splitMarkdownTableRow(trimmed);
      const explicitStatusCol = headers.findIndex(h => /^Status$/i.test(h));
      const statusCol = explicitStatusCol >= 0 ? explicitStatusCol : headers.length >= 6 ? headers.length - 1 : -1;
      i += 2;
      while (i < out.length && out[i].trim().startsWith('|')) {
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
    const isChangelogHeading = Boolean(
      block.headingLine && /^##\s+(?:\d+\.\s*)?Spec Changelog\b/i.test(block.headingLine),
    );
    const hasSectionTag = (tag: string): boolean =>
      block.preHeadingLines.some(line => {
        const m = line.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      }) ||
      block.lines.some(entry => {
        if (entry.inFence) return false;
        const m = entry.text.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      });

    if (isChangelogHeading || hasSectionTag('changelog')) {
      continue;
    }

    const isContextsMap =
      Boolean(block.headingLine && /^##\s+(?:\d+\.\s*)?Bounded Contexts Map\b/i.test(block.headingLine)) ||
      hasSectionTag('contexts-map');
    const rawLines = block.lines.map(entry => entry.text);
    const normalizedLines = isContextsMap ? normalizeContextsMapSectionLines(rawLines) : rawLines;
    if (normalizedLines.length > 0) {
      keptSegments.push(normalizedLines.join('\n'));
    }
  }

  const reassembled = keptSegments.join('\n');
  // Strip HTML comments only outside fenced code blocks.
  return splitFencedSegments(reassembled)
    .map(seg => (seg.inFence ? seg.lines.join('\n') : seg.lines.join('\n').replace(/<!--[\s\S]*?-->/g, '')))
    .join('\n');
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

  const configRaw = await readTextFile(configPath);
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
        throw new Error('Invalid workflow.spec_policy in ".ai-factory/config.yaml" (expected: optional, recommended, or required).');
      }
      const normalizedPolicy = rawPolicy.trim().toLowerCase();
      if (normalizedPolicy === 'optional' || normalizedPolicy === 'recommended' || normalizedPolicy === 'required') {
        specPolicy = normalizedPolicy;
      } else {
        throw new Error(`Invalid workflow.spec_policy "${rawPolicy}" in ".ai-factory/config.yaml" (expected: optional, recommended, or required).`);
      }
    }
  }

  if (specsDirOverride !== undefined && specsDirOverride.trim() === '') {
    throw new Error('Specification directory path must be non-empty.');
  }
  const chosenSpecs = specsDirOverride !== undefined ? specsDirOverride.trim() : specsRel;
  return {
    specsDir: await assertBoundedPath(canonicalRoot, chosenSpecs, 'paths.specs'),
    roadmapPath: await assertBoundedPath(canonicalRoot, roadmapRel, 'paths.roadmap'),
    planPath: await assertBoundedPath(canonicalRoot, planRel, 'paths.plan'),
    fixPlanPath: await assertBoundedPath(canonicalRoot, fixPlanRel, 'paths.fix_plan'),
    plansDir: await assertBoundedPath(canonicalRoot, plansRel, 'paths.plans'),
    specPolicy,
  };
}

export async function discoverSpecFiles(
  canonicalRoot: string,
  specsDir: string,
): Promise<{ overviewPath?: string; contextPaths: string[]; unmarkedFiles: string[]; escapedFiles: string[] }> {
  if (!await fs.pathExists(specsDir)) {
    return { contextPaths: [], unmarkedFiles: [], escapedFiles: [] };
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

  for (const name of mdFiles) {
    const absPath = path.join(specsDir, name);
    let canonicalFile: string;
    try {
      canonicalFile = await fs.realpath(absPath);
    } catch {
      escapedFiles.push(absPath);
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
      } else {
        unmarkedFiles.push(absPath);
      }
      continue;
    }

    if (active) {
      contextPaths.push(absPath);
    } else {
      unmarkedFiles.push(absPath);
    }
  }

  return { overviewPath, contextPaths, unmarkedFiles, escapedFiles };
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
      targets.push(canonicalFile);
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
  }

  const files: SpecHashEntry[] = [];
  for (const absPath of targets) {
    const content = await readTextFile(absPath);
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

export function extractSectionsOutsideFences(content: string): MarkdownSection[] {
  const stripped = stripFencedCodeBlocks(content);
  const lines = stripped.split('\n');
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection | null = null;
  let currentHasBodyContent = false;
  let pendingTag: string | undefined;

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (current) {
        sections.push(current);
      }
      current = { heading: line, tag: pendingTag, bodyLines: [] };
      currentHasBodyContent = false;
      pendingTag = undefined;
      continue;
    }

    const markerMatch = line.match(SECTION_MARKER_RE);
    if (!current) {
      if (markerMatch) {
        pendingTag = markerMatch[1].toLowerCase();
      } else if (line.trim() !== '') {
        pendingTag = undefined;
      }
      continue;
    }

    if (markerMatch && !current.tag && !currentHasBodyContent) {
      current.tag = markerMatch[1].toLowerCase();
      pendingTag = undefined;
    } else if (line.trim() !== '') {
      // Once a section has body content (or already has a tag), a trailing marker acts as a
      // pre-heading tag for the next `## ` section unless followed by another non-empty line.
      if (markerMatch) {
        pendingTag = markerMatch[1].toLowerCase();
      } else {
        currentHasBodyContent = true;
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
  return sections.find(sec => sec.tag === tag) ?? sections.find(sec => headingFallback.test(sec.heading));
}

function hasClosingBacktickRun(text: string, start: number, runLen: number): boolean {
  let j = start;
  while (j < text.length) {
    if (text[j] !== '`') {
      j += 1;
      continue;
    }
    let closeLen = 0;
    while (j + closeLen < text.length && text[j + closeLen] === '`') {
      closeLen += 1;
    }
    if (closeLen === runLen) {
      return true;
    }
    j += closeLen;
  }
  return false;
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
        if (hasClosingBacktickRun(inner, i + run, run)) {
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
  if (!trimmed.startsWith('|')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

export function parseMarkdownTables(lines: string[]): MarkdownTable[] {
  const tables: MarkdownTable[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith('|') && i + 1 < lines.length && isMarkdownSeparatorRow(lines[i + 1])) {
      const headers = splitMarkdownTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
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

  const table = tables[0];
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
}> {
  const section = findSection(sections, 'acceptance-criteria', /Acceptance Criteria/i);
  if (!section) return [];

  const tables = parseMarkdownTables(section.bodyLines);
  if (tables.length === 0) return [];

  const table = tables[0];
  const acCol = resolveColumnIndex(table.headers, /^AC\s*ID$/i, 0, 4);
  const linkedCol = resolveColumnIndex(table.headers, /^Linked\s*Req/i, 1, 4);
  const catCol = resolveColumnIndex(table.headers, /^Category$/i, 2, 4);
  if (acCol < 0 || linkedCol < 0) return [];

  const results: Array<{ acId: string; linkedReqIds: string[]; category: string }> = [];
  for (const cells of table.rows) {
    if (cells.length <= Math.max(acCol, linkedCol)) continue;
    const acId = cells[acCol].replace(/`/g, '').trim();
    if (!/^SPEC-[A-Z0-9-]+-AC-\d+$/.test(acId)) continue;
    results.push({
      acId,
      linkedReqIds: extractSpecTokens(cells[linkedCol]),
      category: catCol >= 0 && cells[catCol] ? cells[catCol].replace(/`/g, '').trim() : '',
    });
  }
  return results;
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
 * Parse pinned `## Spec Context` references from a plan markdown file (ignoring fenced code blocks).
 */
export function parsePlanSpecContext(planContent: string): ParsedPlanSpecRef[] {
  const stripped = stripFencedCodeBlocks(planContent);
  const match = stripped.match(/^##\s+Spec Context[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (!match) return [];

  const refs: ParsedPlanSpecRef[] = [];
  for (const line of match[1].split(/\r?\n/)) {
    const bullet = line.match(/^\s*-\s+`([^`]+\.md)`(?:\s*\(([^)]*)\))?/);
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
  const contextsSection = findSection(overviewSections, 'contexts-map', /Bounded Contexts Map/i);
  if (!contextsSection) return map;
  const tables = parseMarkdownTables(contextsSection.bodyLines);
  if (tables.length === 0) return map;

  const table = tables[0];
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
    /^\s*(?:[-*]\s*(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(?:Deferred\s*\(Backlog\)|Excluded\s*\(Out of Scope\)|Out of Scope|Deferred|Excluded|Отложено(?:\s*\(Backlog\))?|Исключено(?:\s*\(Out of Scope\))?|Вне\s+области(?:\s*\(Out of Scope\))?):/i.test(line) ||
    /\b(?:do not|don't|must not|never)\s+implement\b/i.test(line) ||
    /(?:^|[^\p{L}\p{N}_])(?:не\s+реализовывать|не\s+внедрять|не\s+добавлять|запрещено\s+реализовывать)(?=$|[^\p{L}\p{N}_])/iu.test(line)
  );
}

function isSkippedChecklistH2(headingLine: string): boolean {
  return /^##\s+(?:\d+\.\s*)?(?:Spec Context|Research Context|Requirements Reconciliation|Out of Scope|Deferred|Excluded|Definition of Done|Phase Risks|Risks|Вне\s+области|Исключено|Отложено|Определение\s+готовности|Риски)\b/i.test(
    headingLine.trim(),
  );
}

function isNegativeSpecSubheading(line: string): boolean {
  return /^#{3,6}\s+(?:Out of Scope|Deferred|Excluded|Вне\s+области|Исключено|Отложено)\b/i.test(line.trim());
}

function addPositiveSpecTokensFromLines(
  lines: string[],
  target: Set<string>,
  options: { checklistOnly?: boolean; doneTarget?: Set<string>; pendingTarget?: Set<string> } = {},
): void {
  const checklistOnly = Boolean(options.checklistOnly);
  const doneTarget = options.doneTarget;
  const pendingTarget = options.pendingTarget;
  let inSkippedH2 = false;
  let inNegativeSubheading = false;
  let negativeBulletIndent: number | null = null;
  let currentTaskState: 'done' | 'pending' | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+/.test(trimmed)) {
      negativeBulletIndent = null;
      inNegativeSubheading = false;
      currentTaskState = null;
      inSkippedH2 = checklistOnly && isSkippedChecklistH2(trimmed);
      if (checklistOnly || isSkippedChecklistH2(trimmed)) {
        continue;
      }
      logDebug('Scanning task H2 heading for positive spec tokens', { heading: trimmed });
      if (!isNegativeSpecMention(line)) {
        for (const tok of extractSpecTokens(line)) {
          target.add(tok);
        }
      }
      continue;
    }
    if (/^#{3,6}\s+/.test(trimmed)) {
      negativeBulletIndent = null;
      currentTaskState = null;
      inNegativeSubheading = isNegativeSpecSubheading(trimmed);
      if (!inSkippedH2 && !checklistOnly && !inNegativeSubheading && !isNegativeSpecMention(line)) {
        for (const tok of extractSpecTokens(line)) {
          target.add(tok);
        }
      }
      continue;
    }

    if (inSkippedH2 || inNegativeSubheading) {
      continue;
    }

    if (trimmed === '') {
      continue;
    }

    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (negativeBulletIndent !== null) {
      if (indent > negativeBulletIndent) {
        continue;
      }
      negativeBulletIndent = null;
    }

    if (isNegativeSpecMention(line)) {
      if (/^\s*(?:[-*]|\d+[.)])\s+/.test(line)) {
        negativeBulletIndent = indent;
      }
      continue;
    }

    const checkboxMatch = line.match(/^\s*-\s+\[([ xX])\]/);
    if (checklistOnly && !checkboxMatch) {
      continue;
    }
    if (checkboxMatch) {
      currentTaskState = checkboxMatch[1].toLowerCase() === 'x' ? 'done' : 'pending';
    } else if (indent === 0) {
      // [FIX] Reset task checkbox state on any unindented non-checkbox line (including plain prose).
      if (currentTaskState !== null) {
        logDebug('[FIX] Resetting checkbox task state on indent-0 non-checkbox line', { line: trimmed });
      }
      currentTaskState = null;
    }

    for (const tok of extractSpecTokens(line)) {
      target.add(tok);
      if (currentTaskState === 'done') {
        doneTarget?.add(tok);
      } else if (currentTaskState === 'pending') {
        pendingTarget?.add(tok);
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
): Promise<{
  planRel: string;
  inScopeTokens: Set<string>;
  reservedExtTokens: Set<string>;
  taskAndPhaseTokens: Set<string>;
  doneTokens: Set<string>;
  pendingTokens: Set<string>;
}> {
  const content = (await readTextFile(planFileAbs)) ?? '';
  const stripped = stripFencedCodeBlocks(content);
  const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
  const inScopeTokens = new Set<string>();
  const reservedExtTokens = new Set<string>();
  const taskAndPhaseTokens = new Set<string>();
  const doneTokens = new Set<string>();
  const pendingTokens = new Set<string>();

  const specCtxMatch = stripped.match(/^##\s+Spec Context[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (specCtxMatch) {
    for (const line of specCtxMatch[1].split(/\r?\n/)) {
      if (/^In-Scope Requirements:/i.test(line.trim())) {
        for (const tok of extractSpecTokens(line)) inScopeTokens.add(tok);
      } else if (/^Extension Points Reserved:/i.test(line.trim())) {
        for (const tok of extractSpecTokens(line)) reservedExtTokens.add(tok);
      }
    }
  }

  const planSections = extractSectionsOutsideFences(content);
  const planTaskSections = planSections.filter(sec =>
    /^##\s+(?:\d+\.\s*)?(?:Tasks?|Задач[аи]?|Fix Checklist)(?=\s|$|:)/i.test(sec.heading),
  );
  logDebug('Scanned plan task sections with full heading context', {
    planRel,
    sectionCount: planTaskSections.length,
  });
  addPositiveSpecTokensFromLines(stripped.split(/\r?\n/), taskAndPhaseTokens, {
    checklistOnly: true,
    doneTarget: doneTokens,
    pendingTarget: pendingTokens,
  });
  for (const sec of planTaskSections) {
    addPositiveSpecTokensFromLines([sec.heading, ...sec.bodyLines], taskAndPhaseTokens, {
      doneTarget: doneTokens,
      pendingTarget: pendingTokens,
    });
  }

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
      const phaseText = await readTextFile(canonicalTarget);
      if (!phaseText) continue;
      const phaseStripped = stripFencedCodeBlocks(phaseText);
      const phaseSections = extractSectionsOutsideFences(phaseText);
      const taskSections = phaseSections.filter(sec => /^##\s+(?:\d+\.\s*)?(?:Tasks?|Задач[аи]?)(?=\s|$|:)/i.test(sec.heading));
      for (const sec of taskSections) {
        addPositiveSpecTokensFromLines([sec.heading, ...sec.bodyLines], taskAndPhaseTokens, {
          doneTarget: doneTokens,
          pendingTarget: pendingTokens,
        });
      }
      addPositiveSpecTokensFromLines(phaseStripped.split('\n'), taskAndPhaseTokens, {
        checklistOnly: true,
        doneTarget: doneTokens,
        pendingTarget: pendingTokens,
      });
    }
  }

  return { planRel, inScopeTokens, reservedExtTokens, taskAndPhaseTokens, doneTokens, pendingTokens };
}
