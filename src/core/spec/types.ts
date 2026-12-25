export type SpecPolicy = 'optional' | 'recommended' | 'required';

export interface SpecPaths {
  specsDir: string;
  roadmapPath: string;
  planPath: string;
  fixPlanPath: string;
  plansDir: string;
  specPolicy: SpecPolicy;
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
  line?: number;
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
  currentVersion?: string;
  versionStale?: boolean;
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

export type TraceCoverageState =
  | 'covered'
  | 'partial'
  | 'unlinked'
  | 'reserved'
  | 'deferred'
  | 'excluded'
  | 'leaked'
  | 'unknown';

export type TraceImplementationState = 'done' | 'in-progress' | 'planned' | 'unplanned';

export interface SpecTraceCapabilityEntry {
  capId: string;
  context: string;
  item: string;
  statusTag: 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null;
  targetMilestone: string;
  linkedReqs: string[];
  linkedAcs: string[];
  missingReqs: string[];
  missingAcs: string[];
  plans: string[];
  leakedInPlans: string[];
  coverage: TraceCoverageState;
  implementationState?: TraceImplementationState;
}

export interface SpecTraceMilestoneSummary {
  milestone: string;
  total: number;
  covered: number;
  partial: number;
  unlinked: number;
  reserved: number;
  deferred: number;
  excluded: number;
  leaked: number;
}

export interface SpecTraceReport {
  status: 'pass' | 'warn' | 'fail';
  hasGaps: boolean;
  specsDir: string;
  active: boolean;
  specPolicy: SpecPolicy;
  capabilities: SpecTraceCapabilityEntry[];
  orphanAcs: string[];
  summary: {
    total: number;
    mvpCovered: number;
    mvpPartial: number;
    mvpUnlinked: number;
    extCovered: number;
    extReserved: number;
    extUnlinked: number;
    leaked: number;
    byMilestone?: SpecTraceMilestoneSummary[];
  };
}

export interface SpecPinCheckIssue {
  planFile: string;
  specFile?: string;
  state: 'missing-context' | 'drift' | 'missing' | 'draft' | 'superseded' | 'unpinned' | 'invalid' | 'version-stale';
  message: string;
}

export interface SpecPinCheckReport {
  status: 'pass' | 'fail';
  specsDir: string;
  checkedPlans: string[];
  issues: SpecPinCheckIssue[];
}

export interface SpecImpactReport {
  target: string;
  specsDir: string;
  found: boolean;
  matchedArtifacts: Array<{ file: string; id?: string; status?: string }>;
  dependentArtifacts: Array<{ file: string; id?: string; status?: string }>;
  affectedCapabilities: string[];
  affectedRequirements: string[];
  affectedAcs: string[];
  affectedPlans: string[];
}

export interface SpecPinEntry {
  file: string;
  id?: string;
  version: string;
  status: string;
  sha256: string;
}

export interface SpecPinSkippedEntry {
  file: string;
  reason: 'missing-or-inactive' | 'superseded';
}

export interface SpecPinReport {
  planFile: string;
  dryRun: boolean;
  updated: boolean;
  pinned: SpecPinEntry[];
  skipped: SpecPinSkippedEntry[];
  specContextBlock: string;
}

export interface MarkdownSection {
  heading: string;
  tag?: string;
  bodyLines: string[];
}

export interface MarkdownTable {
  headers: string[];
  rows: string[][];
}

export interface ScopeRow {
  capId?: string;
  contextName: string;
  itemName: string;
  statusTag: 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null;
  linkedReqs: string;
  extensionContract: string;
  targetMilestone: string;
  malformed: boolean;
}
