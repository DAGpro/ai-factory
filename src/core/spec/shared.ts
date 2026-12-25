// Public API facade for the spec subsystem. The implementations live in focused modules and
// internal modules import them directly; only the `src/core/spec.ts` barrel and external
// consumers (tests) go through this file.
export { logDebug } from './log.js';
export {
  compareCodePoints,
  countMarkerOccurrences,
  extractSectionsOutsideFences,
  findLineNumber,
  findSection,
  parseMarkdownTables,
  scanMarkdownLines,
  splitFencedSegments,
  stripBomAndNormalizeLf,
  stripFencedCodeBlocks,
} from './markdown.js';
export {
  NFR_SPEC_ID_RE,
  REQ_LIKE_SPEC_ID_RE,
  SHA256_HEX_RE,
  SPEC_ID_EXACT_RE,
  TRACE_REQ_LIKE_SPEC_ID_RE,
  extractSpecTokens,
  isAcId,
  isCapId,
  isExtId,
} from './ids.js';
export { assertBoundedPath, isInsideProject, normalizeRelPath } from './paths.js';
export {
  TASK_HEADING_RE,
  findPlanLeakLineInContent,
  findPlanLeakLocation,
  findSpecContextSectionLines,
  formatScopeLeakMessage,
  parsePlanSpecContext,
  readPlanAndPhaseTokens,
} from './plan-scan.js';
export type { PlanScopeLeak } from './plan-scan.js';
export { collectActivePlanFiles, evaluatePlanSpecPinRef, readTextFilesMap } from './plan-scan.js';
export type { EvaluatedPlanSpecPin } from './plan-scan.js';
export {
  collectScopeTokenBuckets,
  countScopeTagsFromRows,
  findPlanGuardrailMismatches,
  findPlanScopeLeaks,
  parseScopeTableRows,
  resolveColumnIndex,
  resolveScopeRowLinks,
} from './scope.js';
export type { PlanGuardrailMismatch, ResolvedScopeRowLinks, ScopeTokenBuckets } from './scope.js';
export { findMalformedAcceptanceCriteriaRows, parseAcceptanceCriteriaRows } from './scope.js';
export type { MalformedAcceptanceCriteriaRow } from './scope.js';
export {
  computeSpecHash,
  extractNormativeSpecBody,
  isChangelogHeading,
  isContextsMapHeading,
  normalizeSpecForHash,
  stripYamlInlineComment,
} from './hashing.js';
export {
  SPEC_MODULAR_MARKER,
  VALID_SPEC_STATUSES,
  detectDependencyCycles,
  isActiveSpecContent,
  isOverviewSpecFile,
  parseSpecFrontmatter,
} from './frontmatter.js';
export {
  assertDiscoveredSpecsReadable,
  discoverSpecFiles,
  hashSpecFiles,
  resolveSpecInputPath,
  resolveSpecPaths,
  resolveSpecProjectRoot,
} from './discovery.js';
export {
  countOpenQuestions,
  extractDeclaredSpecIds,
  findUnpinnedTransitiveDependencies,
  parseContextFileToIdMap,
} from './declarations.js';
export type { UnpinnedSpecDependency } from './declarations.js';
export { resolveExternalSpecFile, tryResolveExternalSpec } from './external.js';
export type { ExternalSpecResolution } from './external.js';
