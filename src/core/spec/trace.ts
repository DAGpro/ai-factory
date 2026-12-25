import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type {
  SpecTraceCapabilityEntry,
  SpecTraceMilestoneSummary,
  SpecTraceReport,
  TraceCoverageState,
  TraceImplementationState,
} from './types.js';
import {
  CAP_ID_RE,
  collectActivePlanFiles,
  compareCodePoints,
  discoverSpecFiles,
  extractDeclaredSpecIds,
  extractSectionsOutsideFences,
  extractSpecTokens,
  findSection,
  logDebug,
  NFR_SPEC_ID_RE,
  normalizeRelPath,
  parseAcceptanceCriteriaRows,
  parseScopeTableRows,
  parseSpecFrontmatter,
  readPlanAndPhaseTokens,
  resolveSpecPaths,
  TRACE_REQ_LIKE_SPEC_ID_RE,
} from './shared.js';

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

  const parsedScopeEntries = scopeRows.map(row => {
    const capId = row.capId?.trim() ?? '';
    const hasValidCapId = CAP_ID_RE.test(capId);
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
    return {
      row,
      capId: capId || '(missing)',
      hasValidCapId,
      linkedReqs,
      linkedAcs,
    };
  });

  const activeMvpOrExtTokens = new Set<string>();
  const mvpNfrCapCount = new Map<string, number>();
  for (const entry of parsedScopeEntries) {
    if (!entry.hasValidCapId) continue;
    if (entry.row.statusTag === 'mvp' || entry.row.statusTag === 'ext') {
      activeMvpOrExtTokens.add(entry.capId);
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

  const allPlanTaskTokens = new Set<string>();
  const allDoneTokens = new Set<string>();
  const allPendingTokens = new Set<string>();
  for (const planRec of planTokenRecords) {
    for (const tok of planRec.taskAndPhaseTokens) {
      allPlanTaskTokens.add(tok);
    }
    for (const tok of planRec.doneTokens) {
      allDoneTokens.add(tok);
    }
    for (const tok of planRec.pendingTokens) {
      allPendingTokens.add(tok);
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

  for (const { row, capId, hasValidCapId, linkedReqs, linkedAcs } of parsedScopeEntries) {
    for (const acId of linkedAcs) referencedAcIds.add(acId);

    if (!hasValidCapId) {
      summary.total += 1;
      capabilities.push({
        capId,
        context: row.contextName,
        item: row.itemName,
        statusTag: row.statusTag,
        targetMilestone: row.targetMilestone.replace(/`/g, '').trim(),
        linkedReqs,
        linkedAcs,
        missingReqs: [],
        missingAcs: [],
        plans: [],
        leakedInPlans: [],
        coverage: 'unknown',
      });
      continue;
    }

    const nonExtReqs = linkedReqs.filter(id => !/^SPEC-[A-Z0-9-]+-EXT-\d+$/.test(id));
    const nonSharedReqs = nonExtReqs.filter(
      id => !(NFR_SPEC_ID_RE.test(id) && (mvpNfrCapCount.get(id) ?? 0) > 1),
    );
    const activeSpecTokens = new Set([
      capId,
      ...nonSharedReqs,
      ...linkedAcs,
    ]);
    const extOnlyTokens = new Set<string>([
      capId,
      ...linkedReqs.filter(id => /^SPEC-[A-Z0-9-]+-EXT-\d+$/.test(id)),
      ...linkedAcs.filter(acId =>
        allAcRows.some(ac => ac.acId === acId && ac.category.toLowerCase() === 'extension-contract'),
      ),
    ]);
    const leakCheckTokens = new Set([
      capId,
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

    let missingReqs: string[] = [];
    let missingAcs: string[] = [];
    let coverage: TraceCoverageState;
    let implementationState: TraceImplementationState = 'unplanned';
    if (row.statusTag === 'mvp') {
      const hasReq = nonExtReqs.length > 0;
      const hasAc = linkedAcs.length > 0;
      if (!hasReq || !hasAc) {
        coverage = 'unlinked';
        summary.mvpUnlinked += 1;
      } else {
        const requiredReqs = nonSharedReqs.length > 0 ? nonSharedReqs : nonExtReqs;
        missingReqs = requiredReqs.filter(id => !allPlanTaskTokens.has(id));
        missingAcs = linkedAcs.filter(id => !allPlanTaskTokens.has(id));
        if (plans.length > 0 && missingReqs.length === 0 && missingAcs.length === 0) {
          coverage = 'covered';
          summary.mvpCovered += 1;
          const allTracked = [...requiredReqs, ...linkedAcs];
          const allDone = allTracked.every(id => allDoneTokens.has(id) && !allPendingTokens.has(id));
          const anyDone = allTracked.some(id => allDoneTokens.has(id));
          implementationState = allDone ? 'done' : anyDone ? 'in-progress' : 'planned';
        } else {
          coverage = 'partial';
          summary.mvpPartial += 1;
          const anyDone = [...requiredReqs, ...linkedAcs].some(id => allDoneTokens.has(id));
          implementationState = anyDone ? 'in-progress' : plans.length > 0 ? 'planned' : 'unplanned';
        }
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
        implementationState = extIds.every(id => allDoneTokens.has(id) && !allPendingTokens.has(id))
          ? 'done'
          : extIds.some(id => allDoneTokens.has(id))
            ? 'in-progress'
            : 'planned';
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
      capId,
      context: row.contextName,
      item: row.itemName,
      statusTag: row.statusTag,
      targetMilestone: row.targetMilestone.replace(/`/g, '').trim(),
      linkedReqs,
      linkedAcs,
      missingReqs,
      missingAcs,
      plans,
      leakedInPlans,
      coverage,
      implementationState,
    });
  }

  const orphanAcs = [...declaredAcIds]
    .filter(acId => !referencedAcIds.has(acId))
    .sort(compareCodePoints);

  const milestoneBuckets = new Map<string, SpecTraceMilestoneSummary>();
  for (const cap of capabilities) {
    const milestoneKey = cap.targetMilestone || 'Unspecified';
    let bucket = milestoneBuckets.get(milestoneKey);
    if (!bucket) {
      bucket = {
        milestone: milestoneKey,
        total: 0,
        covered: 0,
        partial: 0,
        unlinked: 0,
        reserved: 0,
        deferred: 0,
        excluded: 0,
        leaked: 0,
      };
      milestoneBuckets.set(milestoneKey, bucket);
    }
    bucket.total += 1;
    if (cap.coverage === 'covered') bucket.covered += 1;
    else if (cap.coverage === 'partial') bucket.partial += 1;
    else if (cap.coverage === 'unlinked') bucket.unlinked += 1;
    else if (cap.coverage === 'reserved') bucket.reserved += 1;
    else if (cap.coverage === 'deferred') bucket.deferred += 1;
    else if (cap.coverage === 'excluded') bucket.excluded += 1;
    else if (cap.coverage === 'leaked') bucket.leaked += 1;
  }
  const byMilestone = [...milestoneBuckets.values()].sort((a, b) => compareCodePoints(a.milestone, b.milestone));

  const unknownCoverageCount = capabilities.filter(c => c.coverage === 'unknown').length;
  const hasGaps =
    summary.mvpUnlinked > 0 ||
    summary.mvpPartial > 0 ||
    summary.extUnlinked > 0 ||
    summary.leaked > 0 ||
    orphanAcs.length > 0 ||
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
    summary: {
      ...summary,
      byMilestone,
    },
  };
}
