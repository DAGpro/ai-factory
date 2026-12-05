import path from 'path';
import { createHash } from 'crypto';
import fs from 'fs-extra';
import { parse as parseYaml } from 'yaml';
import { readTextFile } from '../utils/fs.js';

export interface SpecPaths {
  specsDir: string;
  roadmapPath: string;
  planPath: string;
  plansDir: string;
}

export interface SpecFrontmatter {
  id?: string;
  type?: string;
  status?: string;
  version?: string;
  updated?: string;
  owners: string[];
  depends_on: string[];
  affects: string[];
  supersedes: string[];
}

export interface SpecHashEntry {
  file: string;
  id?: string;
  version?: string;
  status?: string;
  sha256: string;
  active: boolean;
}

export interface SpecFinding {
  level: 'fail' | 'warn';
  file?: string;
  id?: string;
  code: string;
  message: string;
}

export interface SpecContextSummary {
  file: string;
  slug: string;
  id?: string;
  status: string;
  version?: string;
  mvpCount: number;
  extensionPointCount: number;
  backlogCount: number;
  outOfScopeCount: number;
  openQuestionsCount: number;
}

export interface SpecPlanDriftEntry {
  planFile: string;
  specFile: string;
  pinnedVersion?: string;
  pinnedStatus?: string;
  currentStatus?: string;
  pinnedSha256?: string;
  currentSha256?: string;
  state: 'ok' | 'drift' | 'missing' | 'draft' | 'superseded' | 'unpinned' | 'invalid';
}

export interface ParsedPlanSpecRef {
  specFile: string;
  pinnedVersion?: string;
  pinnedStatus?: string;
  pinnedSha256?: string;
  rawSha256?: string;
  hasMetadataBlock: boolean;
}

export interface SpecCheckReport {
  status: 'pass' | 'warn' | 'fail';
  specsDir: string;
  overviewStatus?: string;
  overviewVersion?: string;
  contexts: SpecContextSummary[];
  findings: SpecFinding[];
  plans: SpecPlanDriftEntry[];
}

export interface SpecStatusReport {
  specsDir: string;
  active: boolean;
  overviewId?: string;
  overviewVersion?: string;
  overviewStatus?: string;
  overviewUpdated?: string;
  contexts: SpecContextSummary[];
  plans: SpecPlanDriftEntry[];
}

interface FencedSegment {
  inFence: boolean;
  lines: string[];
}

interface MarkdownSection {
  heading: string;
  tag?: string;
  bodyLines: string[];
}

interface MarkdownTable {
  headers: string[];
  rows: string[][];
}

const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';
const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);
const VALID_SPEC_STATUSES = new Set(['draft', 'accepted', 'superseded']);
const SECTION_MARKER_RE = /<!--\s*aif:section:([a-z0-9-]+)\s*-->/i;
const SPEC_ID_TOKEN_RE = /SPEC-(?:[A-Z0-9-]+-)?(?:CAP|REQ|INV|NFR|EXT|AC)-\d+|SPEC-NFR-(?:[A-Z0-9]+-)?\d+/g;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isDebugEnabled(): boolean {
  const level = process.env.LOG_LEVEL?.toLowerCase();
  return level === 'debug' || Boolean(process.env.DEBUG);
}

function logDebug(message: string, data?: Record<string, unknown>): void {
  if (!isDebugEnabled()) return;
  if (data) {
    console.error(`[aif:spec] DEBUG ${message} ${JSON.stringify(data)}`);
  } else {
    console.error(`[aif:spec] DEBUG ${message}`);
  }
}

