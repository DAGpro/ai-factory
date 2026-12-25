// Split from scripts/test-aif-spec.mjs: original lines 3947-4903.
export async function runPart5(ctx) {
  const { SPEC_FINDING_CODES, SPEC_PIN_WARNING_CODES, SPEC_TRACE_WARNING_CODES, TEMP_DIR, analyzeSpecImpact, assert, assertMatchesSchema, checkPlanSpecPins, checkSpecs, cliPath, computeRefSpecHash, computeSpecHash, countOpenQuestions, execFileSync, extractSectionsOutsideFences, findSection, fs, normalizeRefSpecForHash, normalizeSpecForHash, parseSpecFrontmatter, path, pinPlanSpecContext, read, readPlanAndPhaseTokens, resolveSpecInputPath, resolveSpecProjectRoot, review2Dir, runSpecCliInProcess, supOverviewDir, traceSpecs, ensurePlansDir, ensureSpecProject, ensureSpecsDir, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  if (ctx.SPEC_FINDING_CODES === undefined) throw new Error('spec split: missing context value SPEC_FINDING_CODES');
  if (ctx.SPEC_PIN_WARNING_CODES === undefined) throw new Error('spec split: missing context value SPEC_PIN_WARNING_CODES');
  if (ctx.SPEC_TRACE_WARNING_CODES === undefined) throw new Error('spec split: missing context value SPEC_TRACE_WARNING_CODES');
  if (ctx.TEMP_DIR === undefined) throw new Error('spec split: missing context value TEMP_DIR');
  if (ctx.analyzeSpecImpact === undefined) throw new Error('spec split: missing context value analyzeSpecImpact');
  if (ctx.assert === undefined) throw new Error('spec split: missing context value assert');
  if (ctx.assertMatchesSchema === undefined) throw new Error('spec split: missing context value assertMatchesSchema');
  if (ctx.checkPlanSpecPins === undefined) throw new Error('spec split: missing context value checkPlanSpecPins');
  if (ctx.checkSpecs === undefined) throw new Error('spec split: missing context value checkSpecs');
  if (ctx.cliPath === undefined) throw new Error('spec split: missing context value cliPath');
  if (ctx.computeRefSpecHash === undefined) throw new Error('spec split: missing context value computeRefSpecHash');
  if (ctx.computeSpecHash === undefined) throw new Error('spec split: missing context value computeSpecHash');
  if (ctx.countOpenQuestions === undefined) throw new Error('spec split: missing context value countOpenQuestions');
  if (ctx.execFileSync === undefined) throw new Error('spec split: missing context value execFileSync');
  if (ctx.extractSectionsOutsideFences === undefined) throw new Error('spec split: missing context value extractSectionsOutsideFences');
  if (ctx.findSection === undefined) throw new Error('spec split: missing context value findSection');
  if (ctx.fs === undefined) throw new Error('spec split: missing context value fs');
  if (ctx.normalizeRefSpecForHash === undefined) throw new Error('spec split: missing context value normalizeRefSpecForHash');
  if (ctx.normalizeSpecForHash === undefined) throw new Error('spec split: missing context value normalizeSpecForHash');
  if (ctx.path === undefined) throw new Error('spec split: missing context value path');
  if (ctx.pinPlanSpecContext === undefined) throw new Error('spec split: missing context value pinPlanSpecContext');
  if (ctx.read === undefined) throw new Error('spec split: missing context value read');
  if (ctx.resolveSpecInputPath === undefined) throw new Error('spec split: missing context value resolveSpecInputPath');
  if (ctx.resolveSpecProjectRoot === undefined) throw new Error('spec split: missing context value resolveSpecProjectRoot');
  if (ctx.review2Dir === undefined) throw new Error('spec split: missing context value review2Dir');
  if (ctx.runSpecCliInProcess === undefined) throw new Error('spec split: missing context value runSpecCliInProcess');
  if (ctx.supOverviewDir === undefined) throw new Error('spec split: missing context value supOverviewDir');
  if (ctx.traceSpecs === undefined) throw new Error('spec split: missing context value traceSpecs');
  writePlanFile(review2Dir, 'auth-plan.md', `# Auth Plan

## Tasks
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
Plain prose paragraph at indent 0 mentioning SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002.
`);
  writePlanFile(review2Dir, 'billing-plan.md', `# Billing Plan

## Tasks
- [ ] Task 1: Implement SPEC-BILLING-REQ-001 and SPEC-BILLING-AC-001
  - Do not implement SPEC-AUTH-REQ-001
`);
  writePlanFile(review2Dir, 'ultra-auth/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Auth

## Phase Index
1. [Phase 1](phase-01.md) — Reset
`);
  writePlanFile(review2Dir, 'ultra-auth/phase-01.md', `## Tasks
- [ ] Task 1: Implement SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002
`);
  await pinPlanSpecContext(review2Dir, '.ai-factory/plans/auth-plan.md', { contexts: ['auth'] });
  await pinPlanSpecContext(review2Dir, '.ai-factory/plans/billing-plan.md', { contexts: ['billing'] });

  const impactContextRes = await analyzeSpecImpact(review2Dir, 'auth');
  assert.deepEqual(
    impactContextRes.affectedPlans,
    ['.ai-factory/plans/auth-plan.md', '.ai-factory/plans/ultra-auth/index.md'],
    'analyzeSpecImpact(auth) must ignore billing-plan.md (overview Deferred/Excluded & negative mention) while matching ultra phase tasks',
  );
  const impactReqRes = await analyzeSpecImpact(review2Dir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(
    impactReqRes.affectedPlans,
    ['.ai-factory/plans/auth-plan.md'],
    'analyzeSpecImpact(SPEC-AUTH-REQ-001) must not include billing-plan.md due to negative Do not implement mention',
  );

  const proseTraceRes = await traceSpecs(review2Dir);
  assert.equal(
    proseTraceRes.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-002')?.implementationState,
    'planned',
    'Unindented prose after [x] checkbox must reset checkbox state and keep CAP-002 planned',
  );

  // Check conflicting flags on spec pin --check (both API and CLI)
  await assert.rejects(
    checkPlanSpecPins(review2Dir, '.ai-factory/plans/auth-plan.md', { allPlans: true }),
    /Cannot combine --all-plans with <planPath>/,
  );
  for (const badArgs of [
    ['pin', '--check', '--all-plans', '.ai-factory/plans/auth-plan.md'],
    ['pin', '--check', '--dry-run', '.ai-factory/plans/auth-plan.md'],
    ['pin', '--check', '--context', 'auth', '.ai-factory/plans/auth-plan.md'],
  ]) {
    const badPinRes = await runSpecCliInProcess(review2Dir, badArgs);
    assert.equal(badPinRes.status, 1, `Incompatible pin --check flags must exit 1: ${badArgs.join(' ')}`);
  }

  // Localized changelog heading line resolution + unpinned versionStale guard + Mermaid leaked/missing nodes
  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/specs/01-auth.md'),
    fs.readFileSync(path.join(review2Dir, '.ai-factory/specs/01-auth.md'), 'utf8') +
      '\n## 9. История изменений\n<!-- aif:section:changelog -->\n### Unexpected subsection\n- v2\n',
  );
  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/plans/unpinned-ver.md'),
    '# Unpinned\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  const localizedChangelogCheck = await checkSpecs(review2Dir);
  const localizedChangelogFinding = localizedChangelogCheck.findings.find(f => f.code === 'spec-changelog-unexpected-content');
  assert.ok(
    localizedChangelogFinding?.line && localizedChangelogFinding.line > 0,
    'spec-changelog-unexpected-content must resolve line number for localized changelog headings',
  );
  const unpinnedVerPlan = localizedChangelogCheck.plans.find(p => p.planFile.endsWith('unpinned-ver.md'));
  assert.ok(unpinnedVerPlan, 'unpinned-ver.md must appear in the plan drift report');
  assert.equal(unpinnedVerPlan.versionStale, undefined, 'Unpinned plan entry must not set versionStale: true');

  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/specs/00-overview.md'),
    fs.readFileSync(path.join(review2Dir, '.ai-factory/specs/00-overview.md'), 'utf8') +
      '| `` | `AUTH` | Bad1 | `[MVP]` | — | — | M1 |\n| `` | `AUTH` | Bad2 | `[MVP]` | — | — | M1 |\n',
  );
  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/plans/auth-plan.md'),
    fs.readFileSync(path.join(review2Dir, '.ai-factory/plans/auth-plan.md'), 'utf8') +
      '\n- [ ] Accidental leak: SPEC-AUTH-CAP-004\n',
  );
  const leakedMermaidRes = await runSpecCliInProcess(review2Dir, ['trace', '--format', 'mermaid']);
  assert.equal(leakedMermaidRes.status, 0);
  const leakedMermaidOut = leakedMermaidRes.stdout;
  assert.ok(
    leakedMermaidOut.includes('-.->|LEAKED| PLAN__ai_factory_plans_auth_plan_md'),
    `Mermaid output must include leakedInPlans edge, got:\n${leakedMermaidOut}`,
  );
  assert.ok(
    leakedMermaidOut.includes('CAP__missing_6[') && leakedMermaidOut.includes('CAP__missing_7['),
    `Mermaid output must emit distinct node IDs for multiple missing Cap IDs, got:\n${leakedMermaidOut}`,
  );

  // 31. Comprehensive P1 + P2 Audit Fixes:
  //     (a) spec pin --check standalone PLAN.md / FIX_PLAN.md exemption + policy parity with checkSpecs
  //     (b) spec check when 00-overview.md is superseded with active contexts
  //     (c) spec trace --milestone, --planned-only, and spec-scope-leak in checkSpecs/pinPlanSpecContext
  //     (d) spec impact nonexistent ID -> found: false
  //     (e) inline-code `<!--` comment stripping safety, YAML inline-list quoted commas, ---\n---\n empty frontmatter
  //     (f) pinPlanSpecContext missing status rejection & missing version warning
  //     (g) subdirectory CLI root resolution, Mermaid collision disambiguation, and schema/JSON validation
  const auditFixDir = path.join(TEMP_DIR, 'audit-p1-p2');
  ensureSpecProject(auditFixDir);
  writeRoadmap(auditFixDir, '# Roadmap\n\n- [ ] **M1** — Core\n- [ ] **M2** — Next\n');
  writeSpecFile(auditFixDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
tags: ["alpha,beta", "gamma"]
---
<!-- aif:spec-mode:modular -->
# Overview

## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Next Wave | \`[MVP]\` | \`SPEC-CORE-REQ-002, SPEC-CORE-AC-002\` | — | M2 |
| \`SPEC-CORE-CAP-003\` | \`CORE\` | Deferred | \`[Backlog]\` | \`SPEC-CORE-REQ-003\` | — | Backlog |
`);
  writeSpecFile(auditFixDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Core

## 6. Behavioral Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: WHEN user logs in, THE SYSTEM SHALL allow \`<!--\` inline tag with cap 10.
- \`SPEC-CORE-REQ-002\` [MVP]: WHEN next wave runs, THE SYSTEM SHALL handle M2.
- \`SPEC-CORE-REQ-003\` [Backlog]: Deferred behavior.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** ok | \`unit\` |
| \`SPEC-CORE-AC-002\` | \`SPEC-CORE-REQ-002\` | \`Positive\` | **Given** next **When** run **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/PLAN.md'), '# Fast Plan\n\n## Tasks\n- [ ] Quick chore\n');
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/FIX_PLAN.md'), '# Fix Plan\n\n## Fix Checklist\n- [ ] Hotfix\n');
  writePlanFile(auditFixDir, 'm1-plan.md', `# M1 Plan

## Tasks
- [ ] Implement SPEC-CORE-CAP-001, SPEC-CORE-REQ-001, and SPEC-CORE-AC-001
`);

  // (a) Under optional policy, both checkSpecs and spec pin --check --all-plans / single PLAN.md / FIX_PLAN.md pass
  const optionalAllPinCheck = await checkPlanSpecPins(auditFixDir, undefined, { allPlans: true });
  assert.equal(optionalAllPinCheck.status, 'pass', 'spec pin --check --all-plans must pass under spec_policy: optional');
  const strictAllPinCheck = await checkPlanSpecPins(auditFixDir, undefined, { allPlans: true, strict: true });
  assert.equal(strictAllPinCheck.status, 'fail', '--strict must enforce missing ## Spec Context in --all-plans mode');
  assert.ok(
    strictAllPinCheck.issues.some(i => i.state === 'missing-context'),
    `--strict --all-plans must report missing-context, got: ${JSON.stringify(strictAllPinCheck.issues)}`,
  );
  for (const standaloneRel of ['.ai-factory/PLAN.md', '.ai-factory/FIX_PLAN.md']) {
    const singleStandalone = await checkPlanSpecPins(auditFixDir, standaloneRel);
    assert.equal(singleStandalone.status, 'pass', `Single-plan pin --check on ${standaloneRel} must exempt standalone plan`);
  }

  // Under recommended policy, a missing ## Spec Context stays a spec check warning, so pin --check does not fail
  writeConfig(auditFixDir, 'workflow:\n  spec_policy: recommended\n');
  const recMissingM1 = await checkPlanSpecPins(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.equal(recMissingM1.status, 'pass', 'Non-standalone plan without Spec Context must not fail pin --check under recommended');

  // Under required policy, single-plan pin --check on PLAN.md & FIX_PLAN.md still passes, while m1-plan.md fails until pinned
  writeConfig(auditFixDir, 'workflow:\n  spec_policy: required\n');
  for (const standaloneRel of ['.ai-factory/PLAN.md', '.ai-factory/FIX_PLAN.md']) {
    const reqStandalone = await checkPlanSpecPins(auditFixDir, standaloneRel);
    assert.equal(reqStandalone.status, 'pass', `Single-plan pin --check on ${standaloneRel} must stay exempt under required`);
  }
  const reqMissingM1 = await checkPlanSpecPins(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.equal(reqMissingM1.status, 'fail', 'Non-standalone plan without Spec Context must fail under required');
  assert.equal(reqMissingM1.issues[0]?.state, 'missing-context');

  // Pin m1-plan.md via CLI from a subdirectory (.ai-factory/plans)
  const subdirPinOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', 'm1-plan.md', '--json',
  ], { cwd: path.join(auditFixDir, '.ai-factory/plans'), encoding: 'utf8' }));
  assert.equal(subdirPinOut.status, 'ok');
  assert.equal(subdirPinOut.planFile, '.ai-factory/plans/m1-plan.md');

  // Running spec check and spec pin --check from a subdirectory resolves enclosing project root
  const subdirCheckOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'check', '--strict', '--json',
  ], { cwd: path.join(auditFixDir, '.ai-factory/plans'), encoding: 'utf8' }));
  assert.equal(subdirCheckOut.status, 'pass', `spec check from subdirectory must pass: ${JSON.stringify(subdirCheckOut)}`);
  const subdirPinCheckOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '--check', '--all-plans', '--json',
  ], { cwd: path.join(auditFixDir, '.ai-factory/plans'), encoding: 'utf8' }));
  assert.equal(subdirPinCheckOut.status, 'pass');

  // (c) spec trace --milestone M1 --strict & --planned-only --strict pass even while M2 is unplanned
  const fullTraceUnplanned = await traceSpecs(auditFixDir, undefined, { strict: true });
  assert.equal(fullTraceUnplanned.status, 'fail', 'Full trace --strict without milestone filter fails while M2 is unplanned');
  assert.equal(fullTraceUnplanned.summary.mvpUnplanned, 1);

  const fullTraceText = execFileSync(process.execPath, [
    cliPath, 'spec', 'trace',
  ], { cwd: auditFixDir, encoding: 'utf8' });
  assert.ok(fullTraceText.includes('mvpUnplanned=1'), `spec trace text summary must include mvpUnplanned=1, got:\n${fullTraceText}`);

  const m1TraceOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'trace', '--milestone', 'M1', '--strict', '--json',
  ], { cwd: auditFixDir, encoding: 'utf8' }));
  assert.equal(m1TraceOut.status, 'pass', 'spec trace --milestone M1 --strict must pass when M1 is covered');
  assert.equal(m1TraceOut.capabilities.filter(c => c.targetMilestone === 'M1').length, 1);

  const plannedOnlyTrace = await traceSpecs(auditFixDir, undefined, { strict: true, plannedOnly: true });
  assert.equal(plannedOnlyTrace.status, 'pass', 'spec trace --planned-only --strict must ignore unplanned M2 capability');
  const plannedOnlyNonStrictTrace = await traceSpecs(auditFixDir, undefined, { plannedOnly: true });
  assert.equal(plannedOnlyNonStrictTrace.status, 'pass', 'spec trace --planned-only must set status=pass and hasGaps=false');
  assert.equal(plannedOnlyNonStrictTrace.hasGaps, false);

  // (d) spec impact nonexistent SPEC-* ID returns found: false
  const nonexistentImpact = await analyzeSpecImpact(auditFixDir, 'SPEC-CORE-REQ-999');
  assert.equal(nonexistentImpact.found, false, 'analyzeSpecImpact for nonexistent SPEC ID must return found: false');
  assert.deepEqual(nonexistentImpact.affectedCapabilities, []);
  assert.deepEqual(nonexistentImpact.affectedRequirements, []);

  // (e) Inline-code `<!--` must not swallow following normative text; quoted YAML commas & empty frontmatter parity
  const coreSpecPath = path.join(auditFixDir, '.ai-factory/specs/01-core.md');
  const coreBefore = fs.readFileSync(coreSpecPath, 'utf8');
  const coreAfter = coreBefore.replace('with cap 10.', 'with cap 99.');
  assert.notEqual(computeSpecHash(coreBefore), computeSpecHash(coreAfter),
    'Modifying normative text after inline-code `<!--` must change spec hash');
  assert.equal(computeSpecHash(coreBefore), computeRefSpecHash(coreBefore),
    'shared.ts and spec-hash.mjs must agree on inline-code `<!--` spec');
  assert.equal(computeSpecHash(coreAfter), computeRefSpecHash(coreAfter));

  const yamlQuotedA = '---\nid: spec-y\ntype: spec\nstatus: accepted\ndepends_on: ["alpha,beta", "gamma"]\n---\nBody\n';
  const yamlQuotedB = '---\nid: spec-y\ntype: spec\nstatus: accepted\ndepends_on: ["alpha,beta", gamma]\n---\nBody\n';
  assert.equal(computeSpecHash(yamlQuotedA), computeSpecHash(yamlQuotedB));
  assert.equal(computeSpecHash(yamlQuotedA), computeRefSpecHash(yamlQuotedA));
  assert.ok(normalizeSpecForHash(yamlQuotedA).includes('depends_on: ["alpha,beta", gamma]'),
    'Quoted comma in YAML inline list must not be split');

  const emptyFmWithBody = '---\n---\n\n# Empty FM\n';
  assert.equal(normalizeSpecForHash(emptyFmWithBody), normalizeRefSpecForHash(emptyFmWithBody));
  assert.ok(normalizeSpecForHash(emptyFmWithBody).startsWith('---\n---\n'),
    'Empty frontmatter ---\\n---\\n must be parsed and normalized cleanly');

  // Parity matrix: keep shared.ts and the standalone spec-hash.mjs normalization in lockstep.
  const hashParityFixtures = [
    '\uFEFF---\r\nid: spec-crlf\r\ntype: spec\r\nstatus: accepted\r\nversion: 1.0.0\r\n---\r\nBody with CRLF\r\n',
    '---\nid: spec-block\ntype: spec\nstatus: accepted\ndepends_on:\n  - spec-a\n  - spec-b\n---\nBody\n',
    '---\nid: spec-volatile\ntype: spec\nstatus: accepted\nversion: 2.0.0\nupdated: 2026-01-01\nowners: [alice, bob]\naffects: [spec-x]\n---\nBody\n',
    '---\nid: spec-code\ntype: spec\nstatus: accepted\n---\nInline `<!-- kept -->` code\n',
    '---\nid: spec-tick\ntype: spec\nstatus: accepted\n---\nUnclosed `tick\n   \n<!-- hidden -->\nNormative text\n',
    '---\nid: spec-sections\ntype: spec\nstatus: accepted\n---\n<!-- aif:spec-mode:modular -->\n## Contexts <!-- aif:section:contexts-map -->\n| # | Context ID | Spec File | Role | Depends On | Status |\n|---|---|---|---|---|---|\n| 1 | `CORE` | [01-core.md](01-core.md) | Core | - | draft |\n\n## Changelog <!-- aif:section:changelog -->\n- changed\n',
    '---\nid: spec-ru\ntype: spec\nstatus: accepted\n---\n## 7. Журнал изменений\n| Версия | Дата |\n|---|---|\n| 1.0.0 | 2026-01-01 |\n\n## Карта контекстов\n| # | Context ID | Spec File | Responsibility | Preset | Status |\n|---|---|---|---|---|---|\n| 1 | `CORE` | [01-core.md](01-core.md) | Core | Standard | draft |\n\n## 8. Нормативные требования\n- `SPEC-CORE-REQ-001`: THE SYSTEM SHALL stay.\n',
    '---\nid: spec-zh\ntype: spec\nstatus: accepted\n---\n## 变更日志\n- 1.0.0: 初始版本\n\n## 3. 行为需求\n- `SPEC-CORE-REQ-001`: THE SYSTEM SHALL respond.\n',
  ];
  for (const fixture of hashParityFixtures) {
    assert.equal(
      computeSpecHash(fixture),
      computeRefSpecHash(fixture),
      `shared.ts and spec-hash.mjs must agree on fixture: ${JSON.stringify(fixture.slice(0, 50))}`,
    );
  }

  // Localized section headings without anchors must still be normalized identically:
  // translated changelog sections are excluded and contexts-map status cells are dropped.
  const ruLocalizedSpec = hashParityFixtures[hashParityFixtures.length - 2];
  const normalizedRuLocalizedSpec = normalizeSpecForHash(ruLocalizedSpec);
  assert.ok(
    !normalizedRuLocalizedSpec.includes('Журнал изменений'),
    'Localized changelog heading must be excluded from the normalized hash',
  );
  assert.ok(
    !normalizedRuLocalizedSpec.includes('| draft |'),
    'Localized Bounded Contexts Map status column must be normalized away',
  );
  assert.ok(
    normalizedRuLocalizedSpec.includes('Нормативные требования'),
    'Normative sections after a localized changelog must remain in the normalized hash',
  );
  assert.ok(
    !normalizeSpecForHash(hashParityFixtures[hashParityFixtures.length - 1]).includes('变更日志'),
    'Localized (CJK) changelog heading must be excluded from the normalized hash',
  );

  // Open Questions written as a table are counted (not only bullet lists).
  const tableOpenQuestions = extractSectionsOutsideFences(
    '## Open Questions\n<!-- aif:section:open-questions -->\n| Question | Owner |\n|---|---|\n| Ship it? | team |\n| [x] Solved | team |\n',
  );
  assert.equal(
    countOpenQuestions(tableOpenQuestions),
    1,
    'Table-form open questions must be counted while resolved [x] rows are skipped',
  );

  // A plan pinning a spec still gets spec-ref-missing when paths.specs is absent.
  const planWithoutSpecsDir = path.join(TEMP_DIR, 'plan-ref-without-specs-dir');
  ensurePlansDir(planWithoutSpecsDir);
  fs.writeFileSync(
    path.join(planWithoutSpecsDir, '.ai-factory/plans/p.md'),
    '# Plan\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  const planWithoutSpecsCheck = await checkSpecs(planWithoutSpecsDir);
  assert.ok(
    planWithoutSpecsCheck.findings.some(f => f.code === 'spec-ref-missing' && f.level === 'warn'),
    `checkSpecs must still validate plan Spec Context refs when paths.specs is absent: ${JSON.stringify(planWithoutSpecsCheck.findings)}`,
  );
  assert.equal(
    planWithoutSpecsCheck.plans.length,
    1,
    'Plan drift entries must be reported even without a specs directory',
  );

  // (f) pinPlanSpecContext rejects missing status and warns on missing version
  const badMetaDir = path.join(TEMP_DIR, 'pin-missing-meta');
  ensureSpecProject(badMetaDir);
  writePlanFile(badMetaDir, 'p.md', '# Plan\n\n## Tasks\n- [ ] T1\n');
  writeSpecFile(badMetaDir, '00-overview.md', '---\nid: ov\ntype: spec\n---\n<!-- aif:spec-mode:modular -->\n# Ov\n');
  await assert.rejects(
    pinPlanSpecContext(badMetaDir, '.ai-factory/plans/p.md'),
    /missing a valid frontmatter status/,
    'pinPlanSpecContext must reject specs missing frontmatter status',
  );
  writeSpecFile(badMetaDir, '00-overview.md', '---\nid: ov\ntype: spec\nstatus: accepted\n---\n<!-- aif:spec-mode:modular -->\n# Ov\n');
  const noVersionPin = await pinPlanSpecContext(badMetaDir, '.ai-factory/plans/p.md');
  assert.ok(
    noVersionPin.warnings?.some(w => w.code === 'spec-pin-missing-version'),
    'pinPlanSpecContext must emit spec-pin-missing-version warning when version is omitted',
  );

  // (b) Superseded 00-overview.md with active context still reports spec-inactive-dir in checkSpecs
  const supCheckOpt = await checkSpecs(supOverviewDir);
  assert.ok(
    supCheckOpt.findings.some(f => f.code === 'spec-inactive-dir' && f.level === 'warn'),
    `checkSpecs must warn spec-inactive-dir when 00-overview.md is superseded under optional: ${JSON.stringify(supCheckOpt.findings)}`,
  );
  writeConfig(supOverviewDir, 'workflow:\n  spec_policy: required\n');
  const supCheckReq = await checkSpecs(supOverviewDir);
  assert.ok(
    supCheckReq.findings.some(f => f.code === 'spec-inactive-dir' && f.level === 'fail'),
    'checkSpecs must fail spec-inactive-dir when 00-overview.md is superseded under required',
  );

  // (c2) spec-scope-leak detected by checkSpecs (with accurate task line, skipping Deferred guardrail) and warned by pinPlanSpecContext
  const m1PlanPath = path.join(auditFixDir, '.ai-factory/plans/m1-plan.md');
  const m1CleanContent = fs.readFileSync(m1PlanPath, 'utf8');
  // In --dry-run mode, pinPlanSpecContext must evaluate nextContent rather than stale In-Scope Requirements on disk
  fs.writeFileSync(
    m1PlanPath,
    m1CleanContent.replace(/^In-Scope Requirements:.*$/m, 'In-Scope Requirements: SPEC-CORE-CAP-001, SPEC-CORE-CAP-003'),
  );
  const dryRunCleanPin = await pinPlanSpecContext(auditFixDir, '.ai-factory/plans/m1-plan.md', {
    contexts: ['core'],
    dryRun: true,
  });
  assert.ok(
    !dryRunCleanPin.warnings?.some(w => w.code === 'spec-scope-leak'),
    'pinPlanSpecContext --dry-run must evaluate nextContent instead of stale on-disk In-Scope Requirements',
  );
  fs.writeFileSync(m1PlanPath, `${m1CleanContent}\n- [ ] Leak SPEC-CORE-CAP-003\n`);
  const leakPinRes = await pinPlanSpecContext(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.ok(
    leakPinRes.warnings?.some(w => w.code === 'spec-scope-leak'),
    'pinPlanSpecContext must warn spec-scope-leak when plan tasks reference Backlog/Out-of-Scope IDs',
  );
  const leakCheckRes = await checkSpecs(auditFixDir);
  const leakFinding = leakCheckRes.findings.find(f => f.code === 'spec-scope-leak' && f.level === 'fail');
  assert.ok(leakFinding, 'checkSpecs must fail with spec-scope-leak when plan tasks reference Backlog/Out-of-Scope IDs');
  const m1Lines = fs.readFileSync(m1PlanPath, 'utf8').split(/\r?\n/);
  const expectedLeakLine = m1Lines.findIndex(l => l.includes('- [ ] Leak SPEC-CORE-CAP-003')) + 1;
  assert.equal(
    leakFinding.line,
    expectedLeakLine,
    `spec-scope-leak line must point to task line ${expectedLeakLine} rather than Deferred (Backlog) guardrail`,
  );

  // (g) Mermaid collision disambiguation (a-b.md vs a_b.md) & schema parity/output validation
  writePlanFile(auditFixDir, 'a-b.md', '# AB\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001\n');
  writePlanFile(auditFixDir, 'a_b.md', '# AB2\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001\n');
  const collisionMermaidRes = await runSpecCliInProcess(auditFixDir, ['trace', '--format', 'mermaid']);
  assert.equal(collisionMermaidRes.status, 0);
  const collisionMermaid = collisionMermaidRes.stdout;
  assert.ok(
    collisionMermaid.includes('PLAN__ai_factory_plans_a_b_md["') &&
      collisionMermaid.includes('PLAN__ai_factory_plans_a_b_md_2["'),
    `Mermaid formatter must disambiguate colliding plan IDs, got:\n${collisionMermaid}`,
  );

  const reportSchema = JSON.parse(read('schemas/spec-reports.schema.json'));
  assert.deepEqual(
    [...reportSchema.$defs.SpecFindingCode.enum].sort(),
    [...SPEC_FINDING_CODES].sort(),
    'schemas/spec-reports.schema.json SpecFindingCode enum must stay in sync with SPEC_FINDING_CODES',
  );
  assert.deepEqual(
    [...reportSchema.$defs.SpecPinWarningCode.enum].sort(),
    [...SPEC_PIN_WARNING_CODES].sort(),
    'schemas/spec-reports.schema.json SpecPinWarningCode enum must stay in sync with SPEC_PIN_WARNING_CODES',
  );
  assert.deepEqual(
    [...reportSchema.$defs.SpecTraceWarningCode.enum].sort(),
    [...SPEC_TRACE_WARNING_CODES].sort(),
    'schemas/spec-reports.schema.json SpecTraceWarningCode enum must stay in sync with SPEC_TRACE_WARNING_CODES',
  );
  for (const defName of ['SpecHashReport', 'SpecCheckReport', 'SpecStatusReport', 'SpecTraceReport', 'SpecPinReport', 'SpecPinCheckReport', 'SpecImpactReport']) {
    assert.ok(reportSchema.$defs[defName], `Schema must define $defs.${defName}`);
  }
  const validatedReportDefs = new Set();
  const assertReportMatchesSchema = (value, defName, label) => {
    validatedReportDefs.add(defName);
    assertMatchesSchema(value, reportSchema.$defs[defName], reportSchema.$defs, label);
  };

  // Verify real CLI JSON payloads satisfy strict schemas (required keys, additionalProperties: false, enums, patterns)
  const liveHashRes = await runSpecCliInProcess(auditFixDir, ['hash', '--json']);
  assert.equal(liveHashRes.status, 0);
  assertReportMatchesSchema(JSON.parse(liveHashRes.stdout), 'SpecHashReport', 'SpecHashReport');
  const liveHashPayload = JSON.parse(liveHashRes.stdout);
  assert.throws(
    () => assertMatchesSchema({ ...liveHashPayload, unexpected_field: true }, reportSchema.$defs.SpecHashReport, reportSchema.$defs, 'SpecHashReport'),
    /SpecHashReport/,
    'Schema validation must reject a report with an unexpected field',
  );
  assert.throws(
    () => assertMatchesSchema({ ...liveHashPayload, files: 'not-an-array' }, reportSchema.$defs.SpecHashReport, reportSchema.$defs, 'SpecHashReport'),
    /SpecHashReport/,
    'Schema validation must reject a report with a wrong field type',
  );

  const liveCheckRes = await runSpecCliInProcess(auditFixDir, ['check', '--json']);
  assertReportMatchesSchema(JSON.parse(liveCheckRes.stdout), 'SpecCheckReport', 'SpecCheckReport');

  const liveStatusRes = await runSpecCliInProcess(auditFixDir, ['status', '--json']);
  assert.equal(liveStatusRes.status, 0);
  assertReportMatchesSchema(JSON.parse(liveStatusRes.stdout), 'SpecStatusReport', 'SpecStatusReport');

  const liveTraceRes = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99', '--json']);
  assertReportMatchesSchema(JSON.parse(liveTraceRes.stdout), 'SpecTraceReport', 'SpecTraceReport');

  const livePinRes = await runSpecCliInProcess(auditFixDir, ['pin', '.ai-factory/plans/m1-plan.md', '--dry-run', '--json']);
  assert.equal(livePinRes.status, 0);
  assertReportMatchesSchema(JSON.parse(livePinRes.stdout), 'SpecPinReport', 'SpecPinReport');

  const livePinCheckRes = await runSpecCliInProcess(auditFixDir, ['pin', '--check', '--all-plans', '--json']);
  assertReportMatchesSchema(JSON.parse(livePinCheckRes.stdout), 'SpecPinCheckReport', 'SpecPinCheckReport');

  // CLI error paths and the `check --json` gate object (never asserted before).
  const gateCheckRes = await runSpecCliInProcess(auditFixDir, ['check', '--json']);
  const gateCheckPayload = JSON.parse(gateCheckRes.stdout);
  assert.deepEqual(
    gateCheckPayload.gate,
    { strict: false, failOn: [], exitCode: gateCheckRes.status },
    'check --json gate must report strict/failOn/exitCode matching the process status',
  );
  assert.equal(gateCheckRes.status, 1, 'check --json must exit 1 because a fail-level spec-scope-leak finding exists');
  const strictWithoutCheck = await runSpecCliInProcess(auditFixDir, ['pin', '--strict']);
  assert.equal(strictWithoutCheck.status, 1, 'pin --strict without --check must fail');
  assert.ok(
    strictWithoutCheck.stderr.includes('--strict is supported only with --check'),
    `pin --strict error must name the flag: ${strictWithoutCheck.stderr}`,
  );
  const allPlansWithoutCheck = await runSpecCliInProcess(auditFixDir, ['pin', '--all-plans']);
  assert.equal(allPlansWithoutCheck.status, 1, 'pin --all-plans without --check must fail');
  const missingPlanPath = await runSpecCliInProcess(auditFixDir, ['pin']);
  assert.equal(missingPlanPath.status, 1, 'pin without a plan path must fail');
  const conflictingFormat = await runSpecCliInProcess(auditFixDir, ['check', '--json', '--format', 'github']);
  assert.equal(conflictingFormat.status, 1, 'check --json with a conflicting --format must fail');

  const liveImpactRes = await runSpecCliInProcess(auditFixDir, ['impact', 'SPEC-CORE-REQ-001', '--json']);
  assert.equal(liveImpactRes.status, 0);
  assertReportMatchesSchema(JSON.parse(liveImpactRes.stdout), 'SpecImpactReport', 'SpecImpactReport');

  const schemaReportDefs = Object.keys(reportSchema.$defs).filter(name => name.endsWith('Report')).sort();
  assert.deepEqual(
    [...validatedReportDefs].sort(),
    schemaReportDefs,
    'Every $defs report contract must be validated by at least one live CLI payload',
  );

  // 32. Post-review regressions:
  //     (a) resolveSpecInputPath canonicalizes cwd/parent relative to projectRoot (including symlinks/junctions when supported)
  //     (b) pinPlanSpecContext warns spec-scope-leak even when --specs omits 00-overview.md
  //     (c) checkSpecs resolves spec-scope-leak file & line inside ultra phase files
  //     (d) pre-first-H2 <!-- aif:section:tasks --> marker in scanPositivePlanContent
  const review3Dir = path.join(TEMP_DIR, 'review3-regressions');
  ensureSpecsDir(review3Dir);
  fs.mkdirSync(path.join(review3Dir, '.ai-factory/plans/ultra-leak'), { recursive: true });
  writeRoadmap(review3Dir, '- [ ] **M1** — Core\n');
  writeSpecFile(review3Dir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Deferred | \`[Backlog]\` | \`SPEC-CORE-REQ-002\` | — | Backlog |
`);
  writeSpecFile(review3Dir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: Login.
- \`SPEC-CORE-REQ-002\` [Backlog]: Deferred.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/scoped-pin.md'),
    '# Scoped Plan\n\n<!-- aif:section:tasks -->\n\n## Custom Worklist\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001, and SPEC-CORE-CAP-002\n',
  );
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/ultra-leak/index.md'),
    '<!-- aif:plan-mode:ultra -->\n# Ultra Leak\n\n## Phase Index\n1. [Phase 1](phase-01.md) — Core\n2. [Phase 2](phase-02.md) — Follow-up\n',
  );
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/ultra-leak/phase-01.md'),
    '# Phase 1\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001 and SPEC-CORE-AC-001\n  - Do not implement SPEC-CORE-CAP-002\n',
  );
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/ultra-leak/phase-02.md'),
    '# Phase 2\n\n## Tasks\n- [ ] Work SPEC-CORE-CAP-002\n',
  );

  // (b) & (d) pinPlanSpecContext with --specs omitting 00-overview.md still warns spec-scope-leak, and pre-H2 tasks marker works
  const scopedPinLeak = await pinPlanSpecContext(review3Dir, '.ai-factory/plans/scoped-pin.md', {
    specs: ['.ai-factory/specs/01-core.md'],
    dryRun: true,
  });
  assert.ok(
    scopedPinLeak.warnings?.some(
      w => w.code === 'spec-scope-leak' && w.file === '.ai-factory/plans/scoped-pin.md' && typeof w.line === 'number' && w.line > 0,
    ),
    `pinPlanSpecContext with --specs omitting 00-overview.md must still warn spec-scope-leak with line, got: ${JSON.stringify(scopedPinLeak.warnings)}`,
  );

  // (c) checkSpecs skips negative mention in phase-01.md and resolves exact phase-02.md file and line for spec-scope-leak
  const review3Check = await checkSpecs(review3Dir);
  const ultraPhaseLeak = review3Check.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/ultra-leak/phase-02.md',
  );
  assert.ok(ultraPhaseLeak, `checkSpecs must attribute ultra phase leak to phase-02.md: ${JSON.stringify(review3Check.findings)}`);
  assert.equal(ultraPhaseLeak.line, 4, 'ultra phase spec-scope-leak must point to line 4 in phase-02.md');
  assert.ok(
    !review3Check.findings.some(f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/ultra-leak/phase-01.md'),
    'Negative mention in phase-01.md must not trigger spec-scope-leak',
  );

  // Also verify multi-file ultra scope leak message notes additional matching phase files
  const ultraPhase01Path = path.join(review3Dir, '.ai-factory/plans/ultra-leak/phase-01.md');
  const ultraPhase01Orig = fs.readFileSync(ultraPhase01Path, 'utf8');
  fs.writeFileSync(ultraPhase01Path, `${ultraPhase01Orig}- [ ] Also implement SPEC-CORE-REQ-002\n`);
  const multiLeakCheck = await checkSpecs(review3Dir);
  const multiLeakFinding = multiLeakCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/ultra-leak/phase-01.md',
  );
  assert.ok(multiLeakFinding, 'Multi-file leak must resolve primary file to phase-01.md');
  assert.ok(
    multiLeakFinding.message.includes('.ai-factory/plans/ultra-leak/phase-02.md'),
    `Multi-file leak message must mention additional phase file phase-02.md, got: ${multiLeakFinding.message}`,
  );
  fs.writeFileSync(ultraPhase01Path, ultraPhase01Orig);

  // (a) resolveSpecInputPath + CLI from symlinked/junction project directory (when OS/sandbox allows symlinkSync)
  const canonicalReview3 = await resolveSpecProjectRoot(review3Dir);
  assert.equal(
    await resolveSpecInputPath(path.join(review3Dir, '.ai-factory/plans'), canonicalReview3, 'scoped-pin.md'),
    '.ai-factory/plans/scoped-pin.md',
  );
  assert.equal(
    await resolveSpecInputPath(
      canonicalReview3,
      canonicalReview3,
      path.join(review3Dir, '.ai-factory/plans/scoped-pin.md'),
    ),
    '.ai-factory/plans/scoped-pin.md',
    'resolveSpecInputPath must normalize absolute in-project paths',
  );
  assert.equal(
    await resolveSpecInputPath(
      path.join(review3Dir, '.ai-factory/plans'),
      canonicalReview3,
      'missing/nested/new-plan.md',
    ),
    '.ai-factory/plans/missing/nested/new-plan.md',
    'resolveSpecInputPath must preserve nonexistent nested suffix relative to canonical parent',
  );
  const escapedRel = await resolveSpecInputPath(
    path.join(review3Dir, '.ai-factory/plans'),
    canonicalReview3,
    '../../../outside/escape.md',
  );
  assert.ok(escapedRel.startsWith('..'), `Escaping relative input must stay outside projectRoot, got: ${escapedRel}`);
  const linkedReview3 = path.join(TEMP_DIR, 'review3-link');
  let review3SymlinkCreated = false;
  try {
    fs.symlinkSync(review3Dir, linkedReview3, process.platform === 'win32' ? 'junction' : 'dir');
    review3SymlinkCreated = true;
  } catch (err) {
    // Windows without Developer Mode / sandboxed environment blocks symlink/junction creation.
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping symlinked review dir test`);
  }
  if (review3SymlinkCreated) {
    assert.equal(
      await resolveSpecInputPath(path.join(linkedReview3, '.ai-factory/plans'), canonicalReview3, 'scoped-pin.md'),
      '.ai-factory/plans/scoped-pin.md',
      'resolveSpecInputPath must normalize symlinked cwd relative to canonical projectRoot',
    );
    assert.equal(
      await resolveSpecInputPath(
        canonicalReview3,
        canonicalReview3,
        path.join(linkedReview3, '.ai-factory/plans/scoped-pin.md'),
      ),
      '.ai-factory/plans/scoped-pin.md',
      'resolveSpecInputPath must normalize absolute path routed through symlinked workspace root',
    );
    const symlinkPinOut = JSON.parse(execFileSync(process.execPath, [
      cliPath, 'spec', 'pin', 'scoped-pin.md', '--dry-run', '--json',
    ], { cwd: path.join(linkedReview3, '.ai-factory/plans'), encoding: 'utf8' }));
    assert.equal(symlinkPinOut.status, 'ok');
    assert.equal(symlinkPinOut.planFile, '.ai-factory/plans/scoped-pin.md');
    const symlinkHashOut = JSON.parse(execFileSync(process.execPath, [
      cliPath, 'spec', 'hash', '../specs/01-core.md', '--json',
    ], { cwd: path.join(linkedReview3, '.ai-factory/plans'), encoding: 'utf8' }));
    assert.equal(symlinkHashOut.status, 'ok');
    assert.equal(symlinkHashOut.files[0]?.file, '.ai-factory/specs/01-core.md');
  }

  // (e) traceSpecs warns when --milestone filter matches no capabilities
  const unmatchedMilestoneTrace = await traceSpecs(auditFixDir, undefined, { milestones: ['M99'] });
  assert.equal(unmatchedMilestoneTrace.status, 'warn', 'traceSpecs must return warn status when --milestone matches 0 capabilities');
  assert.ok(
    unmatchedMilestoneTrace.warnings?.some(w => w.code === 'spec-trace-milestone-empty' && w.message.includes('M99')),
    `traceSpecs warnings must mention unmatched milestone M99, got: ${JSON.stringify(unmatchedMilestoneTrace.warnings)}`,
  );
  const unmatchedMilestoneRes = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99']);
  assert.equal(unmatchedMilestoneRes.status, 0);
  const unmatchedMilestoneText = unmatchedMilestoneRes.stdout;
  assert.ok(
    unmatchedMilestoneText.includes('WARN [spec-trace-milestone-empty]') && unmatchedMilestoneText.includes('M99'),
    `spec trace text output must print unmatched milestone warning, got:\n${unmatchedMilestoneText}`,
  );
  const unmatchedStrict = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99', '--strict']);
  assert.equal(
    unmatchedStrict.status,
    1,
    'spec trace --milestone M99 --strict must exit 1 so a mistyped milestone cannot silently pass CI',
  );
  const unmatchedStrictJson = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99', '--strict', '--json']);
  assert.equal(unmatchedStrictJson.status, 1);
  assert.equal(
    JSON.parse(unmatchedStrictJson.stdout).status,
    'fail',
    'spec trace --milestone M99 --strict --json must report status "fail" consistent with exit code 1',
  );
  const dupMilestoneRes = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99,M99']);
  assert.equal(dupMilestoneRes.status, 0);
  assert.ok(
    dupMilestoneRes.stdout.includes('M99') && !dupMilestoneRes.stdout.includes('M99, M99'),
    `Repeated milestone values must be de-duplicated, got:\n${dupMilestoneRes.stdout}`,
  );

  // (f) Inline <!-- aif:section:tasks --> on H2 heading line works (and inline code backticks are ignored)
  const inlineTagPlanPath = path.join(review3Dir, '.ai-factory/plans/inline-tag.md');
  fs.writeFileSync(
    inlineTagPlanPath,
    '# Inline Tag Plan\n\n## Custom Heading `<!-- aif:section:tasks -->`\nPlain note SPEC-CORE-CAP-002\n\n## Active Work <!-- aif:section:tasks -->\nPlain bullet SPEC-CORE-CAP-002\n',
  );
  const inlineTagCheck = await checkSpecs(review3Dir);
  const inlineTagLeak = inlineTagCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/inline-tag.md',
  );
  assert.ok(inlineTagLeak, 'Inline <!-- aif:section:tasks --> on H2 heading must activate task scanning');
  assert.equal(
    inlineTagLeak.level,
    'fail',
    'spec-scope-leak stays fatal under spec_policy: optional (a scope violation is not policy-gated)',
  );
  assert.equal(
    inlineTagLeak.line,
    7,
    `Inline <!-- aif:section:tasks --> leak must point to line 7 (ignoring backticked marker on line 3), got line ${inlineTagLeak.line}`,
  );

  // (g) Out-of-section checklist sub-bullets inherit task state & detect scope leaks (while skipping negative mentions and unindented prose)
  const outOfSectionPlanPath = path.join(review3Dir, '.ai-factory/plans/out-of-section-checklist.md');
  fs.writeFileSync(
    outOfSectionPlanPath,
    '# Out-of-Section Checklist\n\n## Notes\n- [x] Verify SPEC-CORE-REQ-001\n  - Sub-item SPEC-CORE-CAP-002\n  - Do not implement SPEC-CORE-REQ-002\nUnindented prose SPEC-CORE-REQ-002\n',
  );
  const outOfSectionCheck = await checkSpecs(review3Dir);
  const outOfSectionLeak = outOfSectionCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/out-of-section-checklist.md',
  );
  assert.ok(outOfSectionLeak, 'Indented sub-bullet under out-of-section checklist must be scanned for spec-scope-leak');
  assert.equal(outOfSectionLeak.line, 5, `Out-of-section checklist sub-bullet leak must point to line 5, got ${outOfSectionLeak.line}`);
  assert.deepEqual(
    outOfSectionLeak.message.includes('SPEC-CORE-REQ-002'),
    false,
    `Negative mention and unindented prose under out-of-section checklist must not be flagged as leaks, got: ${outOfSectionLeak.message}`,
  );

  // (h) Pre-heading <!-- aif:section:tasks --> at end of ## Spec Context activates following custom H2 task section,
  //     spec check text output prints file:line, and spec trace markdown/mermaid emit warnings to stderr.
  const specCtxMarkerPlanPath = path.join(review3Dir, '.ai-factory/plans/spec-ctx-marker.md');
  fs.writeFileSync(
    specCtxMarkerPlanPath,
    '# Spec Context Marker Plan\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-core.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\nIn-Scope Requirements: SPEC-CORE-CAP-001\nExcluded (Out of Scope): SPEC-CORE-CAP-002\n\n<!-- aif:section:tasks -->\n## Custom Worklist\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const specCtxMarkerCheck = await checkSpecs(review3Dir);
  const specCtxMarkerLeak = specCtxMarkerCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/spec-ctx-marker.md',
  );
  assert.ok(specCtxMarkerLeak, 'Pre-heading <!-- aif:section:tasks --> at end of ## Spec Context must activate task scanning');
  assert.equal(specCtxMarkerLeak.line, 11, `Expected spec-scope-leak at line 11, got ${specCtxMarkerLeak.line}`);

  const checkTextRes = await runSpecCliInProcess(review3Dir, ['check']);
  assert.equal(checkTextRes.status, 1, 'spec check must exit 1 on spec-scope-leak');
  assert.ok(
    checkTextRes.stdout.includes('.ai-factory/plans/spec-ctx-marker.md:11'),
    `spec check text output must include file:line, got:\n${checkTextRes.stdout}`,
  );

  for (const fmt of ['markdown', 'mermaid']) {
    const traceFmtRes = await runSpecCliInProcess(auditFixDir, ['trace', '--format', fmt, '--milestone', 'M99', '--strict']);
    assert.equal(traceFmtRes.status, 1, `spec trace --format ${fmt} --milestone M99 --strict must exit 1`);
    assert.ok(
      traceFmtRes.stderr.includes('WARN [spec-trace-milestone-empty]') && traceFmtRes.stderr.includes('M99'),
      `spec trace --format ${fmt} must emit unmatched milestone warning to stderr, got:\n${traceFmtRes.stderr}`,
    );
  }

  // (i) spec pin text output prints file:line on warnings, and fenced-only H2 does not steal trailing <!-- aif:section:tasks -->
  const fencedThenTasksPlanPath = path.join(review3Dir, '.ai-factory/plans/fenced-then-tasks.md');
  fs.writeFileSync(
    fencedThenTasksPlanPath,
    '# Fenced Then Tasks\n\n## Example\n```text\nexample\n```\n\n<!-- aif:section:tasks -->\n## Custom Worklist\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const pinTextRes = await runSpecCliInProcess(review3Dir, ['pin', '.ai-factory/plans/fenced-then-tasks.md', '--dry-run']);
  assert.equal(pinTextRes.status, 0, `spec pin --dry-run must exit 0, got:\n${pinTextRes.stderr}`);
  assert.ok(
    pinTextRes.stdout.includes('WARN [spec-scope-leak] .ai-factory/plans/fenced-then-tasks.md:10:'),
    `spec pin text output must include file:line on spec-scope-leak warning, got:\n${pinTextRes.stdout}`,
  );

  // (j) Empty skipped H2 (e.g. ## Out of Scope) does not swallow trailing <!-- aif:section:tasks -->
  const emptySkippedThenTasksPlanPath = path.join(review3Dir, '.ai-factory/plans/empty-skipped-then-tasks.md');
  fs.writeFileSync(
    emptySkippedThenTasksPlanPath,
    '# Empty Skipped Then Tasks\n\n## Out of Scope\n\n<!-- aif:section:tasks -->\n## Custom Worklist\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const emptySkippedCheck = await checkSpecs(review3Dir);
  const emptySkippedLeak = emptySkippedCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/empty-skipped-then-tasks.md',
  );
  assert.ok(emptySkippedLeak, 'Empty skipped H2 must not swallow trailing <!-- aif:section:tasks -->');
  assert.equal(emptySkippedLeak.line, 7, `Expected spec-scope-leak at line 7, got ${emptySkippedLeak.line}`);

  // (k) Multiple inline section markers on H2 heading and HTML comment before <!-- aif:section:tasks -->
  const multiMarkerAndCommentPlanPath = path.join(review3Dir, '.ai-factory/plans/multi-marker-comment.md');
  fs.writeFileSync(
    multiMarkerAndCommentPlanPath,
    '# Multi Marker And Comment\n\n## Work <!-- aif:section:notes --> <!-- aif:section:tasks -->\n- Plain bullet SPEC-CORE-CAP-002\n\n## Followup\n<!-- author note -->\n<!-- aif:section:tasks -->\n- Plain bullet SPEC-CORE-REQ-002\n',
  );
  const multiMarkerCheck = await checkSpecs(review3Dir);
  const multiMarkerLeak = multiMarkerCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/multi-marker-comment.md',
  );
  assert.ok(multiMarkerLeak, 'Multiple inline section markers and comment-preceded tasks marker must detect spec-scope-leak');
  assert.equal(multiMarkerLeak.line, 4, `Expected spec-scope-leak at line 4, got ${multiMarkerLeak.line}`);
  assert.ok(
    multiMarkerLeak.message.includes('SPEC-CORE-REQ-002'),
    `Comment before <!-- aif:section:tasks --> must still activate task section on line 9, got: ${multiMarkerLeak.message}`,
  );

  // (l) Multi-line HTML comment before <!-- aif:section:tasks --> and inside task section
  const multilineCommentPlanPath = path.join(review3Dir, '.ai-factory/plans/multiline-comment.md');
  fs.writeFileSync(
    multilineCommentPlanPath,
    '# Multiline Comment\n\n## Followup\n<!--\nauthor note\n-->\n<!-- aif:section:tasks -->\n<!--\ncommented out SPEC-CORE-REQ-002\n-->\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const multilineCommentCheck = await checkSpecs(review3Dir);
  const multilineCommentLeak = multilineCommentCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/multiline-comment.md',
  );
  assert.ok(multilineCommentLeak, 'Multi-line HTML comment before <!-- aif:section:tasks --> must activate task scanning');
  assert.equal(multilineCommentLeak.line, 11, `Expected spec-scope-leak at line 11, got ${multilineCommentLeak.line}`);
  assert.ok(
    !multilineCommentLeak.message.includes('SPEC-CORE-REQ-002'),
    `Tokens inside multi-line HTML comment must not trigger spec-scope-leak, got: ${multilineCommentLeak.message}`,
  );

  // (l2) Every inline section tag is resolvable through findSection, not just the first one
  const multiTagSections = extractSectionsOutsideFences(
    '## Work <!-- aif:section:notes --> <!-- aif:section:tasks -->\n- bullet\n',
  );
  assert.ok(
    findSection(multiTagSections, 'tasks', /^##\s+Work/),
    'findSection must resolve every inline section tag on a heading',
  );

  // (l3) Localized guardrail headings (same language set as TASK_HEADING_RE) must not leak
  const localizedGuardrails = [
    ['de', '## Aufgaben\n- [ ] MVP SPEC-CORE-REQ-001\n\n## Zurückgestellt\n- [ ] SPEC-CORE-CAP-002\n'],
    ['fr', '## Tâches\n- [ ] MVP SPEC-CORE-REQ-001\n\n## Hors périmètre\n- [ ] SPEC-CORE-CAP-002\n'],
    ['es', '## Tareas\n- [ ] MVP SPEC-CORE-REQ-001\n\n## Fuera de alcance\n- [ ] SPEC-CORE-CAP-002\n'],
    ['zh', '## 任务\n- [ ] MVP SPEC-CORE-REQ-001\n\n## 不在范围内\n- [ ] SPEC-CORE-CAP-002\n'],
  ];
  for (const [lang, body] of localizedGuardrails) {
    fs.writeFileSync(path.join(review3Dir, `.ai-factory/plans/localized-${lang}.md`), `# Localized ${lang}\n\n${body}`);
  }
  const localizedGuardrailCheck = await checkSpecs(review3Dir);
  for (const [lang] of localizedGuardrails) {
    assert.ok(
      !localizedGuardrailCheck.findings.some(
        f => f.code === 'spec-scope-leak' && f.file === `.ai-factory/plans/localized-${lang}.md`,
      ),
      `Localized deferred/out-of-scope heading must not produce spec-scope-leak (${lang}): ${JSON.stringify(localizedGuardrailCheck.findings.filter(f => f.code === 'spec-scope-leak'))}`,
    );
  }

  // (m) Whitespace-only blank line terminates inline backtick span before HTML comment stripping
  const spaceBlankSpecA = '---\nid: spec-sb\ntype: spec\nstatus: accepted\n---\nUnclosed `tick\n   \n<!-- hidden comment -->\nNormative `tick` end\n';
  const spaceBlankSpecB = '---\nid: spec-sb\ntype: spec\nstatus: accepted\n---\nUnclosed `tick\n   \n\nNormative `tick` end\n';
  assert.equal(
    computeSpecHash(spaceBlankSpecA),
    computeSpecHash(spaceBlankSpecB),
    'Whitespace-only blank line must terminate unclosed backtick span so HTML comment in next paragraph is stripped',
  );
  assert.equal(
    computeSpecHash(spaceBlankSpecA),
    computeRefSpecHash(spaceBlankSpecA),
    'shared.ts and spec-hash.mjs must agree on whitespace-only blank line backtick termination',
  );

  // (n) spec pin --check reports line numbers in JSON and text output
  const pinLineDir = path.join(TEMP_DIR, 'pin-check-line');
  ensureSpecProject(pinLineDir);
  writeSpecFile(pinLineDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

<!--
comment before scope-register
-->
<!-- aif:section:scope-register -->
## Custom Scope Heading
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(pinLineDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## Custom Ext <!-- aif:section:extensions -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract |
|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — |

## ACs <!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  // Verify extractSectionsOutsideFences picked up comment-preceded scope-register and inline extensions/AC markers
  const commentSectionCheck = await checkSpecs(pinLineDir);
  assert.equal(commentSectionCheck.status, 'pass', `Spec with comment-preceded and inline section markers must pass: ${JSON.stringify(commentSectionCheck.findings)}`);

  fs.writeFileSync(
    path.join(pinLineDir, '.ai-factory/plans/stale-pin.md'),
    '# Stale Pin\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-core.md` (Version: 1.0.0, Status: accepted, SHA256: 0000000000000000000000000000000000000000000000000000000000000000)\n',
  );
  const pinLineCheck = await checkPlanSpecPins(pinLineDir, '.ai-factory/plans/stale-pin.md');
  assert.equal(pinLineCheck.status, 'fail');
  assert.equal(pinLineCheck.issues[0]?.line, 5, `Expected SpecPinCheckIssue line 5, got ${pinLineCheck.issues[0]?.line}`);
  const pinLineCliText = await runSpecCliInProcess(pinLineDir, ['pin', '--check', '.ai-factory/plans/stale-pin.md']);
  assert.equal(pinLineCliText.status, 1);
  assert.ok(
    pinLineCliText.stdout.includes('.ai-factory/plans/stale-pin.md:5'),
    `spec pin --check text output must include file:line, got:\n${pinLineCliText.stdout}`,
  );
  const pinLineJsonRes = await runSpecCliInProcess(pinLineDir, ['pin', '--check', '.ai-factory/plans/stale-pin.md', '--json']);
  assertMatchesSchema(JSON.parse(pinLineJsonRes.stdout), reportSchema.$defs.SpecPinCheckReport, reportSchema.$defs, 'SpecPinCheckReport.line');

  // (o) resolveSpecProjectRoot ignores regular files named .ai-factory in subdirectories
  const fakeFileSubdir = path.join(pinLineDir, 'nested');
  fs.mkdirSync(fakeFileSubdir, { recursive: true });
  fs.writeFileSync(path.join(fakeFileSubdir, '.ai-factory'), 'not a directory');
  const resolvedFromFakeFile = await resolveSpecProjectRoot(fakeFileSubdir);
  assert.equal(
    resolvedFromFakeFile,
    await fs.promises.realpath(pinLineDir),
    'resolveSpecProjectRoot must ignore a regular file named .ai-factory and walk up to the real .ai-factory directory',
  );

  // (o2) resolveSpecProjectRoot anchors at the enclosing git root, not at the starting directory
  const gitRepoDir = path.join(TEMP_DIR, 'git-root-project');
  const gitSubdir = path.join(gitRepoDir, 'packages', 'app', 'src');
  fs.mkdirSync(gitSubdir, { recursive: true });
  fs.mkdirSync(path.join(gitRepoDir, '.git'));
  assert.equal(
    await resolveSpecProjectRoot(gitSubdir),
    await fs.promises.realpath(gitRepoDir),
    'resolveSpecProjectRoot must return the git root when no .ai-factory directory exists',
  );
  // The innermost repository boundary wins over an outer repository.
  const nestedRepoDir = path.join(gitRepoDir, 'packages', 'app');
  fs.mkdirSync(path.join(nestedRepoDir, '.git'));
  assert.equal(
    await resolveSpecProjectRoot(gitSubdir),
    await fs.promises.realpath(nestedRepoDir),
    'resolveSpecProjectRoot must stop at the innermost git root',
  );

  // (p) checkSpecs populates line numbers on open-questions, unindexed-context, AC broken-link, context-missing, malformed-table header,
  //     and findLineNumber skips HTML comments containing SPEC-* tokens above the real declaration
  const lineDiagDir = path.join(TEMP_DIR, 'line-diagnostics');
  ensureSpecProject(lineDiagDir);
  writeConfig(lineDiagDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(lineDiagDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|

## 5. Master Scope Register
<!-- aif:section:scope-register -->
<!--
  Historical note mentioning SPEC-CORE-CAP-001 inside HTML comment
-->
| Wrong | Header | Columns |
|---|---|---|
| a | b | c |
`);
  // (q) Markdown scanning regressions: indented code blocks and commented Phase Index entries
  //     must not contribute coverage tokens.
  const scanRegressionDir = path.join(TEMP_DIR, 'plan-scan-regressions');
  fs.mkdirSync(scanRegressionDir, { recursive: true });
  // Use the canonical root for both the API root and the fixture paths: on macOS os.tmpdir()
  // is /var/... whose realpath is /private/var/..., and mixing the two forms makes path
  // containment checks fail for reasons unrelated to the behavior under test.
  const canonicalScanRoot = fs.realpathSync(scanRegressionDir);

  const indentedPlanPath = path.join(canonicalScanRoot, 'indented.md');
  fs.writeFileSync(
    indentedPlanPath,
    '# Indented\n\n## Tasks\n\n    SPEC-AUTH-CAP-001\n\n- [ ] Real task SPEC-AUTH-CAP-002\n\n- [ ] Nested task\n\n        SPEC-AUTH-CAP-003\n',
  );
  const indentedScan = await readPlanAndPhaseTokens(canonicalScanRoot, indentedPlanPath);
  assert.deepEqual(
    [...indentedScan.taskAndPhaseTokens].sort(),
    ['SPEC-AUTH-CAP-002'],
    `Indented code block identifiers must not count as tasks, got: ${JSON.stringify([...indentedScan.taskAndPhaseTokens])}`,
  );

  const ultraScanDir = path.join(canonicalScanRoot, 'ultra');
  fs.mkdirSync(ultraScanDir, { recursive: true });
  fs.writeFileSync(
    path.join(ultraScanDir, 'index.md'),
    '<!-- aif:plan-mode:ultra -->\n# Ultra\n\n## Phase Index\n1. [Phase 1](phase-01.md)\n<!-- 2. [Future](phase-02.md) -->\n',
  );
  fs.writeFileSync(path.join(ultraScanDir, 'phase-01.md'), '## Tasks\n- [ ] SPEC-AUTH-CAP-001\n');
  fs.writeFileSync(path.join(ultraScanDir, 'phase-02.md'), '## Tasks\n- [ ] SPEC-AUTH-CAP-002\n');
  const ultraScan = await readPlanAndPhaseTokens(canonicalScanRoot, path.join(ultraScanDir, 'index.md'));
  assert.deepEqual(
    [...ultraScan.taskAndPhaseTokens].sort(),
    ['SPEC-AUTH-CAP-001'],
    `A commented-out Phase Index entry must not be scanned, got: ${JSON.stringify([...ultraScan.taskAndPhaseTokens])}`,
  );
  assert.deepEqual(
    ultraScan.phaseFiles.map(file => path.basename(file.fileRel)),
    ['phase-01.md'],
    `Only Phase Index phases may be scanned, got: ${JSON.stringify(ultraScan.phaseFiles.map(file => file.fileRel))}`,
  );

  const noIndexDir = path.join(scanRegressionDir, 'no-phase-index');
  fs.mkdirSync(noIndexDir, { recursive: true });
  fs.writeFileSync(path.join(noIndexDir, 'index.md'), '# Ultra\n\nSee [Phase 1](phase-01.md) for details.\n');
  fs.writeFileSync(path.join(noIndexDir, 'phase-01.md'), '## Tasks\n- [ ] SPEC-AUTH-CAP-001\n');
  const noIndexScan = await readPlanAndPhaseTokens(canonicalScanRoot, path.join(noIndexDir, 'index.md'));
  assert.deepEqual(
    noIndexScan.phaseFiles,
    [],
    'Without a Phase Index section, index.md prose links must not be scanned as phases',
  );

  // (r) YAML scalars must stay as written: `version: 1.10` is not the number 1.1.
  assert.equal(
    parseSpecFrontmatter('---\nid: spec-auth\ntype: spec\nstatus: accepted\nversion: 1.10\nupdated: 2026-12-09\n---\n')?.version,
    '1.10',
    'parseSpecFrontmatter must preserve version 1.10 instead of coercing it to 1.1',
  );
  assert.equal(
    parseSpecFrontmatter('---\nversion: 1.0\n---\n')?.version,
    '1.0',
    'parseSpecFrontmatter must preserve version 1.0 instead of coercing it to 1',
  );

  Object.assign(ctx, { lineDiagDir: lineDiagDir, reportSchema: reportSchema });
}