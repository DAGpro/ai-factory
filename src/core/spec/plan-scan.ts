import path from 'path';
import fs from 'fs-extra';
import type { ParsedPlanSpecRef, SpecPaths } from './types.js';
import { readTextFile } from '../../utils/fs.js';
import { logDebug } from './log.js';
import {
  compareCodePoints,
  countMarkerOccurrences,
  extractInlineHeadingSectionTags,
  SECTION_MARKER_RE,
  splitFencedSegments,
  stripBomAndNormalizeLf,
  stripHtmlCommentsFromLine,
} from './markdown.js';
import { SHA256_HEX_RE, extractSpecTokens } from './ids.js';
import { isInsideProject, normalizeRelPath } from './paths.js';

export const TASK_HEADING_RE =
  /^##\s+(?:\d+\.\s*)?(?:Tasks?|Задач[аи]?|Fix Checklist|Aufgaben|Tâches|Tareas|任务)(?=\s|$|:)/i;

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

/** Visual indentation width, expanding tabs to 4-column stops like CommonMark. */
function measureIndent(line: string): number {
  let columns = 0;
  for (const ch of line) {
    if (ch === ' ') {
      columns += 1;
    } else if (ch === '\t') {
      columns += 4 - (columns % 4);
    } else {
      break;
    }
  }
  return columns;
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
  // CommonMark indented code blocks are examples, not plan content. `listContentIndent`
  // tracks the active list item's content column so only 4 spaces beyond it start a block.
  let listContentIndent = 0;
  let inIndentedCode = false;
  let previousLineBlank = true;

  for (const seg of segments) {
    if (seg.inFence) {
      lineNo += seg.lines.length;
      state.pendingTaskTag = false;
      state.inHtmlComment = false;
      inIndentedCode = false;
      previousLineBlank = true;
      if (state.seenH2 && !state.inSpecContext) {
        state.currentH2HasBodyContent = true;
      }
      continue;
    }
    for (const line of seg.lines) {
      lineNo += 1;
      const trimmed = line.trim();
      const indent = measureIndent(line);

      if (trimmed === '') {
        previousLineBlank = true;
        continue;
      }
      if (inIndentedCode) {
        if (indent >= listContentIndent + 4) {
          previousLineBlank = false;
          continue;
        }
        inIndentedCode = false;
      } else if (previousLineBlank && indent >= listContentIndent + 4) {
        inIndentedCode = true;
        previousLineBlank = false;
        continue;
      }
      previousLineBlank = false;
      const listMarker = line.match(/^\s*(?:[-*+]|\d+[.)])\s+/);
      if (listMarker) {
        listContentIndent = measureIndent(listMarker[0]);
      } else if (indent === 0) {
        listContentIndent = 0;
      }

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
    // Only the Phase Index registry is authoritative: HTML-commented entries must not pull a
    // phase back into coverage, and links elsewhere in index.md are prose, not a phase list.
    const indexText = scanPlanLines(content)
      .filter(entry => !entry.inFence)
      .map(entry => entry.outside)
      .join('\n');
    const phaseIndexMatch = indexText.match(/^##\s+(?:\d+\.\s*)?Phase Index[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
    const linkSource = phaseIndexMatch?.[1] ?? '';
    if (!phaseIndexMatch) {
      logDebug('Ultra plan index has no Phase Index section; skipping phase files', { planRel });
    }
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

export interface PlanScopeLeak {
  capId: string;
  statusTag: 'backlog' | 'out_of_scope';
  matchedTokens: string[];
}

/**
 * Identify `[Backlog]` or `[Out of Scope]` capabilities/requirements/ACs that positively leak into a plan's
 * `In-Scope Requirements` or task/phase sections (ignoring tokens shared with `[MVP]` or `[Backlog + extension point]` caps).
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
