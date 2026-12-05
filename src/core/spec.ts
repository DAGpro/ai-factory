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
  pinnedStatus?: string;
  currentStatus?: string;
  pinnedSha256?: string;
  currentSha256?: string;
  state: 'ok' | 'drift' | 'missing' | 'draft' | 'superseded';
}

export interface SpecCheckReport {
  status: 'pass' | 'warn' | 'fail';
  specsDir: string;
  overviewStatus?: string;
  overviewVersion?: string;
  contexts: SpecContextSummary[];
  findings: SpecFinding[];
  driftedPlans: SpecPlanDriftEntry[];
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

const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';
const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);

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

function isInsideProject(canonicalProjectDir: string, candidate: string): boolean {
  const relative = path.relative(canonicalProjectDir, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function countMarkerOccurrences(content: string, marker: string): number {
  let count = 0;
  let index = 0;
  while (true) {
    const found = content.indexOf(marker, index);
    if (found < 0) break;
    count += 1;
    index = found + marker.length;
  }
  return count;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return [value.trim()];
  }
  return [];
}

/**
 * Parse YAML frontmatter from a markdown specification file.
 */
export function parseSpecFrontmatter(content: string): SpecFrontmatter | null {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return null;
  }

  const endIndex = normalized.indexOf('\n---\n', 4);
  const endAtEof = endIndex < 0 && normalized.endsWith('\n---') ? normalized.length - 4 : endIndex;
  if (endAtEof < 0) {
    return null;
  }

  const rawYaml = normalized.slice(4, endAtEof);
  try {
    const parsed = parseYaml(rawYaml) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    return {
      id: typeof parsed.id === 'string' ? parsed.id.trim() : undefined,
      type: typeof parsed.type === 'string' ? parsed.type.trim() : undefined,
      status: typeof parsed.status === 'string' ? parsed.status.trim() : undefined,
      version: typeof parsed.version === 'string' ? parsed.version.trim() : undefined,
      updated: typeof parsed.updated === 'string' ? parsed.updated.trim() : undefined,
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
 * exact single `<!-- aif:spec-mode:modular -->` marker AND YAML frontmatter `type: spec`.
 */
export function isActiveSpecContent(content: string): boolean {
  const frontmatter = parseSpecFrontmatter(content);
  if (!frontmatter || frontmatter.type?.toLowerCase() !== 'spec') {
    return false;
  }
  return countMarkerOccurrences(content, SPEC_MODULAR_MARKER) === 1;
}

/**
 * Strip volatile metadata (`version`, `updated`, `affects`, `owners`), `Spec Changelog` sections,
 * and HTML comments, and normalize to LF with trimmed line endings and a single trailing newline.
 */
export function normalizeSpecForHash(content: string): string {
  let text = content.replace(/\r\n/g, '\n');

  if (text.startsWith('---\n')) {
    const endIndex = text.indexOf('\n---\n', 4);
    if (endIndex >= 0) {
      const fmLines = text.slice(4, endIndex).split('\n');
      const keptLines: string[] = [];
      let skippingList = false;

      for (const line of fmLines) {
        const keyMatch = line.match(/^([A-Za-z0-9_.-]+):/);
        if (keyMatch) {
          const key = keyMatch[1].toLowerCase();
          skippingList = VOLATILE_FRONTMATTER_KEYS.has(key);
          if (!skippingList) {
            keptLines.push(line);
          }
          continue;
        }
        if (skippingList && /^\s+-\s+/.test(line)) {
          continue;
        }
        skippingList = false;
        keptLines.push(line);
      }

      text = `---\n${keptLines.join('\n')}\n---\n${text.slice(endIndex + 5)}`;
    }
  }

  // Remove the non-normative Spec Changelog section up to the next level-2 heading or EOF.
  text = text.replace(/^##\s+(?:\d+\.\s*)?Spec Changelog\b[\s\S]*?(?=^##\s|(?![\s\S]))/gm, '');

  // Strip HTML comments while preserving structural line ordering.
  text = text.replace(/<!--[\s\S]*?-->/g, '');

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
  const resolveBounded = (relOrAbs: string, label: string): string => {
    const abs = path.resolve(canonicalRoot, relOrAbs);
    if (!isInsideProject(canonicalRoot, abs)) {
      throw new Error(`Configured ${label} path "${relOrAbs}" escapes project directory "${canonicalRoot}".`);
    }
    return abs;
  };

  return {
    specsDir: resolveBounded(chosenSpecs, 'paths.specs'),
    roadmapPath: resolveBounded(roadmapRel, 'paths.roadmap'),
    planPath: resolveBounded(planRel, 'paths.plan'),
    plansDir: resolveBounded(plansRel, 'paths.plans'),
  };
}

async function discoverSpecFiles(specsDir: string): Promise<{ overviewPath?: string; contextPaths: string[]; unmarkedFiles: string[] }> {
  if (!await fs.pathExists(specsDir)) {
    return { contextPaths: [], unmarkedFiles: [] };
  }

  const entries = await fs.readdir(specsDir, { withFileTypes: true });
  const mdFiles = entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b));

  let overviewPath: string | undefined;
  const contextPaths: string[] = [];
  const unmarkedFiles: string[] = [];

  for (const name of mdFiles) {
    const absPath = path.join(specsDir, name);
    const content = await readTextFile(absPath);
    if (content === null) continue;

    if (name === '00-overview.md') {
      if (isActiveSpecContent(content)) {
        overviewPath = absPath;
      } else {
        unmarkedFiles.push(absPath);
      }
      continue;
    }

    if (/^\d{2}-.+\.md$/.test(name) && isActiveSpecContent(content)) {
      contextPaths.push(absPath);
    } else if (!isActiveSpecContent(content)) {
      unmarkedFiles.push(absPath);
    } else {
      contextPaths.push(absPath);
    }
  }

  return { overviewPath, contextPaths, unmarkedFiles };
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
      targets.push(abs);
    }
  } else {
    const discovered = await discoverSpecFiles(paths.specsDir);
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

function countScopeTags(content: string): { mvp: number; ext: number; backlog: number; outOfScope: number } {
  const lines = content.split(/\r?\n/);
  let mvp = 0;
  let ext = 0;
  let backlog = 0;
  let outOfScope = 0;
  let inScopeSection = false;

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      inScopeSection = /Master Scope Register|Layer 3\s*[—-]\s*Extensions/i.test(line);
      continue;
    }
    if (!inScopeSection || !line.trim().startsWith('|')) continue;
    if (/^\|\s*---/.test(line.trim())) continue;
    if (line.includes('`[MVP]`') || /\|\s*\[MVP\]\s*\|/.test(line)) mvp += 1;
    else if (line.includes('`[Backlog + extension point]`') || /\|\s*\[Backlog \+ extension point\]\s*\|/.test(line)) ext += 1;
    else if (line.includes('`[Backlog]`') || /\|\s*\[Backlog\]\s*\|/.test(line)) backlog += 1;
    else if (line.includes('`[Out of Scope]`') || /\|\s*\[Out of Scope\]\s*\|/.test(line)) outOfScope += 1;
  }

  return { mvp, ext, backlog, outOfScope };
}

