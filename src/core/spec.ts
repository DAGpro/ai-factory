export type {
  ParsedPlanSpecRef,
  SpecCheckReport,
  SpecContextSummary,
  SpecFinding,
  SpecFrontmatter,
  SpecHashEntry,
  SpecPaths,
  SpecPinEntry,
  SpecPinReport,
  SpecPinSkippedEntry,
  SpecPlanDriftEntry,
  SpecPolicy,
  SpecStatusReport,
  SpecTraceCapabilityEntry,
  SpecTraceReport,
  TraceCoverageState,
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
export { pinPlanSpecContext } from './spec/pin.js';
