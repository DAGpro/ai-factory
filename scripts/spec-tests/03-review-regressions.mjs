// Split from scripts/test-aif-spec.mjs: original lines 2006-2972.
export async function runPart3(ctx) {
  const { TEMP_DIR, assert, checkSpecs, cliPath, computeSpecHash, execFileSync, exitCodeFromError, fs, getSpecStatus, identityPlanRel, normalizeRefSpecForHash, normalizeSpecForHash, os, path, pinPlanSpecContext, repinnedExtra, runSpecCliInProcess, scopedDir, traceSpecs, ensurePlansDir, ensureSpecProject, ensureSpecsDir, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  if (ctx.TEMP_DIR === undefined) throw new Error('spec split: missing context value TEMP_DIR');
  if (ctx.assert === undefined) throw new Error('spec split: missing context value assert');
  if (ctx.checkSpecs === undefined) throw new Error('spec split: missing context value checkSpecs');
  if (ctx.cliPath === undefined) throw new Error('spec split: missing context value cliPath');
  if (ctx.computeSpecHash === undefined) throw new Error('spec split: missing context value computeSpecHash');
  if (ctx.execFileSync === undefined) throw new Error('spec split: missing context value execFileSync');
  if (ctx.exitCodeFromError === undefined) throw new Error('spec split: missing context value exitCodeFromError');
  if (ctx.fs === undefined) throw new Error('spec split: missing context value fs');
  if (ctx.getSpecStatus === undefined) throw new Error('spec split: missing context value getSpecStatus');
  if (ctx.identityPlanRel === undefined) throw new Error('spec split: missing context value identityPlanRel');
  if (ctx.normalizeRefSpecForHash === undefined) throw new Error('spec split: missing context value normalizeRefSpecForHash');
  if (ctx.normalizeSpecForHash === undefined) throw new Error('spec split: missing context value normalizeSpecForHash');
  if (ctx.os === undefined) throw new Error('spec split: missing context value os');
  if (ctx.path === undefined) throw new Error('spec split: missing context value path');
  if (ctx.pinPlanSpecContext === undefined) throw new Error('spec split: missing context value pinPlanSpecContext');
  if (ctx.repinnedExtra === undefined) throw new Error('spec split: missing context value repinnedExtra');
  if (ctx.runSpecCliInProcess === undefined) throw new Error('spec split: missing context value runSpecCliInProcess');
  if (ctx.scopedDir === undefined) throw new Error('spec split: missing context value scopedDir');
  if (ctx.traceSpecs === undefined) throw new Error('spec split: missing context value traceSpecs');
  assert.ok(
    repinnedExtra.specContextBlock.includes('Deferred (Backlog): —\n'),
    `External --specs pin without 00-overview.md must not inherit unpinned overview Deferred rows, got:\n${repinnedExtra.specContextBlock}`,
  );

  //     (b) checklist items under ### Out of Scope, negative parent bullets, or ## Definition of Done must not leak
  const checklistLeakDir = path.join(TEMP_DIR, 'checklist-leak-fixture');
  ensureSpecsDir(checklistLeakDir);
  fs.mkdirSync(path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak'), { recursive: true });
  writeSpecFile(checklistLeakDir, '00-overview.md', `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001, SPEC-APP-NFR-102\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | ExtHook | \`[Backlog + extension point]\` | \`SPEC-CORE-EXT-001, SPEC-CORE-AC-002, SPEC-APP-NFR-102\` | \`HookPort\` | Backlog |
| \`SPEC-CORE-CAP-003\` | \`CORE\` | Later | \`[Backlog]\` | — | — | Backlog |

## 6. Cross-Cutting NFRs
- \`SPEC-APP-NFR-102\` [MVP]: THE SYSTEM SHALL validate inputs.
`);
  writeSpecFile(checklistLeakDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: WHEN running, THE SYSTEM SHALL succeed.
- \`SPEC-CORE-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`HookPort\`.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-CORE-AC-002\` | \`SPEC-CORE-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);
  // Also add a superseded context unlinked from 00-overview.md to verify checkSpecs skips superseded cross-checks
  writeSpecFile(checklistLeakDir, '02-retired.md', `---
id: spec-retired
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-core]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-RETIRED-CAP-001\` | Retired | \`[MVP]\` | \`SPEC-RETIRED-REQ-001\` | — | Replaced |
## 6. Requirements
- \`SPEC-RETIRED-REQ-001\` [MVP]: THE SYSTEM SHALL stop.
`);
  writeRoadmap(checklistLeakDir, '- [ ] **M1** — Core\n');
  writePlanFile(checklistLeakDir, 'ultra-leak/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Leak Guard Plan

## Phase Index
1. [Phase 1](phase-01.md) — Task 1

## Tasks
- [ ] Task 1: Implement SPEC-CORE-REQ-001 and SPEC-APP-NFR-102
- [ ] Do not implement:
  - [ ] SPEC-CORE-CAP-003

### Out of Scope
- [ ] Verify SPEC-CORE-CAP-003 remains disabled

## Definition of Done
- [ ] Confirm SPEC-CORE-CAP-003 is absent
`);
  writePlanFile(checklistLeakDir, 'ultra-leak/phase-01.md', `## Task 1: Core
Implements SPEC-CORE-REQ-001 and SPEC-APP-NFR-102.

### Out of Scope
- [ ] Keep SPEC-CORE-CAP-003 out of MVP
`);
  await pinPlanSpecContext(checklistLeakDir, '.ai-factory/plans/ultra-leak');
  // Clear Extension Points Reserved so CAP-002 should remain reserved despite shared SPEC-APP-NFR-102 in Task 1
  const ultraLeakIdx = path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak/index.md');
  fs.writeFileSync(
    ultraLeakIdx,
    fs.readFileSync(ultraLeakIdx, 'utf8').replace(/Extension Points Reserved:[^\n]+/, 'Extension Points Reserved: —'),
  );
  const leakAndExtTrace = await traceSpecs(checklistLeakDir);
  assert.equal(leakAndExtTrace.summary.leaked, 0,
    'Checkboxes under ### Out of Scope, negative parent bullets, or ## Definition of Done must not trigger leaked');
  assert.equal(leakAndExtTrace.capabilities.find(c => c.capId === 'SPEC-CORE-CAP-002')?.coverage, 'reserved',
    'Shared SPEC-APP-NFR-102 must not mark [Backlog + extension point] capability as covered');

  const checkWithSupersededCtx = await checkSpecs(checklistLeakDir);
  assert.ok(
    !checkWithSupersededCtx.findings.some(f => f.file?.endsWith('02-retired.md') && (f.code === 'spec-unindexed-context' || f.code === 'spec-unknown-cap')),
    `checkSpecs must skip overview cross-checks on superseded context files, got: ${JSON.stringify(checkWithSupersededCtx.findings)}`,
  );

  //     (c) Superseded 00-overview.md must not populate ## Spec Context or report getSpecStatus.active=true
  const supOverviewDir = path.join(TEMP_DIR, 'superseded-overview-pin');
  ensureSpecProject(supOverviewDir);
  writeSpecFile(supOverviewDir, '00-overview.md', `---
id: spec-overview
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-OLD-CAP-001\` | \`OLD\` | Legacy | \`[MVP]\` | \`SPEC-OLD-REQ-001, SPEC-OLD-AC-001\` | — | M1 |
| \`SPEC-OLD-CAP-002\` | \`OLD\` | LegacyBacklog | \`[Backlog]\` | — | — | Backlog |
`);
  writeSpecFile(supOverviewDir, '01-active.md', `---
id: spec-active
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Active
`);
  writePlanFile(supOverviewDir, 'p.md', '# Plan\n\n## Tasks\n- [ ] Task 1\n');
  const supStatus = await getSpecStatus(supOverviewDir);
  assert.equal(supStatus.active, false, 'getSpecStatus must report active: false when 00-overview.md is superseded');
  const supPin = await pinPlanSpecContext(supOverviewDir, '.ai-factory/plans/p.md', { dryRun: true });
  assert.ok(
    supPin.specContextBlock.includes('In-Scope Requirements: —\n') &&
      supPin.specContextBlock.includes('Deferred (Backlog): —\n'),
    `Superseded 00-overview.md must not inject stale scope rows into ## Spec Context, got:\n${supPin.specContextBlock}`,
  );

  // Active overview without Master Scope Register must produce a trace gap, not pass
  const noScopeDir = path.join(TEMP_DIR, 'trace-no-scope');
  ensureSpecsDir(noScopeDir);
  writeSpecFile(noScopeDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  const noScopeTrace = await traceSpecs(noScopeDir);
  assert.equal(noScopeTrace.hasGaps, true, 'trace must report gaps when active overview has no Master Scope Register');
  assert.ok(noScopeTrace.warnings?.some(w => w.code === 'spec-trace-scope-missing'),
    'trace must warn with spec-trace-scope-missing when Master Scope Register is absent');

  //     (d) CLI --format invalid --json rejects invalid format; already-up-to-date pin reports cleanly
  let badFormatExit = 0;
  let badFormatStderr = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'invalid', '--json'], {
      cwd: scopedDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    badFormatExit = exitCodeFromError(err);
    badFormatStderr = String(err.stderr ?? '');
  }
  assert.equal(badFormatExit, 1, 'spec check --format invalid --json must reject invalid --format');
  assert.match(
    JSON.parse(badFormatStderr).error,
    /Unsupported --format "invalid"/,
    'JSON-mode errors must be reported on stderr',
  );

  const noopPinOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', identityPlanRel,
  ], { cwd: scopedDir, encoding: 'utf8' });
  assert.ok(noopPinOut.includes('Already up to date:'), `Expected no-op pin message, got: ${noopPinOut}`);

  //     (e) Escaping external spec ref in ## Spec Context triggers spec-path-escape, and symlink guards work cleanly
  const escapeRefPlanRel = '.ai-factory/plans/escape-ref.md';
  fs.writeFileSync(path.join(scopedDir, escapeRefPlanRel), `# Escape Plan
## Spec Context
Specs:
- \`../outside-secret.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);
  const escapeRefCheck = await checkSpecs(scopedDir);
  assert.ok(
    escapeRefCheck.findings.some(f => f.file === escapeRefPlanRel && f.code === 'spec-path-escape' && f.level === 'fail'),
    `checkSpecs must fail with spec-path-escape on ../ path in ## Spec Context, got: ${JSON.stringify(escapeRefCheck.findings)}`,
  );

  const symlinkPlanDir = path.join(TEMP_DIR, 'symlink-plan-fixture');
  ensureSpecProject(symlinkPlanDir);
  fs.mkdirSync(path.join(symlinkPlanDir, 'shared-plans'), { recursive: true });
  writeSpecFile(symlinkPlanDir, '00-overview.md', `---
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
  fs.writeFileSync(path.join(symlinkPlanDir, 'shared-plans/linked-plan.md'), `# Linked Plan
## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const outsidePlanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-plan-outside-'));
  try {
    fs.writeFileSync(path.join(outsidePlanDir, 'outside-plan.md'), '# Outside\n## Spec Context\n- `../x.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n');
    let planSymlinkOk = false;
    try {
      fs.symlinkSync(path.join(symlinkPlanDir, 'shared-plans/linked-plan.md'), path.join(symlinkPlanDir, '.ai-factory/plans/linked.md'));
      fs.symlinkSync(path.join(outsidePlanDir, 'outside-plan.md'), path.join(symlinkPlanDir, '.ai-factory/plans/escaped.md'));
      planSymlinkOk = true;
    } catch (err) {
      planSymlinkOk = false;
      console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping plans-dir symlink test`);
    }
    if (planSymlinkOk) {
      const symPlanCheck = await checkSpecs(symlinkPlanDir);
      // A plans-dir alias to arbitrary markdown is not a plan: discovery only accepts canonical
      // entrypoint shapes. `pinPlanSpecContext` refuses the same target below.
      assert.ok(
        !symPlanCheck.findings.some(f => f.file === 'shared-plans/linked-plan.md' || (f.file ?? '').includes('linked.md')),
        `A plans-dir alias to non-plan markdown must not be discovered by checkSpecs, got: ${JSON.stringify(symPlanCheck.findings)}`,
      );
      // Positive control: a direct child plan with an unverified pin is still checked.
      const directPlanPath = path.join(symlinkPlanDir, '.ai-factory/plans/unpinned.md');
      fs.writeFileSync(directPlanPath, '# Unpinned\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n');
      try {
        const directPlanCheck = await checkSpecs(symlinkPlanDir);
        assert.ok(
          directPlanCheck.findings.some(f => f.file === '.ai-factory/plans/unpinned.md' && f.code === 'spec-unpinned'),
          `A direct child plan with an unverified pin must still be checked, got: ${JSON.stringify(directPlanCheck.findings)}`,
        );
      } finally {
        fs.rmSync(directPlanPath, { force: true });
      }
      assert.ok(
        !symPlanCheck.findings.some(f => f.file?.includes('outside-plan.md') || f.file?.includes('escaped.md')),
        'Escaping symlinked plan in plansDir must be skipped safely',
      );
      // A plans-dir alias authorizes writes only when its canonical target is a configured plan location.
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, 'shared-plans/linked-plan.md'),
        /Refusing to target/,
        'pinPlanSpecContext must reject plan files outside configured plan paths',
      );
      fs.writeFileSync(path.join(symlinkPlanDir, 'README.md'), '# Readme\n');
      fs.mkdirSync(path.join(symlinkPlanDir, '.ai-factory/plans/bundle'), { recursive: true });
      fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/plans/bundle/phase-01.md'), '# Phase\n');
      fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/plans/real.md'), '# Real plan\n');
      fs.symlinkSync(path.join(symlinkPlanDir, 'README.md'), path.join(symlinkPlanDir, '.ai-factory/plans/readme-alias.md'));
      fs.symlinkSync(path.join(symlinkPlanDir, '.ai-factory/plans/bundle/phase-01.md'), path.join(symlinkPlanDir, '.ai-factory/plans/phase-alias.md'));
      fs.symlinkSync(path.join(symlinkPlanDir, '.ai-factory/plans/real.md'), path.join(symlinkPlanDir, '.ai-factory/plans/real-alias.md'));
      const realPin = await pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/real-alias.md');
      assert.equal(realPin.planFile, '.ai-factory/plans/real.md',
        'A plans-dir alias to another plan must pin the canonical plan file');
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/readme-alias.md'),
        /Refusing to target/,
        'A plans-dir alias to a non-plan project file must be rejected',
      );
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/phase-alias.md'),
        /Refusing to target nested plan file/,
        'A plans-dir alias must not bypass the ultra phase-file guard',
      );
      fs.symlinkSync(path.join(outsidePlanDir, 'outside-plan.md'), path.join(symlinkPlanDir, '.ai-factory/specs/09-escape.md'));
      fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/plans/local.md'), '# Local\n');
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/local.md'),
        /resolves via symlink outside project directory/,
        'pinPlanSpecContext must reject escaping symlink in specsDir',
      );
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/linked.md'),
        /Refusing to target/,
        'pinPlanSpecContext must reject a plans alias whose canonical target leaves configured plan paths',
      );
      await assert.rejects(
        traceSpecs(symlinkPlanDir),
        /resolves via symlink outside project directory/,
        'traceSpecs must reject escaping symlink in specsDir',
      );
    }
  } finally {
    fs.rmSync(outsidePlanDir, { recursive: true, force: true });
  }

  // 19. Regression tests for review findings (hash fencing/pre-heading, trace shared NFRs, superseded checks, CLI empty selectors)
  const fencedMarkerSpec = `---
id: spec-fenced-marker
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## 1. Rules
\`\`\`markdown
<!-- aif:section:changelog -->
Example changelog block
\`\`\`
- \`SPEC-CORE-REQ-001\` [MVP]: Rule A.

<!-- aif:section:changelog -->

## 7. History
| Version | Summary |
|---|---|
| 1.0.0 | Initial entry |
`;
  const fencedNorm = normalizeSpecForHash(fencedMarkerSpec);
  assert.ok(fencedNorm.includes('SPEC-CORE-REQ-001'),
    'Fenced <!-- aif:section:changelog --> and blank-line pre-heading changelog marker must not strip normative section 1');
  assert.ok(!fencedNorm.includes('Initial entry'),
    'Pre-heading <!-- aif:section:changelog --> followed by a blank line must still strip the changelog section');
  assert.equal(fencedNorm, normalizeRefSpecForHash(fencedMarkerSpec),
    'src/core/spec.ts and spec-hash.mjs must remain identical on fenced & blank-line pre-heading changelog markers');
  assert.notEqual(
    computeSpecHash(fencedMarkerSpec),
    computeSpecHash(fencedMarkerSpec.replace('Rule A.', 'Rule B.')),
    'Normative edit in section containing fenced changelog marker must change hash',
  );
  assert.equal(
    computeSpecHash(fencedMarkerSpec),
    computeSpecHash(fencedMarkerSpec.replace('Initial entry', 'Updated entry')),
    'Editing changelog preceded by blank-line marker must not change hash',
  );

  // Shared cross-cutting SPEC-APP-NFR-* across multiple [MVP] CAPs must not cause false-positive coverage
  const sharedNfrDir = path.join(TEMP_DIR, 'shared-nfr-trace');
  ensureSpecProject(sharedNfrDir);
  writeSpecFile(sharedNfrDir, '00-overview.md', `---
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
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-APP-NFR-102\` | — | M1 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, SPEC-APP-NFR-102\` | — | M2 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | TaxExt | \`[Backlog + extension point]\` | \`SPEC-BILLING-EXT-001, SPEC-BILLING-AC-002\` | \`TaxPort\` | Backlog |

## 6. Cross-Cutting NFRs
- \`SPEC-APP-NFR-102\` [MVP]: THE SYSTEM SHALL validate inputs.
`);
  writeSpecFile(sharedNfrDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
  - \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify credentials.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeSpecFile(sharedNfrDir, '02-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
1. \`SPEC-BILLING-REQ-001\` [MVP]: WHEN invoicing, THE SYSTEM SHALL persist total.
- \`SPEC-BILLING-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`TaxPort\`.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  // Superseded context carries Extension-Contract AC for SPEC-BILLING-EXT-001 and an obsolete broken AC link
  writeSpecFile(sharedNfrDir, '03-old-billing.md', `---
id: spec-old-billing
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-billing]
---
<!-- aif:spec-mode:modular -->
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-002\` | \`SPEC-BILLING-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
| \`SPEC-OLD-AC-001\` | \`SPEC-DELETED-REQ-999\` | \`Positive\` | **Given** x **When** y **Then** z | \`unit\` |
`);
  writeRoadmap(sharedNfrDir, '- [ ] **M1** — Auth\n- [ ] **M2** — Billing\n');
  writePlanFile(sharedNfrDir, 'auth-only.md', `# Auth Plan

## 1. Tasks
- [ ] Task 1: Implement SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, and SPEC-APP-NFR-102
`);
  const sharedNfrTrace = await traceSpecs(sharedNfrDir);
  assert.deepEqual(
    sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.sharedReqs,
    ['SPEC-APP-NFR-102'],
    'Shared global NFRs must be reported instead of silently excluded from plan attribution',
  );
  assert.equal(sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage, 'covered',
    'SPEC-AUTH-CAP-001 referenced via indented REQ in ## 1. Tasks must be covered');
  assert.equal(sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage, 'partial',
    'Shared SPEC-APP-NFR-102 in Auth plan must not mark unimplemented SPEC-BILLING-CAP-001 as covered');

  const supAcCheck = await checkSpecs(sharedNfrDir);
  assert.ok(
    supAcCheck.findings.some(f => f.code === 'spec-ext-missing-ac' && f.id === 'SPEC-BILLING-CAP-002'),
    'Superseded context Extension-Contract AC must not satisfy active overview EXT contract',
  );
  assert.ok(
    !supAcCheck.findings.some(f => f.file?.endsWith('03-old-billing.md') && f.code === 'spec-broken-link'),
    'Superseded context AC links must not trigger active spec-broken-link failures',
  );

  // Superseded 00-overview.md must not produce spec-unindexed-context or spec-unknown-cap in checkSpecs
  const supOvCheckDir = path.join(TEMP_DIR, 'sup-overview-check');
  ensureSpecsDir(supOvCheckDir);
  writeSpecFile(supOvCheckDir, '00-overview.md', `---
id: spec-overview
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-OLD-CAP-001\` | \`OLD\` | Old | \`[MVP]\` | \`SPEC-OLD-REQ-001\` | — | M1 |
`);
  writeSpecFile(supOvCheckDir, '01-new.md', `---
id: spec-new
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-NEW-CAP-001\` | New | \`[MVP]\` | \`SPEC-NEW-REQ-001, SPEC-NEW-AC-001\` | — | Active |
## 6. Requirements
- \`SPEC-NEW-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-NEW-AC-001\` | \`SPEC-NEW-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const supOvReport = await checkSpecs(supOvCheckDir);
  assert.ok(
    !supOvReport.findings.some(f => f.code === 'spec-unindexed-context' || f.code === 'spec-unknown-cap'),
    `Superseded 00-overview.md must not emit spec-unindexed-context/spec-unknown-cap, got: ${JSON.stringify(supOvReport.findings)}`,
  );

  // All-superseded spec suite under workflow.spec_policy: required must emit spec-inactive-dir in checkSpecs
  const allSupDir = path.join(TEMP_DIR, 'all-superseded-required');
  ensureSpecsDir(allSupDir);
  writeConfig(allSupDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(allSupDir, '00-overview.md', `---
id: spec-overview-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->
`);
  const allSupCheck = await checkSpecs(allSupDir);
  assert.equal(allSupCheck.status, 'fail', 'All-superseded spec suite under spec_policy: required must fail checkSpecs');
  assert.ok(
    allSupCheck.findings.some(f => f.level === 'fail' && f.code === 'spec-inactive-dir'),
    `Expected fail [spec-inactive-dir] for all-superseded suite, got: ${JSON.stringify(allSupCheck.findings)}`,
  );

  // Empty --context "" or --specs "" in spec pin must fail explicitly instead of pinning all specs
  const emptyCtxRes = await runSpecCliInProcess(scopedDir, ['pin', identityPlanRel, '--context', '', '--dry-run']);
  assert.equal(emptyCtxRes.status, 1, 'spec pin --context "" must fail with exit code 1');

  const emptySpecsRes = await runSpecCliInProcess(scopedDir, ['pin', identityPlanRel, '--specs', '', '--dry-run']);
  assert.equal(emptySpecsRes.status, 1, 'spec pin --specs "" must fail with exit code 1');

  // Comma-separated --specs paths carrying directory separators must split into a list
  const csvPlanRel = '.ai-factory/plans/csv-specs.md';
  fs.writeFileSync(path.join(scopedDir, csvPlanRel), '# CSV Plan\n\n## Tasks\n- [ ] Task 1\n');
  const csvSpecsRes = await runSpecCliInProcess(scopedDir, [
    'pin', csvPlanRel,
    '--specs', '.ai-factory/specs/00-overview.md,.ai-factory/specs/01-auth.md',
    '--dry-run', '--json',
  ]);
  assert.equal(csvSpecsRes.status, 0, `spec pin --specs <csv paths> must succeed, got:\n${csvSpecsRes.stdout}\n${csvSpecsRes.stderr}`);
  const csvPinReport = JSON.parse(csvSpecsRes.stdout);
  assert.ok(
    csvPinReport.pinned.some(p => p.file.endsWith('00-overview.md')) &&
      csvPinReport.pinned.some(p => p.file.endsWith('01-auth.md')),
    `Comma-separated --specs must pin both paths, got: ${JSON.stringify(csvPinReport.pinned)}`,
  );

  // Pre-heading prose clears pending section tag, and empty section tag does not leak to following section
  const tagLeakDir = path.join(TEMP_DIR, 'section-tag-leak');
  ensureSpecsDir(tagLeakDir);
  writeSpecFile(tagLeakDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
<!-- aif:section:scope-register -->
Introductory prose resets any earlier stray section marker.

## 1. Summary
| Col | Val |
|---|---|
| A | B |

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`TAG\` | [01-tag.md](01-tag.md) | Tag | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-TAG-CAP-001\` | \`TAG\` | Feature | \`[MVP]\` | \`SPEC-TAG-REQ-001, SPEC-TAG-AC-001\` | — | M1 |
`);
  writeSpecFile(tagLeakDir, '01-tag.md', `---
id: spec-tag
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 1. Empty Intro
<!-- aif:section:extensions -->

## 2. Unrelated Table
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-TAG-CAP-001\` | Feature | \`[MVP]\` | \`SPEC-TAG-REQ-001, SPEC-TAG-AC-001\` | — | Ok |

## 6. Requirements
- \`SPEC-TAG-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-TAG-AC-001\` | \`SPEC-TAG-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeRoadmap(tagLeakDir, '- [ ] **M1** — Tag\n');
  const tagLeakCheck = await checkSpecs(tagLeakDir);
  assert.equal(tagLeakCheck.status, 'pass', `Section tag non-leakage fixture must pass checkSpecs: ${JSON.stringify(tagLeakCheck.findings)}`);
  assert.equal(tagLeakCheck.contexts[0].mvpCount, 0, 'Empty section with <!-- aif:section:extensions --> must not count rows from following section');

  // GitHub notice escaping on clean spec check --format github
  const pctSpecDir = path.join(tagLeakDir, 'specs%100');
  fs.mkdirSync(pctSpecDir, { recursive: true });
  fs.copyFileSync(path.join(tagLeakDir, '.ai-factory/specs/00-overview.md'), path.join(pctSpecDir, '00-overview.md'));
  fs.copyFileSync(path.join(tagLeakDir, '.ai-factory/specs/01-tag.md'), path.join(pctSpecDir, '01-tag.md'));
  const ghNoticeRes = await runSpecCliInProcess(tagLeakDir, ['check', '--dir', 'specs%100', '--format', 'github']);
  assert.equal(ghNoticeRes.status, 0);
  assert.ok(ghNoticeRes.stdout.includes('::notice title=spec-check::PASS (specs%25100): 1 context(s) verified.'),
    `GitHub notice must escape % in specsDir, got: ${ghNoticeRes.stdout}`);

  // In-project symlinked ultra bundle directory in plansDir is checked and traced
  const sharedUltraTarget = path.join(tagLeakDir, 'shared-ultra-bundle');
  ensurePlansDir(tagLeakDir);
  fs.mkdirSync(sharedUltraTarget, { recursive: true });
  fs.writeFileSync(path.join(sharedUltraTarget, 'index.md'), `<!-- aif:plan-mode:ultra -->
# Shared Ultra
## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  fs.writeFileSync(path.join(sharedUltraTarget, 'phase-01.md'), `## Task 1: Tag
Implements SPEC-TAG-REQ-001 and SPEC-TAG-AC-001.
`);
  let ultraDirSymlinkOk = false;
  try {
    fs.symlinkSync(
      sharedUltraTarget,
      path.join(tagLeakDir, '.ai-factory/plans/linked-ultra'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    ultraDirSymlinkOk = true;
  } catch (err) {
    ultraDirSymlinkOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping symlinked ultra bundle trace test`);
  }
  if (ultraDirSymlinkOk) {
    const symUltraTrace = await traceSpecs(tagLeakDir);
    assert.equal(symUltraTrace.summary.mvpCovered, 1, 'In-project symlinked ultra bundle directory must be traced');
  }

  // Empty non-standard changelog section must strip itself and preserve the following normative section
  const emptyChangelogSpec = `---
id: spec-empty-changelog
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## 7. История изменений
<!-- aif:section:changelog -->

## 8. Правила
- \`SPEC-TAG-REQ-001\` [MVP]: Normative rule must remain.
`;
  const emptyChangelogNorm = normalizeSpecForHash(emptyChangelogSpec);
  assert.ok(emptyChangelogNorm.includes('Normative rule must remain.'),
    'Empty non-standard changelog section must not strip the following normative section');
  assert.ok(!emptyChangelogNorm.includes('История изменений'),
    'Empty non-standard changelog section marked with <!-- aif:section:changelog --> must itself be stripped');
  assert.equal(emptyChangelogNorm, normalizeRefSpecForHash(emptyChangelogSpec),
    'src/core/spec.ts and spec-hash.mjs must match on empty non-standard changelog section');

  // Task H2 heading with SPEC-* token (without body repetition) must trace MVP coverage,
  // while negative Task H2 heading must not flag leaked
  const headingTraceDir = path.join(TEMP_DIR, 'task-heading-trace');
  ensureSpecsDir(headingTraceDir);
  fs.mkdirSync(path.join(headingTraceDir, '.ai-factory/plans/u1'), { recursive: true });
  writeSpecFile(headingTraceDir, '00-overview.md', `---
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
| \`SPEC-H-CAP-001\` | \`H\` | Covered | \`[MVP]\` | \`SPEC-H-REQ-001, SPEC-H-AC-001\` | — | M1 |
| \`SPEC-H-CAP-002\` | \`H\` | Deferred | \`[Backlog]\` | — | — | Backlog |
`);
  writeSpecFile(headingTraceDir, '01-h.md', `---
id: spec-h
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-H-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-H-AC-001\` | \`SPEC-H-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writePlanFile(headingTraceDir, 'u1/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Heading Trace
## Phase Index
1. [Phase 1](phase-01.md) — Tasks 1-2
`);
  writePlanFile(headingTraceDir, 'u1/phase-01.md', `## Task 1: Implement SPEC-H-REQ-001 and SPEC-H-AC-001
### Intent
Details without repeating IDs.

## Task 2: Do not implement SPEC-H-CAP-002
### Intent
Guardrail only.
`);
  const headingTrace = await traceSpecs(headingTraceDir);
  assert.equal(headingTrace.summary.mvpCovered, 1, 'SPEC-* tokens in ## Task N: heading must count toward MVP coverage');
  assert.equal(headingTrace.summary.leaked, 0, 'Negative ## Task N: heading ("Do not implement SPEC-...") must not trigger leaked');

  // Empty --format "" must fail explicitly
  const emptyFormatRes = await runSpecCliInProcess(headingTraceDir, ['check', '--format', '']);
  assert.equal(emptyFormatRes.status, 1, 'spec check --format "" must fail with exit code 1');

  // Broken escaping symlink in ## Spec Context / --specs (skipped gracefully if OS denies unprivileged symlinks)
  let brokenSymlinkCreated = false;
  const brokenSpecLink = path.join(headingTraceDir, 'broken-escape.md');
  try {
    fs.symlinkSync(path.join(TEMP_DIR, 'nonexistent-outside-target.md'), brokenSpecLink);
    brokenSymlinkCreated = true;
  } catch (err) {
    brokenSymlinkCreated = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping broken escaping symlink test`);
  }
  if (brokenSymlinkCreated) {
    writePlanFile(headingTraceDir, 'broken-ref.md', `# Broken Ref
## Spec Context
Specs:
- \`broken-escape.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);
    const brokenRefCheck = await checkSpecs(headingTraceDir);
    assert.ok(
      brokenRefCheck.findings.some(f => f.file === '.ai-factory/plans/broken-ref.md' && f.code === 'spec-path-escape'),
      'Broken symlink in ## Spec Context must report spec-path-escape',
    );
    await assert.rejects(
      pinPlanSpecContext(headingTraceDir, '.ai-factory/plans/broken-ref.md', { specs: ['broken-escape.md'] }),
      /broken or escaping symlink/,
      'pinPlanSpecContext --specs must reject broken symlink',
    );
    await assert.rejects(
      pinPlanSpecContext(headingTraceDir, '.ai-factory/plans/broken-ref.md'),
      /broken or escaping symlink/,
      'pinPlanSpecContext refresh mode must reject broken symlink instead of falling back',
    );
  }

  // Refresh-mode pinPlanSpecContext must also reject explicit .. path-escape in ## Spec Context
  writePlanFile(headingTraceDir, 'escape-ref.md', `# Escape Ref
## Spec Context
Specs:
- \`../outside.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);
  await assert.rejects(
    pinPlanSpecContext(headingTraceDir, '.ai-factory/plans/escape-ref.md'),
    /escapes project directory/,
    'pinPlanSpecContext refresh mode must reject .. path escape instead of falling back',
  );

  // 20. Numbered phase task heading (## 1. Task: ...) and shared context-prefixed NFR (SPEC-BILLING-NFR-*)
  const ctxNfrDir = path.join(TEMP_DIR, 'ctx-nfr-heading-trace');
  ensureSpecsDir(ctxNfrDir);
  fs.mkdirSync(path.join(ctxNfrDir, '.ai-factory/plans/u1'), { recursive: true });
  writeSpecFile(ctxNfrDir, '00-overview.md', `---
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
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Charge | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, SPEC-BILLING-NFR-001\` | — | M1 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | Refund | \`[MVP]\` | \`SPEC-BILLING-REQ-002, SPEC-BILLING-AC-002, SPEC-BILLING-NFR-001\` | — | M2 |
`);
  writeSpecFile(ctxNfrDir, '01-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: Charge rule.
- \`SPEC-BILLING-REQ-002\` [MVP]: Refund rule.
- \`SPEC-BILLING-NFR-001\` [MVP]: Idempotency rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-BILLING-AC-002\` | \`SPEC-BILLING-REQ-002\` | \`Positive\` | **Given** x **When** y **Then** z | \`unit\` |
`);
  writePlanFile(ctxNfrDir, 'u1/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Numbered Phase Heading
## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  writePlanFile(ctxNfrDir, 'u1/phase-01.md', `## 1. Task: Implement charge
Covers SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, and SPEC-BILLING-NFR-001 without checkboxes.
`);
  const ctxNfrTrace = await traceSpecs(ctxNfrDir);
  assert.equal(
    ctxNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'covered',
    'Numbered phase task heading (## 1. Task: ...) must count toward MVP coverage',
  );
  assert.equal(
    ctxNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-002')?.coverage,
    'partial',
    'Shared context-prefixed SPEC-BILLING-NFR-001 must not mark unimplemented CAP-002 as covered',
  );

  // Numbered skipped checklist headings (## 5. Out of Scope, ## 6. Definition of Done) and numbered ## 1. Phase Index
  writeSpecFile(ctxNfrDir, '00-overview.md', `${fs.readFileSync(path.join(ctxNfrDir, '.ai-factory/specs/00-overview.md'), 'utf8')}| \`SPEC-BILLING-CAP-003\` | \`BILLING\` | Crypto | \`[Backlog]\` | — | — | Backlog |\n`);
  writePlanFile(ctxNfrDir, 'u1/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Numbered Phase Heading
## 1. Phase Index
1. [Phase 1](phase-01.md) — Task 1

## 5. Out of Scope
- [ ] Confirm SPEC-BILLING-CAP-003 is absent

## 6. Definition of Done
- [ ] Verify SPEC-BILLING-CAP-003 stays excluded
`);
  writePlanFile(ctxNfrDir, 'u1/phase-01.md', `## 1. Task: Implement charge
Covers SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, and SPEC-BILLING-NFR-001 without checkboxes.

## 2. Definition of Done
- [ ] Confirm SPEC-BILLING-CAP-003 is absent
`);
  const numberedSkipTrace = await traceSpecs(ctxNfrDir);
  assert.equal(
    numberedSkipTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'covered',
    'Numbered ## 1. Phase Index must still link phase-01.md for MVP coverage',
  );
  assert.equal(
    numberedSkipTrace.summary.leaked,
    0,
    'Checklists under numbered ## 5. Out of Scope / ## 6. Definition of Done must not trigger leaked',
  );

  // 21. Review fixes: refresh-mode spec pin rejects all-missing/superseded refs instead of expanding scope,
  //     and spec check --format github --strict emits ::error annotations for warnings.
  const staleRefreshPlanRel = '.ai-factory/plans/stale-refresh.md';
  fs.writeFileSync(path.join(scopedDir, staleRefreshPlanRel), `# Stale Refresh Plan

## Spec Context
Specs:
- \`.ai-factory/specs/03-legacy.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
- \`.ai-factory/specs/99-deleted.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'b'.repeat(64)})

## Tasks
- [ ] Task 1
`);
  await assert.rejects(
    pinPlanSpecContext(scopedDir, staleRefreshPlanRel),
    /All specification references in ## Spec Context are missing, inactive, or superseded/,
    'Refresh-mode pinPlanSpecContext must fail instead of expanding scope when all existing refs are missing or superseded',
  );

  const strictGhDir = path.join(TEMP_DIR, 'strict-github-warnings');
  ensureSpecsDir(strictGhDir);
  writeSpecFile(strictGhDir, '00-overview.md', `---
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
  writeSpecFile(strictGhDir, 'notes.md', '# Unmarked legacy file\n');
  const strictGhRes = await runSpecCliInProcess(strictGhDir, ['check', '--format', 'github', '--strict']);
  assert.equal(strictGhRes.status, 1, 'spec check --format github --strict must exit 1 on warning findings');
  assert.ok(
    strictGhRes.stdout.includes('::error file=.ai-factory/specs/notes.md,title=spec-unmarked-file::'),
    `spec check --format github --strict must promote warnings to ::error annotations, got: ${strictGhRes.stdout}`,
  );

  // 22. Review suggestion improvements: numbered anchor headings, flagless external-spec refresh without overview, and traceSpecs status/hasGaps
  const numberedPlanRel = '.ai-factory/plans/numbered-tasks.md';
  fs.writeFileSync(path.join(scopedDir, numberedPlanRel), `# Numbered Plan\n\n## 1. Tasks\n- [ ] Task 1\n`);
  await pinPlanSpecContext(scopedDir, numberedPlanRel, { contexts: ['auth'] });
  const numberedPlanText = fs.readFileSync(path.join(scopedDir, numberedPlanRel), 'utf8');
  assert.ok(
    numberedPlanText.indexOf('## Spec Context') > -1 &&
      numberedPlanText.indexOf('## Spec Context') < numberedPlanText.indexOf('## 1. Tasks'),
    `pinPlanSpecContext must insert ## Spec Context before numbered ## 1. Tasks heading, got:\n${numberedPlanText}`,
  );

  // Flagless refresh when paths.specs has no 00-overview.md but plan already pins an external spec
  const extOnlyDir = path.join(TEMP_DIR, 'external-refresh-no-overview');
  ensurePlansDir(extOnlyDir);
  fs.mkdirSync(path.join(extOnlyDir, 'docs/specs'), { recursive: true });
  const extOnlySpecRel = 'docs/specs/standalone.md';
  fs.writeFileSync(path.join(extOnlyDir, extOnlySpecRel), `---
id: spec-standalone
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Standalone Spec
- \`SPEC-EXT-REQ-001\` [MVP]: Rule v1.
`);
  const extOnlyPlanRel = '.ai-factory/plans/ext-plan.md';
  fs.writeFileSync(path.join(extOnlyDir, extOnlyPlanRel), `# External Plan\n\n## 1. Tasks\n- [ ] Task 1\n`);
  await pinPlanSpecContext(extOnlyDir, extOnlyPlanRel, { specs: [extOnlySpecRel] });
  fs.writeFileSync(path.join(extOnlyDir, extOnlySpecRel), fs.readFileSync(path.join(extOnlyDir, extOnlySpecRel), 'utf8').replace('Rule v1.', 'Rule v2.'));
  const extRefreshed = await pinPlanSpecContext(extOnlyDir, extOnlyPlanRel);
  assert.equal(extRefreshed.updated, true, 'Flagless refresh must update external spec pin even without 00-overview.md');
  assert.equal(extRefreshed.pinned[0]?.file, extOnlySpecRel);

  // traceSpecs returns status & hasGaps directly
  const traceWarnReport = await traceSpecs(ctxNfrDir);
  assert.equal(traceWarnReport.hasGaps, true);
  assert.equal(traceWarnReport.status, 'warn');
  const traceStrictReport = await traceSpecs(ctxNfrDir, undefined, { strict: true });
  assert.equal(traceStrictReport.hasGaps, true);
  assert.equal(traceStrictReport.status, 'fail');

  // 23. Code review suggestion fixes: empty --dir rejection, pre-heading section markers, and external sibling depends_on
  const emptyDirRes = await runSpecCliInProcess(ctxNfrDir, ['check', '--dir', '']);
  assert.equal(emptyDirRes.status, 1, 'spec check --dir "" must fail explicitly instead of scanning project root');

  const preHeadingDir = path.join(TEMP_DIR, 'pre-heading-section-tag');
  ensureSpecsDir(preHeadingDir);
  writeSpecFile(preHeadingDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->

## 1. Введение
Обзор системы.

<!-- aif:section:contexts-map -->
## 2. Карта контекстов
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`PRE\` | [01-pre.md](01-pre.md) | Pre | Standard | \`accepted\` |

<!-- aif:section:scope-register -->
## 3. Матрица охвата
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-PRE-CAP-001\` | \`PRE\` | Item | \`[MVP]\` | \`SPEC-PRE-REQ-001, SPEC-PRE-AC-001\` | — | M1 |
`);
  writeSpecFile(preHeadingDir, '01-pre.md', `---
id: spec-pre
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 1. Общее описание
Текст до предзаголовочного маркера.

<!-- aif:section:extensions -->
## 2. Границы и расширения
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-PRE-CAP-001\` | Item | \`[MVP]\` | \`SPEC-PRE-REQ-001, SPEC-PRE-AC-001\` | — | Active |

## 3. Требования
- \`SPEC-PRE-REQ-001\` [MVP]: Rule.

<!-- aif:section:acceptance-criteria -->
## 4. Критерии приёмки
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-PRE-AC-001\` | \`SPEC-PRE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeRoadmap(preHeadingDir, '- [ ] **M1** — Pre\n');
  const preHeadingCheck = await checkSpecs(preHeadingDir);
  assert.equal(preHeadingCheck.status, 'pass', `Pre-heading section markers on localized headings must pass checkSpecs: ${JSON.stringify(preHeadingCheck.findings)}`);
  assert.equal(preHeadingCheck.contexts[0]?.mvpCount, 1, 'Pre-heading <!-- aif:section:extensions --> must attach to the following ## heading, not the preceding untagged section');

  const extBaseSpecRel = 'docs/specs/base.md';
  const extChildSpecRel = 'docs/specs/child.md';
  fs.writeFileSync(path.join(extOnlyDir, extBaseSpecRel), `---
id: spec-ext-base
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Base External Spec
- \`SPEC-EXTBASE-REQ-001\` [MVP]: Base rule.
`);
  fs.writeFileSync(path.join(extOnlyDir, extChildSpecRel), `---
id: spec-ext-child
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-ext-base]
---
<!-- aif:spec-mode:modular -->

# Child External Spec
- \`SPEC-EXTCHILD-REQ-001\` [MVP]: Child rule.
`);
  const extDepsPlanRel = '.ai-factory/plans/ext-deps-plan.md';
  fs.writeFileSync(path.join(extOnlyDir, extDepsPlanRel), '# External Deps Plan\n\n## 1. Tasks\n- [ ] Task 1\n');
  const extDepsPin = await pinPlanSpecContext(extOnlyDir, extDepsPlanRel, { specs: [extChildSpecRel] });
  assert.deepEqual(
    extDepsPin.pinned.map(p => p.file),
    [extBaseSpecRel, extChildSpecRel],
    'pinPlanSpecContext --specs must transitively pin sibling depends_on specs in external directories',
  );

  // 24. Review suggestion fixes: skipped ref reporting, external sibling symlink dependency guard,
  //     singular ## Task heading in single-file plans, and conflicting --json + --format rejection.
  const partialRefreshPlanRel = '.ai-factory/plans/partial-refresh.md';
  fs.writeFileSync(path.join(scopedDir, partialRefreshPlanRel), `# Partial Refresh Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
- \`.ai-factory/specs/03-legacy.md\` (Version: 1.0.0, Status: superseded, SHA256: ${'b'.repeat(64)})
- \`.ai-factory/specs/99-removed.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'c'.repeat(64)})

## Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
- Covers auth flow via singular task heading without checkboxes.
`);
  const blockedRefreshRes = await runSpecCliInProcess(scopedDir, ['pin', partialRefreshPlanRel, '--json']);
  assert.equal(blockedRefreshRes.status, 1, 'Flagless spec pin refresh must refuse to drop unresolved refs');
  const blockedRefreshError = JSON.parse(blockedRefreshRes.stderr.slice(blockedRefreshRes.stderr.indexOf('{')));
  assert.match(
    blockedRefreshError.error,
    /Refusing to drop 2 spec reference\(s\)/,
    'Flagless spec pin refresh must explain the dropped refs and point to --prune',
  );
  const partialRefreshRes = await runSpecCliInProcess(scopedDir, ['pin', partialRefreshPlanRel, '--prune', '--json']);
  assert.equal(partialRefreshRes.status, 0);
  const partialRefreshOut = JSON.parse(partialRefreshRes.stdout);
  Object.assign(ctx, { extDepsPlanRel: extDepsPlanRel, extOnlyDir: extOnlyDir, partialRefreshOut: partialRefreshOut, supOverviewDir: supOverviewDir });
}