function countOpenQuestions(content: string): number {
  const match = content.match(/^##\s+(?:\d+\.\s*)?Open Questions[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (!match) return 0;

  let count = 0;
  for (const raw of match[1].split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('-')) continue;
    const body = trimmed.replace(/^-\s*/, '').trim();
    if (!body || /^(\[?none\]?|нет|n\/a|—|-)$/i.test(body)) continue;
    count += 1;
  }
  return count;
}

function extractDeclaredSpecIds(content: string): string[] {
  const ids: string[] = [];
  const regex = /^(?:-\s*|\|\s*)`(SPEC-[A-Z0-9-]+-(?:CAP|REQ|INV|NFR|EXT|AC)-\d+|SPEC-NFR-(?:[A-Z0-9]+-)?\d+)`/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    ids.push(match[1]);
  }
  return ids;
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
  return planFiles.sort((a, b) => a.localeCompare(b));
}

function parsePlanSpecContext(planContent: string): Array<{ specFile: string; pinnedStatus?: string; pinnedSha256?: string }> {
  const match = planContent.match(/^##\s+Spec Context[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (!match) return [];

  const refs: Array<{ specFile: string; pinnedStatus?: string; pinnedSha256?: string }> = [];
  for (const line of match[1].split(/\r?\n/)) {
    const bullet = line.match(/^\s*-\s+`([^`]+\.md)`\s*\(([^)]+)\)/);
    if (!bullet) continue;
    const specFile = bullet[1].replaceAll('\\', '/');
    const meta = bullet[2];
    const statusMatch = meta.match(/Status:\s*([A-Za-z0-9_-]+)/i);
    const shaMatch = meta.match(/SHA256:\s*([a-f0-9]{64})/i);
    refs.push({
      specFile,
      pinnedStatus: statusMatch?.[1]?.toLowerCase(),
      pinnedSha256: shaMatch?.[1]?.toLowerCase(),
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
      driftedPlans: [],
    };
  }

  const discovered = await discoverSpecFiles(paths.specsDir);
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

  if (!discovered.overviewPath) {
    findings.push({
      level: 'fail',
      code: 'spec-overview-missing',
      message: `Active 00-overview.md not found in "${specsDirRel}".`,
    });
  }

  const allSpecPaths = [...(discovered.overviewPath ? [discovered.overviewPath] : []), ...discovered.contextPaths];
  const fileHashes = new Map<string, { sha256: string; status?: string; id?: string; version?: string; content: string }>();
  const idOwners = new Map<string, string[]>();
  const specIdOwners = new Map<string, string[]>();
  const frontmatterGraph = new Map<string, SpecFrontmatter>();

  let overviewStatus: string | undefined;
  let overviewVersion: string | undefined;
  let overviewContent = '';

  for (const absPath of allSpecPaths) {
    const rel = normalizeRelPath(canonicalRoot, absPath);
    const content = await readTextFile(absPath);
    if (content === null) continue;

    const fm = parseSpecFrontmatter(content);
    const sha256 = computeSpecHash(content);
    fileHashes.set(rel, { sha256, status: fm?.status, id: fm?.id, version: fm?.version, content });

    if (fm?.id) {
      idOwners.set(fm.id, [...(idOwners.get(fm.id) ?? []), rel]);
      frontmatterGraph.set(fm.id, fm);
    } else {
      findings.push({ level: 'fail', file: rel, code: 'spec-missing-id', message: 'Missing frontmatter id.' });
    }

    for (const specId of extractDeclaredSpecIds(content)) {
      specIdOwners.set(specId, [...(specIdOwners.get(specId) ?? []), rel]);
    }

    if (absPath === discovered.overviewPath) {
      overviewStatus = fm?.status;
      overviewVersion = fm?.version;
      overviewContent = content;
    } else {
      const slug = path.basename(absPath, '.md').replace(/^\d{2}-/, '');
      const counts = countScopeTags(content);
      const openQuestionsCount = countOpenQuestions(content);
      const status = fm?.status ?? 'draft';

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

      if (status.toLowerCase() === 'accepted' && openQuestionsCount > 0) {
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

  for (const [id, fm] of frontmatterGraph) {
    for (const ref of [...fm.depends_on, ...fm.affects]) {
      if (!frontmatterGraph.has(ref)) {
        findings.push({
          level: 'warn',
          id,
          code: 'spec-unknown-link',
          message: `Frontmatter link "${ref}" on "${id}" does not match any spec artifact in ${specsDirRel}.`,
        });
      }
    }
  }

  // Validate Master Scope Register links and Target Milestones against ROADMAP.md.
  if (overviewContent) {
    const roadmapText = await readTextFile(paths.roadmapPath);
    const lines = overviewContent.split(/\r?\n/);
    let inScopeRegister = false;
    let hasLinkedReqsCol = false;

    for (const line of lines) {
      if (/^##\s+/.test(line)) {
        inScopeRegister = /Master Scope Register/i.test(line);
        hasLinkedReqsCol = false;
        continue;
      }
      if (!inScopeRegister || !line.trim().startsWith('|')) continue;
      if (/Linked Reqs/i.test(line)) {
        hasLinkedReqsCol = true;
        continue;
      }
      if (/^\|\s*---/.test(line.trim())) continue;

      const cells = line.split('|').slice(1, -1).map(c => c.trim());
      if (hasLinkedReqsCol && cells.length >= 7) {
        const [capCell, , , statusCell, linkedCell, , milestoneCell] = cells;
        const cleanStatus = statusCell.replace(/`/g, '');
        if (cleanStatus === '[MVP]') {
          if (!/SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR)-\d+/.test(linkedCell) || !/SPEC-[A-Z0-9-]+-AC-\d+/.test(linkedCell)) {
            findings.push({
              level: 'fail',
              file: normalizeRelPath(canonicalRoot, discovered.overviewPath!),
              id: capCell.replace(/`/g, ''),
              code: 'spec-mvp-missing-links',
              message: `[MVP] capability ${capCell} must link both a REQ/INV/NFR and an AC in Linked Reqs.`,
            });
          }
          const cleanMilestone = milestoneCell.replace(/`/g, '').trim();
          if (roadmapText && cleanMilestone && !/^(TBD|Backlog|Excluded|\[.*\])$/i.test(cleanMilestone)) {
            if (!roadmapText.includes(cleanMilestone)) {
              findings.push({
                level: 'warn',
                file: normalizeRelPath(canonicalRoot, discovered.overviewPath!),
                id: capCell.replace(/`/g, ''),
                code: 'spec-roadmap-mismatch',
                message: `Target Milestone "${cleanMilestone}" for ${capCell} was not found in ROADMAP.md.`,
              });
            }
          }
        } else if (cleanStatus === '[Backlog + extension point]' && !/SPEC-[A-Z0-9-]+-EXT-\d+/.test(linkedCell)) {
          findings.push({
            level: 'fail',
            file: normalizeRelPath(canonicalRoot, discovered.overviewPath!),
            id: capCell.replace(/`/g, ''),
            code: 'spec-ext-missing-links',
            message: `[Backlog + extension point] capability ${capCell} must reference a SPEC-*-EXT-* contract in Linked Reqs.`,
          });
        }
      }
    }
  }

  // Check active plans for spec-drift and draft status.
  const driftedPlans: SpecPlanDriftEntry[] = [];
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
        const entry: SpecPlanDriftEntry = {
          planFile: planRel,
          specFile: normalizedRef,
          pinnedStatus: ref.pinnedStatus,
          pinnedSha256: ref.pinnedSha256,
          state: 'missing',
        };
        driftedPlans.push(entry);
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-drift',
          message: `Plan references missing spec "${normalizedRef}".`,
        });
        continue;
      }

      const currentStatus = current.status?.toLowerCase();
      if (currentStatus === 'superseded') {
        driftedPlans.push({
          planFile: planRel,
          specFile: normalizedRef,
          pinnedStatus: ref.pinnedStatus,
          currentStatus,
          pinnedSha256: ref.pinnedSha256,
          currentSha256: current.sha256,
          state: 'superseded',
        });
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-superseded',
          message: `Plan references superseded spec "${normalizedRef}".`,
        });
      } else if (ref.pinnedSha256 && ref.pinnedSha256 !== current.sha256) {
        driftedPlans.push({
          planFile: planRel,
          specFile: normalizedRef,
          pinnedStatus: ref.pinnedStatus,
          currentStatus,
          pinnedSha256: ref.pinnedSha256,
          currentSha256: current.sha256,
          state: 'drift',
        });
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-drift',
          message: `WARN [spec-drift]: "${normalizedRef}" changed since plan pinned SHA256 ${ref.pinnedSha256.slice(0, 12)}...`,
        });
      } else if (currentStatus === 'draft') {
        driftedPlans.push({
          planFile: planRel,
          specFile: normalizedRef,
          pinnedStatus: ref.pinnedStatus,
          currentStatus,
          pinnedSha256: ref.pinnedSha256,
          currentSha256: current.sha256,
          state: 'draft',
        });
        findings.push({
          level: 'warn',
          file: planRel,
          code: 'spec-draft',
          message: `WARN [spec-draft]: Plan references draft spec "${normalizedRef}".`,
        });
      } else {
        driftedPlans.push({
          planFile: planRel,
          specFile: normalizedRef,
          pinnedStatus: ref.pinnedStatus,
          currentStatus,
          pinnedSha256: ref.pinnedSha256,
          currentSha256: current.sha256,
          state: 'ok',
        });
      }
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
    driftedPlans,
  };
}

/**
 * Produce a read-only scope & plan-drift summary for `paths.specs`.
 */
export async function getSpecStatus(projectDir: string, specsDirOverride?: string): Promise<SpecStatusReport> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const discovered = await discoverSpecFiles(paths.specsDir);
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
    plans: check.driftedPlans,
  };
}
