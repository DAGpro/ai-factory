export type {
  ParsedPlanSpecRef,
  SpecCheckReport,
  SpecContextSummary,
  SpecFinding,
  SpecFindingCode,
  SpecFrontmatter,
  SpecHashEntry,
  SpecImpactReport,
  SpecPaths,
  SpecPinCheckIssue,
  SpecPinCheckReport,
  SpecPinEntry,
  SpecPinReport,
  SpecPinSkippedEntry,
  SpecPinWarning,
  SpecPinWarningCode,
  SpecPlanDriftEntry,
  SpecPolicy,
  SpecStatusReport,
  SpecTraceCapabilityEntry,
  SpecTraceMilestoneSummary,
  SpecTraceReport,
  SpecTraceWarning,
  SpecTraceWarningCode,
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
  resolveSpecInputPath,
  resolveSpecPaths,
  resolveSpecProjectRoot,
} from './spec/shared.js';

export {
  SPEC_FINDING_CODES,
  SPEC_PIN_WARNING_CODES,
  SPEC_TRACE_WARNING_CODES,
} from './spec/types.js';

export { checkSpecs, getSpecStatus } from './spec/check.js';
export { traceSpecs } from './spec/trace.js';
export { checkPlanSpecPins, pinPlanSpecContext } from './spec/pin.js';
export { analyzeSpecImpact } from './spec/impact.js';
