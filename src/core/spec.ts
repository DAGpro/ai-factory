export type {
  ParsedPlanSpecRef,
  SpecCheckReport,
  SpecContextSummary,
  SpecFinding,
  SpecFrontmatter,
  SpecHashEntry,
  SpecImpactReport,
  SpecPaths,
  SpecPinCheckIssue,
  SpecPinCheckReport,
  SpecPinEntry,
  SpecPinReport,
  SpecPinSkippedEntry,
  SpecPlanDriftEntry,
  SpecPolicy,
  SpecStatusReport,
  SpecTraceCapabilityEntry,
  SpecTraceMilestoneSummary,
  SpecTraceReport,
  TraceCoverageState,
  TraceImplementationState,
} from './spec/types.js';

export {
  compareCodePoints,
  computeSpecHash,
  detectDependencyCycles,
  hashSpecFiles,
  isActiveSpecContent,
  isInsideProject,
  normalizeSpecForHash,
  parsePlanSpecContext,
  parseSpecFrontmatter,
  resolveSpecPaths,
} from './spec/shared.js';

export { checkSpecs, getSpecStatus } from './spec/check.js';
export { traceSpecs } from './spec/trace.js';
export { checkPlanSpecPins, pinPlanSpecContext } from './spec/pin.js';
export { analyzeSpecImpact } from './spec/impact.js';
