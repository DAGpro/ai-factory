import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type {
  ScopeRow,
  SpecTraceCapabilityEntry,
  SpecTraceReport,
  TraceCoverageState,
} from './types.js';
import {
  collectActivePlanFiles,
  compareCodePoints,
  discoverSpecFiles,
  extractDeclaredSpecIds,
  extractSectionsOutsideFences,
  extractSpecTokens,
  findSection,
  isInsideProject,
  logDebug,
  NFR_SPEC_ID_RE,
  normalizeRelPath,
  parseAcceptanceCriteriaRows,
  parseScopeTableRows,
  parseSpecFrontmatter,
  resolveSpecPaths,
  stripFencedCodeBlocks,
  TRACE_REQ_LIKE_SPEC_ID_RE,
} from './shared.js';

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
  options: { checklistOnly?: boolean } = {},
): void {
  const checklistOnly = Boolean(options.checklistOnly);
  let inSkippedH2 = false;
  let inNegativeSubheading = false;
  let negativeBulletIndent: number | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+/.test(trimmed)) {
      negativeBulletIndent = null;
      inNegativeSubheading = false;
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

    if (checklistOnly && !/^\s*-\s+\[[ xX]\]/.test(line)) {
      continue;
    }

    for (const tok of extractSpecTokens(line)) {
      target.add(tok);
    }
  }
}

async function readPlanAndPhaseTokens(
  canonicalRoot: string,
  planFileAbs: string,
): Promise<{
  planRel: string;
  inScopeTokens: Set<string>;
  reservedExtTokens: Set<string>;
  taskAndPhaseTokens: Set<string>;
}> {
  const content = (await readTextFile(planFileAbs)) ?? '';
  const stripped = stripFencedCodeBlocks(content);
  const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
  const inScopeTokens = new Set<string>();
  const reservedExtTokens = new Set<string>();
  const taskAndPhaseTokens = new Set<string>();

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
  logDebug('Scanned plan task sections with full heading context for spec trace', {
    planRel,
    sectionCount: planTaskSections.length,
  });
  addPositiveSpecTokensFromLines(stripped.split(/\r?\n/), taskAndPhaseTokens, { checklistOnly: true });
  for (const sec of planTaskSections) {
    addPositiveSpecTokensFromLines([sec.heading, ...sec.bodyLines], taskAndPhaseTokens);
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
        addPositiveSpecTokensFromLines([sec.heading, ...sec.bodyLines], taskAndPhaseTokens);
      }
      addPositiveSpecTokensFromLines(phaseStripped.split('\n'), taskAndPhaseTokens, { checklistOnly: true });
    }
  }

  return { planRel, inScopeTokens, reservedExtTokens, taskAndPhaseTokens };
}

/**
 * Build a deterministic CAP -> REQ/INV/NFR/EXT -> AC -> Plan Tasks traceability matrix.
 */
