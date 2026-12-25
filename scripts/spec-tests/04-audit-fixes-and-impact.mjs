// Split from scripts/test-aif-spec.mjs: original lines 2973-3946.
export async function runPart4(ctx) {
  const { TEMP_DIR, analyzeSpecImpact, assert, checkPlanSpecPins, checkSpecs, cliPath, computeRefSpecHash, computeSpecHash, execFileSync, exitCodeFromError, extDepsPlanRel, extOnlyDir, fs, isActiveSpecContent, os, parseSpecFrontmatter, partialRefreshOut, path, pinPlanSpecContext, read, roadmapEntrypoint, runSpecCliInProcess, scopedDir, traceSpecs } = ctx;
  if (ctx.TEMP_DIR === undefined) throw new Error('spec split: missing context value TEMP_DIR');
  if (ctx.analyzeSpecImpact === undefined) throw new Error('spec split: missing context value analyzeSpecImpact');
  if (ctx.assert === undefined) throw new Error('spec split: missing context value assert');
  if (ctx.checkPlanSpecPins === undefined) throw new Error('spec split: missing context value checkPlanSpecPins');
  if (ctx.checkSpecs === undefined) throw new Error('spec split: missing context value checkSpecs');
  if (ctx.cliPath === undefined) throw new Error('spec split: missing context value cliPath');
  if (ctx.computeRefSpecHash === undefined) throw new Error('spec split: missing context value computeRefSpecHash');
  if (ctx.computeSpecHash === undefined) throw new Error('spec split: missing context value computeSpecHash');
  if (ctx.execFileSync === undefined) throw new Error('spec split: missing context value execFileSync');
  if (ctx.exitCodeFromError === undefined) throw new Error('spec split: missing context value exitCodeFromError');
  if (ctx.extDepsPlanRel === undefined) throw new Error('spec split: missing context value extDepsPlanRel');
  if (ctx.extOnlyDir === undefined) throw new Error('spec split: missing context value extOnlyDir');
  if (ctx.fs === undefined) throw new Error('spec split: missing context value fs');
  if (ctx.isActiveSpecContent === undefined) throw new Error('spec split: missing context value isActiveSpecContent');
  if (ctx.os === undefined) throw new Error('spec split: missing context value os');
  if (ctx.parseSpecFrontmatter === undefined) throw new Error('spec split: missing context value parseSpecFrontmatter');
  if (ctx.partialRefreshOut === undefined) throw new Error('spec split: missing context value partialRefreshOut');
  if (ctx.path === undefined) throw new Error('spec split: missing context value path');
  if (ctx.pinPlanSpecContext === undefined) throw new Error('spec split: missing context value pinPlanSpecContext');
  if (ctx.read === undefined) throw new Error('spec split: missing context value read');
  if (ctx.roadmapEntrypoint === undefined) throw new Error('spec split: missing context value roadmapEntrypoint');
  if (ctx.runSpecCliInProcess === undefined) throw new Error('spec split: missing context value runSpecCliInProcess');
  if (ctx.scopedDir === undefined) throw new Error('spec split: missing context value scopedDir');
  if (ctx.traceSpecs === undefined) throw new Error('spec split: missing context value traceSpecs');
  assert.deepEqual(
    partialRefreshOut.skipped,
    [
      { file: '.ai-factory/specs/03-legacy.md', reason: 'superseded' },
      { file: '.ai-factory/specs/99-removed.md', reason: 'missing-or-inactive' },
    ],
    `Flagless spec pin refresh must report skipped superseded/missing refs, got: ${JSON.stringify(partialRefreshOut.skipped)}`,
  );
  const pruneCheckRes = await runSpecCliInProcess(scopedDir, ['pin', '--check', '--all-plans', '--prune', '--json']);
  assert.equal(pruneCheckRes.status, 1, '--prune must be rejected together with --check');
  assert.match(JSON.parse(pruneCheckRes.stdout).error, /cannot be combined with --check/);

  const singularPlanDir = path.join(TEMP_DIR, 'singular-task-plan-trace');
  fs.mkdirSync(path.join(singularPlanDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(singularPlanDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(singularPlanDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-SING-CAP-001\` | \`SING\` | Singular | \`[MVP]\` | \`SPEC-SING-REQ-001, SPEC-SING-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(singularPlanDir, '.ai-factory/specs/01-sing.md'), `---
id: spec-sing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-SING-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-SING-AC-001\` | \`SPEC-SING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  fs.writeFileSync(path.join(singularPlanDir, '.ai-factory/plans/single-task.md'), `# Singular Plan

## Task 1: Implement SPEC-SING-REQ-001
- Prose bullet mentioning SPEC-SING-AC-001.
`);
  const singularTrace = await traceSpecs(singularPlanDir);
  assert.equal(singularTrace.summary.mvpCovered, 1, 'Single-file plan with singular ## Task 1: heading must trace MVP coverage');

  const conflictFormatRes = await runSpecCliInProcess(singularPlanDir, ['check', '--json', '--format', 'github']);
  assert.equal(conflictFormatRes.status, 1, 'spec check --json --format github must reject conflicting output format flags');

  // External sibling escaping symlink blocking depends_on resolution in pinPlanSpecContext
  const extEscOutside = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-ext-sib-out-'));
  try {
    fs.writeFileSync(path.join(extEscOutside, 'secret-spec.md'), `---
id: spec-secret
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
    const extSibChildRel = 'docs/specs/child-with-escaped-dep.md';
    fs.writeFileSync(path.join(extOnlyDir, extSibChildRel), `---
id: spec-ext-child-esc
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-secret]
---
<!-- aif:spec-mode:modular -->
`);
    let extSibSymlinkOk = false;
    try {
      fs.symlinkSync(path.join(extEscOutside, 'secret-spec.md'), path.join(extOnlyDir, 'docs/specs/escaped-sibling.md'));
      extSibSymlinkOk = true;
    } catch {
      extSibSymlinkOk = false;
    }
    if (extSibSymlinkOk) {
      await assert.rejects(
        pinPlanSpecContext(extOnlyDir, extDepsPlanRel, { specs: [extSibChildRel] }),
        /resolves via symlink outside project directory/,
        'pinPlanSpecContext --specs must fail when unresolved depends_on occurs alongside an escaping sibling symlink',
      );
    }
  } finally {
    fs.rmSync(extEscOutside, { recursive: true, force: true });
  }

  // 25. Review suggestion fixes: H3 task heading tokens in traceSpecs, singular ## Task pin anchor,
  //     positional empty specsDir error message, and flagless symlink alias deduplication in pinPlanSpecContext.
  await pinPlanSpecContext(singularPlanDir, '.ai-factory/plans/single-task.md');
  const singularPinnedText = fs.readFileSync(path.join(singularPlanDir, '.ai-factory/plans/single-task.md'), 'utf8');
  assert.ok(
    singularPinnedText.indexOf('## Spec Context') > -1 &&
      singularPinnedText.indexOf('## Spec Context') < singularPinnedText.indexOf('## Task 1:'),
    `pinPlanSpecContext must insert ## Spec Context before singular ## Task 1: heading, got:\n${singularPinnedText}`,
  );

  // H3 heading inside ## Tasks traces SPEC-* token while negative H3 heading does not leak
  fs.writeFileSync(
    path.join(singularPlanDir, '.ai-factory/specs/00-overview.md'),
    `${fs.readFileSync(path.join(singularPlanDir, '.ai-factory/specs/00-overview.md'), 'utf8')}| \`SPEC-SING-CAP-002\` | \`SING\` | Deferred | \`[Backlog]\` | — | — | Backlog |\n`,
  );
  fs.writeFileSync(path.join(singularPlanDir, '.ai-factory/plans/single-task.md'), `# H3 Heading Plan

## Tasks
### Task 1: Implement SPEC-SING-REQ-001 and SPEC-SING-AC-001
Details without repeating REQ/AC IDs.

### Task 2: Do not implement SPEC-SING-CAP-002
Guardrail only.
`);
  const h3Trace = await traceSpecs(singularPlanDir);
  assert.equal(h3Trace.summary.mvpCovered, 1, 'H3 task heading inside ## Tasks must count toward MVP coverage');
  assert.equal(h3Trace.summary.leaked, 0, 'Negative H3 task heading must not trigger leaked');

  const emptyPositionalRes = await runSpecCliInProcess(singularPlanDir, ['check', '']);
  assert.equal(emptyPositionalRes.status, 1, 'spec check "" must fail with exit code 1');
  assert.ok(
    emptyPositionalRes.stderr.includes('Specification directory argument must be non-empty.'),
    `Empty positional specsDir must not blame --dir, got: ${emptyPositionalRes.stderr}`,
  );

  let specDirAliasOk = false;
  try {
    fs.symlinkSync(
      path.join(singularPlanDir, '.ai-factory/specs/01-sing.md'),
      path.join(singularPlanDir, '.ai-factory/specs/00-alias.md'),
    );
    specDirAliasOk = true;
  } catch {
    specDirAliasOk = false;
  }
  if (specDirAliasOk) {
    const dedupPlanRel = '.ai-factory/plans/dedup-alias.md';
    fs.writeFileSync(path.join(singularPlanDir, dedupPlanRel), '# Dedup Plan\n\n## Tasks\n- [ ] Task 1\n');
    const dedupPin = await pinPlanSpecContext(singularPlanDir, dedupPlanRel, { dryRun: true });
    const singMatches = dedupPin.pinned.filter(p => p.file.endsWith('01-sing.md') || p.file.endsWith('00-alias.md'));
    assert.equal(singMatches.length, 1, 'Flagless pinPlanSpecContext must deduplicate in-project symlink aliases in paths.specs');
    assert.equal(singMatches[0].file, '.ai-factory/specs/01-sing.md');
  }

  // 26. P1 Audit Fixes: multi-REQ/multi-AC trace completeness, missing CAP ID reporting, fail-closed config/spec_policy,
  //     active spec 4-case & inline/BOM/changelog hash hardening, pin depends_on & atomic write, and skill rule consistency.
  const implementCtxDoc = read('skills/aif-implement/references/IMPLEMENT-CONTEXT.md');
  assert.ok(
    implementCtxDoc.includes('is_active_spec') && !implementCtxDoc.includes('marked <!-- aif:spec-mode:modular --> or type: spec'),
    'IMPLEMENT-CONTEXT.md must require both modular marker and type: spec (not OR)',
  );
  assert.ok(
    roadmapEntrypoint.includes('do not satisfy `is_active_spec`'),
    'aif-roadmap SKILL.md Legacy Safety Check must protect partially marked files that fail is_active_spec',
  );

  // Active spec 4-case matrix + inline code marker + BOM
  const validSpecDoc = `---
id: spec-matrix
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## 1. Requirements
- \`SPEC-MAT-REQ-001\` [MVP]: Supports inline marker \`<!-- aif:spec-mode:modular -->\` and tag \`<!-- aif:section:changelog -->\`.
`;
  const markerOnlyDoc = `<!-- aif:spec-mode:modular -->\n\n# Marker Only\n`;
  const frontmatterOnlyDoc = `---\nid: spec-fm-only\ntype: spec\nstatus: accepted\nversion: 1.0.0\n---\n\n# Frontmatter Only\n`;
  const duplicateMarkerDoc = `${validSpecDoc}\n<!-- aif:spec-mode:modular -->\n`;
  assert.equal(isActiveSpecContent(markerOnlyDoc), false, 'Marker-only file must not be active');
  assert.equal(isActiveSpecContent(frontmatterOnlyDoc), false, 'Frontmatter-only file without marker must not be active');
  assert.equal(isActiveSpecContent(duplicateMarkerDoc), false, 'Duplicate marker outside fences must not be active');
  assert.equal(isActiveSpecContent(validSpecDoc), true, 'Valid spec with inline-code marker mention must remain active');
  assert.equal(isActiveSpecContent(`\uFEFF${validSpecDoc}`), true, 'UTF-8 BOM must not deactivate a valid spec');
  assert.ok(parseSpecFrontmatter(`\uFEFF${validSpecDoc}`)?.id === 'spec-matrix', 'UTF-8 BOM must not break frontmatter parsing');
  assert.equal(
    computeSpecHash(`\uFEFF${validSpecDoc}`),
    computeSpecHash(validSpecDoc),
    'UTF-8 BOM must not change normalized spec SHA-256',
  );
  assert.equal(
    computeSpecHash(`\uFEFF${validSpecDoc}`),
    computeRefSpecHash(`\uFEFF${validSpecDoc}`),
    'TS and spec-hash.mjs must match on BOM + inline section tag',
  );
  const modifiedNormativeWithInlineTag = validSpecDoc.replace('Supports inline marker', 'Updated normative text');
  assert.notEqual(
    computeSpecHash(validSpecDoc),
    computeSpecHash(modifiedNormativeWithInlineTag),
    'Inline backtick `<!-- aif:section:changelog -->` must not exclude normative section from SHA-256',
  );
  assert.equal(
    computeSpecHash(modifiedNormativeWithInlineTag),
    computeRefSpecHash(modifiedNormativeWithInlineTag),
    'TS and spec-hash.mjs must match after editing section with inline changelog tag',
  );

  // Invalid workflow.spec_policy falls back to optional with a WARN; malformed YAML still fails closed
  const badPolicyDir = path.join(TEMP_DIR, 'bad-spec-policy');
  fs.mkdirSync(path.join(badPolicyDir, '.ai-factory'), { recursive: true });
  fs.writeFileSync(path.join(badPolicyDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: requierd\n');
  const badPolicyReport = await checkSpecs(badPolicyDir);
  assert.notEqual(badPolicyReport.status, 'fail',
    'Invalid workflow.spec_policy typo must fall back to optional instead of failing');
  fs.writeFileSync(path.join(badPolicyDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: [unclosed\n');
  await assert.rejects(
    checkSpecs(badPolicyDir),
    /Failed to parse "\.ai-factory\/config\.yaml"/,
    'checkSpecs must fail closed on malformed config.yaml',
  );

  // Multi-REQ / multi-AC partial coverage, missing CAP ID detection, changelog trailing-content check, and pin depends_on failure
  const completenessDir = path.join(TEMP_DIR, 'trace-completeness-audit');
  fs.mkdirSync(path.join(completenessDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(completenessDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-AUD-CAP-001\` | \`AUD\` | Full CRUD | \`[MVP]\` | \`SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004, SPEC-AUD-AC-001, SPEC-AUD-AC-002, SPEC-AUD-AC-003\` | — | M1 |
|  | \`AUD\` | Missing Cap | \`[MVP]\` | \`SPEC-AUD-REQ-001, SPEC-AUD-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/specs/01-aud.md'), `---
id: spec-aud
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 6. Requirements
- \`SPEC-AUD-REQ-001\` [MVP]: Create.
- \`SPEC-AUD-REQ-002\` [MVP]: Update.
- \`SPEC-AUD-REQ-003\` [MVP]: Delete.
- \`SPEC-AUD-REQ-004\` [MVP]: Restore.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUD-AC-001\` | \`SPEC-AUD-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUD-AC-002\` | \`SPEC-AUD-REQ-002\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUD-AC-003\` | \`SPEC-AUD-REQ-003\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/plans/crud-plan.md'), `# CRUD Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004 and verify SPEC-AUD-AC-001
`);

  const oneOfThreeAcTrace = await traceSpecs(completenessDir);
  const audCapPartial = oneOfThreeAcTrace.capabilities.find(c => c.capId === 'SPEC-AUD-CAP-001');
  assert.equal(audCapPartial?.coverage, 'partial', 'Capability with 3 ACs and only 1 AC in plan must be partial');
  assert.deepEqual(audCapPartial?.missingAcs, ['SPEC-AUD-AC-002', 'SPEC-AUD-AC-003']);
  assert.equal(
    oneOfThreeAcTrace.capabilities.some(c => c.capId === '(missing)' && c.coverage === 'unknown'),
    true,
    'Scope row with missing Cap ID must appear in trace with coverage: unknown instead of disappearing',
  );
  const strictMissingCapTrace = await traceSpecs(completenessDir, undefined, { strict: true });
  assert.equal(strictMissingCapTrace.status, 'fail', 'trace --strict must fail when Scope Register has missing Cap ID');

  const missingCapCheck = await checkSpecs(completenessDir);
  assert.ok(
    missingCapCheck.findings.some(f => f.code === 'spec-malformed-table' && f.level === 'fail'),
    'checkSpecs must fail when Scope Register row is missing Cap ID',
  );

  // Fix missing Cap ID row and add trailing non-changelog content after Spec Changelog to verify detection
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-AUD-CAP-001\` | \`AUD\` | Full CRUD | \`[MVP]\` | \`SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004, SPEC-AUD-AC-001, SPEC-AUD-AC-002, SPEC-AUD-AC-003\` | — | M1 |

## 7. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes | Affected Downstream Artifacts |
|---|---|---|---|---|
| 1.0.0 | 2026-12-06 | init | Initial | \`—\` |

Unexpected normative prose after changelog table.
`);
  const changelogTailCheck = await checkSpecs(completenessDir);
  assert.ok(
    changelogTailCheck.findings.some(f => f.code === 'spec-changelog-unexpected-content' && f.level === 'fail'),
    'checkSpecs must reject unexpected content inside/after Spec Changelog',
  );

  // Covering only 1 of 4 REQs without the rest must stay partial with missingReqs populated
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/plans/crud-plan.md'), `# CRUD Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUD-REQ-001
`);
  const oneOfFourReqTrace = await traceSpecs(completenessDir);
  const audCapReqPartial = oneOfFourReqTrace.capabilities.find(c => c.capId === 'SPEC-AUD-CAP-001');
  assert.equal(audCapReqPartial?.coverage, 'partial', 'Capability with 4 REQs and only 1 REQ in plan must be partial');
  assert.deepEqual(audCapReqPartial?.missingReqs, ['SPEC-AUD-REQ-002', 'SPEC-AUD-REQ-003', 'SPEC-AUD-REQ-004']);

  // Covering all 4 REQs and all 3 ACs transitions capability to covered
  fs.writeFileSync(path.join(completenessDir, '.ai-factory/plans/crud-plan.md'), `# CRUD Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004
- [ ] Task 2: Verify SPEC-AUD-AC-001, SPEC-AUD-AC-002, SPEC-AUD-AC-003
`);
  const fullAudTrace = await traceSpecs(completenessDir);
  assert.equal(fullAudTrace.capabilities.find(c => c.capId === 'SPEC-AUD-CAP-001')?.coverage, 'covered');

  // pinPlanSpecContext must fail on unresolved depends_on and leave no temp files after atomic write
  await pinPlanSpecContext(completenessDir, '.ai-factory/plans/crud-plan.md');
  const planDirEntries = fs.readdirSync(path.join(completenessDir, '.ai-factory/plans'));
  assert.ok(
    !planDirEntries.some(name => name.includes('.tmp-')),
    `Atomic spec pin must not leave temp files behind: ${planDirEntries.join(', ')}`,
  );

  fs.writeFileSync(path.join(completenessDir, '.ai-factory/specs/02-broken-dep.md'), `---
id: spec-broken-dep
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-nonexistent]
---
<!-- aif:spec-mode:modular -->
# Broken Dep
`);
  await assert.rejects(
    pinPlanSpecContext(completenessDir, '.ai-factory/plans/crud-plan.md', { specs: ['.ai-factory/specs/02-broken-dep.md'] }),
    /was not found among active specifications/,
    'pinPlanSpecContext must fail on unresolved depends_on target',
  );

  // 27. P2 & P3 Audit Fixes: token-boundary milestone/index checks, escaped/inline-code pipe table parsing,
  //     frontmatter comment/quote normalization parity, duplicate CAP owner, spec-version-stale, --fail-on,
  //     line= github annotations, trace implementationState + byMilestone + markdown/mermaid formats,
  //     pin --check --all-plans, spec impact, and schemas/spec-reports.schema.json.
  assert.doesNotThrow(
    () => JSON.parse(read('schemas/spec-reports.schema.json')),
    'schemas/spec-reports.schema.json must be valid JSON',
  );
  const specUpdateDoc = read('skills/aif-roadmap/references/SPEC-UPDATE-AND-AUDIT.md');
  assert.ok(
    !specUpdateDoc.includes('preserves section anchors (`<!-- aif:section:scope-register -->`'),
    'SPEC-UPDATE-AND-AUDIT.md must not claim context files require scope-register anchor',
  );

  // Frontmatter quote & inline comment normalization parity
  const fmVariantA = `---\nid: spec-fm\ntype: spec\nstatus: accepted\nowners: [product]\ndepends_on: ["spec-overview"] # primary dep\nversion: 1.0.0\n---\n<!-- aif:spec-mode:modular -->\n\n## 1. Rules\n- \`SPEC-FM-REQ-001\` [MVP]: Rule.\n`;
  const fmVariantB = `---\nid: "spec-fm" # artifact id\ntype: spec\nstatus: accepted\nowners: [ops]\ndepends_on: [spec-overview]\nversion: 1.0.0\n---\n<!-- aif:spec-mode:modular -->\n\n## 1. Rules\n- \`SPEC-FM-REQ-001\` [MVP]: Rule.\n`;
  assert.equal(
    computeSpecHash(fmVariantA),
    computeSpecHash(fmVariantB),
    'Quoted vs unquoted frontmatter scalars/lists and inline # comments must normalize identically',
  );
  assert.equal(
    computeSpecHash(fmVariantA),
    computeRefSpecHash(fmVariantA),
    'TS and spec-hash.mjs must match on quoted/commented frontmatter',
  );

  // Substring false-positive prevention (M1 vs M10, 01-auth.md vs 101-auth.md), pipe-in-code table cells,
  // en-dash Layer 3 heading, duplicate CAP owner, and version-stale check.
  const p2Dir = path.join(TEMP_DIR, 'p2-boundary-and-table');
  fs.mkdirSync(path.join(p2Dir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(p2Dir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(p2Dir, '.ai-factory/ROADMAP.md'), '- [ ] **M10** — Later\n');
  fs.writeFileSync(path.join(p2Dir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [101-auth.md](101-auth.md) | Wrong suffix file | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(p2Dir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 – Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: Supports \`A | B\` and escaped \\| pipe.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** \`A | B\` or \\| **When** run **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(p2Dir, '.ai-factory/specs/02-dup.md'), `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 – Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Duplicate Claim | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Dup |
`);
  const p2Check = await checkSpecs(p2Dir);
  assert.ok(
    p2Check.findings.some(f => f.code === 'spec-unindexed-context' && f.file?.endsWith('01-auth.md')),
    '01-auth.md must NOT be considered indexed when overview only references 101-auth.md',
  );
  assert.ok(
    p2Check.findings.some(f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-001'),
    'Target Milestone M1 must NOT match M10 in ROADMAP.md',
  );
  assert.ok(
    p2Check.findings.some(f => f.code === 'spec-duplicate-cap-owner' && f.id === 'SPEC-AUTH-CAP-001'),
    'Two active contexts claiming SPEC-AUTH-CAP-001 in Layer 3 (with en-dash heading) must fail with spec-duplicate-cap-owner',
  );
  assert.ok(
    !p2Check.findings.some(f => f.code === 'spec-broken-link' && f.id === 'SPEC-AUTH-AC-001'),
    'Acceptance criteria table row with `A | B` inline code pipe and escaped \\| must parse columns accurately',
  );

  // Remove duplicate context & fix roadmap/index so plan pin/check/trace/impact can be tested cleanly
  fs.rmSync(path.join(p2Dir, '.ai-factory/specs/02-dup.md'));
  fs.writeFileSync(path.join(p2Dir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(
    path.join(p2Dir, '.ai-factory/specs/00-overview.md'),
    fs.readFileSync(path.join(p2Dir, '.ai-factory/specs/00-overview.md'), 'utf8')
      .replace('[101-auth.md](101-auth.md)', '[01-auth.md](01-auth.md)'),
  );
  const p2PlanRel = '.ai-factory/plans/auth-p3.md';
  fs.writeFileSync(path.join(p2Dir, p2PlanRel), `# Auth P3 Plan

## Tasks
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
`);
  await pinPlanSpecContext(p2Dir, p2PlanRel);

  // spec pin --check --all-plans passes when up to date
  const pinCheckOk = await checkPlanSpecPins(p2Dir, undefined, { allPlans: true });
  assert.equal(pinCheckOk.status, 'pass', 'checkPlanSpecPins --all-plans must pass on freshly pinned plan');

  // Bump version in 01-auth.md without normative body change -> versionStale tracked in plans[] + pin --check --strict fails
  // (while spec check --strict stays pass for changelog/version-only edits, and spec-drift line= annotation is verified on real drift)
  fs.writeFileSync(
    path.join(p2Dir, '.ai-factory/specs/01-auth.md'),
    fs.readFileSync(path.join(p2Dir, '.ai-factory/specs/01-auth.md'), 'utf8').replace('version: 1.0.0', 'version: 1.1.0'),
  );
  const staleVerCheck = await checkSpecs(p2Dir);
  assert.equal(staleVerCheck.status, 'pass', 'Version-only bump without normative diff must keep spec check passing');
  const stalePlanEntry = staleVerCheck.plans.find(p => p.specFile.endsWith('01-auth.md'));
  assert.equal(stalePlanEntry?.versionStale, true, 'plans[] entry must flag versionStale: true');
  assert.equal(stalePlanEntry?.currentVersion, '1.1.0');

  const pinCheckCliRes = await runSpecCliInProcess(p2Dir, ['pin', '--check', '--all-plans', '--strict']);
  assert.equal(pinCheckCliRes.status, 1, 'spec pin --check --all-plans --strict must exit 1 when version is stale');

  // Normative edit -> spec-drift warning with line=, --fail-on spec-drift exits 1, and github annotation includes line=
  const authSpecText = fs.readFileSync(path.join(p2Dir, '.ai-factory/specs/01-auth.md'), 'utf8');
  fs.writeFileSync(
    path.join(p2Dir, '.ai-factory/specs/01-auth.md'),
    authSpecText.replace('Supports `A | B`', 'Supports `A | B | C`'),
  );
  const driftLineCheck = await checkSpecs(p2Dir);
  const driftFinding = driftLineCheck.findings.find(f => f.code === 'spec-drift');
  assert.ok(driftFinding && driftFinding.line && driftFinding.line > 0, 'spec-drift must report finding with line number');

  const failOnRes = await runSpecCliInProcess(p2Dir, ['check', '--fail-on', 'spec-drift', '--format', 'github']);
  assert.equal(failOnRes.status, 1, 'spec check --fail-on spec-drift must exit 1');
  assert.ok(
    failOnRes.stdout.includes(`::error file=.ai-factory/plans/auth-p3.md,line=${driftFinding.line},title=spec-drift::`),
    `--format github must include line= annotation, got: ${failOnRes.stdout}`,
  );
  // Restore normative text before trace/impact assertions
  fs.writeFileSync(path.join(p2Dir, '.ai-factory/specs/01-auth.md'), authSpecText);

  // Combining positional specsDir with --dir must fail explicitly
  const comboDirRes = await runSpecCliInProcess(p2Dir, ['check', '.ai-factory/specs', '--dir', '.ai-factory/specs']);
  assert.equal(comboDirRes.status, 1, 'Combining positional specsDir and --dir must fail explicitly');

  // spec trace implementationState ('done'), byMilestone, markdown, and mermaid formats
  const p3Trace = await traceSpecs(p2Dir);
  assert.equal(p3Trace.capabilities[0]?.implementationState, 'done', '[x] task covering all REQs/ACs must set implementationState: done');
  assert.equal(p3Trace.summary.byMilestone?.[0]?.milestone, 'M1');
  assert.equal(p3Trace.summary.byMilestone?.[0]?.covered, 1);

  const mdTraceRes = await runSpecCliInProcess(p2Dir, ['trace', '--format', 'markdown']);
  assert.equal(mdTraceRes.status, 0);
  assert.ok(mdTraceRes.stdout.includes('| `SPEC-AUTH-CAP-001` |') && mdTraceRes.stdout.includes('| done |'), 'trace --format markdown must render table');
  const mermaidTraceRes = await runSpecCliInProcess(p2Dir, ['trace', '--format', 'mermaid']);
  assert.equal(mermaidTraceRes.status, 0);
  assert.ok(mermaidTraceRes.stdout.startsWith('flowchart LR') && mermaidTraceRes.stdout.includes('SPEC-AUTH-REQ-001'), 'trace --format mermaid must render flowchart');

  // spec impact analysis
  const impactReport = await analyzeSpecImpact(p2Dir, 'SPEC-AUTH-REQ-001');
  assert.equal(impactReport.found, true);
  assert.deepEqual(impactReport.affectedCapabilities, ['SPEC-AUTH-CAP-001']);
  assert.deepEqual(impactReport.affectedAcs, ['SPEC-AUTH-AC-001']);
  assert.deepEqual(impactReport.affectedPlans, ['.ai-factory/plans/auth-p3.md']);
  const impactCliRes = await runSpecCliInProcess(p2Dir, ['impact', 'SPEC-AUTH-REQ-001', '--json']);
  assert.equal(impactCliRes.status, 0);
  const impactCliOut = JSON.parse(impactCliRes.stdout);
  assert.equal(impactCliOut.found, true);
  assert.deepEqual(impactCliOut.affectedPlans, ['.ai-factory/plans/auth-p3.md']);

  // 28. Review Regression Fixes: multi-context spec impact precision & artifact/slug queries,
  //     traceSpecs implementationState with ### subheadings above [x] checkboxes, and
  //     findLineNumber ignoring fenced code blocks and token prefix collisions.
  const multiImpactDir = path.join(TEMP_DIR, 'multi-impact-regression');
  fs.mkdirSync(path.join(multiImpactDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(multiImpactDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

\`\`\`md
SPEC-AUTH-CAP-001
\`\`\`

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`IDENTITY\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-0010\` | \`IDENTITY\` | Token Rotation | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1 |
| \`SPEC-AUTH-CAP-001\` | \`IDENTITY\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M99 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoicing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 - Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |
| \`SPEC-AUTH-CAP-0010\` | Token Rotation | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | Core |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: User login.
- \`SPEC-AUTH-REQ-002\` [MVP]: Token rotation.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/specs/02-billing.md'), `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 - Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-BILLING-CAP-001\` | Invoicing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: Issue invoices.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/plans/auth-plan.md'), `# Auth Plan

## Tasks
### Login (SPEC-AUTH-REQ-001)
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
- [x] Task 2: Implement SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002
`);
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/plans/billing-plan.md'), `# Billing Plan

## Tasks
- [ ] Task 1: Implement SPEC-BILLING-REQ-001 and SPEC-BILLING-AC-001
`);
  await pinPlanSpecContext(multiImpactDir, '.ai-factory/plans/auth-plan.md', { contexts: ['auth'] });
  await pinPlanSpecContext(multiImpactDir, '.ai-factory/plans/billing-plan.md', { contexts: ['billing'] });

  const reqImpact = await analyzeSpecImpact(multiImpactDir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(reqImpact.dependentArtifacts, [], 'SPEC-AUTH-REQ-001 must not cascade through 00-overview.md to 02-billing.md');
  assert.deepEqual(reqImpact.affectedCapabilities, ['SPEC-AUTH-CAP-001']);
  assert.deepEqual(reqImpact.affectedPlans, ['.ai-factory/plans/auth-plan.md'], 'SPEC-AUTH-REQ-001 must not implicate billing-plan.md');

  for (const selector of ['spec-auth', '01-auth.md', 'auth']) {
    const ctxImpact = await analyzeSpecImpact(multiImpactDir, selector);
    assert.equal(ctxImpact.found, true, `Impact query "${selector}" must find 01-auth.md`);
    assert.ok(ctxImpact.affectedCapabilities.includes('SPEC-AUTH-CAP-001'), `Impact query "${selector}" must populate affectedCapabilities`);
    assert.ok(ctxImpact.affectedRequirements.includes('SPEC-AUTH-REQ-001'), `Impact query "${selector}" must populate affectedRequirements`);
    assert.ok(ctxImpact.affectedAcs.includes('SPEC-AUTH-AC-001'), `Impact query "${selector}" must populate affectedAcs`);
    assert.deepEqual(ctxImpact.affectedPlans, ['.ai-factory/plans/auth-plan.md'], `Impact query "${selector}" must target auth-plan.md only`);
  }

  const subheadingTrace = await traceSpecs(multiImpactDir);
  const authCapTrace = subheadingTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.equal(
    authCapTrace?.implementationState,
    'done',
    '### subheading mentioning SPEC-AUTH-REQ-001 above [x] checkboxes must not force in-progress',
  );

  const lineBoundaryCheck = await checkSpecs(multiImpactDir);
  const m99Finding = lineBoundaryCheck.findings.find(f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-001');
  const overviewLines = fs.readFileSync(path.join(multiImpactDir, '.ai-factory/specs/00-overview.md'), 'utf8').split('\n');
  const expectedLine = overviewLines.findIndex(l => l.includes('`SPEC-AUTH-CAP-001`')) + 1;
  assert.equal(
    m99Finding?.line,
    expectedLine,
    'findLineNumber must skip fenced code blocks and prefix matches (SPEC-AUTH-CAP-0010)',
  );

  // Additional edge-case coverage: context-to-context depends_on chain, direct spec-overview query, and Mermaid quote escaping
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/specs/03-checkout.md'), `---
id: spec-checkout
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-auth]
---
<!-- aif:spec-mode:modular -->

## 6. Requirements
- \`SPEC-CHK-REQ-001\` [MVP]: Require auth session.
`);
  fs.writeFileSync(path.join(multiImpactDir, '.ai-factory/plans/checkout-plan.md'), `# Checkout Plan

## Tasks
- [ ] Task 1: Implement SPEC-CHK-REQ-001
`);
  await pinPlanSpecContext(multiImpactDir, '.ai-factory/plans/checkout-plan.md', { contexts: ['checkout'] });

  const chainedReqImpact = await analyzeSpecImpact(multiImpactDir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(
    chainedReqImpact.dependentArtifacts.map(a => a.file),
    ['.ai-factory/specs/03-checkout.md'],
    'SPEC-AUTH-REQ-001 must propagate through spec-auth -> spec-checkout without pulling 02-billing.md',
  );
  assert.deepEqual(
    chainedReqImpact.affectedPlans,
    ['.ai-factory/plans/auth-plan.md', '.ai-factory/plans/checkout-plan.md'],
    'Chained context dependency must include checkout-plan.md and exclude billing-plan.md',
  );

  const overviewImpact = await analyzeSpecImpact(multiImpactDir, 'spec-overview');
  assert.equal(overviewImpact.found, true, 'Direct spec-overview impact query must succeed');
  assert.deepEqual(
    overviewImpact.dependentArtifacts.map(a => a.file).sort(),
    ['.ai-factory/specs/01-auth.md', '.ai-factory/specs/02-billing.md', '.ai-factory/specs/03-checkout.md'],
    'Direct spec-overview query must cascade to all dependent contexts',
  );
  assert.deepEqual(
    overviewImpact.affectedPlans,
    ['.ai-factory/plans/auth-plan.md', '.ai-factory/plans/billing-plan.md', '.ai-factory/plans/checkout-plan.md'],
  );

  const mermaidEscapeDir = path.join(TEMP_DIR, 'mermaid-escape');
  fs.mkdirSync(path.join(mermaidEscapeDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(mermaidEscapeDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`CAP-"QUOTE"\` | \`AUTH\` | Quoted | \`[MVP]\` | — | — | M1 |
`);
  const escapedMermaid = execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--format', 'mermaid'], {
    cwd: mermaidEscapeDir,
    encoding: 'utf8',
  });
  assert.ok(
    escapedMermaid.includes('&quot;QUOTE&quot;') && !escapedMermaid.includes('["CAP-"QUOTE"'),
    `Mermaid formatter must escape double quotes in node labels, got:\n${escapedMermaid}`,
  );

  // 29. Review suggestions: impact ignores Spec Changelog & resolves AC->REQ->CAP,
  //     checkSpecs allows wrapped changelog bullets & sets line on duplicate CAP owner,
  //     and spec check --fail-on text output labels promoted findings as FAIL.
  const reviewSugDir = path.join(TEMP_DIR, 'review-suggestions');
  fs.mkdirSync(path.join(reviewSugDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(reviewSugDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(reviewSugDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(reviewSugDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->

## 3. Bounded Contexts Map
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
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Billing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(reviewSugDir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 — Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: User login.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-001\` | \`Negative\` | **Given** bad **When** b **Then** err | \`unit\` |

## 9. Spec Changelog
<!-- aif:section:changelog -->
- 1.0.0: Initial auth spec
  with wrapped continuation line.
`);
  fs.writeFileSync(path.join(reviewSugDir, '.ai-factory/specs/02-billing.md'), `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 — Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-BILLING-CAP-001\` | Billing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: Issue invoices.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Summary |
|---|---|---|
| 1.0.0 | 2026-12-07 | Moved SPEC-AUTH-REQ-001 out of billing |
`);
  fs.writeFileSync(path.join(reviewSugDir, '.ai-factory/plans/auth-plan.md'), '# Auth Plan\n\n## Tasks\n- [ ] Task 1\n');
  fs.writeFileSync(path.join(reviewSugDir, '.ai-factory/plans/billing-plan.md'), '# Billing Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(reviewSugDir, '.ai-factory/plans/auth-plan.md', { contexts: ['auth'] });
  await pinPlanSpecContext(reviewSugDir, '.ai-factory/plans/billing-plan.md', { contexts: ['billing'] });

  const wrappedChangelogCheck = await checkSpecs(reviewSugDir);
  assert.equal(
    wrappedChangelogCheck.status,
    'pass',
    `Wrapped list continuation in Spec Changelog must pass checkSpecs: ${JSON.stringify(wrappedChangelogCheck.findings)}`,
  );

  const changelogIgnoreImpact = await analyzeSpecImpact(reviewSugDir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(
    changelogIgnoreImpact.matchedArtifacts.map(a => a.file),
    ['.ai-factory/specs/01-auth.md'],
    'analyzeSpecImpact must ignore SPEC-* tokens mentioned only inside another context Spec Changelog',
  );
  assert.deepEqual(
    changelogIgnoreImpact.affectedPlans,
    ['.ai-factory/plans/auth-plan.md'],
    'analyzeSpecImpact must not pull billing-plan.md due to changelog mention in 02-billing.md',
  );

  const acReverseImpact = await analyzeSpecImpact(reviewSugDir, 'SPEC-AUTH-AC-002');
  assert.deepEqual(
    acReverseImpact.affectedCapabilities,
    ['SPEC-AUTH-CAP-001'],
    'analyzeSpecImpact for AC not listed verbatim in 00-overview.md must still resolve CAP via AC -> REQ -> CAP',
  );

  // Trigger spec-drift -> --fail-on text output must print FAIL [spec-drift]
  fs.writeFileSync(
    path.join(reviewSugDir, '.ai-factory/specs/01-auth.md'),
    fs.readFileSync(path.join(reviewSugDir, '.ai-factory/specs/01-auth.md'), 'utf8').replace('User login.', 'User login v2.'),
  );
  let failOnTextExit = 0;
  let failOnTextOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--fail-on', 'spec-drift'], {
      cwd: reviewSugDir,
      encoding: 'utf8',
    });
  } catch (err) {
    failOnTextExit = exitCodeFromError(err);
    failOnTextOut = err.stdout ?? '';
  }
  assert.equal(failOnTextExit, 1, 'spec check --fail-on spec-drift must exit 1 in text format');
  assert.ok(
    failOnTextOut.includes('FAIL [spec-drift]'),
    `spec check --fail-on spec-drift text output must print FAIL [spec-drift], got:\n${failOnTextOut}`,
  );

  // Duplicate CAP owner finding must carry line number
  fs.writeFileSync(
    path.join(reviewSugDir, '.ai-factory/specs/02-billing.md'),
    fs.readFileSync(path.join(reviewSugDir, '.ai-factory/specs/02-billing.md'), 'utf8').replace('SPEC-BILLING-CAP-001', 'SPEC-AUTH-CAP-001'),
  );
  const dupOwnerLineCheck = await checkSpecs(reviewSugDir);
  const dupOwnerFinding = dupOwnerLineCheck.findings.find(f => f.code === 'spec-duplicate-cap-owner');
  assert.ok(dupOwnerFinding && dupOwnerFinding.line && dupOwnerFinding.line > 0, 'spec-duplicate-cap-owner must include line number');

  // 30. Review #2 regressions: impact ignores Deferred/Excluded/negative mentions & scans ultra phases,
  //     traceSpecs resets checkbox state on indent-0 prose, Mermaid renders leakedInPlans & distinct missing nodes,
  //     spec pin --check rejects incompatible flags, and checkSpecs resolves localized changelog lines without false versionStale.
  const review2Dir = path.join(TEMP_DIR, 'review2-regressions');
  fs.mkdirSync(path.join(review2Dir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(review2Dir, '.ai-factory/plans/ultra-auth'), { recursive: true });
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->

## 3. Bounded Contexts Map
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
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | Reset | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1 |
| \`SPEC-AUTH-CAP-003\` | \`AUTH\` | SAML | \`[Backlog]\` | — | — | Backlog |
| \`SPEC-AUTH-CAP-004\` | \`AUTH\` | Biometric | \`[Out of Scope]\` | — | — | Excluded |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 2.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: User login.
- \`SPEC-AUTH-REQ-002\` [MVP]: Password reset.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** r **When** s **Then** t | \`unit\` |
`);
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/specs/02-billing.md'), `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: Invoice.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  Object.assign(ctx, { review2Dir: review2Dir });
}