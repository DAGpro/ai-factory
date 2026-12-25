import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type {
  ScopeRow,
  SpecCheckReport,
  SpecContextSummary,
  SpecFinding,
  SpecFrontmatter,
  SpecPlanDriftEntry,
  SpecStatusReport,
} from './types.js';
import {
  CAP_ID_RE,
  collectActivePlanFiles,
  computeSpecHash,
  countOpenQuestions,
  countScopeTagsFromRows,
  detectDependencyCycles,
  discoverSpecFiles,
  extractDeclaredSpecIds,
  extractSectionsOutsideFences,
  extractSpecTokens,
  findSection,
  logDebug,
  normalizeRelPath,
  parseAcceptanceCriteriaRows,
  parsePlanSpecContext,
  parseScopeTableRows,
  parseSpecFrontmatter,
  REQ_LIKE_SPEC_ID_RE,
  resolveSpecPaths,
  tryResolveExternalSpec,
  VALID_SPEC_STATUSES,
} from './shared.js';

/**
 * Run deterministic read-only specification consistency, coverage, and plan-drift checks.
 */
interface DiscoveredSpecFiles {
  overviewPath?: string;
  contextPaths: string[];
  unmarkedFiles: string[];
  escapedFiles: string[];
}

function findLineNumber(
  content: string,
  needle: string | RegExp,
  options: { startAfterHeading?: RegExp; isFilename?: boolean } = {},
): number | undefined {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let passedAnchor = !options.startAfterHeading;

  let matcher: RegExp | null = null;
  if (typeof needle === 'string') {
    if (!needle) return undefined;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (options.isFilename) {
      matcher = new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}(?=$|[^A-Za-z0-9_.-])`);
    } else if (/^SPEC-/i.test(needle)) {
      matcher = new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`);
    }
  }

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

    if (!passedAnchor) {
      if (options.startAfterHeading && options.startAfterHeading.test(line)) {
        passedAnchor = true;
      }
      continue;
    }

    if (typeof needle === 'string') {
      if (matcher ? matcher.test(line) : line.includes(needle)) {
        logDebug('Resolved finding line number', { needle, line: i + 1 });
        return i + 1;
      }
    } else if (needle.test(line)) {
      return i + 1;
    }
  }
  return undefined;
}

