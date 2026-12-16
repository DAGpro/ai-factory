import { scanMarkdownLines } from './markdown.js';

export interface RoadmapMilestoneEntry {
  name: string;
  order: number;
  done: boolean;
  line: number;
  rawLine: string;
}

// Top-level milestone checkboxes only; indented sub-checkboxes are tasks/notes, not milestones.
const MILESTONE_CHECKBOX_RE = /^-\s*\[([ xX])\]\s*\*\*(.+?)\*\*\s*(?:[-–—:]\s*)?(.*)$/;
const CODE_PREFIX_RE = /^(?:M\d+|Milestone\s+\d+|Phase\s+\d+|Этап\s+\d+)$/i;

/**
 * Parse milestone checkbox entries from `ROADMAP.md` (`## Milestones` when present,
 * otherwise top-level checklist items outside `## Completed`). Fenced code blocks and
 * HTML comments are examples, not milestones.
 */
export function parseRoadmapMilestones(roadmapText: string): RoadmapMilestoneEntry[] {
  const scanned = scanMarkdownLines(roadmapText);
  const hasMilestonesHeading = scanned.some(
    entry => !entry.inFence && /^##\s+Milestones\b/i.test(entry.outside.trim()),
  );
  const entries: RoadmapMilestoneEntry[] = [];
  let inActiveSection = !hasMilestonesHeading;

  for (const entry of scanned) {
    if (entry.inFence) continue;
    const trimmed = entry.outside.trim();
    if (/^##\s+/.test(trimmed)) {
      if (hasMilestonesHeading) {
        inActiveSection = /^##\s+Milestones\b/i.test(trimmed);
      } else {
        inActiveSection = !/^##\s+(?:Completed|Завершено|Выполнено)\b/i.test(trimmed);
      }
      continue;
    }
    if (!inActiveSection) continue;
    const match = entry.outside.match(MILESTONE_CHECKBOX_RE);
    if (!match) continue;
    entries.push({
      name: match[2].trim(),
      order: entries.length,
      done: match[1].toLowerCase() === 'x',
      line: entry.lineNo,
      rawLine: entry.outside,
    });
  }

  return entries;
}

/**
 * Resolve a milestone label (`Target Milestone` or `--milestone`) against parsed ROADMAP entries.
 * Prefers exact case-insensitive matches, with a unique boundary-aware fallback when a milestone
 * code (e.g. `M1` or `Phase 1`) prefixes a full title like `M1 Foundation` or `Phase 1: Core`.
 */
export function resolveRoadmapMilestone(
  entries: RoadmapMilestoneEntry[],
  rawTarget: string,
): RoadmapMilestoneEntry | undefined {
  const clean = rawTarget.replace(/`/g, '').trim().replace(/^["']|["']$/g, '').trim();
  if (!clean) return undefined;
  const cleanLower = clean.toLowerCase();

  const exact = entries.find(entry => entry.name.toLowerCase() === cleanLower);
  if (exact) return exact;

  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const separatorPattern = CODE_PREFIX_RE.test(clean)
    ? new RegExp(`^${escaped}(?:[:—–-]|\\s+)(?=\\S)`, 'i')
    : new RegExp(`^${escaped}\\s*[:—–-]\\s*\\S`, 'i');
  const prefixed = entries.filter(entry => separatorPattern.test(entry.name));
  return prefixed.length === 1 ? prefixed[0] : undefined;
}

/**
 * Extract `depends on <Milestone>` targets from a milestone line, ignoring trailing `(Specs: ...)`
 * annotations, outer parentheses around `(depends on ...)`, and splitting comma/semicolon-separated
 * dependencies. When `entries` is supplied, full milestone names containing ` - ` / ` — ` are resolved
 * before stripping trailing prose.
 */
export function extractRoadmapMilestoneDependencies(
  rawLine: string,
  entries?: RoadmapMilestoneEntry[],
): string[] {
  const withoutSpecs = rawLine.replace(/\s*\(Specs\s*:[^)]*\)/gi, '');
  const depMatch = withoutSpecs.match(/(\()?\bdepends on\s*:?\s+(.+)$/i);
  if (!depMatch) return [];

  let depClause = depMatch[2];
  if (depMatch[1] === '(') {
    // Balance nested parentheses: `depends on M1 (Core)` must keep the full milestone name.
    let depth = 1;
    let end = -1;
    for (let i = 0; i < depClause.length; i += 1) {
      if (depClause[i] === '(') depth += 1;
      else if (depClause[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end >= 0) depClause = depClause.slice(0, end);
  }
  const stripOuterParens = (value: string): string => {
    const trimmed = value.trim();
    return trimmed.length > 2 && trimmed.startsWith('(') && trimmed.endsWith(')')
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  };
  depClause = stripOuterParens(depClause);
  const cleanClause = depClause.replace(/[;.,:]+$/, '').trim();
  if (!cleanClause) return [];
  if (entries && resolveRoadmapMilestone(entries, cleanClause)) {
    return [cleanClause];
  }

  // Split on comma/semicolon only at top level so `M1 (Core, Auth)` stays one dependency.
  const topLevelParts: string[] = [];
  {
    let current = '';
    let depth = 0;
    for (const ch of depClause) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      if ((ch === ',' || ch === ';') && depth === 0) {
        topLevelParts.push(current);
        current = '';
        continue;
      }
      current += ch;
    }
    topLevelParts.push(current);
  }
  return topLevelParts
    .map(rawPart => {
      const part = rawPart.trim().replace(/[;.,:]+$/, '').trim();
      if (!part) return '';
      if (entries && resolveRoadmapMilestone(entries, part)) {
        return part;
      }
      return part.replace(/\s+[—–-]\s+.*$/, '').replace(/[;.,:]+$/, '').trim();
    })
    .filter(Boolean);
}
