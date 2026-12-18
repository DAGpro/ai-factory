import path from 'path';
import fs from 'fs-extra';
import { parse as parseYaml } from 'yaml';
import { readTextFile } from '../../utils/fs.js';
import { parseFrontmatterObject } from '../../utils/frontmatter.js';
import type {
  MarkdownSection,
  SpecFrontmatter,
  SpecHashEntry,
  SpecPaths,
  SpecPolicy,
} from './types.js';
import { computeSpecHash, isContextsMapHeading, SPEC_HASH_NORMALIZATION_VERSION, toScalarString, toStringArray } from './hashing.js';
import { isCapId, isValidSpecId } from './ids.js';
import { logDebug } from './log.js';
import {
  compareCodePoints,
  countMarkerOccurrences,
  findSection,
  findUnclosedHtmlCommentOpener,
  isMarkdownSeparatorRow,
  parseMarkdownTables,
  scanMarkdownLines,
  splitMarkdownTableRow,
  stripHtmlCommentsFromLine,
  visibleSectionLines,
} from './markdown.js';
import { assertBoundedPath, isInsideProject, normalizeRelPath, resolveNearestCanonicalPath } from './paths.js';
import { resolveColumnIndex } from './scope.js';

// Public API: these re-exports keep `src/core/spec/shared.ts` source-compatible with the
// pre-split module even though the implementations now live in focused submodules.
export { logDebug } from './log.js';
export {
  compareCodePoints,
  countMarkerOccurrences,
  extractSectionsOutsideFences,
  findLineNumber,
  findSection,
  parseMarkdownTables,
  scanMarkdownLines,
  splitFencedSegments,
  stripBomAndNormalizeLf,
  stripFencedCodeBlocks,
} from './markdown.js';
export {
  NFR_SPEC_ID_RE,
  REQ_LIKE_SPEC_ID_RE,
  SHA256_HEX_RE,
  SPEC_ID_EXACT_RE,
  TRACE_REQ_LIKE_SPEC_ID_RE,
  extractSpecTokens,
  isAcId,
  isCapId,
  isExtId,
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
export { collectActivePlanFiles, evaluatePlanSpecPinRef, readTextFilesMap } from './plan-scan.js';
export type { EvaluatedPlanSpecPin } from './plan-scan.js';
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
export { findMalformedAcceptanceCriteriaRows, parseAcceptanceCriteriaRows } from './scope.js';
export type { MalformedAcceptanceCriteriaRow } from './scope.js';
export {
  computeSpecHash,
  extractNormativeSpecBody,
  isChangelogHeading,
  isContextsMapHeading,
  normalizeSpecForHash,
  stripYamlInlineComment,
} from './hashing.js';

export const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';

/**
 * Case-insensitive on purpose: Windows and macOS filesystems are, and a file named
 * `00-OVERVIEW.MD` is the same artifact there. On case-sensitive filesystems the
 * lexicographically last candidate wins deterministically.
 */
export function isOverviewSpecFile(filePath: string): boolean {
  return path.basename(filePath).toLowerCase() === '00-overview.md';
}
export const VALID_SPEC_STATUSES = new Set(['draft', 'accepted', 'superseded']);
// Section anchors are the language-independent contract; these heading aliases are a best-effort
// fallback for specs whose human-readable headings were translated and whose anchor was lost.
// Mirrored byte-for-byte in skills/aif-roadmap/references/spec-hash.mjs (see hash parity tests).
export function detectDependencyCycles(adjacency: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();

  // Iterative DFS: a deep `depends_on` chain must not overflow the call stack.
  for (const root of [...adjacency.keys()].sort(compareCodePoints)) {
    if (visited.has(root)) continue;
    const stack: string[] = [root];
    const frameIndex: number[] = [0];
    const inStack = new Set<string>([root]);
    while (stack.length > 0) {
      const top = stack.length - 1;
      const id = stack[top];
      const neighbors = adjacency.get(id) ?? [];
      if (frameIndex[top] < neighbors.length) {
        const target = neighbors[frameIndex[top]];
        frameIndex[top] += 1;
        if (inStack.has(target)) {
          const start = stack.indexOf(target);
          if (start >= 0) {
            cycles.push([...stack.slice(start), target]);
          }
        } else if (!visited.has(target) && adjacency.has(target)) {
          stack.push(target);
          frameIndex.push(0);
          inStack.add(target);
        }
        continue;
      }
      stack.pop();
      frameIndex.pop();
      inStack.delete(id);
      visited.add(id);
    }
  }
  return cycles;
}

export function parseSpecFrontmatter(content: string): SpecFrontmatter | null {
  const parsed = parseFrontmatterObject(content);
  if (!parsed) return null;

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
    overrides: toStringArray(parsed.overrides),
  };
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
      // The enclosing repository is the project root. Returning canonicalStart here made
      // default paths cwd-dependent for repositories without a .ai-factory directory.
      logDebug('[FIX] Resolved spec project root at git boundary', { startDir: canonicalStart, root: cursor });
      return cursor;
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
    const parsed = parsedRaw as Record<string, unknown> | null | undefined;
    // A section that is present but not a mapping (scalar, list, null) must be a configuration
    // error: silently falling back to defaults would bypass spec_policy: required.
    const readSection = (key: string): Record<string, unknown> | undefined => {
      const value = parsed?.[key];
      if (value === undefined) return undefined;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Invalid ".ai-factory/config.yaml": ${key} must be a YAML mapping.`);
      }
      return value as Record<string, unknown>;
    };
    const pathsCfg = readSection('paths');
    const readPathSetting = (key: string, value: unknown, fallback: string): string => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`Invalid ".ai-factory/config.yaml": paths.${key} must be a non-empty string.`);
      }
      return value.trim();
    };
    if (pathsCfg) {
      specsRel = readPathSetting('specs', pathsCfg.specs, specsRel);
      roadmapRel = readPathSetting('roadmap', pathsCfg.roadmap, roadmapRel);
      planRel = readPathSetting('plan', pathsCfg.plan, planRel);
      fixPlanRel = readPathSetting('fix_plan', pathsCfg.fix_plan, fixPlanRel);
      plansRel = readPathSetting('plans', pathsCfg.plans, plansRel);
    }
    const workflowCfg = readSection('workflow');
    if (workflowCfg && 'spec_policy' in workflowCfg) {
      const rawPolicy = workflowCfg.spec_policy;
      if (typeof rawPolicy !== 'string') {
        throw new Error(
          `Invalid ".ai-factory/config.yaml": workflow.spec_policy must be one of optional, recommended, or required (got ${rawPolicy === null ? 'null' : typeof rawPolicy}).`,
        );
      }
      const normalizedPolicy = rawPolicy.trim().toLowerCase();
      if (normalizedPolicy === 'optional' || normalizedPolicy === 'recommended' || normalizedPolicy === 'required') {
        specPolicy = normalizedPolicy;
      } else {
        throw new Error(
          `Invalid ".ai-factory/config.yaml": unknown workflow.spec_policy "${rawPolicy}" (expected optional, recommended, or required).`,
        );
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

  // An explicit --dir pointing nowhere is a typo, not an empty project: never let it PASS.
  if (specsDirOverride !== undefined && !await fs.pathExists(resolved.specsDir)) {
    throw new Error(`Specification directory not found: ${chosenSpecs}`);
  }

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
  unreadableFiles: string[];
  nestedMarkdownFiles: string[];
  contentsByPath: Map<string, string>;
}> {
  if (!await fs.pathExists(specsDir)) {
    return {
      contextPaths: [],
      unmarkedFiles: [],
      escapedFiles: [],
      brokenSymlinks: [],
      unreadableFiles: [],
      nestedMarkdownFiles: [],
      contentsByPath: new Map(),
    };
  }

  const entries = await fs.readdir(specsDir, { withFileTypes: true });
  const mdFiles = entries
    .filter(entry => entry.isFile() || entry.isSymbolicLink())
    .map(entry => entry.name)
    .filter(name => /\.md$/i.test(name))
    .sort(compareCodePoints);

  let overviewPath: string | undefined;
  const contextPaths: string[] = [];
  const unmarkedFiles: string[] = [];
  const escapedFiles: string[] = [];
  const brokenSymlinks: string[] = [];
  const unreadableFiles: string[] = [];
  const nestedMarkdownFiles: string[] = [];
  const contentsByPath = new Map<string, string>();

  // Specs are flat by design; surface markdown in subdirectories instead of silently ignoring it.
  const visitedNestedDirs = new Set<string>([await fs.realpath(specsDir)]);
  const walkNestedDir = async (dirAbs: string): Promise<void> => {
    let canonicalDir: string;
    try {
      canonicalDir = await fs.realpath(dirAbs);
    } catch {
      const linkStat = await fs.lstat(dirAbs).catch(() => null);
      if (linkStat?.isSymbolicLink()) brokenSymlinks.push(dirAbs);
      // A permission error is not a symlink escape: report it as unreadable instead of
      // silently skipping the directory.
      else unreadableFiles.push(dirAbs);
      return;
    }
    if (visitedNestedDirs.has(canonicalDir)) return;
    if (!isInsideProject(canonicalRoot, canonicalDir)) {
      // Surface escaping nested links instead of silently ignoring their markdown.
      escapedFiles.push(dirAbs);
      return;
    }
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
        } else if (targetStat?.isFile() && /\.md$/i.test(dirEntry.name)) {
          // A nested markdown symlink must get the same containment verdict as a top-level one,
          // or an escaping link silently degrades from FAIL to WARN with directory depth.
          const canonicalTarget = await fs.realpath(entryAbs).catch(() => null);
          if (!canonicalTarget) brokenSymlinks.push(entryAbs);
          else if (!isInsideProject(canonicalRoot, canonicalTarget)) escapedFiles.push(entryAbs);
          else nestedMarkdownFiles.push(entryAbs);
        }
      } else if (dirEntry.isFile() && /\.md$/i.test(dirEntry.name)) {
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
        // A permission error is not a symlink escape: report it as unreadable.
        unreadableFiles.push(absPath);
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
    if (content === null) {
      // An existing spec file that cannot be read must never silently disappear from checks.
      unreadableFiles.push(absPath);
      continue;
    }

    const active = isActiveSpecContent(content);
    if (isOverviewSpecFile(name)) {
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
    // The same path can be reached through the nested-directory walk and the markdown loop.
    unmarkedFiles: [...new Set(unmarkedFiles)],
    escapedFiles: [...new Set(escapedFiles)],
    brokenSymlinks: [...new Set(brokenSymlinks)],
    unreadableFiles: [...new Set(unreadableFiles)],
    nestedMarkdownFiles: [...new Set(nestedMarkdownFiles)].sort(compareCodePoints),
    contentsByPath,
  };
}

/**
 * Reject escaping symlinks and unreadable spec files in `discoverSpecFiles` results so
 * commands that compute hashes, pins, traces, or impacts never silently omit a spec file.
 */
export function assertDiscoveredSpecsReadable(
  canonicalRoot: string,
  discovered: { escapedFiles: string[]; brokenSymlinks: string[]; unreadableFiles: string[] },
  caller: string,
): void {
  if (discovered.escapedFiles.length > 0) {
    const escapedRel = normalizeRelPath(canonicalRoot, discovered.escapedFiles[0]);
    logDebug(`Escaping spec symlink rejected in ${caller}`, { file: escapedRel });
    throw new Error(`Spec file "${escapedRel}" resolves via symlink outside project directory.`);
  }
  if (discovered.brokenSymlinks.length > 0) {
    const brokenRel = normalizeRelPath(canonicalRoot, discovered.brokenSymlinks[0]);
    logDebug(`Broken spec symlink rejected in ${caller}`, { file: brokenRel });
    throw new Error(
      `Spec symlink "${brokenRel}" has no target. Repair or remove it; silently omitting it would leave stale pins and digests unmarked.`,
    );
  }
  if (discovered.unreadableFiles.length > 0) {
    const unreadableRel = normalizeRelPath(canonicalRoot, discovered.unreadableFiles[0]);
    logDebug(`Unreadable spec file rejected in ${caller}`, { file: unreadableRel });
    throw new Error(`Unable to read spec file: ${unreadableRel}`);
  }
}

/**
 * Compute normalized SHA-256 digests for explicit spec files or all active specs in `paths.specs`.
 */
export async function hashSpecFiles(
  projectDir: string,
  requestedFiles: string[] = [],
  specsDirOverride?: string,
): Promise<{ normalization: string; files: SpecHashEntry[] }> {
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
    assertDiscoveredSpecsReadable(canonicalRoot, discovered, 'hashSpecFiles');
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

  return { normalization: SPEC_HASH_NORMALIZATION_VERSION, files };
}

export function countOpenQuestions(sections: MarkdownSection[]): number {
  const section = findSection(sections, 'open-questions', /^##\s+(?:\d+\.\s*)?Open Questions\b/i);
  if (!section) return 0;

  // Commented-out questions are not open: strip HTML comments before counting.
  const bodyText = section.bodyLines.join('\n');
  const unclosedOpener = findUnclosedHtmlCommentOpener(bodyText);
  let inHtmlComment = false;
  const visibleLines: string[] = [];
  for (let i = 0; i < section.bodyLines.length; i += 1) {
    const raw = section.bodyLines[i];
    const literalOpenersFrom =
      unclosedOpener === null
        ? undefined
        : i < unclosedOpener.lineIndex
          ? undefined
          : i === unclosedOpener.lineIndex
            ? unclosedOpener.column
            : 0;
    const stripped = stripHtmlCommentsFromLine(raw, inHtmlComment, literalOpenersFrom);
    inHtmlComment = stripped.inHtmlComment;
    visibleLines.push(stripped.outside);
  }

  let count = 0;
  for (const raw of visibleLines) {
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
  for (const table of parseMarkdownTables(visibleLines)) {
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

export interface UnpinnedSpecDependency {
  /** Declared `depends_on` id that is not pinned. */
  dependency: string;
  /** Resolved file of that dependency. */
  dependencyFile: string;
  /** Pinned spec file whose dependency closure requires it. */
  requiredBy: string;
}

/**
 * Walk the transitive `depends_on` closure of pinned spec files and report every dependency
 * that is not itself pinned. `## Spec Context` is only complete when the closure is pinned:
 * otherwise a change to a dependency's invariants never shows up as pin drift.
 */
export function findUnpinnedTransitiveDependencies(
  pinnedRels: Iterable<string>,
  specs: Map<string, { id?: string; dependsOn?: string[] }>,
): UnpinnedSpecDependency[] {
  const relById = new Map<string, string>();
  for (const [rel, info] of specs) {
    if (info.id && !relById.has(info.id)) relById.set(info.id, rel);
  }
  const pinned = new Set([...pinnedRels].map(rel => rel.replace(/^\.\//, '')));
  const visited = new Set(pinned);
  const queue: Array<{ rel: string; root: string }> = [...pinned].map(rel => ({ rel, root: rel }));
  const missing: UnpinnedSpecDependency[] = [];
  const reported = new Set<string>();

  while (queue.length > 0) {
    const { rel, root } = queue.shift()!;
    for (const depId of specs.get(rel)?.dependsOn ?? []) {
      const depRel = relById.get(depId);
      if (!depRel) continue; // unknown dependencies are reported by the graph checks
      if (!pinned.has(depRel) && !reported.has(depRel)) {
        reported.add(depRel);
        // Attribute to the pinned root so the message never claims an unpinned spec is pinned.
        missing.push({ dependency: depId, dependencyFile: depRel, requiredBy: root });
      }
      if (!visited.has(depRel)) {
        visited.add(depRel);
        queue.push({ rel: depRel, root });
      }
    }
  }
  return missing;
}

/**
 * APP-context IDs that `00-overview.md` may declare. AC is excluded because the overview is
 * never scanned for AC table rows (check and trace both skip it), so a declared APP AC would
 * only satisfy scope-row link filters with no acceptance criterion behind it. CAP is handled
 * separately via `isCapId`.
 */
const OVERVIEW_APP_REQUIREMENT_RE = /^SPEC-APP-(?:REQ|INV|NFR|EXT)-\d+$/;

/**
 * Extract SPEC IDs from declaration sites only: requirement bullets (contexts; NFR/CAP bullets
 * in the overview) and the first cell of AC/Cap ID tables. References such as overview
 * cross-context mentions or coverage appendices are not declarations and must not create
 * duplicate-ID failures.
 */
export function extractDeclaredSpecIds(content: string, isOverview: boolean): string[] {
  const scanned = scanMarkdownLines(content);
  const ids: string[] = [];
  let tableHeader: string[] | null = null;
  let inTable = false;
  // Heading stack: a reference-only ancestor (e.g. `## Coverage` -> `### Notes`) keeps its
  // descendants reference-only instead of letting an H3 re-enable declarations.
  const headingStack: string[] = [];
  // A marker only tags a section while that section has no body content yet: a marker left
  // after prose must not retroactively make the whole section reference-only.
  const headingHasContent: boolean[] = [];
  const isDeclarationTable = (headers: string[] | null): boolean =>
    Boolean(headers?.some(header => /^(?:AC|Cap(?:ability)?)\s*ID$/i.test(header.trim())));
  // Reference-only sections (coverage appendices, trace matrices, changelogs) mention IDs;
  // they do not declare them - otherwise an appendix bullet both duplicates a declaration and
  // "resolves" an AC link to a requirement that exists nowhere else. The explicit
  // `<!-- aif:section:references -->` marker (or a known reference-only tag) is
  // language-independent; the heading keywords remain the fallback.
  const isReferenceOnlySection = (heading: string): boolean =>
    /aif:section:(?:references?|coverage|trace(?:ability)?|changelog|open-questions)\b/i.test(heading) ||
    /(?:coverage|appendix|references?|trace(?:ability)?|matrix|changelog|open questions|покрыт|приложени|ссылк|трассиров|матриц|журнал|открытые вопросы)/i.test(heading);

  for (let i = 0; i < scanned.length; i += 1) {
    const entry = scanned[i];
    if (entry.inFence) {
      inTable = false;
      tableHeader = null;
      continue;
    }
    const line = entry.outside;
    const trimmed = line.trim();

    const headingMatch = line.match(/^ {0,3}(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      inTable = false;
      tableHeader = null;
      const level = headingMatch[1].length;
      headingStack[level - 1] = headingMatch[2];
      headingStack.length = level;
      headingHasContent[level - 1] = false;
      headingHasContent.length = level;
    }
    // Section markers are HTML comments, which `outside` strips: inspect the raw line so an
    // explicit `<!-- aif:section:references -->` tags the deepest open section (inline on the
    // heading or on its own line) regardless of heading language.
    if (headingStack.length > 0) {
      const deepest = headingStack.length - 1;
      const markerTags = [...entry.line.matchAll(/<!--\s*aif:section:([a-z0-9-]+)\s*-->/gi)]
        .map(m => m[1].toLowerCase());
      if (markerTags.length > 0 && (headingMatch || !headingHasContent[deepest])) {
        headingStack[deepest] =
          `${headingStack[deepest]} ${markerTags.map(t => `aif:section:${t}`).join(' ')}`;
      }
    }
    if (headingMatch) continue;
    if (trimmed !== '' && headingStack.length > 0) {
      headingHasContent[headingStack.length - 1] = true;
    }
    const inReferenceOnlySection = headingStack.some(heading => heading && isReferenceOnlySection(heading));

    if (trimmed.includes('|')) {
      const next = scanned[i + 1];
      if (!inTable && next && !next.inFence && isMarkdownSeparatorRow(next.outside)) {
        tableHeader = splitMarkdownTableRow(trimmed);
        inTable = true;
        continue;
      }
      if (inTable) {
        const firstCell = (splitMarkdownTableRow(trimmed)[0] ?? '').replace(/`/g, '').trim();
        if (!inReferenceOnlySection && isValidSpecId(firstCell) && isDeclarationTable(tableHeader)) {
          if (isOverview || !isCapId(firstCell)) ids.push(firstCell);
        }
        continue;
      }
    } else {
      inTable = false;
      tableHeader = null;
    }

    if (inReferenceOnlySection) continue;

    // Only declaration-shaped bullets declare an ID: `- \`ID\` [tag]: statement`. A pure
    // reference bullet (`- \`ID\` - verified by \`AC\``) in a coverage appendix must not turn
    // into a second declaration (false duplicate) nor satisfy a broken-link check.
    const bullet = line.match(/^\s*(?:[-*]|\d+[.)])\s+`([A-Z0-9-]+)`\s*(?:\[[^\]]*\])?\s*:/);
    if (!bullet) continue;
    const id = bullet[1];
    if (!isValidSpecId(id)) continue;
    if (!isOverview && isCapId(id)) continue;
    // 00-overview.md declares CAPs and global APP-context requirements. AC bullets are
    // excluded because APP ACs are declared from the overview AC table itself (the table
    // branch below), not from prose bullets. Other kinds there are references.
    if (isOverview && !isCapId(id) && !OVERVIEW_APP_REQUIREMENT_RE.test(id)) continue;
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
  | { ok: true; entry: { sha256: string; status?: string; id?: string; version?: string; dependsOn?: string[]; content: string } }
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
      dependsOn: resolved.frontmatter?.depends_on,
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
  const tables = parseMarkdownTables(visibleSectionLines(contextsSection.bodyLines));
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
      if (!map.has(fileBase)) map.set(fileBase, contextId);
    }
  }
  return map;
}

