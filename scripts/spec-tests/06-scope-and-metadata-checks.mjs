import { createLineDiagDir } from './spec-test-fixtures.mjs';
// Split from scripts/test-aif-spec.mjs: original lines 4904-5884.
export async function runPart6(ctx) {
  const { ROOT_DIR, TEMP_DIR, analyzeSpecImpact, assert, assertMatchesSchema, checkPlanSpecPins, checkSpecs, computeSpecHash, execFileSync, expectNoFinding, extractSectionsOutsideFences, findFinding: findFindingShared, findLineNumber, findMalformedAcceptanceCriteriaRows, fs, parseAcceptanceCriteriaRows, parseCliJson, path, pinPlanSpecContext, read, runSpecCliInProcess, traceSpecs, ensurePlansDir, ensureSpecProject, ensureSpecsDir, writeConfig, writePlanFile, writeRoadmap, writeSpecFile, assertSkillAuthorizesSpecTooling } = ctx;
  const lineDiagDir = createLineDiagDir(ctx, 'line-diagnostics');
  const reportSchema = JSON.parse(read('schemas/spec-reports.schema.json'));
  writeSpecFile(lineDiagDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## Layer 3 — Extensions
| Bad | Columns |
|---|---|
| x | y |

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
<!-- SPEC-CORE-AC-001 in comment -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-999\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## Open Questions
- Unresolved question?
`);
  fs.writeFileSync(
    path.join(lineDiagDir, '.ai-factory/plans/no-ctx.md'),
    '# Missing Spec Context Plan\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001\n',
  );
  const lineDiagReport = await checkSpecs(lineDiagDir);
  const findFinding = (code, fileSuffix) =>
    findFindingShared(lineDiagReport, code, f => !fileSuffix || f.file?.endsWith(fileSuffix));

  const malformedOverview = findFinding('spec-malformed-table', '00-overview.md');
  assert.equal(malformedOverview?.line, 13, `Expected overview malformed-table line 13, got ${malformedOverview?.line}`);
  const malformedExt = findFinding('spec-malformed-table', '01-core.md');
  assert.equal(malformedExt?.line, 11, `Expected context malformed-table line 11, got ${malformedExt?.line}`);
  const openQFinding = findFinding('spec-accepted-open-questions', '01-core.md');
  assert.equal(openQFinding?.line, 23, `Expected open-questions line 23, got ${openQFinding?.line}`);
  const unindexedFinding = findFinding('spec-unindexed-context', '01-core.md');
  assert.equal(unindexedFinding?.line, 7, `Expected unindexed-context line 7, got ${unindexedFinding?.line}`);
  const acBrokenFinding = findFinding('spec-broken-link', '01-core.md');
  assert.equal(acBrokenFinding?.line, 21, `Expected AC broken-link at line 21 (skipping HTML comment on line 20), got ${acBrokenFinding?.line}`);
  const ctxMissingFinding = findFinding('spec-context-missing', 'no-ctx.md');
  assert.ok(ctxMissingFinding, 'Expected spec-context-missing finding');
  assert.equal(ctxMissingFinding?.line, undefined, `File-level spec-context-missing must omit line, got ${ctxMissingFinding?.line}`);

  // (q) analyzeSpecImpact matches plan body tokens when plan has no ## Spec Context and validates in-process CLI JSON
  const impactNoCtx = await analyzeSpecImpact(lineDiagDir, 'SPEC-CORE-REQ-001');
  assert.equal(impactNoCtx.found, true);
  assert.ok(impactNoCtx.affectedPlans.includes('.ai-factory/plans/no-ctx.md'));
  const lineDiagJsonRes = await runSpecCliInProcess(lineDiagDir, ['check', '--json']);
  assert.equal(lineDiagJsonRes.status, 1);
  assertMatchesSchema(parseCliJson(lineDiagJsonRes, 'spec check --json'), reportSchema.$defs.SpecCheckReport, reportSchema.$defs, 'SpecCheckReport.lineDiagnostics');

  // (r) parsePlanSpecContext ignores HTML-commented spec bullets inside ## Spec Context,
  //     and frontmatter graph findings report file & line
  const fmLineDir = path.join(TEMP_DIR, 'fm-graph-lines');
  ensureSpecProject(fmLineDir);
  writeSpecFile(fmLineDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(fmLineDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
depends_on:
  - spec-missing-dep
  - spec-old
affects:
  - spec-missing-affect
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeSpecFile(fmLineDir, '02-old.md', `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-old]
---
<!-- aif:spec-mode:modular -->
`);
  writePlanFile(fmLineDir, 'commented-ref.md', `# Plan

## Spec Context
Specs:
<!--
- \`.ai-factory/specs/99-ghost.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
-->
<!-- - \`.ai-factory/specs/98-ghost.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified) -->
- \`.ai-factory/specs/01-core.md\` (Version: 1.0.0, Status: accepted, SHA256: ${computeSpecHash(fs.readFileSync(path.join(fmLineDir, '.ai-factory/specs/01-core.md'), 'utf8'))})
`);
  const fmCheck = await checkSpecs(fmLineDir);
  assert.ok(
    !fmCheck.findings.some(f => f.message.includes('99-ghost.md') || f.message.includes('98-ghost.md')),
    `Commented spec bullets in ## Spec Context must be ignored, got: ${JSON.stringify(fmCheck.findings)}`,
  );
  const unkDep = fmCheck.findings.find(f => f.code === 'spec-unknown-dependency');
  assert.equal(unkDep?.file, '.ai-factory/specs/01-core.md');
  assert.equal(unkDep?.line, 7);
  const supDep = fmCheck.findings.find(f => f.code === 'spec-depends-on-superseded');
  assert.equal(supDep?.file, '.ai-factory/specs/01-core.md');
  assert.equal(supDep?.line, 8);
  const unkAffect = fmCheck.findings.find(f => f.code === 'spec-unknown-link');
  assert.equal(unkAffect?.file, '.ai-factory/specs/01-core.md');
  assert.equal(unkAffect?.line, 10);
  const invSup = fmCheck.findings.find(f => f.code === 'spec-invalid-supersedes');
  assert.equal(invSup?.file, '.ai-factory/specs/02-old.md');
  assert.equal(invSup?.line, 6);

  // (s) spec-duplicate-artifact-id, spec-duplicate-id, spec-dependency-cycle file/line anchors & YAML comment skipping in findFrontmatterFieldLine
  const dupCycleDir = path.join(TEMP_DIR, 'dup-cycle-lines');
  ensureSpecsDir(dupCycleDir);
  writeSpecFile(dupCycleDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(dupCycleDir, '01-a.md', `---
id: spec-a
type: spec
status: accepted
version: 1.0.0
depends_on: # spec-b
  - spec-b
  - spec-missing-after-comment
---
<!-- aif:spec-mode:modular -->
- \`SPEC-A-REQ-001\` [MVP]: Rule A.
`);
  writeSpecFile(dupCycleDir, '02-b.md', `---
id: spec-b
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-a]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-A-REQ-001\` [MVP]: Duplicate REQ.
`);
  writeSpecFile(dupCycleDir, '03-c.md', `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  writeSpecFile(dupCycleDir, '04-d.md', `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  const dupCycleCheck = await checkSpecs(dupCycleDir);
  const dupArtifact = dupCycleCheck.findings.find(f => f.code === 'spec-duplicate-artifact-id');
  assert.equal(dupArtifact?.file, '.ai-factory/specs/03-c.md');
  assert.equal(dupArtifact?.line, 2);
  const dupSpecId = dupCycleCheck.findings.find(f => f.code === 'spec-duplicate-id');
  assert.equal(dupSpecId?.file, '.ai-factory/specs/01-a.md');
  assert.equal(dupSpecId?.line, 11);
  const depCycle = dupCycleCheck.findings.find(f => f.code === 'spec-dependency-cycle');
  assert.equal(depCycle?.file, '.ai-factory/specs/01-a.md');
  assert.equal(depCycle?.line, 7, `YAML inline comment on line 6 must be skipped so cycle points to line 7, got ${depCycle?.line}`);
  const unkAfterComment = dupCycleCheck.findings.find(f => f.code === 'spec-unknown-dependency');
  assert.equal(unkAfterComment?.file, '.ai-factory/specs/01-a.md');
  assert.equal(unkAfterComment?.line, 8);

  // (t) Inline <!-- aif:section:changelog --> and <!-- aif:section:contexts-map --> on H2 headings
  //     strip changelog and normalize contexts-map status in shared.ts (ignoring backticked markers)
  const inlineHashSpecA = `---
id: spec-inline-hash
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## Contexts <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | draft |

## Note \`<!-- aif:section:changelog -->\`
- v1.0.0: Normative text

## Change History <!-- aif:section:changelog -->
- v1.0.0: Initial version
`;
  const inlineHashSpecB = `---
id: spec-inline-hash
type: spec
status: accepted
version: 1.0.1
---
<!-- aif:spec-mode:modular -->
## Contexts <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## Note \`<!-- aif:section:changelog -->\`
- v1.0.0: Normative text

## Change History <!-- aif:section:changelog -->
- v1.0.1: Changelog only updated
`;
  const inlineHashSpecC = inlineHashSpecB.replace('- v1.0.0: Normative text', '- v1.0.0: Normative text changed');
  assert.equal(
    computeSpecHash(inlineHashSpecA),
    computeSpecHash(inlineHashSpecB),
    'Inline <!-- aif:section:changelog --> and <!-- aif:section:contexts-map --> must be ignored/normalized during hashing',
  );
  assert.notEqual(
    computeSpecHash(inlineHashSpecA),
    computeSpecHash(inlineHashSpecC),
    'Backticked <!-- aif:section:changelog --> on H2 heading must NOT strip normative section body',
  );

  // (u) findLineNumber strips BOM and prefers declaration lines (| `SPEC-...` / - `SPEC-...`) over earlier prose mentions
  const declLineDir = path.join(TEMP_DIR, 'decl-line-preference');
  ensureSpecsDir(declLineDir);
  writeSpecFile(declLineDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(declLineDir, '01-core.md', `\uFEFF---
id: spec-core
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## Notes
See \`SPEC-CORE-AC-001\` in the acceptance criteria table below for verification details.

## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-999\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const declLineCheck = await checkSpecs(declLineDir);
  const acDeclFinding = declLineCheck.findings.find(f => f.code === 'spec-broken-link');
  assert.equal(
    acDeclFinding?.line,
    18,
    `Broken-link line must point to AC declaration row (line 18), not earlier prose mention (line 9), got ${acDeclFinding?.line}`,
  );
  assert.ok(
    declLineCheck.findings.every(f => !Object.prototype.hasOwnProperty.call(f, 'line') || typeof f.line === 'number'),
    'checkSpecs findings must not include explicit line: undefined properties',
  );

  // (u2) findLineNumber must not leak state from a global regex needle between calls
  const statefulNeedleContent = 'SPEC-CORE-AC-001 on line 1\nSPEC-CORE-AC-001 on line 2';
  const globalNeedle = /SPEC-CORE-AC-001/g;
  assert.equal(findLineNumber(statefulNeedleContent, globalNeedle), 1);
  assert.equal(
    findLineNumber(statefulNeedleContent, globalNeedle),
    1,
    'Global regex lastIndex must not make the second call skip the first match',
  );

  // (v) traceSpecs summary.byMilestone merges mixed-case milestone names (e.g. m1 and M1) case-insensitively
  const mixedCaseMsDir = path.join(TEMP_DIR, 'mixed-case-milestone');
  ensureSpecProject(mixedCaseMsDir);
  writeSpecFile(mixedCaseMsDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Logout | \`[MVP]\` | \`SPEC-CORE-REQ-002, SPEC-CORE-AC-002\` | — | m1 |
`);
  writeSpecFile(mixedCaseMsDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.
- \`SPEC-CORE-REQ-002\` [MVP]: Logout.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-CORE-AC-002\` | \`SPEC-CORE-REQ-002\` | \`Positive\` | **Given** d **When** e **Then** f | \`unit\` |
`);
  const mixedMsTrace = await traceSpecs(mixedCaseMsDir, undefined, { milestones: ['m1'] });
  assert.equal(mixedMsTrace.summary.byMilestone?.length, 1, `Expected 1 case-insensitive milestone bucket, got: ${JSON.stringify(mixedMsTrace.summary.byMilestone)}`);
  assert.equal(mixedMsTrace.summary.byMilestone?.[0]?.total, 2);

  // (w) spec impact from subdirectory resolves relative path targets (../specs/01-core.md) and preserves bare filename lookup
  const impactSubdirRel = await runSpecCliInProcess(path.join(mixedCaseMsDir, '.ai-factory/plans'), ['impact', '../specs/01-core.md', '--json']);
  assert.equal(impactSubdirRel.status, 0);
  const impactSubdirRelJson = JSON.parse(impactSubdirRel.stdout);
  assert.equal(impactSubdirRelJson.found, true, 'spec impact ../specs/01-core.md from subdirectory must resolve to .ai-factory/specs/01-core.md');
  assert.equal(impactSubdirRelJson.matchedArtifacts[0]?.file, '.ai-factory/specs/01-core.md');

  const impactSubdirBase = await runSpecCliInProcess(path.join(mixedCaseMsDir, '.ai-factory/plans'), ['impact', '01-core.md', '--json']);
  assert.equal(impactSubdirBase.status, 0);
  const impactSubdirBaseJson = JSON.parse(impactSubdirBase.stdout);
  assert.equal(impactSubdirBaseJson.found, true, 'spec impact 01-core.md from subdirectory must keep bare-filename lookup');
  assert.equal(impactSubdirBaseJson.matchedArtifacts[0]?.file, '.ai-factory/specs/01-core.md');

  // 33. Scope-register parsing and duplicate ## Spec Context guards
  const parseGuardDir = path.join(TEMP_DIR, 'scope-parse-guard');
  ensureSpecsDir(parseGuardDir);
  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Legend | Meaning |
| - | - |
| \`CAP\` | Capability |

| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
| - | - | - | - | - | - | - |
| \`SPEC-GUARD-CAP-001\` | \`GUARD\` | Feature | \`[MVP]\` | \`SPEC-GUARD-REQ-001, SPEC-GUARD-AC-001\` | — | M1 |
`);
  const singleDashCheck = await checkSpecs(parseGuardDir);
  assert.ok(
    !singleDashCheck.findings.some(f => f.code === 'spec-malformed-table'),
    `GFM single-dash table separators must be parsed, got: ${JSON.stringify(singleDashCheck.findings)}`,
  );

  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
No table here yet.
`);
  const noTableCheck = await checkSpecs(parseGuardDir);
  assert.ok(
    noTableCheck.findings.some(f => f.code === 'spec-malformed-table' && f.level === 'fail'),
    `Master Scope Register without a table must fail as spec-malformed-table, got: ${JSON.stringify(noTableCheck.findings)}`,
  );
  const noTableTrace = await traceSpecs(parseGuardDir);
  assert.ok(
    noTableTrace.warnings?.some(w => w.code === 'spec-trace-scope-unparseable'),
    `trace must warn spec-trace-scope-unparseable when the scope register has no table, got: ${JSON.stringify(noTableTrace.warnings)}`,
  );
  assert.equal(noTableTrace.hasGaps, true, 'trace must treat an unparseable scope register as a coverage gap');

  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Wrong | Header |
|---|---|
| a | b |
`);
  const malformedScopeTrace = await traceSpecs(parseGuardDir);
  assert.ok(
    malformedScopeTrace.warnings?.some(w => w.code === 'spec-trace-scope-unparseable'),
    `trace must warn spec-trace-scope-unparseable when the scope register headers are malformed, got: ${JSON.stringify(malformedScopeTrace.warnings)}`,
  );
  const malformedScopeMd = await runSpecCliInProcess(parseGuardDir, ['trace', '--format', 'markdown']);
  assert.ok(malformedScopeMd.stdout.includes('spec-trace-scope-unparseable'),
    `markdown trace must embed warnings, got: ${malformedScopeMd.stdout}`);
  const malformedScopeMermaid = await runSpecCliInProcess(parseGuardDir, ['trace', '--format', 'mermaid']);
  assert.ok(malformedScopeMermaid.stdout.includes('%% WARN [spec-trace-scope-unparseable]'),
    `mermaid trace must embed warnings as comments, got: ${malformedScopeMermaid.stdout}`);

  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const markedNonSpecRel = '.ai-factory/specs/01-marked-non-spec.md';
  fs.writeFileSync(path.join(parseGuardDir, markedNonSpecRel), `---
id: legacy-plan
type: plan
status: active
---
<!-- aif:spec-mode:modular -->
# Legacy plan carrying a stray spec marker
`);
  const markedNonSpecCheck = await checkSpecs(parseGuardDir);
  assert.ok(
    markedNonSpecCheck.findings.some(
      f => f.file === markedNonSpecRel && f.code === 'spec-invalid-frontmatter' && f.level === 'fail',
    ),
    `Marker-bearing file with non-spec frontmatter must fail as spec-invalid-frontmatter, got: ${JSON.stringify(markedNonSpecCheck.findings)}`,
  );

  const dupCtxDir = path.join(TEMP_DIR, 'duplicate-spec-context');
  ensureSpecProject(dupCtxDir);
  writeSpecFile(dupCtxDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const dupCtxPlanRel = '.ai-factory/plans/dup-context.md';
  fs.writeFileSync(path.join(dupCtxDir, dupCtxPlanRel), `# Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 0.0.1, Status: draft, SHA256: deadbeef)
`);
  const dupCtxCheck = await checkSpecs(dupCtxDir);
  assert.ok(
    dupCtxCheck.findings.some(f => f.code === 'spec-context-invalid' && f.message.includes('2 ## Spec Context')),
    `Duplicate ## Spec Context must emit spec-context-invalid, got: ${JSON.stringify(dupCtxCheck.findings)}`,
  );
  const dupCtxLines = fs.readFileSync(path.join(dupCtxDir, dupCtxPlanRel), 'utf8')
    .split('\n')
    .map((line, idx) => (/^##\s+Spec Context(?:\s|$)/i.test(line) ? idx + 1 : 0))
    .filter(Boolean);
  const dupCtxFinding = dupCtxCheck.findings.find(f => f.message.includes('2 ## Spec Context'));
  assert.equal(dupCtxFinding?.line, dupCtxLines[1],
    `Duplicate ## Spec Context finding must point at the duplicate heading, got: ${JSON.stringify(dupCtxFinding)}`);
  const dupCtxPinCheck = await checkPlanSpecPins(dupCtxDir, dupCtxPlanRel);
  const dupCtxPinIssue = dupCtxPinCheck.issues.find(issue => issue.message.includes('2 ## Spec Context'));
  assert.equal(dupCtxPinIssue?.line, dupCtxLines[1],
    `Duplicate ## Spec Context pin issue must point at the duplicate heading, got: ${JSON.stringify(dupCtxPinCheck.issues)}`);
  await assert.rejects(
    pinPlanSpecContext(dupCtxDir, dupCtxPlanRel),
    /contains 2 ## Spec Context sections \(lines \d+, \d+\)/,
    'pinPlanSpecContext must reject duplicate ## Spec Context sections with their line numbers',
  );

  const notePlanRel = '.ai-factory/plans/note-context.md';
  fs.writeFileSync(path.join(dupCtxDir, notePlanRel), `# Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
<!-- keep this reviewer note -->

## Tasks
- [ ] Task 1
`);
  const notePlanPin = await pinPlanSpecContext(dupCtxDir, notePlanRel);
  assert.ok(
    notePlanPin.warnings?.some(w => w.code === 'spec-context-rewritten'),
    `Rewriting non-canonical ## Spec Context content must warn, got: ${JSON.stringify(notePlanPin.warnings)}`,
  );

  const unparsableCtxPlanRel = '.ai-factory/plans/unparsable-context.md';
  fs.writeFileSync(path.join(dupCtxDir, unparsableCtxPlanRel), `# Plan

## Spec Context
Specs:
- see .ai-factory/specs/00-overview.md for details

## Tasks
- [ ] Task 1
`);
  const unparsableCtxPinCheck = await checkPlanSpecPins(dupCtxDir, unparsableCtxPlanRel, { strict: true });
  assert.ok(
    unparsableCtxPinCheck.issues.some(issue => issue.state === 'invalid'),
    `A present but unparseable ## Spec Context must report state invalid, got: ${JSON.stringify(unparsableCtxPinCheck.issues)}`,
  );

  const plainBulletPlanRel = '.ai-factory/plans/plain-bullet-context.md';
  fs.writeFileSync(path.join(dupCtxDir, plainBulletPlanRel), `# Plan

## Spec Context
Specs:
- .ai-factory/specs/00-overview.md

## Tasks
- [ ] Task 1
`);
  const plainBulletPinCheck = await checkPlanSpecPins(dupCtxDir, plainBulletPlanRel, { strict: true });
  assert.ok(
    plainBulletPinCheck.issues.some(issue => issue.state === 'unpinned') &&
      !plainBulletPinCheck.issues.some(issue => issue.state === 'invalid'),
    `A plain non-backticked bullet must be parsed as a spec reference, got: ${JSON.stringify(plainBulletPinCheck.issues)}`,
  );

  await assert.rejects(
    analyzeSpecImpact(parseGuardDir, '../outside-spec.md'),
    /is outside project directory/,
    'spec impact must reject targets outside the project',
  );

  const unknownFailOn = await runSpecCliInProcess(parseGuardDir, ['check', '--fail-on', 'not-a-code']);
  assert.equal(unknownFailOn.status, 1, 'Unknown --fail-on codes must be rejected, not silently ignored');
  assert.ok(
    unknownFailOn.stderr.includes('Unknown --fail-on finding code'),
    `Unknown --fail-on codes must error on stderr, got: ${unknownFailOn.stderr}`,
  );

  // An existing but empty Bounded Contexts Map must not fall back to the whole overview.
  const ctxMapDir = path.join(TEMP_DIR, 'empty-contexts-map');
  ensureSpecsDir(ctxMapDir);
  writeSpecFile(ctxMapDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 2. Domain Glossary
| Term | Definition | Owning Context |
|---|---|---|
| Auth | Login | 01-auth.md |

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(ctxMapDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Auth
`);
  const ctxMapCheck = await checkSpecs(ctxMapDir);
  assert.ok(
    ctxMapCheck.findings.some(f => f.code === 'spec-unindexed-context' && f.file === '.ai-factory/specs/01-auth.md'),
    `An empty Contexts Map must not fall back to the whole overview, got: ${JSON.stringify(ctxMapCheck.findings)}`,
  );

  const affectsDir = path.join(TEMP_DIR, 'affects-superseded');
  ensureSpecsDir(affectsDir);
  writeSpecFile(affectsDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
affects: [spec-legacy]
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(affectsDir, '01-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Legacy
`);
  const affectsCheck = await checkSpecs(affectsDir);
  assert.ok(
    affectsCheck.findings.some(f => f.code === 'spec-affects-superseded' && f.id === 'spec-overview'),
    `affects pointing at a superseded spec must warn, got: ${JSON.stringify(affectsCheck.findings)}`,
  );

  const supersededImpact = await analyzeSpecImpact(affectsDir, 'spec-legacy');
  assert.equal(supersededImpact.found, true,
    'impact on a superseded artifact must be reported instead of "not found"');
  assert.ok(
    supersededImpact.matchedArtifacts.some(a => a.file === '.ai-factory/specs/01-legacy.md' && a.status === 'superseded'),
    `superseded match must carry its status, got: ${JSON.stringify(supersededImpact.matchedArtifacts)}`,
  );
  assert.equal(supersededImpact.affectedPlans.length, 0,
    'superseded artifacts must not propagate into active plans');

  const draftPolicyDir = path.join(TEMP_DIR, 'draft-required-policy');
  ensureSpecProject(draftPolicyDir);
  writeConfig(draftPolicyDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(draftPolicyDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(draftPolicyDir, '01-draft.md', `---
id: spec-draft
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
# Draft
`);
  const draftPolicyPlanRel = '.ai-factory/plans/draft-plan.md';
  fs.writeFileSync(path.join(draftPolicyDir, draftPolicyPlanRel), '# Plan\n\n## Tasks\n- [ ] Task\n');
  await assert.rejects(
    pinPlanSpecContext(draftPolicyDir, draftPolicyPlanRel, { specs: ['.ai-factory/specs/01-draft.md'] }),
    /Refusing to pin draft spec\(s\) under workflow\.spec_policy: required/,
    'pin must reject draft specs under workflow.spec_policy: required',
  );

  // 34. Metadata cross-checks: orphan requirements, AC metadata, Contexts Map entries/status,
  //     plan guardrails, pinned-token existence, nested spec directories, duplicate CAP rows.
  const metadataGuardDir = path.join(TEMP_DIR, 'metadata-guard');
  fs.mkdirSync(path.join(metadataGuardDir, '.ai-factory/specs/nested'), { recursive: true });
  ensurePlansDir(metadataGuardDir);
  writeSpecFile(metadataGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`draft\` |
| 02 | \`GHOST\` | [02-ghost.md](02-ghost.md) | Ghost | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | Magic link | \`[Backlog]\` | \`SPEC-AUTH-REQ-002\` | — | Backlog |
| \`SPEC-AUTH-CAP-003\` | \`GHOSTY\` | Typo context | \`[Backlog]\` | — | — | Backlog |
| \`SPEC-AUTH-CAP-004\` | \`AUTH\` | No milestone | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — |  |
`);
  writeSpecFile(metadataGuardDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: "1.0"
updated: 2026/12/08
owners: [product]
affects: [spec-auth, spec-overview, spec-overview]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Auth

## 4. Layer 3 - Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Dup token |
| \`SPEC-AUTH-CAP-001\` | Login again | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | — | Dup row |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify.
- \`SPEC-AUTH-REQ-002\` [Backlog]: Deferred.
- \`SPEC-AUTH-REQ-003\` [MVP]: Covered only by an orphan AC.
- \`SPEC-AUTH-REQ-004\` [MVP]: No AC covers this.
- \`SPEC-AUTH-EXT-009\` [Backlog + extension point]: Reserved seam without an owning capability.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-001\` | \`Extention-Contract\` | **Given** d **When** e **Then** f | \`unit\` |
| \`SPEC-AUTH-AC-009\` | \`SPEC-AUTH-REQ-003\` | \`Positive\` | **Given** g **When** h **Then** i | \`unit\` |
`);
  fs.writeFileSync(
    path.join(metadataGuardDir, '.ai-factory/ROADMAP.md'),
    '- [ ] **M1** — Login (Specs: `SPEC-GHOST-REQ-001`)\n',
  );
  writeSpecFile(metadataGuardDir, 'nested/10-nested.md', `---
id: spec-nested
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Nested
`);
  writePlanFile(metadataGuardDir, 'guard-plan.md', `# Guard Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-NOPE-REQ-999
Extension Points Reserved: —
Deferred (Backlog): SPEC-AUTH-CAP-001
Excluded (Out of Scope): SPEC-AUTH-CAP-002

## Tasks
- [ ] Implement SPEC-AUTH-REQ-001
`);
  const metadataGuardCheck = await checkSpecs(metadataGuardDir);
  const metadataGuardFindings = metadataGuardCheck.findings;
  const hasFinding = (code, predicate = () => true) =>
    metadataGuardFindings.some(f => f.code === code && predicate(f));
  assert.ok(hasFinding('spec-orphan-requirement', f => f.id === 'SPEC-AUTH-REQ-004'),
    `Requirement without AC must warn, got: ${JSON.stringify(metadataGuardFindings)}`);
  expectNoFinding(metadataGuardFindings, 'spec-orphan-requirement', f => f.id === 'SPEC-AUTH-REQ-002',
    'Deferred [Backlog] requirement must not be flagged as orphan');
  assert.ok(hasFinding('spec-invalid-ac-metadata', f => f.id === 'SPEC-AUTH-AC-002'),
    'Unknown AC Category must warn');
  assert.ok(hasFinding('spec-broken-link', f => f.message.includes('02-ghost.md')),
    'Contexts Map entry pointing at a missing file must fail');
  assert.ok(hasFinding('spec-context-status-mismatch', f => f.file === '.ai-factory/specs/01-auth.md'),
    'Contexts Map status disagreeing with frontmatter must warn');
  assert.ok(hasFinding('spec-context-invalid', f => f.message.includes('SPEC-NOPE-REQ-999')),
    'Undeclared In-Scope token must warn');
  assert.ok(hasFinding('spec-context-invalid', f => f.message.includes('"SPEC-AUTH-CAP-001" (active)')),
    'Deferring an active capability must warn');
  assert.ok(hasFinding('spec-context-invalid', f => f.message.includes('"SPEC-AUTH-CAP-002" (backlog)')),
    'Excluding a backlog capability must warn');
  assert.ok(hasFinding('spec-unmarked-file', f => f.file?.includes('nested/10-nested.md')),
    'Markdown in a specs subdirectory must warn instead of being silently ignored');
  assert.ok(hasFinding('spec-duplicate-id', f => f.message.includes('Duplicate capability row')),
    'Duplicate CAP row within one context must fail');
  assert.ok(hasFinding('spec-orphan-extension', f => f.id === 'SPEC-AUTH-EXT-009'),
    'An EXT contract not referenced by any capability must warn');
  assert.ok(hasFinding('spec-missing-owner', f => f.id === 'spec-overview'),
    'Missing frontmatter owners must warn');
  assert.ok(hasFinding('spec-invalid-metadata', f => f.id === 'spec-auth' && f.message.includes('version')),
    'Non-semver frontmatter version must warn');
  assert.ok(hasFinding('spec-invalid-metadata', f => f.id === 'spec-auth' && f.message.includes('updated')),
    'Non-date frontmatter updated must warn');
  assert.ok(hasFinding('spec-invalid-affects', f => f.message.includes('references itself')),
    'Self-referencing affects must fail');
  assert.ok(hasFinding('spec-invalid-affects', f => f.message.includes('more than once')),
    'Duplicate affects entries must warn');
  assert.ok(hasFinding('spec-unknown-link', f => f.message.includes('ROADMAP.md') && f.message.includes('SPEC-GHOST-REQ-001')),
    'ROADMAP.md references to undeclared SPEC IDs must warn');
  assert.ok(hasFinding('spec-unknown-link', f => f.message.includes('unknown context "GHOSTY"')),
    'Master Scope Register Context must be validated against the Contexts Map');
  assert.ok(hasFinding('spec-roadmap-mismatch', f => f.id === 'SPEC-AUTH-CAP-004' && f.message.includes('no Target Milestone')),
    '[MVP] row without Target Milestone must warn');

  const findingKeys = metadataGuardFindings.map(f => ({
    file: f.file ?? '',
    line: f.line ?? 0,
    code: f.code,
    message: f.message,
  }));
  const compareFindingKeys = (a, b) =>
    (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
    a.line - b.line ||
    (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
    (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);
  assert.deepEqual(findingKeys, [...findingKeys].sort(compareFindingKeys),
    'spec check findings must be deterministically sorted by file, line, code, and message');

  const acDedupeRows = parseAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-X-AC-001\` | \`SPEC-X-REQ-001, SPEC-X-REQ-001\` | \`Positive\` | g | \`unit\` |
`));
  assert.deepEqual(acDedupeRows[0]?.linkedReqIds, ['SPEC-X-REQ-001'],
    `AC Linked Req(s) must be deduplicated, got: ${JSON.stringify(acDedupeRows[0]?.linkedReqIds)}`);

  const acCommentedRows = parseAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-X-AC-001\` | \`SPEC-X-REQ-001\` | Positive | unit |
<!--
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-X-AC-099\` | \`SPEC-X-REQ-999\` | Positive | unit |
-->
`));
  assert.deepEqual(acCommentedRows.map(row => row.acId), ['SPEC-X-AC-001'],
    `Commented-out AC tables must not be parsed as live rows, got: ${JSON.stringify(acCommentedRows.map(row => row.acId))}`);

  const acMalformedRows = findMalformedAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH--AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** d | \`unit\` |
| \`SPEC-AUTH-AC-002\` |
|  | \`SPEC-AUTH-REQ-001\` |
`));
  assert.deepEqual(acMalformedRows, [
    { acId: 'SPEC-AUTH--AC-001', reason: 'invalid-id' },
    { acId: 'SPEC-AUTH-AC-002', reason: 'missing-columns' },
    { acId: '', reason: 'missing-id' },
  ], `Malformed AC rows must report every reason, got: ${JSON.stringify(acMalformedRows)}`);

  const acMissingHeader = findMalformedAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
| Something | Else |
|---|---|
| a | b |
`));
  assert.deepEqual(acMissingHeader, [{ acId: '', reason: 'missing-header' }],
    `An AC table without AC ID / Linked Req columns must report missing-header, got: ${JSON.stringify(acMissingHeader)}`);

  const prevLogLevel = process.env.LOG_LEVEL;
  const prevConsoleError = console.error;
  const acDebugLines = [];
  process.env.LOG_LEVEL = 'debug';
  console.error = (...parts) => acDebugLines.push(parts.map(String).join(' '));
  try {
    parseAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-AUTH--AC-001\` | \`SPEC-AUTH-REQ-001\` | Positive | unit |
`), '.ai-factory/specs/01-auth.md');
  } finally {
    console.error = prevConsoleError;
    if (prevLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = prevLogLevel;
  }
  assert.ok(
    acDebugLines.some(line =>
      line.includes('Skipping non-canonical AC ID') &&
      line.includes('.ai-factory/specs/01-auth.md') &&
      line.includes('SPEC-AUTH--AC-001')),
    `Skipping a non-canonical AC must debug-log its source file, got: ${JSON.stringify(acDebugLines)}`,
  );

  await assert.rejects(
    pinPlanSpecContext(metadataGuardDir, '.ai-factory/specs/01-auth.md'),
    /Refusing to pin into the specification directory/,
    'spec pin must refuse to write ## Spec Context into a specification',
  );
  await assert.rejects(
    checkPlanSpecPins(metadataGuardDir, '.ai-factory/specs/01-auth.md'),
    /Refusing to pin into the specification directory/,
    'spec pin --check must refuse to treat a specification as a plan',
  );

  const badPathDir = path.join(TEMP_DIR, 'bad-config-path');
  fs.mkdirSync(path.join(badPathDir, '.ai-factory'), { recursive: true });
  writeConfig(badPathDir, 'paths:\n  specs: .ai-factory/config.yaml\n');
  await assert.rejects(
    checkSpecs(badPathDir),
    /Configured paths\.specs path ".+" must be a directory/,
    'paths.specs pointing at a file must produce a clear configuration error',
  );

  const metadataGuardTrace = await traceSpecs(metadataGuardDir);
  const dedupedCap = metadataGuardTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.deepEqual(dedupedCap?.linkedReqs, ['SPEC-AUTH-REQ-001'],
    `Linked Reqs must be deduplicated, got: ${JSON.stringify(dedupedCap?.linkedReqs)}`);

  const hashDedupe = await runSpecCliInProcess(metadataGuardDir, [
    'hash', '.ai-factory/specs/00-overview.md', '.ai-factory/specs/00-overview.md', '--json',
  ]);
  assert.equal(JSON.parse(hashDedupe.stdout).files.length, 1,
    `spec hash must deduplicate repeated explicit files, got: ${hashDedupe.stdout}`);

  const metadataGuardMd = await runSpecCliInProcess(metadataGuardDir, ['trace', '--format', 'markdown']);
  assert.ok(
    metadataGuardMd.stdout.includes('**Summary:**') &&
      metadataGuardMd.stdout.includes('**Orphan ACs (global):**') &&
      metadataGuardMd.stdout.includes('SPEC-AUTH-AC-009'),
    `markdown trace must include the summary and global orphan ACs, got: ${metadataGuardMd.stdout}`,
  );
  const metadataGuardMilestone = await runSpecCliInProcess(metadataGuardDir, ['trace', '--milestone', 'M1']);
  assert.ok(metadataGuardMilestone.stdout.includes('Orphan ACs (global):'),
    `orphan ACs must stay explicitly global under --milestone, got: ${metadataGuardMilestone.stdout}`);
  assert.ok(metadataGuardMilestone.stdout.includes('By milestone:'),
    `text trace must show per-milestone aggregates, got: ${metadataGuardMilestone.stdout}`);

  const implementSkill = read('skills/aif-implement/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-implement', implementSkill, { readOnly: true });
  assert.ok(
    implementSkill.includes('Bash(ai-factory spec pin --check *)') && !implementSkill.includes('Bash(ai-factory spec *)'),
    'aif-implement must authorize read-only spec commands only (pin --check, never pin writes)',
  );

  if (process.platform === 'win32') {
    // A differently-cased Windows invocation path must still resolve the CLI entrypoint.
    const cliLower = path.join(ROOT_DIR, 'bin/ai-factory.js').toLowerCase();
    const specHashCaseOut = JSON.parse(execFileSync(process.execPath, [
      cliLower, 'spec', 'hash', '--json', '.ai-factory/specs/00-overview.md',
    ], { cwd: metadataGuardDir, encoding: 'utf8' }));
    assert.equal(specHashCaseOut.status, 'ok',
      'ai-factory spec hash must run when invoked through a differently-cased Windows path');
  }

  const statusPlainDir = path.join(TEMP_DIR, 'status-no-version');
  ensureSpecsDir(statusPlainDir);
  writeSpecFile(statusPlainDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const statusNoVersion = await runSpecCliInProcess(statusPlainDir, ['status']);
  assert.ok(statusNoVersion.stdout.includes('Overview: accepted') && !statusNoVersion.stdout.includes('vn/a'),
    `spec status must not print "vn/a" without a version, got: ${statusNoVersion.stdout}`);

  ensurePlansDir(statusPlainDir);
  writePlanFile(statusPlainDir, 'pin-plan.md', `# Pin Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const statusPinCheck = await checkSpecs(statusPlainDir);
  assert.ok(statusPinCheck.findings.some(f => f.code === 'spec-pin-missing-version'),
    `spec check must surface pinned specs without a version, got: ${JSON.stringify(statusPinCheck.findings)}`);

  // (s) Audit hardening: ACs must link a requirement, extension points need a real contract,
  //     Layer 3 must mirror the Master Scope Register, and active artifacts must not link
  //     requirements that only exist in superseded contexts.
  const contractGuardDir = path.join(TEMP_DIR, 'spec-contract-guards');
  ensureSpecProject(contractGuardDir);
  writeSpecFile(contractGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`TBD\` | Backlog |
`);
  writeSpecFile(contractGuardDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | — | Missing AC link vs overview |
| \`SPEC-AUTH-CAP-002\` | SSO | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | — | Placeholder contract |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`SsoPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` |  | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const contractGuardCheck = await checkSpecs(contractGuardDir);
  const guardFinding = code => contractGuardCheck.findings.find(f => f.code === code);
  assert.ok(guardFinding('spec-ac-missing-links')?.id === 'SPEC-AUTH-AC-001',
    `AC without Linked Req(s) must fail as spec-ac-missing-links, got: ${JSON.stringify(contractGuardCheck.findings)}`);
  assert.ok(contractGuardCheck.findings.filter(f => f.code === 'spec-ext-missing-contract').length === 2,
    `Placeholder Extension Contract must fail in overview and Layer 3, got: ${JSON.stringify(contractGuardCheck.findings)}`);
  assert.ok(contractGuardCheck.findings.some(f => f.code === 'spec-cap-definition-mismatch' && f.id === 'SPEC-AUTH-CAP-001'),
    `Layer 3 Linked Reqs diverging from Master Scope Register must fail as spec-cap-definition-mismatch, got: ${JSON.stringify(contractGuardCheck.findings)}`);

  const supersededLinkDir = path.join(TEMP_DIR, 'spec-superseded-links');
  ensureSpecProject(supersededLinkDir);
  writeSpecFile(supersededLinkDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`LEGACY\` | [01-legacy.md](01-legacy.md) | Legacy | Standard | \`superseded\` |
| 02 | \`AUTH\` | [02-auth.md](02-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-LEGACY-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
`);
  writeSpecFile(supersededLinkDir, '01-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-LEGACY-REQ-001\` [MVP]: THE SYSTEM SHALL retire this contract.
`);
  writeSpecFile(supersededLinkDir, '02-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-LEGACY-REQ-001, SPEC-AUTH-AC-001\` | — | Active row |

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-LEGACY-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const supersededLinkCheck = await checkSpecs(supersededLinkDir);
  const supersededLinkFindings = supersededLinkCheck.findings.filter(f => f.code === 'spec-superseded-link');
  assert.ok(supersededLinkFindings.some(f => f.id === 'SPEC-AUTH-CAP-001') &&
    supersededLinkFindings.some(f => f.id === 'SPEC-AUTH-AC-001'),
    `References into a superseded-only requirement must be diagnosed for CAP and AC, got: ${JSON.stringify(supersededLinkCheck.findings)}`);
  assert.ok(!supersededLinkCheck.findings.some(f => f.code === 'spec-broken-link'),
    `Superseded-only links must not be reported as merely undeclared, got: ${JSON.stringify(supersededLinkCheck.findings)}`);
  const supersededLinkTrace = await traceSpecs(supersededLinkDir);
  const supersededCapTrace = supersededLinkTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.ok(supersededCapTrace && !supersededCapTrace.linkedReqs.includes('SPEC-LEGACY-REQ-001') &&
    supersededCapTrace.coverage === 'unlinked',
    `trace must not treat superseded-only requirements as declared, got: ${JSON.stringify(supersededCapTrace)}`);

  // (t) Milestone dependency order and CAP placement against `(Specs: ...)` annotations.
  const milestoneOrderDir = path.join(TEMP_DIR, 'spec-milestone-order');
  ensureSpecProject(milestoneOrderDir);
  writeSpecFile(milestoneOrderDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M2 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog]\` | — | — | Backlog |
`);
  writeSpecFile(milestoneOrderDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeRoadmap(milestoneOrderDir, `# Project Roadmap

## Milestones

- [ ] **M2** - Auth delivery; depends on M1
- [ ] **M1** - Core foundation (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M3** - Backlog delivery (Specs: \`SPEC-AUTH-CAP-002\`)
- [ ] **Auth** - Auth shell
- [ ] **Billing** - Billing delivery; depends on Auth Service
`);
  const milestoneOrderCheck = await checkSpecs(milestoneOrderDir);
  assert.ok(milestoneOrderCheck.findings.some(f => f.code === 'spec-milestone-dependency-order'),
    `A milestone depending on a later milestone must warn spec-milestone-dependency-order, got: ${JSON.stringify(milestoneOrderCheck.findings)}`);
  assert.ok(milestoneOrderCheck.findings.some(f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-001'),
    `A CAP listed under a different milestone than its Target Milestone must warn spec-roadmap-mismatch, got: ${JSON.stringify(milestoneOrderCheck.findings)}`);
  assert.ok(
    milestoneOrderCheck.findings.some(
      f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-002' && f.message.includes('[Backlog]'),
    ),
    `A [Backlog] CAP under an active milestone must warn spec-roadmap-mismatch, got: ${JSON.stringify(milestoneOrderCheck.findings)}`,
  );
  assert.ok(
    milestoneOrderCheck.findings.some(
      f => f.code === 'spec-roadmap-mismatch' && f.message.includes('unknown milestone "Auth Service"'),
    ),
    `A dependency must not prefix-match a shorter milestone name, got: ${JSON.stringify(milestoneOrderCheck.findings)}`,
  );

  // (u) An [MVP] capability whose linked AC verifies a different requirement must not be
  // reported as covered: trace stays unlinked and check flags spec-mvp-missing-links.
  const acMismatchDir = path.join(TEMP_DIR, 'spec-ac-link-mismatch');
  ensureSpecProject(acMismatchDir);
  writeSpecFile(acMismatchDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | \`M1\` |
`);
  writeSpecFile(acMismatchDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL validate credentials.
- \`SPEC-AUTH-REQ-002\` [MVP]: THE SYSTEM SHALL log audits.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** audit **When** logged **Then** ok | \`unit\` |
`);
  writePlanFile(acMismatchDir, 'mismatch.md', `# Plan

## Tasks
- [ ] Task 1: implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
`);
  const acMismatchCheck = await checkSpecs(acMismatchDir);
  assert.ok(
    acMismatchCheck.findings.some(
      f => f.code === 'spec-mvp-missing-links' && f.id === 'SPEC-AUTH-CAP-001' && f.message.includes('verify none'),
    ),
    `An MVP AC that verifies a different REQ must fail spec-mvp-missing-links, got: ${JSON.stringify(acMismatchCheck.findings)}`,
  );
  const acMismatchTrace = await traceSpecs(acMismatchDir);
  assert.equal(acMismatchTrace.summary.mvpCovered, 0, 'trace must not report covered when the linked AC verifies another REQ');
  assert.equal(
    acMismatchTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage,
    'unlinked',
    'trace must report unlinked when no linked AC verifies the capability REQ',
  );

  // (v) Cross-context depends_on milestone ordering is checked deterministically.
  const ctxOrderDir = path.join(TEMP_DIR, 'spec-context-milestone-order');
  ensureSpecProject(ctxOrderDir);
  writeSpecFile(ctxOrderDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M2 |
`);
  const authOrderSpec = `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview, spec-billing]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`;
  const billingOrderSpec = `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-BILLING-CAP-001\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL issue invoices.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`;
  writeSpecFile(ctxOrderDir, '01-auth.md', authOrderSpec);
  writeSpecFile(ctxOrderDir, '02-billing.md', billingOrderSpec);
  writeRoadmap(ctxOrderDir, `# Project Roadmap

## Milestones

- [ ] **M1 Auth** - Auth delivery (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M2 Billing** - Billing delivery (Specs: \`SPEC-BILLING-CAP-001\`)
`);
  const ctxOrderCheck = await checkSpecs(ctxOrderDir);
  assert.ok(
    ctxOrderCheck.findings.some(
      f => f.code === 'spec-milestone-dependency-order' && f.id === 'spec-auth' && f.message.includes('spec-billing'),
    ),
    `A context scheduled before a milestone of a context it depends_on must warn, got: ${JSON.stringify(ctxOrderCheck.findings)}`,
  );
  writeSpecFile(ctxOrderDir, '01-auth.md', authOrderSpec.replace('depends_on: [spec-overview, spec-billing]', 'depends_on: [spec-overview]'));
  writeSpecFile(ctxOrderDir, '02-billing.md', billingOrderSpec.replace('depends_on: [spec-overview]', 'depends_on: [spec-overview, spec-auth]'));
  const ctxOrderOk = await checkSpecs(ctxOrderDir);
  assert.ok(
    !ctxOrderOk.findings.some(f => f.code === 'spec-milestone-dependency-order'),
    `Correct context dependency order must not warn, got: ${JSON.stringify(ctxOrderOk.findings)}`,
  );

  // (w) Deterministic EARS quality: vague wording and missing obligation keyword.
  const earsDir = path.join(TEMP_DIR, 'spec-ears-quality');
  ensureSpecProject(earsDir);
  writeSpecFile(earsDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`CORE\` | [01-core.md](01-core.md) | Core | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-003, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(earsDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: WHEN a user logs in, THE SYSTEM SHALL respond properly.
- \`SPEC-CORE-REQ-002\` [MVP]: WHEN a user logs in, return a token.
- \`SPEC-CORE-REQ-003\` [MVP]: WHEN a user logs in, THE SYSTEM SHALL return a token (HTTP 200).
- \`SPEC-CORE-NFR-001\` [MVP]: [Context-specific pagination/limits rule]
- \`SPEC-CORE-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`AuthPort\` without active implementation.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-003\` | \`Positive\` | **Given** fast input **When** submitted **Then** ok | \`unit\` |

## 8. Coverage
- \`SPEC-CORE-REQ-003\`: verified by \`SPEC-CORE-AC-001\`

## 10. Notes
- See \`SPEC-CORE-REQ-003\` for auth flow details.

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary |
|---|---|---|---|
| 1.0.0 | 2026-01-01 | test | Initial spec; quick delivery etc. |
`);
  writeSpecFile(earsDir, '02-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-core]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-LEGACY-REQ-001\`: THE SYSTEM SHALL quickly work.
`);
  const earsCheck = await checkSpecs(earsDir);
  const vagueFindings = earsCheck.findings.filter(f => f.code === 'spec-vague-wording');
  assert.equal(vagueFindings.length, 1, `Only the live requirement with vague wording must warn, got: ${JSON.stringify(earsCheck.findings)}`);
  assert.equal(vagueFindings[0].id, 'SPEC-CORE-REQ-001');
  assert.equal(vagueFindings[0].line, 11, `Vague wording finding must point at the requirement line, got ${vagueFindings[0].line}`);
  const earsFindings = earsCheck.findings.filter(f => f.code === 'spec-invalid-ears');
  assert.equal(earsFindings.length, 1, `Only the REQ without SHALL must warn, got: ${JSON.stringify(earsCheck.findings)}`);
  assert.equal(earsFindings[0].id, 'SPEC-CORE-REQ-002');

  // Multi-segment IDs (e.g. SPEC-CORE-SEC-REQ-004) must also run through EARS quality checks.
  const multiSegDir = path.join(TEMP_DIR, 'spec-ears-multi-segment');
  ensureSpecProject(multiSegDir);
  writeSpecFile(multiSegDir, '01-core.md', `---
id: spec-core
type: spec
status: draft
version: 1.0.0
owners: [core]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-CORE-SEC-REQ-004\` [MVP]: The system validates tokens properly.
`);
  const multiSegCheck = await checkSpecs(multiSegDir);
  assert.ok(
    multiSegCheck.findings.some(f => f.code === 'spec-vague-wording' && f.id === 'SPEC-CORE-SEC-REQ-004'),
    `Multi-segment SPEC ID must trigger spec-vague-wording, got: ${JSON.stringify(multiSegCheck.findings)}`,
  );
  assert.ok(
    multiSegCheck.findings.some(f => f.code === 'spec-invalid-ears' && f.id === 'SPEC-CORE-SEC-REQ-004'),
    `Multi-segment SPEC ID must trigger spec-invalid-ears, got: ${JSON.stringify(multiSegCheck.findings)}`,
  );

  // (x) Supersede links are accepted in the documented direction: the replacement declares supersedes.
  const supersedeDirectionDir = path.join(TEMP_DIR, 'spec-supersede-direction');
  ensureSpecProject(supersedeDirectionDir);
  writeSpecFile(supersedeDirectionDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`OLD\` | [02-old.md](02-old.md) | Legacy auth | Standard | \`superseded\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const replacementSpec = `---
id: spec-auth
type: spec
status: accepted
version: 2.0.0
owners: [product]
depends_on: [spec-overview]
supersedes: [spec-old]
---
<!-- aif:spec-mode:modular -->
`;
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec);
  writeSpecFile(supersedeDirectionDir, '02-old.md', `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  const supersedeDirectionCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    !supersedeDirectionCheck.findings.some(f => f.code === 'spec-invalid-supersedes'),
    `A superseded artifact whose replacement declares supersedes must not fail, got: ${JSON.stringify(supersedeDirectionCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec.replace('supersedes: [spec-old]\n', ''));
  const supersedeOrphanCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    supersedeOrphanCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-old'),
    `A superseded artifact with no supersede link in either direction must fail, got: ${JSON.stringify(supersedeOrphanCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec.replace('supersedes: [spec-old]', 'supersedes: [spec-old, spec-typo]'));
  const activeBadSupersedesCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    activeBadSupersedesCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-auth'),
    `An active replacement declaring an unknown supersedes target must fail, got: ${JSON.stringify(activeBadSupersedesCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec.replace('supersedes: [spec-old]', 'supersedes: [spec-auth]'));
  const activeSelfSupersedesCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    activeSelfSupersedesCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-auth'),
    `An active spec declaring self-supersedes must fail, got: ${JSON.stringify(activeSelfSupersedesCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec);
  writeSpecFile(supersedeDirectionDir, '02-old.md', `---
id: spec-old
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  const activeTargetSupersedesCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    activeTargetSupersedesCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-auth'),
    `An active spec declaring supersedes against a non-superseded target must fail, got: ${JSON.stringify(activeTargetSupersedesCheck.findings)}`,
  );
}
