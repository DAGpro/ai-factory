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
import { computeSpecHash, extractFrontmatterSplit, isContextsMapHeading, toScalarString, toStringArray } from './hashing.js';

export {
  stripYamlInlineComment,
} from './hashing.js';
export {
  computeSpecHash,
  extractNormativeSpecBody,
  isChangelogHeading,
  isContextsMapHeading,
  normalizeSpecForHash,
} from './hashing.js';
export { collectActivePlanFiles, evaluatePlanSpecPinRef, readTextFilesMap } from './plan-scan.js';
export { findMalformedAcceptanceCriteriaRows, parseAcceptanceCriteriaRows } from './scope.js';
export type { EvaluatedPlanSpecPin } from './plan-scan.js';
export type { MalformedAcceptanceCriteriaRow } from './scope.js';
import { resolveColumnIndex } from './scope.js';

export {
  collectScopeTokenBuckets,
  countScopeTagsFromRows,
  findPlanGuardrailMismatches,
  findPlanScopeLeaks,
  parseScopeTableRows,
  resolveColumnIndex,
  resolveScopeRowLinks,
} from './scope.js';
export type { PlanGuardrailMismatch, ResolvedScopeRowLinks, ScopeTokenBuckets } from './scope.js';
import {
  CAP_ID_RE,
  SPEC_ID_BODY_PATTERN,
  TRACE_REQ_LIKE_SPEC_ID_RE,
  extractSpecTokens,
} from './ids.js';
import { assertBoundedPath, isInsideProject, normalizeRelPath, resolveNearestCanonicalPath } from './paths.js';
import type { PlanScopeLeak } from './plan-scan.js';

export {
  CAP_ID_RE,
  NFR_SPEC_ID_RE,
  REQ_LIKE_SPEC_ID_RE,
  SHA256_HEX_RE,
  SPEC_ID_EXACT_RE,
  TRACE_REQ_LIKE_SPEC_ID_RE,
  extractSpecTokens,
} from './ids.js';
export { assertBoundedPath, isInsideProject, normalizeRelPath } from './paths.js';
export {
  TASK_HEADING_RE,
  findPlanLeakLineInContent,
  findPlanLeakLocation,
  findSpecContextSectionLines,
  formatScopeLeakMessage,
  parsePlanSpecContext,
  readPlanAndPhaseTokens,
} from './plan-scan.js';
export type { PlanScopeLeak } from './plan-scan.js';
import { logDebug } from './log.js';
import {
  compareCodePoints,
  countMarkerOccurrences,
  extractInlineHeadingSectionTags,
  findSection,
  isMarkdownSeparatorRow,
  parseMarkdownTables,
  SECTION_MARKER_RE,
  splitFencedSegments,
  splitMarkdownTableRow,
  stripBomAndNormalizeLf,
  stripFencedCodeBlocks,
  stripHtmlCommentsFromLine,
  stripHtmlCommentsOutsideInlineCode,
} from './markdown.js';

export { logDebug } from './log.js';
export {
  compareCodePoints,
  countMarkerOccurrences,
  extractSectionsOutsideFences,
  findLineNumber,
  findSection,
  parseMarkdownTables,
  splitFencedSegments,
  stripBomAndNormalizeLf,
  stripFencedCodeBlocks,
} from './markdown.js';

export const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';
export const VALID_SPEC_STATUSES = new Set(['draft', 'accepted', 'superseded']);
// Section anchors are the language-independent contract; these heading aliases are a best-effort
// fallback for specs whose human-readable headings were translated and whose anchor was lost.
// Mirrored byte-for-byte in skills/aif-roadmap/references/spec-hash.mjs (see hash parity tests).
const DECLARED_SPEC_ID_RE = new RegExp(`^(?:\\s*(?:[-*]|\\d+[.)])|\\|)\\s*\`(${SPEC_ID_BODY_PATTERN})\``, 'gm');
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