export async function traceSpecs(
  projectDir: string,
  specsDirOverride?: string,
  options: { strict?: boolean } = {},
): Promise<SpecTraceReport> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const specsDirRel = normalizeRelPath(canonicalRoot, paths.specsDir);
  const discovered = await discoverSpecFiles(canonicalRoot, paths.specsDir);
  if (discovered.escapedFiles.length > 0) {
    const escapedRel = normalizeRelPath(canonicalRoot, discovered.escapedFiles[0]);
    logDebug('Escaping spec symlink rejected in traceSpecs', { file: escapedRel });
    throw new Error(`Spec file "${escapedRel}" resolves via symlink outside project directory.`);
  }

  const overviewRaw = discovered.overviewPath ? await readTextFile(discovered.overviewPath) : null;
  const overviewFm = overviewRaw ? parseSpecFrontmatter(overviewRaw) : null;
  if (!discovered.overviewPath || overviewFm?.status?.toLowerCase() === 'superseded') {
    const hasGaps = paths.specPolicy === 'required';
    return {
      status: hasGaps ? (options.strict ? 'fail' : 'warn') : 'pass',
      hasGaps,
      specsDir: specsDirRel,
      active: false,
      specPolicy: paths.specPolicy,
      capabilities: [],
      orphanAcs: [],
      summary: {
        total: 0,
        mvpCovered: 0,
        mvpPartial: 0,
        mvpUnlinked: 0,
        extCovered: 0,
        extReserved: 0,
        extUnlinked: 0,
        leaked: 0,
      },
    };
  }

  const declaredReqIds = new Set<string>();
  const declaredAcIds = new Set<string>();
  const allAcRows: Array<{ acId: string; linkedReqIds: string[]; category: string }> = [];

  for (const absPath of [discovered.overviewPath, ...discovered.contextPaths]) {
    const content = await readTextFile(absPath);
    if (!content) continue;
    const isOverview = absPath === discovered.overviewPath;
    const fm = parseSpecFrontmatter(content);
    if (!isOverview && fm?.status?.toLowerCase() === 'superseded') {
      logDebug('Skipping superseded context in traceSpecs', { file: normalizeRelPath(canonicalRoot, absPath) });
      continue;
    }
    for (const id of extractDeclaredSpecIds(content, isOverview)) {
      if (/^SPEC-[A-Z0-9-]+-AC-\d+$/.test(id)) {
        declaredAcIds.add(id);
      } else if (!/^SPEC-[A-Z0-9-]+-CAP-\d+$/.test(id)) {
        declaredReqIds.add(id);
      }
    }
    if (!isOverview) {
      allAcRows.push(...parseAcceptanceCriteriaRows(extractSectionsOutsideFences(content)));
    }
  }

  const planFiles = await collectActivePlanFiles(canonicalRoot, paths);
  const planTokenRecords = await Promise.all(
    planFiles.map(file => readPlanAndPhaseTokens(canonicalRoot, file)),
  );

  const overviewContent = overviewRaw ?? '';
  const overviewSections = extractSectionsOutsideFences(overviewContent);
  const scopeSection = findSection(overviewSections, 'scope-register', /Master Scope Register/i);
  const scopeRows = parseScopeTableRows(scopeSection, true).rows;

  const parsedScopeEntries = scopeRows
    .filter((row): row is ScopeRow & { capId: string } => Boolean(row.capId))
    .map(row => {
      const tokens = extractSpecTokens(row.linkedReqs);
      const linkedReqs = tokens.filter(
        t => declaredReqIds.has(t) && TRACE_REQ_LIKE_SPEC_ID_RE.test(t),
      );
      const linkedAcSet = new Set<string>(
        tokens.filter(t => declaredAcIds.has(t) && /^SPEC-[A-Z0-9-]+-AC-\d+$/.test(t)),
      );
      for (const ac of allAcRows) {
        if (ac.linkedReqIds.some(reqId => linkedReqs.includes(reqId))) {
          linkedAcSet.add(ac.acId);
        }
      }
      const linkedAcs = [...linkedAcSet].sort(compareCodePoints);
      return { row, linkedReqs, linkedAcs };
    });

  const activeMvpOrExtTokens = new Set<string>();
  const mvpNfrCapCount = new Map<string, number>();
  for (const entry of parsedScopeEntries) {
    if (entry.row.statusTag === 'mvp' || entry.row.statusTag === 'ext') {
      activeMvpOrExtTokens.add(entry.row.capId);
      for (const id of entry.linkedReqs) activeMvpOrExtTokens.add(id);
      for (const id of entry.linkedAcs) activeMvpOrExtTokens.add(id);
    }
    if (entry.row.statusTag === 'mvp') {
      for (const id of new Set(entry.linkedReqs)) {
        if (NFR_SPEC_ID_RE.test(id)) {
          mvpNfrCapCount.set(id, (mvpNfrCapCount.get(id) ?? 0) + 1);
        }
      }
    }
  }

  const referencedAcIds = new Set<string>();
  const capabilities: SpecTraceCapabilityEntry[] = [];
  const summary = {
    total: 0,
    mvpCovered: 0,
    mvpPartial: 0,
    mvpUnlinked: 0,
    extCovered: 0,
    extReserved: 0,
    extUnlinked: 0,
    leaked: 0,
  };

  for (const { row, linkedReqs, linkedAcs } of parsedScopeEntries) {
    for (const acId of linkedAcs) referencedAcIds.add(acId);

    const activeSpecTokens = new Set([
      row.capId,
      ...linkedReqs.filter(id => !(NFR_SPEC_ID_RE.test(id) && (mvpNfrCapCount.get(id) ?? 0) > 1)),
      ...linkedAcs,
    ]);
    const extOnlyTokens = new Set<string>([
      row.capId,
      ...linkedReqs.filter(id => /^SPEC-[A-Z0-9-]+-EXT-\d+$/.test(id)),
      ...linkedAcs.filter(acId =>
        allAcRows.some(ac => ac.acId === acId && ac.category.toLowerCase() === 'extension-contract'),
      ),
    ]);
    const leakCheckTokens = new Set([
      row.capId,
      ...linkedReqs.filter(id => !activeMvpOrExtTokens.has(id)),
      ...linkedAcs.filter(id => !activeMvpOrExtTokens.has(id)),
    ]);
    const plans: string[] = [];
    const leakedInPlans: string[] = [];

    for (const planRec of planTokenRecords) {
      const touchesTask = [...activeSpecTokens].some(tok => planRec.taskAndPhaseTokens.has(tok));
      const touchesExt = [...extOnlyTokens].some(
        tok => planRec.reservedExtTokens.has(tok) || planRec.taskAndPhaseTokens.has(tok),
      );
      const touchesLeak = [...leakCheckTokens].some(
        tok => planRec.inScopeTokens.has(tok) || planRec.taskAndPhaseTokens.has(tok),
      );

      if (row.statusTag === 'mvp' && touchesTask) {
        plans.push(planRec.planRel);
      } else if (row.statusTag === 'ext' && touchesExt) {
        plans.push(planRec.planRel);
      } else if ((row.statusTag === 'backlog' || row.statusTag === 'out_of_scope') && touchesLeak) {
        leakedInPlans.push(planRec.planRel);
      }
    }

    let coverage: TraceCoverageState;
    if (row.statusTag === 'mvp') {
      const hasReq = linkedReqs.some(id => !/^SPEC-[A-Z0-9-]+-EXT-\d+$/.test(id));
      const hasAc = linkedAcs.length > 0;
      if (!hasReq || !hasAc) {
        coverage = 'unlinked';
        summary.mvpUnlinked += 1;
      } else if (plans.length > 0) {
        coverage = 'covered';
        summary.mvpCovered += 1;
      } else {
        coverage = 'partial';
        summary.mvpPartial += 1;
      }
    } else if (row.statusTag === 'ext') {
      const extIds = linkedReqs.filter(id => /^SPEC-[A-Z0-9-]+-EXT-\d+$/.test(id));
      const hasExtAc = extIds.some(extId =>
        allAcRows.some(ac => ac.linkedReqIds.includes(extId) && ac.category.toLowerCase() === 'extension-contract'),
      );
      if (extIds.length === 0 || !hasExtAc) {
        coverage = 'unlinked';
        summary.extUnlinked += 1;
      } else if (plans.length > 0) {
        coverage = 'covered';
        summary.extCovered += 1;
      } else {
        coverage = 'reserved';
        summary.extReserved += 1;
      }
    } else if (row.statusTag === 'backlog') {
      if (leakedInPlans.length > 0) {
        coverage = 'leaked';
        summary.leaked += 1;
      } else {
        coverage = 'deferred';
      }
    } else if (row.statusTag === 'out_of_scope') {
      if (leakedInPlans.length > 0) {
        coverage = 'leaked';
        summary.leaked += 1;
      } else {
        coverage = 'excluded';
      }
    } else {
      coverage = 'unknown';
    }

    summary.total += 1;
    capabilities.push({
      capId: row.capId,
      context: row.contextName,
      item: row.itemName,
      statusTag: row.statusTag,
      targetMilestone: row.targetMilestone.replace(/`/g, '').trim(),
      linkedReqs,
      linkedAcs,
      plans,
      leakedInPlans,
      coverage,
    });
  }

  const orphanAcs = [...declaredAcIds]
    .filter(acId => !referencedAcIds.has(acId))
    .sort(compareCodePoints);

  const unknownCoverageCount = capabilities.filter(c => c.coverage === 'unknown').length;
  const hasGaps =
    summary.mvpUnlinked > 0 ||
    summary.mvpPartial > 0 ||
    summary.extUnlinked > 0 ||
    summary.leaked > 0 ||
    unknownCoverageCount > 0;
  const status: SpecTraceReport['status'] = hasGaps ? (options.strict ? 'fail' : 'warn') : 'pass';

  logDebug('Built spec traceability matrix', {
    specsDir: specsDirRel,
    specPolicy: paths.specPolicy,
    status,
    total: summary.total,
    mvpCovered: summary.mvpCovered,
    mvpPartial: summary.mvpPartial,
    mvpUnlinked: summary.mvpUnlinked,
    leaked: summary.leaked,
  });

  return {
    status,
    hasGaps,
    specsDir: specsDirRel,
    active: true,
    specPolicy: paths.specPolicy,
    capabilities,
    orphanAcs,
    summary,
  };
}