function normalizeRelPath(projectDir: string, absPath: string): string {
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

async function assertBoundedPath(canonicalRoot: string, rawPath: string, label: string): Promise<string> {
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

function splitFencedSegments(text: string): FencedSegment[] {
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

function stripFencedCodeBlocks(text: string): string {
  return splitFencedSegments(text.replace(/\r\n/g, '\n'))
    .filter(seg => !seg.inFence)
    .flatMap(seg => seg.lines)
    .join('\n');
}

function countMarkerOccurrences(content: string, marker: string): number {
  const outsideFences = stripFencedCodeBlocks(content);
  let count = 0;
  let index = 0;
  while (true) {
    const found = outsideFences.indexOf(marker, index);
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
  const normalized = content.replace(/\r\n/g, '\n');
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

    const inlineTrimmed = entry.inlineRest.trim();
    const nonEmptyCont = entry.continuationLines.filter(l => l.trim() !== '' && !l.trimStart().startsWith('#'));

    let formatted: string;
    if (inlineTrimmed === '' && nonEmptyCont.length > 0 && nonEmptyCont.every(l => /^\s*-\s+/.test(l))) {
      const items = nonEmptyCont.map(l => l.replace(/^\s*-\s+/, '').trim()).filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (inlineTrimmed.startsWith('[') && inlineTrimmed.endsWith(']')) {
      const items = inlineTrimmed
        .slice(1, -1)
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (nonEmptyCont.length > 0) {
      formatted = `${entry.key}:${entry.inlineRest}\n${nonEmptyCont.join('\n')}`;
    } else {
      formatted = inlineTrimmed ? `${entry.key}: ${inlineTrimmed}` : `${entry.key}:`;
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
    inFence: boolean;
    lines: string[];
    preHeadingLines: string[];
  }> = [];

  let currentBlock: {
    headingLine?: string;
    inFence: boolean;
    lines: string[];
    preHeadingLines: string[];
  } = { inFence: false, lines: [], preHeadingLines: [] };

  for (const seg of segments) {
    if (seg.inFence) {
      currentBlock.lines.push(...seg.lines);
      continue;
    }
    for (const line of seg.lines) {
      if (/^##\s+/.test(line)) {
        blocks.push(currentBlock);
        currentBlock = {
          headingLine: line,
          inFence: false,
          lines: [line],
          preHeadingLines: [],
        };
      } else {
        currentBlock.lines.push(line);
      }
    }
  }
  blocks.push(currentBlock);

  // If a section marker sits on the line immediately before a `## ` heading,
  // carry it into that heading's block so the section tag stays attached.
  for (let i = 0; i < blocks.length - 1; i += 1) {
    const block = blocks[i];
    if (block.lines.length === 0) continue;
    const tail = block.lines[block.lines.length - 1];
    const match = tail.match(SECTION_MARKER_RE);
    if (match && (match[1].toLowerCase() === 'changelog' || match[1].toLowerCase() === 'contexts-map')) {
      block.lines.pop();
      blocks[i + 1].preHeadingLines.push(tail);
    }
  }

  const keptSegments: string[] = [];
  for (const block of blocks) {
    const isChangelogHeading = Boolean(
      block.headingLine && /^##\s+(?:\d+\.\s*)?Spec Changelog\b/i.test(block.headingLine),
    );
    const hasSectionTag = (tag: string): boolean =>
      [...block.preHeadingLines, ...block.lines].some(line => {
        const m = line.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      });

    if (isChangelogHeading || hasSectionTag('changelog')) {
      continue;
    }

    const isContextsMap =
      Boolean(block.headingLine && /^##\s+(?:\d+\.\s*)?Bounded Contexts Map\b/i.test(block.headingLine)) ||
      hasSectionTag('contexts-map');
    const normalizedLines = isContextsMap ? normalizeContextsMapSectionLines(block.lines) : block.lines;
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
 * Strip volatile metadata (`version`, `updated`, `affects`, `owners`), `Spec Changelog` sections
 * (identified via `<!-- aif:section:changelog -->` or heading), and non-fenced HTML comments,
 * and normalize to LF with trimmed line endings and a single trailing newline.
 */
export function normalizeSpecForHash(content: string): string {
  const normalizedLf = content.replace(/\r\n/g, '\n');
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
  let plansRel = '.ai-factory/plans';

  const configRaw = await readTextFile(configPath);
  if (configRaw) {
    try {
      const parsed = parseYaml(configRaw) as { paths?: Record<string, unknown> } | null;
      const pathsCfg = parsed?.paths;
      if (pathsCfg && typeof pathsCfg === 'object') {
        if (typeof pathsCfg.specs === 'string' && pathsCfg.specs.trim()) specsRel = pathsCfg.specs.trim();
        if (typeof pathsCfg.roadmap === 'string' && pathsCfg.roadmap.trim()) roadmapRel = pathsCfg.roadmap.trim();
        if (typeof pathsCfg.plan === 'string' && pathsCfg.plan.trim()) planRel = pathsCfg.plan.trim();
        if (typeof pathsCfg.plans === 'string' && pathsCfg.plans.trim()) plansRel = pathsCfg.plans.trim();
      }
    } catch (err) {
      logDebug('Failed to parse .ai-factory/config.yaml; using default paths', {
        error: (err as Error).message,
      });
    }
  }

  const chosenSpecs = specsDirOverride ?? specsRel;
  return {
    specsDir: await assertBoundedPath(canonicalRoot, chosenSpecs, 'paths.specs'),
    roadmapPath: await assertBoundedPath(canonicalRoot, roadmapRel, 'paths.roadmap'),
    planPath: await assertBoundedPath(canonicalRoot, planRel, 'paths.plan'),
    plansDir: await assertBoundedPath(canonicalRoot, plansRel, 'paths.plans'),
  };
}

async function discoverSpecFiles(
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

function extractSectionsOutsideFences(content: string): MarkdownSection[] {
  const stripped = stripFencedCodeBlocks(content);
  const lines = stripped.split('\n');
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection | null = null;
  let pendingTag: string | undefined;

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (current) {
        sections.push(current);
      }
      current = { heading: line, tag: pendingTag, bodyLines: [] };
      pendingTag = undefined;
      continue;
    }

    const markerMatch = line.match(SECTION_MARKER_RE);
    if (!current) {
      if (markerMatch) {
        pendingTag = markerMatch[1].toLowerCase();
      }
      continue;
    }

    if (markerMatch && !current.tag) {
      current.tag = markerMatch[1].toLowerCase();
    }
    // Reset pending pre-heading tag once inside a section; a tag at the very end
    // of a section before the next `## ` applies only if it's the last non-empty line.
    if (line.trim() !== '') {
      pendingTag = markerMatch ? markerMatch[1].toLowerCase() : undefined;
    }
    current.bodyLines.push(line);
  }

  if (current) {
    sections.push(current);
  }
  return sections;
}

function findSection(sections: MarkdownSection[], tag: string, headingFallback: RegExp): MarkdownSection | undefined {
  return sections.find(sec => sec.tag === tag) ?? sections.find(sec => headingFallback.test(sec.heading));
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map(cell => cell.trim());
}

function isMarkdownSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function parseMarkdownTables(lines: string[]): MarkdownTable[] {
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

interface ScopeRow {
  capId?: string;
  statusTag: 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null;
  linkedReqs: string;
  extensionContract: string;
  targetMilestone: string;
  malformed: boolean;
}

function resolveColumnIndex(headers: string[], namePattern: RegExp, fallbackIdx: number, expectedMinCols: number): number {
  const matched = headers.findIndex(h => namePattern.test(h));
  if (matched >= 0) return matched;
  return headers.length >= expectedMinCols ? fallbackIdx : -1;
}

function parseScopeTableRows(section: MarkdownSection | undefined, isOverview: boolean): {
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
    rows.push({
      capId: capCell || undefined,
      statusTag,
      linkedReqs: cells[linkedCol] ?? '',
      extensionContract: extCol >= 0 ? (cells[extCol] ?? '') : '',
      targetMilestone: milestoneCol >= 0 ? (cells[milestoneCol] ?? '') : '',
      malformed: statusTag === null,
    });
  }

  return { rows, hasTable: true, malformedHeader: false };
}

function countScopeTagsFromRows(rows: ScopeRow[]): { mvp: number; ext: number; backlog: number; outOfScope: number } {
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

function countOpenQuestions(sections: MarkdownSection[]): number {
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

function extractDeclaredSpecIds(content: string, isOverview: boolean): string[] {
  const stripped = stripFencedCodeBlocks(content);
  const ids: string[] = [];
  const regex = /^(?:[-*]|\|)\s*`(SPEC-[A-Z0-9-]+-(?:CAP|REQ|INV|NFR|EXT|AC)-\d+|SPEC-NFR-(?:[A-Z0-9]+-)?\d+)`/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(stripped)) !== null) {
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

function extractSpecTokens(text: string): string[] {
  return [...text.matchAll(SPEC_ID_TOKEN_RE)].map(m => m[0]);
}

function parseAcceptanceCriteriaRows(sections: MarkdownSection[]): Array<{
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

async function collectActivePlanFiles(paths: SpecPaths): Promise<string[]> {
  const planFiles: string[] = [];
  if (await fs.pathExists(paths.planPath)) {
    planFiles.push(paths.planPath);
  }
  if (await fs.pathExists(paths.plansDir)) {
    const entries = await fs.readdir(paths.plansDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.md')) {
        planFiles.push(path.join(paths.plansDir, entry.name));
      } else if (entry.isDirectory()) {
        const indexPath = path.join(paths.plansDir, entry.name, 'index.md');
        if (await fs.pathExists(indexPath)) {
          planFiles.push(indexPath);
        }
      }
    }
  }
  return planFiles.sort(compareCodePoints);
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

/**
 * Run deterministic read-only specification consistency, coverage, and plan-drift checks.
 */
export async function checkSpecs(projectDir: string, specsDirOverride?: string): Promise<SpecCheckReport> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const specsDirRel = normalizeRelPath(canonicalRoot, paths.specsDir);
  const findings: SpecFinding[] = [];
  const contexts: SpecContextSummary[] = [];

  if (!await fs.pathExists(paths.specsDir)) {
    findings.push({
      level: 'warn',
      code: 'spec-missing',
      message: `Specification directory "${specsDirRel}" does not exist.`,
    });
    return {
      status: 'warn',
      specsDir: specsDirRel,
      contexts,
      findings,
      plans: [],
    };
  }

  const discovered = await discoverSpecFiles(canonicalRoot, paths.specsDir);
  for (const escaped of discovered.escapedFiles) {
    findings.push({
      level: 'fail',
      file: normalizeRelPath(canonicalRoot, escaped),
      code: 'spec-path-escape',
      message: 'Specification file resolves via symlink outside the project boundary.',
    });
  }

  for (const unmarked of discovered.unmarkedFiles) {
    const rel = normalizeRelPath(canonicalRoot, unmarked);
    if (path.basename(unmarked) === '00-overview.md') {
      findings.push({
        level: 'fail',
        file: rel,
        code: 'spec-invalid-overview',
        message: '00-overview.md is missing canonical <!-- aif:spec-mode:modular --> marker or type: spec frontmatter.',
      });
    } else {
      findings.push({
        level: 'warn',
        file: rel,
        code: 'spec-unmarked-file',
        message: 'Unmarked markdown file inside paths.specs (legacy plan or incomplete spec header).',
      });
    }
  }

  const hasMalformedOverview = discovered.unmarkedFiles.some(f => path.basename(f) === '00-overview.md');
  if (!discovered.overviewPath) {
    if (discovered.contextPaths.length === 0 && !hasMalformedOverview && discovered.escapedFiles.length === 0) {
      findings.push({
        level: 'warn',
        code: 'spec-inactive-dir',
        message: `No active modular specifications found in "${specsDirRel}" (${discovered.unmarkedFiles.length} unmarked markdown file(s) ignored).`,
      });
      return {
        status: 'warn',
        specsDir: specsDirRel,
        contexts,
        findings,
        plans: [],
      };
    }
    if (!hasMalformedOverview) {
      findings.push({
        level: 'fail',
        code: 'spec-overview-missing',
        message: `Active 00-overview.md not found in "${specsDirRel}".`,
      });
    }
  }

  const allSpecPaths = [...(discovered.overviewPath ? [discovered.overviewPath] : []), ...discovered.contextPaths];
  const fileHashes = new Map<string, { sha256: string; status?: string; id?: string; version?: string; content: string }>();
  const idOwners = new Map<string, string[]>();
  const specIdOwners = new Map<string, string[]>();
  const frontmatterGraph = new Map<string, SpecFrontmatter>();
  const overviewCaps = new Map<string, { statusTag: ScopeRow['statusTag']; file: string }>();
  const allAcRows: Array<{ file: string; acId: string; linkedReqIds: string[]; category: string }> = [];

  let overviewStatus: string | undefined;
  let overviewVersion: string | undefined;
  let overviewContent = '';

  for (const absPath of allSpecPaths) {
    const rel = normalizeRelPath(canonicalRoot, absPath);
    const content = await readTextFile(absPath);
    if (content === null) continue;

    const isOverview = absPath === discovered.overviewPath;
    const fm = parseSpecFrontmatter(content);
    const sha256 = computeSpecHash(content);
    fileHashes.set(rel, { sha256, status: fm?.status, id: fm?.id, version: fm?.version, content });

    if (fm?.id) {
      idOwners.set(fm.id, [...(idOwners.get(fm.id) ?? []), rel]);
      frontmatterGraph.set(fm.id, fm);
    } else {
      findings.push({ level: 'fail', file: rel, code: 'spec-missing-id', message: 'Missing frontmatter id.' });
    }

    const normalizedStatus = fm?.status?.toLowerCase();
    if (!normalizedStatus || !VALID_SPEC_STATUSES.has(normalizedStatus)) {
      findings.push({
        level: 'fail',
        file: rel,
        id: fm?.id,
        code: 'spec-invalid-status',
        message: fm?.status
          ? `Invalid frontmatter status "${fm.status}" (expected one of: draft, accepted, superseded).`
          : 'Missing frontmatter status (expected one of: draft, accepted, superseded).',
      });
    }

    for (const specId of extractDeclaredSpecIds(content, isOverview)) {
      specIdOwners.set(specId, [...(specIdOwners.get(specId) ?? []), rel]);
    }

    const sections = extractSectionsOutsideFences(content);

    if (isOverview) {
      overviewStatus = fm?.status;
      overviewVersion = fm?.version;
      overviewContent = content;
    } else {
      const slug = path.basename(absPath, '.md').replace(/^\d{2}-/, '');
      const extSection = findSection(sections, 'extensions', /Layer 3\s*[—-]\s*Extensions/i);
      const parsedScope = parseScopeTableRows(extSection, false);
      if (parsedScope.malformedHeader) {
        findings.push({
          level: 'fail',
          file: rel,
          id: fm?.id,
          code: 'spec-malformed-table',
          message: 'Layer 3 scope table is missing expected Cap ID / Status / Linked Reqs columns.',
        });
      }
      for (const row of parsedScope.rows) {
        if (row.malformed) {
          findings.push({
            level: 'fail',
            file: rel,
            id: row.capId ?? fm?.id,
            code: 'spec-malformed-table',
            message: `Layer 3 row ${row.capId ?? '(unknown)'} has invalid or missing scope Status tag.`,
          });
        }
      }
      const counts = countScopeTagsFromRows(parsedScope.rows);
      const openQuestionsCount = countOpenQuestions(sections);
      const status = fm?.status ?? 'invalid';

      for (const ac of parseAcceptanceCriteriaRows(sections)) {
        allAcRows.push({ file: rel, ...ac });
      }

      contexts.push({
        file: rel,
        slug,
        id: fm?.id,
        status,
        version: fm?.version,
        mvpCount: counts.mvp,
        extensionPointCount: counts.ext,
        backlogCount: counts.backlog,
        outOfScopeCount: counts.outOfScope,
        openQuestionsCount,
      });

      if (normalizedStatus === 'accepted' && openQuestionsCount > 0) {
        findings.push({
          level: 'fail',
          file: rel,
          id: fm?.id,
          code: 'spec-accepted-open-questions',
          message: `Context is status: accepted but still has ${openQuestionsCount} unresolved open question(s).`,
        });
      }

      if (overviewContent && !overviewContent.includes(path.basename(absPath))) {
        findings.push({
          level: 'warn',
          file: rel,
          id: fm?.id,
          code: 'spec-unindexed-context',
          message: `Context file "${path.basename(absPath)}" is not linked from 00-overview.md.`,
        });
      }
    }
  }

  for (const [id, owners] of idOwners) {
    if (owners.length > 1) {
      findings.push({
        level: 'fail',
        id,
        code: 'spec-duplicate-artifact-id',
        message: `Duplicate frontmatter id "${id}" in ${owners.join(', ')}.`,
      });
    }
  }

  for (const [specId, owners] of specIdOwners) {
    if (owners.length > 1) {
      findings.push({
        level: 'fail',
        id: specId,
        code: 'spec-duplicate-id',
        message: `Duplicate SPEC ID "${specId}" declared in ${owners.join(', ')}.`,
      });
    }
  }

  const dependencyAdjacency = new Map<string, string[]>();
  for (const [id, fm] of frontmatterGraph) {
    dependencyAdjacency.set(id, fm.depends_on);

    for (const dep of fm.depends_on) {
      const target = frontmatterGraph.get(dep);
      if (!target) {
        findings.push({
          level: 'fail',
          id,
          code: 'spec-unknown-dependency',
          message: `depends_on references unknown spec artifact "${dep}".`,
        });
      } else if (fm.status?.toLowerCase() !== 'superseded' && target.status?.toLowerCase() === 'superseded') {
        findings.push({
          level: 'fail',
          id,
          code: 'spec-depends-on-superseded',
          message: `Active spec "${id}" depends_on superseded spec "${dep}".`,
        });
      }
    }

    for (const ref of fm.affects) {
      if (!frontmatterGraph.has(ref)) {
        findings.push({
          level: 'warn',
          id,
          code: 'spec-unknown-link',
          message: `Frontmatter link "${ref}" on "${id}" does not match any spec artifact in ${specsDirRel}.`,
        });
      }
    }

    if (fm.status?.toLowerCase() === 'superseded') {
      if (fm.supersedes.length === 0) {
        findings.push({
          level: 'fail',
          id,
          code: 'spec-invalid-supersedes',
          message: `Spec "${id}" has status: superseded but does not declare supersedes target(s).`,
        });
      } else {
        for (const targetId of fm.supersedes) {
          if (targetId === id || !frontmatterGraph.has(targetId)) {
            findings.push({
              level: 'fail',
              id,
              code: 'spec-invalid-supersedes',
              message: `Spec "${id}" supersedes invalid/unknown target "${targetId}".`,
            });
          }
        }
      }
    }
  }

  for (const cycle of detectDependencyCycles(dependencyAdjacency)) {
    findings.push({
      level: 'fail',
      code: 'spec-dependency-cycle',
      message: `Specification dependency cycle detected: ${cycle.join(' -> ')}.`,
    });
  }

  const declaredIds = new Set(specIdOwners.keys());

  // Validate Master Scope Register links and Target Milestones against ROADMAP.md.
  if (overviewContent && discovered.overviewPath) {
    const overviewRel = normalizeRelPath(canonicalRoot, discovered.overviewPath);
    const roadmapText = await readTextFile(paths.roadmapPath);
    const overviewSections = extractSectionsOutsideFences(overviewContent);
    const scopeSection = findSection(overviewSections, 'scope-register', /Master Scope Register/i);

    if (!scopeSection) {
      findings.push({
        level: 'fail',
        file: overviewRel,
        code: 'spec-section-missing',
        message: '00-overview.md is missing Master Scope Register section (or <!-- aif:section:scope-register --> anchor).',
      });
    } else {
      const parsedOverviewScope = parseScopeTableRows(scopeSection, true);
      if (parsedOverviewScope.malformedHeader) {
        findings.push({
          level: 'fail',
          file: overviewRel,
          code: 'spec-malformed-table',
          message: 'Master Scope Register table is missing expected Cap ID / Status / Linked Reqs / Target Milestone columns.',
        });
      }

      for (const row of parsedOverviewScope.rows) {
        if (row.capId) {
          overviewCaps.set(row.capId, { statusTag: row.statusTag, file: overviewRel });
        }
        if (row.malformed) {
          findings.push({
            level: 'fail',
            file: overviewRel,
            id: row.capId,
            code: 'spec-malformed-table',
            message: `Master Scope Register row ${row.capId ?? '(unknown)'} has invalid or missing Status tag.`,
          });
          continue;
        }

        const linkedTokens = extractSpecTokens(row.linkedReqs);
        const missingLinks = linkedTokens.filter(token => !declaredIds.has(token));
        if (missingLinks.length > 0) {
          findings.push({
            level: 'fail',
            file: overviewRel,
            id: row.capId,
            code: 'spec-broken-link',
            message: `Capability ${row.capId ?? '(unknown)'} references undeclared SPEC ID(s): ${missingLinks.join(', ')}.`,
          });
        }

        if (row.statusTag === 'mvp') {
          const hasDeclaredReq = linkedTokens.some(
            token => declaredIds.has(token) && /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR)-\d+$|^SPEC-NFR-(?:[A-Z0-9]+-)?\d+$/.test(token),
          );
          const hasDeclaredAc = linkedTokens.some(
            token => declaredIds.has(token) && /^SPEC-[A-Z0-9-]+-AC-\d+$/.test(token),
          );
          if (!hasDeclaredReq || !hasDeclaredAc) {
            findings.push({
              level: 'fail',
              file: overviewRel,
              id: row.capId,
              code: 'spec-mvp-missing-links',
              message: `[MVP] capability ${row.capId ?? '(unknown)'} must link both an existing REQ/INV/NFR and an existing AC in Linked Reqs.`,
            });
          }

          const cleanMilestone = row.targetMilestone.replace(/`/g, '').trim();
          if (roadmapText && cleanMilestone && !/^(TBD|Backlog|Excluded|\[.*\])$/i.test(cleanMilestone)) {
            if (!roadmapText.includes(cleanMilestone)) {
              findings.push({
                level: 'warn',
                file: overviewRel,
                id: row.capId,
                code: 'spec-roadmap-mismatch',
                message: `Target Milestone "${cleanMilestone}" for ${row.capId ?? '(unknown)'} was not found in ROADMAP.md.`,
              });
            }
          }
        } else if (row.statusTag === 'ext') {
          const extTokens = linkedTokens.filter(
            token => declaredIds.has(token) && /^SPEC-[A-Z0-9-]+-EXT-\d+$/.test(token),
          );
          if (extTokens.length === 0) {
            findings.push({
              level: 'fail',
              file: overviewRel,
              id: row.capId,
              code: 'spec-ext-missing-links',
              message: `[Backlog + extension point] capability ${row.capId ?? '(unknown)'} must reference an existing SPEC-*-EXT-* contract in Linked Reqs.`,
            });
          } else {
            const hasExtAc = extTokens.some(extId =>
              allAcRows.some(
                ac => ac.linkedReqIds.includes(extId) && ac.category.toLowerCase() === 'extension-contract',
              ),
            );
            if (!hasExtAc) {
              findings.push({
                level: 'fail',
                file: overviewRel,
                id: row.capId,
                code: 'spec-ext-missing-ac',
                message: `[Backlog + extension point] ${row.capId ?? '(unknown)'} lacks an Extension-Contract AC referencing ${extTokens.join(', ')}.`,
              });
            }
          }
        }
      }
    }
  }

  // Validate context Layer 3 CAP references against 00-overview.md Master Scope Register.
  for (const absPath of discovered.contextPaths) {
    const rel = normalizeRelPath(canonicalRoot, absPath);
    const content = fileHashes.get(rel)?.content;
    if (!content) continue;
    const sections = extractSectionsOutsideFences(content);
    const extSection = findSection(sections, 'extensions', /Layer 3\s*[—-]\s*Extensions/i);
    const parsedCtxScope = parseScopeTableRows(extSection, false);
    for (const row of parsedCtxScope.rows) {
      if (!row.capId || !/^SPEC-[A-Z0-9-]+-CAP-\d+$/.test(row.capId)) continue;
      const overviewCap = overviewCaps.get(row.capId);
      if (overviewCaps.size > 0 && !overviewCap) {
        findings.push({
          level: 'fail',
          file: rel,
          id: row.capId,
          code: 'spec-unknown-cap',
          message: `Context references capability "${row.capId}" not listed in 00-overview.md Master Scope Register.`,
        });
      } else if (overviewCap && row.statusTag && overviewCap.statusTag && overviewCap.statusTag !== row.statusTag) {
        findings.push({
          level: 'fail',
          file: rel,
          id: row.capId,
          code: 'spec-cap-status-mismatch',
          message: `Capability "${row.capId}" status disagrees with 00-overview.md Master Scope Register.`,
        });
      }
    }
  }

  // Validate that every AC links existing REQ/INV/NFR/EXT IDs.
  for (const ac of allAcRows) {
    const missingTargets = ac.linkedReqIds.filter(reqId => !declaredIds.has(reqId));
    if (missingTargets.length > 0) {
      findings.push({
        level: 'fail',
        file: ac.file,
        id: ac.acId,
        code: 'spec-broken-link',
        message: `Acceptance criterion ${ac.acId} references undeclared requirement(s): ${missingTargets.join(', ')}.`,
      });
    }
  }

  // Check active plans for missing refs, unpinned/invalid metadata, drift, superseded, and draft status.
  const plans: SpecPlanDriftEntry[] = [];
  const planFiles = await collectActivePlanFiles(paths);
  for (const planFileAbs of planFiles) {
    const planContent = await readTextFile(planFileAbs);
    if (!planContent) continue;
    const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
    const refs = parsePlanSpecContext(planContent);
    for (const ref of refs) {
      const normalizedRef = ref.specFile.replace(/^\.\//, '');
      const current = fileHashes.get(normalizedRef);
      if (!current) {
        plans.push({
          planFile: planRel,
          specFile: normalizedRef,
          pinnedVersion: ref.pinnedVersion,
          pinnedStatus: ref.pinnedStatus,
          pinnedSha256: ref.pinnedSha256,
          state: 'missing',
        });
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-ref-missing',
          message: `Plan references missing or inactive spec "${normalizedRef}".`,
        });
        continue;
      }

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

      if (isSuperseded) {
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-superseded',
          message: `Plan references superseded spec "${normalizedRef}".`,
        });
      }
      if (isUnverifiedOrUnpinned) {
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-unpinned',
          message: `Plan reference to "${normalizedRef}" lacks a verified SHA256 pin.`,
        });
      } else if (isMalformedMetadata) {
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-context-invalid',
          message: `Plan Spec Context entry for "${normalizedRef}" has incomplete or invalid Version/Status/SHA256 metadata.`,
        });
      }
      if (isDrifted) {
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-drift',
          message: `WARN [spec-drift]: "${normalizedRef}" changed since plan pinned SHA256 ${ref.pinnedSha256!.slice(0, 12)}...`,
        });
      }
      if (isDraft) {
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-draft',
          message: `WARN [spec-draft]: Plan references draft spec "${normalizedRef}".`,
        });
      }

      const state: SpecPlanDriftEntry['state'] = isSuperseded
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

      plans.push({
        planFile: planRel,
        specFile: normalizedRef,
        pinnedVersion: ref.pinnedVersion,
        pinnedStatus: ref.pinnedStatus,
        currentStatus,
        pinnedSha256: ref.pinnedSha256,
        currentSha256: current.sha256,
        state,
      });
    }
  }

  const hasFail = findings.some(f => f.level === 'fail');
  const hasWarn = findings.some(f => f.level === 'warn');

  return {
    status: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass',
    specsDir: specsDirRel,
    overviewStatus,
    overviewVersion,
    contexts,
    findings,
    plans,
  };
}

/**
 * Produce a read-only scope & plan-drift summary for `paths.specs`.
 */
export async function getSpecStatus(projectDir: string, specsDirOverride?: string): Promise<SpecStatusReport> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const discovered = await discoverSpecFiles(canonicalRoot, paths.specsDir);
  const check = await checkSpecs(canonicalRoot, specsDirOverride);

  let overviewId: string | undefined;
  let overviewUpdated: string | undefined;
  if (discovered.overviewPath) {
    const content = await readTextFile(discovered.overviewPath);
    const fm = content ? parseSpecFrontmatter(content) : null;
    overviewId = fm?.id;
    overviewUpdated = fm?.updated;
  }

  return {
    specsDir: check.specsDir,
    active: Boolean(discovered.overviewPath),
    overviewId,
    overviewVersion: check.overviewVersion,
    overviewStatus: check.overviewStatus,
    overviewUpdated,
    contexts: check.contexts,
    plans: check.plans,
  };
}
