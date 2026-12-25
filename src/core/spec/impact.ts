import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type { SpecFrontmatter, SpecImpactReport } from './types.js';
import {
  collectActivePlanFiles,
  compareCodePoints,
  discoverSpecFiles,
  extractDeclaredSpecIds,
  extractNormativeSpecBody,
  extractSectionsOutsideFences,
  extractSpecTokens,
  findSection,
  logDebug,
  normalizeRelPath,
  parseAcceptanceCriteriaRows,
  parseContextFileToIdMap,
  parsePlanSpecContext,
  parseScopeTableRows,
  parseSpecFrontmatter,
  readPlanAndPhaseTokens,
  resolveSpecPaths,
  SPEC_ID_EXACT_RE,
} from './shared.js';

/**
 * Analyze downstream impact of a SPEC ID, artifact ID, or context slug across specs and active plans.
 */
export async function analyzeSpecImpact(
  projectDir: string,
  target: string,
  specsDirOverride?: string,
): Promise<SpecImpactReport> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const specsDirRel = normalizeRelPath(canonicalRoot, paths.specsDir);
  const discovered = await discoverSpecFiles(canonicalRoot, paths.specsDir);
  if (discovered.escapedFiles.length > 0) {
    const escapedRel = normalizeRelPath(canonicalRoot, discovered.escapedFiles[0]);
    throw new Error(`Spec file "${escapedRel}" resolves via symlink outside project directory.`);
  }

  const cleanTarget = target.trim();
  const needleLower = cleanTarget.toLowerCase();
  const needleUpper = cleanTarget.toUpperCase();
  const isSpecIdTarget = SPEC_ID_EXACT_RE.test(cleanTarget);

  logDebug('Analyzing spec downstream impact', { target: cleanTarget, isSpecIdTarget });

  const allSpecPaths = [...(discovered.overviewPath ? [discovered.overviewPath] : []), ...discovered.contextPaths];
  const entries: Array<{
    rel: string;
    slug: string;
    fm: SpecFrontmatter | null;
    content: string;
    declaredIds: Set<string>;
    referencedCapIds: Set<string>;
    isOverview: boolean;
  }> = [];

  for (const abs of allSpecPaths) {
    const content = await readTextFile(abs);
    if (content === null) continue;
    const fm = parseSpecFrontmatter(content);
    if (fm?.status?.toLowerCase() === 'superseded') continue;
    const isOverview = abs === discovered.overviewPath;
    const referencedCapIds = new Set<string>();
    if (!isOverview) {
      const extSection = findSection(extractSectionsOutsideFences(content), 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
      for (const row of parseScopeTableRows(extSection, false).rows) {
        if (row.capId) referencedCapIds.add(row.capId);
      }
    }
    entries.push({
      rel: normalizeRelPath(canonicalRoot, abs),
      slug: path.basename(abs, '.md').replace(/^\d+-/, '').toLowerCase(),
      fm,
      content,
      declaredIds: new Set(extractDeclaredSpecIds(content, isOverview)),
      referencedCapIds,
      isOverview,
    });
  }

  const overviewEntry = entries.find(e => e.isOverview);
  const overviewSections = overviewEntry ? extractSectionsOutsideFences(overviewEntry.content) : [];
  const contextFileToId = parseContextFileToIdMap(overviewSections);

  const matchedIds = new Set<string>();
  const matchedContextNames = new Set<string>();
  const matchedArtifacts: Array<{ file: string; id?: string; status?: string }> = [];
  const matchedArtifactIds = new Set<string>();
  const matchedPlanSpecFiles = new Set<string>();

  for (const entry of entries) {
    const baseLower = path.basename(entry.rel).toLowerCase();
    const mappedContextId = contextFileToId.get(baseLower);

    const isArtifactSelectorMatch =
      entry.fm?.id?.toLowerCase() === needleLower ||
      entry.slug === needleLower ||
      entry.rel.toLowerCase() === needleLower ||
      baseLower === needleLower ||
      mappedContextId === needleLower;

    const isSpecTokenMatch =
      isSpecIdTarget &&
      (entry.declaredIds.has(needleUpper) ||
        (!entry.isOverview &&
          (entry.referencedCapIds.has(needleUpper) ||
            extractSpecTokens(extractNormativeSpecBody(entry.content)).includes(needleUpper))));

    if (isArtifactSelectorMatch || isSpecTokenMatch) {
      matchedArtifacts.push({ file: entry.rel, id: entry.fm?.id, status: entry.fm?.status });

      // When querying a SPEC-* token, 00-overview.md is only the registry where CAPs/context rows live;
      // never expand 00-overview.md into `depends_on: [spec-overview]` or pin-match every active plan.
      const propagateFromOverview = !isSpecIdTarget && isArtifactSelectorMatch;
      if (!entry.isOverview || propagateFromOverview) {
        matchedPlanSpecFiles.add(entry.rel);
        if (entry.fm?.id) matchedArtifactIds.add(entry.fm.id);
      }

      if (entry.declaredIds.has(needleUpper)) {
        matchedIds.add(needleUpper);
      }
      if (isArtifactSelectorMatch && !entry.isOverview) {
        if (entry.slug) matchedContextNames.add(entry.slug);
        if (mappedContextId) matchedContextNames.add(mappedContextId);
        for (const id of entry.declaredIds) matchedIds.add(id);
        for (const capId of entry.referencedCapIds) matchedIds.add(capId);
      }
    }
  }

  // Transitive dependent artifacts (`depends_on` / `affects`)
  const dependentArtifactIds = new Set<string>(matchedArtifactIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of entries) {
      if (!entry.fm?.id) continue;
      if (dependentArtifactIds.has(entry.fm.id)) continue;
      const dependsOnMatched = entry.fm.depends_on.some(dep => dependentArtifactIds.has(dep));
      const affectsMatched = entries.some(
        m => m.fm?.id && dependentArtifactIds.has(m.fm.id) && m.fm.affects.includes(entry.fm!.id!),
      );
      if (dependsOnMatched || affectsMatched) {
        dependentArtifactIds.add(entry.fm.id);
        changed = true;
      }
    }
  }

  const matchedArtifactSet = new Set(matchedArtifacts.map(a => a.file));
  const dependentEntries = entries.filter(
    e => e.fm?.id && dependentArtifactIds.has(e.fm.id) && !matchedArtifactSet.has(e.rel),
  );
  const dependentArtifacts = dependentEntries.map(e => ({
    file: e.rel,
    id: e.fm?.id,
    status: e.fm?.status,
  }));
  for (const dep of dependentEntries) {
    matchedPlanSpecFiles.add(dep.rel);
    if (!isSpecIdTarget && !dep.isOverview) {
      const baseLower = path.basename(dep.rel).toLowerCase();
      const mappedContextId = contextFileToId.get(baseLower);
      if (dep.slug) matchedContextNames.add(dep.slug);
      if (mappedContextId) matchedContextNames.add(mappedContextId);
      for (const id of dep.declaredIds) matchedIds.add(id);
      for (const capId of dep.referencedCapIds) matchedIds.add(capId);
    }
  }

  const scopeSection = findSection(overviewSections, 'scope-register', /Master Scope Register/i);
  const scopeRows = parseScopeTableRows(scopeSection, true).rows;

  const allAcRows = entries.flatMap(e =>
    e.isOverview ? [] : parseAcceptanceCriteriaRows(extractSectionsOutsideFences(e.content)),
  );

  const affectedCaps = new Set<string>();
  const affectedReqs = new Set<string>();
  const affectedAcs = new Set<string>();

  if (isSpecIdTarget) {
    matchedIds.add(needleUpper);
    if (/-CAP-\d+$/i.test(needleUpper)) affectedCaps.add(needleUpper);
    else if (/-AC-\d+$/i.test(needleUpper)) affectedAcs.add(needleUpper);
    else affectedReqs.add(needleUpper);
  }

  for (const ac of allAcRows) {
    if (matchedIds.has(ac.acId) || affectedAcs.has(ac.acId)) {
      affectedAcs.add(ac.acId);
      for (const req of ac.linkedReqIds) {
        affectedReqs.add(req);
        matchedIds.add(req);
      }
    }
  }

  for (const row of scopeRows) {
    const linkedTokens = extractSpecTokens(row.linkedReqs);
    const rowContextSlug = row.contextName.toLowerCase();
    const touchesRow =
      (row.capId && (matchedIds.has(row.capId) || row.capId === needleUpper)) ||
      linkedTokens.some(tok => matchedIds.has(tok)) ||
      rowContextSlug === needleLower ||
      matchedContextNames.has(rowContextSlug);

    if (touchesRow) {
      if (row.capId) affectedCaps.add(row.capId);
      for (const tok of linkedTokens) {
        if (/-AC-\d+$/.test(tok)) affectedAcs.add(tok);
        else affectedReqs.add(tok);
      }
    }
  }

  for (const ac of allAcRows) {
    if (
      matchedIds.has(ac.acId) ||
      affectedAcs.has(ac.acId) ||
      ac.linkedReqIds.some(req => affectedReqs.has(req) || matchedIds.has(req))
    ) {
      affectedAcs.add(ac.acId);
      for (const req of ac.linkedReqIds) affectedReqs.add(req);
    }
  }

  const impactTokens = new Set<string>([...matchedIds, ...affectedCaps, ...affectedReqs, ...affectedAcs]);
  const affectedPlans = new Set<string>();
  const planFiles = await collectActivePlanFiles(canonicalRoot, paths);
  for (const planAbs of planFiles) {
    const planContent = await readTextFile(planAbs);
    if (!planContent) continue;
    const planRel = normalizeRelPath(canonicalRoot, planAbs);
    const refs = parsePlanSpecContext(planContent);
    if (refs.some(r => matchedPlanSpecFiles.has(r.specFile.replace(/^\.\//, '')))) {
      logDebug('[FIX] Matched plan by pinned Spec Context file in analyzeSpecImpact', {
        planRel,
        target: cleanTarget,
      });
      affectedPlans.add(planRel);
      continue;
    }
    const planTokens = await readPlanAndPhaseTokens(canonicalRoot, planAbs);
    const positivePlanTokens = [
      ...planTokens.inScopeTokens,
      ...planTokens.reservedExtTokens,
      ...planTokens.taskAndPhaseTokens,
    ];
    if (positivePlanTokens.some(t => impactTokens.has(t))) {
      logDebug('[FIX] Matched plan by positive spec/phase tokens in analyzeSpecImpact', {
        planRel,
        target: cleanTarget,
      });
      affectedPlans.add(planRel);
    }
  }

  const found =
    matchedArtifacts.length > 0 ||
    affectedCaps.size > 0 ||
    affectedReqs.size > 0 ||
    affectedAcs.size > 0;

  logDebug('Completed spec downstream impact analysis', {
    target: cleanTarget,
    found,
    matchedArtifacts: matchedArtifacts.length,
    dependentArtifacts: dependentArtifacts.length,
    affectedPlans: affectedPlans.size,
  });

  return {
    target: cleanTarget,
    specsDir: specsDirRel,
    found,
    matchedArtifacts,
    dependentArtifacts,
    affectedCapabilities: [...affectedCaps].sort(compareCodePoints),
    affectedRequirements: [...affectedReqs].sort(compareCodePoints),
    affectedAcs: [...affectedAcs].sort(compareCodePoints),
    affectedPlans: [...affectedPlans].sort(compareCodePoints),
  };
}