function containsSpecFilenameToken(text: string, basename: string): boolean {
  const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}(?=$|[^A-Za-z0-9_.-])`).test(text);
}

function containsMilestoneToken(roadmapText: string, milestone: string): boolean {
  const escaped = milestone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixBoundary = /^[A-Za-z0-9_-]/.test(milestone) ? '(?<![A-Za-z0-9_-])' : '';
  const suffixBoundary = /[A-Za-z0-9_-]$/.test(milestone) ? '(?![A-Za-z0-9_-])' : '';
  return new RegExp(`${prefixBoundary}${escaped}${suffixBoundary}`).test(roadmapText);
}

async function checkSpecsWithContext(
  canonicalRoot: string,
  paths: Awaited<ReturnType<typeof resolveSpecPaths>>,
  specsDirExists: boolean,
  discovered: DiscoveredSpecFiles,
): Promise<SpecCheckReport> {
  const specsDirRel = normalizeRelPath(canonicalRoot, paths.specsDir);
  const findings: SpecFinding[] = [];
  const contexts: SpecContextSummary[] = [];

  const requiredPolicy = paths.specPolicy === 'required';

  if (!specsDirExists) {
    findings.push({
      level: requiredPolicy ? 'fail' : 'warn',
      code: 'spec-missing',
      message: `Specification directory "${specsDirRel}" does not exist.`,
    });
    return {
      status: requiredPolicy ? 'fail' : 'warn',
      specsDir: specsDirRel,
      contexts,
      findings,
      plans: [],
    };
  }

  for (const escaped of discovered.escapedFiles) {
    const escapedRel = normalizeRelPath(canonicalRoot, escaped);
    logDebug('Recording escaping spec symlink finding in checkSpecs', { file: escapedRel });
    findings.push({
      level: 'fail',
      file: escapedRel,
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
        level: requiredPolicy ? 'fail' : 'warn',
        code: 'spec-inactive-dir',
        message: `No active modular specifications found in "${specsDirRel}" (${discovered.unmarkedFiles.length} unmarked markdown file(s) ignored).`,
      });
      return {
        status: requiredPolicy ? 'fail' : 'warn',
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
  let overviewContextsMapText = '';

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
    const changelogSection = normalizedStatus !== 'superseded'
      ? findSection(sections, 'changelog', /^##\s+(?:\d+\.\s*)?Spec Changelog\b/i)
      : undefined;
    if (changelogSection) {
      const changelogBody = changelogSection.bodyLines.join('\n');
      const declaredInChangelog = extractDeclaredSpecIds(changelogBody, true);
      let sawStructuredChangelog = false;
      let inChangelogListItem = false;
      let hasUnexpectedChangelogContent = declaredInChangelog.length > 0;
      for (const rawLine of changelogSection.bodyLines) {
        const trimmed = rawLine.trim();
        if (!trimmed || /^<!--[\s\S]*-->$/.test(trimmed) || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          inChangelogListItem = false;
          continue;
        }
        if (/^#{3,6}\s+/.test(trimmed)) {
          hasUnexpectedChangelogContent = true;
          break;
        }
        if (trimmed.startsWith('|')) {
          sawStructuredChangelog = true;
          inChangelogListItem = false;
          continue;
        }
        if (/^(?:[-*]|\d+[.)])\s+/.test(trimmed)) {
          sawStructuredChangelog = true;
          inChangelogListItem = true;
          continue;
        }
        if (inChangelogListItem && /^\s+\S/.test(rawLine)) {
          continue;
        }
        inChangelogListItem = false;
        if (sawStructuredChangelog) {
          hasUnexpectedChangelogContent = true;
          break;
        }
      }
      if (hasUnexpectedChangelogContent) {
        const changelogLine =
          findLineNumber(content, changelogSection.heading) ??
          findLineNumber(content, /^\s*<!--\s*aif:section:changelog\s*-->\s*$/i);
        logDebug('[FIX] Resolved spec-changelog-unexpected-content line', {
          file: rel,
          heading: changelogSection.heading,
          line: changelogLine,
        });
        findings.push({
          level: 'fail',
          file: rel,
          line: changelogLine,
          id: fm?.id,
          code: 'spec-changelog-unexpected-content',
          message: 'Spec Changelog contains subsections, SPEC declarations, or trailing non-changelog content that is excluded from SHA-256 drift checks.',
        });
      }
    }

    if (isOverview) {
      overviewStatus = fm?.status;
      overviewVersion = fm?.version;
      overviewContent = content;
      const contextsMapSec = findSection(sections, 'contexts-map', /Bounded Contexts Map/i);
      overviewContextsMapText = contextsMapSec ? contextsMapSec.bodyLines.join('\n') : '';
    } else {
      const slug = path.basename(absPath, '.md').replace(/^\d+-/, '');
      const extSection = findSection(sections, 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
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
          const invalidCap = !row.capId || !CAP_ID_RE.test(row.capId);
          findings.push({
            level: 'fail',
            file: rel,
            line: row.capId ? findLineNumber(content, row.capId) : undefined,
            id: row.capId ?? fm?.id,
            code: 'spec-malformed-table',
            message: invalidCap
              ? `Layer 3 row has invalid or missing Cap ID "${row.capId ?? ''}" (expected SPEC-<CTX>-CAP-NNN).`
              : `Layer 3 row ${row.capId ?? '(unknown)'} has invalid or missing scope Status tag.`,
          });
        }
      }
      const counts = countScopeTagsFromRows(parsedScope.rows);
      const openQuestionsCount = countOpenQuestions(sections);
      const status = fm?.status ?? 'invalid';

      if (normalizedStatus !== 'superseded') {
        for (const ac of parseAcceptanceCriteriaRows(sections)) {
          allAcRows.push({ file: rel, ...ac });
        }
      } else {
        logDebug('Skipping superseded context ACs in checkSpecs', { file: rel });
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

      if (
        normalizedStatus !== 'superseded' &&
        overviewContent &&
        overviewStatus?.toLowerCase() !== 'superseded' &&
        !containsSpecFilenameToken(overviewContextsMapText || overviewContent, path.basename(absPath))
      ) {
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
  if (overviewContent && discovered.overviewPath && overviewStatus?.toLowerCase() !== 'superseded') {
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
        if (row.capId && CAP_ID_RE.test(row.capId)) {
          if (overviewCaps.has(row.capId)) {
            if ((specIdOwners.get(row.capId)?.length ?? 0) <= 1) {
              findings.push({
                level: 'fail',
                file: overviewRel,
                line: findLineNumber(overviewContent, row.capId),
                id: row.capId,
                code: 'spec-duplicate-id',
                message: `Duplicate capability ID "${row.capId}" in 00-overview.md Master Scope Register.`,
              });
            }
          } else {
            overviewCaps.set(row.capId, { statusTag: row.statusTag, file: overviewRel });
          }
        }
        if (row.malformed) {
          const invalidCap = !row.capId || !CAP_ID_RE.test(row.capId);
          findings.push({
            level: 'fail',
            file: overviewRel,
            line: row.capId ? findLineNumber(overviewContent, row.capId) : undefined,
            id: row.capId,
            code: 'spec-malformed-table',
            message: invalidCap
              ? `Master Scope Register row has invalid or missing Cap ID "${row.capId ?? ''}" (expected SPEC-<CTX>-CAP-NNN).`
              : `Master Scope Register row ${row.capId ?? '(unknown)'} has invalid or missing Status tag.`,
          });
          continue;
        }

        const linkedTokens = extractSpecTokens(row.linkedReqs);
        const missingLinks = linkedTokens.filter(token => !declaredIds.has(token));
        if (missingLinks.length > 0) {
          findings.push({
            level: 'fail',
            file: overviewRel,
            line: row.capId ? findLineNumber(overviewContent, row.capId) : undefined,
            id: row.capId,
            code: 'spec-broken-link',
            message: `Capability ${row.capId ?? '(unknown)'} references undeclared SPEC ID(s): ${missingLinks.join(', ')}.`,
          });
        }

        if (row.statusTag === 'mvp') {
          const hasDeclaredReq = linkedTokens.some(
            token => declaredIds.has(token) && REQ_LIKE_SPEC_ID_RE.test(token),
          );
          const hasDeclaredAc = linkedTokens.some(
            token => declaredIds.has(token) && /^SPEC-[A-Z0-9-]+-AC-\d+$/.test(token),
          );
          if (!hasDeclaredReq || !hasDeclaredAc) {
            findings.push({
              level: 'fail',
              file: overviewRel,
              line: row.capId ? findLineNumber(overviewContent, row.capId) : undefined,
              id: row.capId,
              code: 'spec-mvp-missing-links',
              message: `[MVP] capability ${row.capId ?? '(unknown)'} must link both an existing REQ/INV/NFR and an existing AC in Linked Reqs.`,
            });
          }

          const cleanMilestone = row.targetMilestone.replace(/`/g, '').trim();
          if (roadmapText && cleanMilestone && !/^(TBD|Backlog|Excluded|\[.*\])$/i.test(cleanMilestone)) {
            if (!containsMilestoneToken(roadmapText, cleanMilestone)) {
              findings.push({
                level: 'warn',
                file: overviewRel,
                line: row.capId ? findLineNumber(overviewContent, row.capId) : undefined,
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
              line: row.capId ? findLineNumber(overviewContent, row.capId) : undefined,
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
                line: row.capId ? findLineNumber(overviewContent, row.capId) : undefined,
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
  const contextCapOwners = new Map<string, string[]>();
  for (const absPath of discovered.contextPaths) {
    const rel = normalizeRelPath(canonicalRoot, absPath);
    const meta = fileHashes.get(rel);
    if (!meta || meta.status?.toLowerCase() === 'superseded') continue;
    const content = meta.content;
    const sections = extractSectionsOutsideFences(content);
    const extSection = findSection(sections, 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
    const parsedCtxScope = parseScopeTableRows(extSection, false);
    for (const row of parsedCtxScope.rows) {
      if (!row.capId || !CAP_ID_RE.test(row.capId)) continue;
      const owners = contextCapOwners.get(row.capId) ?? [];
      if (!owners.includes(rel)) {
        contextCapOwners.set(row.capId, [...owners, rel]);
      }
      const overviewCap = overviewCaps.get(row.capId);
      if (overviewCaps.size > 0 && !overviewCap) {
        findings.push({
          level: 'fail',
          file: rel,
          line: findLineNumber(content, row.capId),
          id: row.capId,
          code: 'spec-unknown-cap',
          message: `Context references capability "${row.capId}" not listed in 00-overview.md Master Scope Register.`,
        });
      } else if (overviewCap && row.statusTag && overviewCap.statusTag && overviewCap.statusTag !== row.statusTag) {
        findings.push({
          level: 'fail',
          file: rel,
          line: findLineNumber(content, row.capId),
          id: row.capId,
          code: 'spec-cap-status-mismatch',
          message: `Capability "${row.capId}" status disagrees with 00-overview.md Master Scope Register.`,
        });
      }
    }
  }
  for (const [capId, owners] of contextCapOwners) {
    if (owners.length > 1) {
      findings.push({
        level: 'fail',
        file: owners[0],
        line: findLineNumber(fileHashes.get(owners[0])?.content ?? '', capId),
        id: capId,
        code: 'spec-duplicate-cap-owner',
        message: `Capability "${capId}" is claimed in Layer 3 of multiple active contexts: ${owners.join(', ')}.`,
      });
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

  // Check active plans for missing Spec Context (under required), missing refs, unpinned/invalid metadata, drift, superseded, and draft status.
  const plans: SpecPlanDriftEntry[] = [];
  const planFiles = await collectActivePlanFiles(canonicalRoot, paths);
  const policyGateLevel: 'fail' | 'warn' = requiredPolicy ? 'fail' : 'warn';
  const hasActiveNonSupersededSpecs = [...fileHashes.values()].some(
    v => v.status?.toLowerCase() !== 'superseded',
  );
  if (overviewStatus?.toLowerCase() === 'superseded' && !hasActiveNonSupersededSpecs) {
    findings.push({
      level: policyGateLevel,
      code: 'spec-inactive-dir',
      message: `No active non-superseded specifications remain in "${specsDirRel}".`,
    });
  }
  for (const planFileAbs of planFiles) {
    const planContent = await readTextFile(planFileAbs);
    if (!planContent) continue;
    const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
    const refs = parsePlanSpecContext(planContent);
    const isStandaloneFastOrFix = planFileAbs === paths.planPath || planFileAbs === paths.fixPlanPath;

    if ((requiredPolicy || paths.specPolicy === 'recommended') && !isStandaloneFastOrFix && refs.length === 0 && hasActiveNonSupersededSpecs) {
      findings.push({
        level: requiredPolicy ? 'fail' : 'warn',
        file: planRel,
        code: 'spec-context-missing',
        message: `Plan "${planRel}" is missing ## Spec Context (${requiredPolicy ? 'required' : 'recommended'} by workflow.spec_policy: ${paths.specPolicy}).`,
      });
      continue;
    }

    for (const ref of refs) {
      const refLine =
        findLineNumber(planContent, ref.specFile, { startAfterHeading: /^##\s+Spec Context\b/i, isFilename: true }) ??
        findLineNumber(planContent, /^##\s+Spec Context\b/i);
      const normalizedRef = ref.specFile.replace(/^\.\//, '');
      let current = fileHashes.get(normalizedRef);
      if (!current) {
        const externalResolved = await tryResolveExternalSpec(canonicalRoot, normalizedRef);
        if (externalResolved.ok) {
          current = externalResolved.entry;
          fileHashes.set(normalizedRef, current);
          logDebug('Resolved external active spec reference in checkSpecs', {
            planRel,
            specFile: normalizedRef,
          });
        } else {
          plans.push({
            planFile: planRel,
            specFile: normalizedRef,
            pinnedVersion: ref.pinnedVersion,
            pinnedStatus: ref.pinnedStatus,
            pinnedSha256: ref.pinnedSha256,
            state: 'missing',
          });
          findings.push({
            level: externalResolved.escaped ? 'fail' : policyGateLevel,
            file: planRel,
            line: refLine,
            code: externalResolved.escaped ? 'spec-path-escape' : 'spec-ref-missing',
            message: externalResolved.escaped
              ? `Plan references spec path "${normalizedRef}" outside the project boundary.`
              : `Plan references missing or inactive spec "${normalizedRef}".`,
          });
          continue;
        }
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
      const isVersionStale = Boolean(
        !isSuperseded &&
          !isUnverifiedOrUnpinned &&
          !isMalformedMetadata &&
          !isDrifted &&
          ref.pinnedVersion &&
          current.version &&
          ref.pinnedVersion !== current.version,
      );

      if (isSuperseded) {
        findings.push({
          level: policyGateLevel,
          file: planRel,
          line: refLine,
          code: 'spec-superseded',
          message: `Plan references superseded spec "${normalizedRef}".`,
        });
      }
      if (isUnverifiedOrUnpinned) {
        findings.push({
          level: policyGateLevel,
          file: planRel,
          line: refLine,
          code: 'spec-unpinned',
          message: `Plan reference to "${normalizedRef}" lacks a verified SHA256 pin.`,
        });
      } else if (isMalformedMetadata) {
        findings.push({
          level: policyGateLevel,
          file: planRel,
          line: refLine,
          code: 'spec-context-invalid',
          message: `Plan Spec Context entry for "${normalizedRef}" has incomplete or invalid Version/Status/SHA256 metadata.`,
        });
      }
      if (isDrifted) {
        findings.push({
          level: 'warn',
          file: planRel,
          line: refLine,
          code: 'spec-drift',
          message: `"${normalizedRef}" changed since plan pinned SHA256 ${ref.pinnedSha256!.slice(0, 12)}...`,
        });
      }
      if (isDraft) {
        findings.push({
          level: policyGateLevel,
          file: planRel,
          line: refLine,
          code: 'spec-draft',
          message: `Plan references draft spec "${normalizedRef}".`,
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
        currentVersion: current.version,
        ...(isVersionStale ? { versionStale: true } : {}),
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

async function loadSpecCheckContext(
  projectDir: string,
  specsDirOverride?: string,
): Promise<{
  canonicalRoot: string;
  paths: Awaited<ReturnType<typeof resolveSpecPaths>>;
  specsDirExists: boolean;
  discovered: DiscoveredSpecFiles;
}> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const specsDirExists = await fs.pathExists(paths.specsDir);
  const discovered: DiscoveredSpecFiles = specsDirExists
    ? await discoverSpecFiles(canonicalRoot, paths.specsDir)
    : { contextPaths: [], unmarkedFiles: [], escapedFiles: [] };
  return { canonicalRoot, paths, specsDirExists, discovered };
}

/**
 * Run deterministic read-only specification consistency, coverage, and plan-drift checks.
 */
export async function checkSpecs(projectDir: string, specsDirOverride?: string): Promise<SpecCheckReport> {
  const { canonicalRoot, paths, specsDirExists, discovered } = await loadSpecCheckContext(
    projectDir,
    specsDirOverride,
  );
  return checkSpecsWithContext(canonicalRoot, paths, specsDirExists, discovered);
}

/**
 * Produce a read-only scope & plan-drift summary for `paths.specs`.
 */
export async function getSpecStatus(projectDir: string, specsDirOverride?: string): Promise<SpecStatusReport> {
  const { canonicalRoot, paths, specsDirExists, discovered } = await loadSpecCheckContext(
    projectDir,
    specsDirOverride,
  );
  if (discovered.escapedFiles.length > 0) {
    const escapedRel = normalizeRelPath(canonicalRoot, discovered.escapedFiles[0]);
    logDebug('Escaping spec symlink rejected in getSpecStatus', { file: escapedRel });
    throw new Error(`Spec file "${escapedRel}" resolves via symlink outside project directory.`);
  }
  const check = await checkSpecsWithContext(canonicalRoot, paths, specsDirExists, discovered);

  let overviewId: string | undefined;
  let overviewUpdated: string | undefined;
  let overviewSuperseded = false;
  if (discovered.overviewPath) {
    const content = await readTextFile(discovered.overviewPath);
    const fm = content ? parseSpecFrontmatter(content) : null;
    overviewId = fm?.id;
    overviewUpdated = fm?.updated;
    overviewSuperseded = fm?.status?.toLowerCase() === 'superseded';
  }

  return {
    specsDir: check.specsDir,
    active: Boolean(discovered.overviewPath) && !overviewSuperseded,
    overviewId,
    overviewVersion: check.overviewVersion,
    overviewStatus: check.overviewStatus,
    overviewUpdated,
    contexts: check.contexts,
    plans: check.plans,
  };
}
