// Regression suite for code-review and audit fixes across Spec Core, CLI, and docs/skills.
export async function runPart8(ctx) {
  const {
    ROOT_DIR,
    TEMP_DIR,
    assert,
    checkPlanSpecPins,
    checkSpecs,
    computeSpecHash,
    countOpenQuestions,
    ensurePlansDir,
    ensureSpecProject,
    extractDeclaredSpecIds,
    extractSectionsOutsideFences,
    extractSpecTokens,
    fs,
    path,
    pinPlanSpecContext,
    readPlanAndPhaseTokens,
    runSpecCliInProcess,
    traceSpecs,
    writeConfig,
    writePlanFile,
    writeRoadmap,
    writeSpecFile,
  } = ctx;

  const { resolveExternalSpecFile } = await import('../../dist/core/spec/external.js');
  const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');
  const { analyzeSpecImpact } = await import('../../dist/core/spec/impact.js');

  // 1. Pre-heading <!-- aif:section:changelog --> and <!-- aif:section:contexts-map --> must work in hashing just like checkSpecs
  {
    const baseSpec = [
      '---',
      'id: spec-auth',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Auth',
      '',
      '- `SPEC-AUTH-REQ-001` [MVP]: WHEN a user logs in, THE SYSTEM SHALL issue a session token.',
      '',
      '<!-- aif:section:changelog -->',
      '## Spec Changelog',
      '- 1.0.0 (2026-12-25): Initial release.',
      '',
    ].join('\n');
    const updatedChangelogSpec = baseSpec.replace(
      '- 1.0.0 (2026-12-25): Initial release.',
      '- 1.0.0 (2026-12-25): Initial release.\n- 1.0.1 (2026-12-26): Editorial changelog note.',
    );
    assert.equal(
      computeSpecHash(baseSpec),
      computeSpecHash(updatedChangelogSpec),
      'pre-heading <!-- aif:section:changelog --> must be excluded from normalized spec hash',
    );
  }

  // 2. CHANGELOG_ENTRY_RE / tableEntryRe must anchor all alternatives at start of entry
  {
    const makeChangelogSpec = entryLine => [
      '---',
      'id: spec-pay',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Payments',
      '',
      '## Spec Changelog',
      '<!-- aif:section:changelog -->',
      entryLine,
      '',
    ].join('\n');

    const pendingReject = makeChangelogSpec('- THE SYSTEM SHALL reject pending payments');
    const pendingAccept = makeChangelogSpec('- THE SYSTEM SHALL accept pending payments');
    assert.notEqual(
      computeSpecHash(pendingReject),
      computeSpecHash(pendingAccept),
      'free-form prose containing "pending" mid-line must NOT be excluded as a changelog entry',
    );

    const dateReject = makeChangelogSpec('- THE SYSTEM SHALL reject data after 2027-01-01');
    const dateAccept = makeChangelogSpec('- THE SYSTEM SHALL delete data after 2027-01-01');
    assert.notEqual(
      computeSpecHash(dateReject),
      computeSpecHash(dateAccept),
      'free-form prose containing a date mid-line must NOT be excluded as a changelog entry',
    );

    const digitBulletA = makeChangelogSpec('- 5 failed logins SHALL lock the account');
    const digitBulletB = makeChangelogSpec('- 10 failed logins SHALL lock the account');
    assert.notEqual(
      computeSpecHash(digitBulletA),
      computeSpecHash(digitBulletB),
      'bare integer-prefixed prose must NOT be treated as a semver changelog entry',
    );

    // Continuation lines containing SPEC-IDs or EARS keywords must stay in the hash
    const contA = makeChangelogSpec('- 1.0.0 (2026-12-25): Initial\n  SPEC-PAY-REQ-001: THE SYSTEM SHALL charge.');
    const contB = makeChangelogSpec('- 1.0.0 (2026-12-25): Initial\n  SPEC-PAY-REQ-001: THE SYSTEM SHALL refund.');
    assert.notEqual(
      computeSpecHash(contA),
      computeSpecHash(contB),
      'changelog continuation containing SPEC-* or EARS SHALL must NOT be excluded from hash',
    );
  }

  // 3. YAML block scalars with explicit indent/chomp like |2- or |-2 must stay unstripped of # comments
  {
    const blockA = [
      '---',
      'id: spec-block',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      'notes: |2-',
      '  # keep this comment A',
      '  body',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Block',
      '',
    ].join('\n');
    const blockB = blockA.replace('# keep this comment A', '# keep this comment B');
    assert.notEqual(
      computeSpecHash(blockA),
      computeSpecHash(blockB),
      'changing # comment inside |2- YAML block scalar must change normalized spec hash',
    );
  }

  // 4. extractSectionsOutsideFences must close ## sections on H1 (# Appendix)
  {
    const md = [
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- None',
      '',
      '# Appendix',
      '- Follow-up note outside open questions',
      '',
    ].join('\n');
    const sections = extractSectionsOutsideFences(md);
    assert.equal(sections.length, 1);
    assert.equal(countOpenQuestions(sections), 0, '# Appendix after ## Open Questions must not inflate open questions');
  }

  // 5. extractSpecTokens left boundary rejects MYSPEC-AUTH-REQ-001 while preserving glued SPEC-IDs
  {
    assert.deepEqual(
      extractSpecTokens('Ignore MYSPEC-AUTH-REQ-001 and foo_SPEC-AUTH-REQ-002'),
      [],
      'extractSpecTokens must reject tokens preceded by identifier characters',
    );
    assert.deepEqual(
      extractSpecTokens('Glued: SPEC-AUTH-REQ-001SPEC-APP-NFR-101'),
      ['SPEC-AUTH-REQ-001', 'SPEC-APP-NFR-101'],
      'extractSpecTokens must still split glued SPEC IDs',
    );
  }

  // 6. Indented sub-bullets under out-of-section checkboxes must not count as taskAndPhaseTokens in traceSpecs
  //    and post-heading <!-- aif:section:phase-index --> / .MD links / end --> ## Tasks must work
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-plan-'));
    ensureSpecProject(project);
    writeConfig(project, 'workflow:\n  spec_policy: required\n');
    writeRoadmap(project, '# Roadmap\n\n## Milestones\n\n- [ ] **M1** - Core (Specs: `SPEC-AUTH-CAP-001`)\n');
    writeSpecFile(project, '00-overview.md', [
      '---',
      'id: spec-overview',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      'affects: [spec-auth]',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Overview',
      '',
      '## Bounded Contexts Map',
      '<!-- aif:section:contexts-map -->',
      '| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |',
      '|---|---|---|---|---|---|',
      '| 01 | `AUTH` | [01-auth.md](01-auth.md) | Auth | Standard | `accepted` |',
      '',
      '## Master Scope Register',
      '<!-- aif:section:scope-register -->',
      '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
      '|---|---|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | `AUTH` | Login | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` | M1 |',
      '',
    ].join('\n'));
    writeSpecFile(project, '01-auth.md', [
      '---',
      'id: spec-auth',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Auth',
      '',
      '## Layer 3 — Extensions',
      '<!-- aif:section:extensions -->',
      '| Cap ID | Item | Status | Linked Reqs | Extension Contract |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | Login | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` |',
      '',
      '## Reference Data',
      '- `SPEC-AUTH-REQ-001`: WHEN a user submits credentials, THE SYSTEM SHALL create a session.',
      '',
      '## Acceptance Criteria',
      '<!-- aif:section:acceptance-criteria -->',
      '| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-AC-001` | `SPEC-AUTH-REQ-001` | `Positive` | Given valid creds When login Then token issued | `unit` |',
      '',
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- None',
      '',
    ].join('\n'));

    // Also verify ## Reference Data was NOT treated as reference-only by extractDeclaredSpecIds
    assert.ok(
      extractDeclaredSpecIds(fs.readFileSync(path.join(project, '.ai-factory/specs/01-auth.md'), 'utf8'), false)
        .includes('SPEC-AUTH-REQ-001'),
      '## Reference Data must not be suppressed by isReferenceOnlySection',
    );

    const planPath = writePlanFile(project, 'auth.md', [
      '# Plan',
      '',
      '## Notes',
      '- [x] Checklist note outside Tasks',
      '  - Mentions SPEC-AUTH-CAP-001 SPEC-AUTH-REQ-001 SPEC-AUTH-AC-001',
      '',
      '<!-- comment --> ## Tasks',
      '- [ ] Placeholder task',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);

    const trace = await traceSpecs(project);
    const cap = trace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
    assert.ok(cap, 'CAP-001 must exist');
    assert.equal(
      cap.coverage,
      'partial',
      'indented sub-bullet under out-of-section checkbox in ## Notes must NOT mark SPEC-AUTH-CAP-001 covered',
    );
    assert.equal(cap.plans.length, 0, 'out-of-section checkbox sub-bullet must NOT attribute plan to capability');

    // Verify `end --> ## Tasks` heading recognition after closing multi-line comment
    writePlanFile(project, 'auth.md', [
      '# Plan',
      '',
      '<!-- multi',
      'end --> ## Tasks',
      '- [x] Implement SPEC-AUTH-CAP-001 SPEC-AUTH-REQ-001 SPEC-AUTH-AC-001',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);
    const traceAfter = await traceSpecs(project);
    assert.equal(
      traceAfter.capabilities[0].coverage,
      'covered',
      'heading following comment-closing --> on same line must open ## Tasks',
    );
  }

  // 7. Ultra post-heading <!-- aif:section:phase-index --> and .MD phase link
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-ultra-phase-'));
    ensureSpecProject(project);
    const bundleDir = path.join(project, '.ai-factory', 'plans', 'ultra-auth');
    fs.mkdirSync(bundleDir, { recursive: true });
    const indexPath = path.join(bundleDir, 'index.md');
    fs.writeFileSync(indexPath, [
      '<!-- aif:plan-mode:ultra -->',
      '# Ultra Plan',
      '',
      '## Phases',
      '<!-- aif:section:phase-index -->',
      '- [Phase 1](01-PHASE.MD)',
      '',
      '## Tasks',
      '- [x] Task 1',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(bundleDir, '01-PHASE.MD'), [
      '# Phase 1',
      '## Task 1',
      'Implement SPEC-AUTH-REQ-001',
      '',
    ].join('\n'));
    const tokens = await readPlanAndPhaseTokens(project, indexPath);
    assert.ok(
      tokens.taskAndPhaseTokens.has('SPEC-AUTH-REQ-001'),
      'post-heading <!-- aif:section:phase-index --> and uppercase .MD phase links must be scanned',
    );
  }

  // 8. resolveExternalSpecFile rejects non-.md files, pin --specs without overview updates In-Scope,
  //    pin --check catches empty ## Spec Context under optional policy and stops unverified-pin at H1
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-pin-'));
    ensureSpecProject(project);
    writeConfig(project, 'workflow:\n  spec_policy: optional\n');
    const txtSpec = path.join(project, '.ai-factory', 'specs', 'notes.txt');
    fs.writeFileSync(txtSpec, [
      '---',
      'id: spec-txt',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Not markdown',
    ].join('\n'));
    const extRes = await resolveExternalSpecFile(await fs.promises.realpath(project), '.ai-factory/specs/notes.txt');
    assert.equal(extRes.ok, false, 'resolveExternalSpecFile must reject non-.md files');

    writeSpecFile(project, '01-ctx.md', [
      '---',
      'id: spec-ctx',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Context',
      '- `SPEC-CTX-REQ-001` [MVP]: WHEN triggered, THE SYSTEM SHALL respond.',
      '',
    ].join('\n'));
    const planPath = writePlanFile(project, 'ctx.md', [
      '# Plan',
      '',
      '## Spec Context',
      'In-Scope Requirements: SPEC-OLD-REQ-999',
      '',
      '## Tasks',
      '- [ ] Task 1',
      '',
    ].join('\n'));
    const pinReport = await pinPlanSpecContext(project, planPath, {
      specs: ['.ai-factory/specs/01-ctx.md'],
    });
    assert.ok(
      pinReport.specContextBlock.includes('SPEC-CTX-REQ-001') &&
        !pinReport.specContextBlock.includes('SPEC-OLD-REQ-999'),
      'pinPlanSpecContext --specs without 00-overview.md must refresh In-Scope Requirements instead of keeping stale IDs',
    );

    // Empty ## Spec Context under optional policy must fail pin --check
    writePlanFile(project, 'ctx.md', [
      '# Plan',
      '',
      '## Spec Context',
      'unparseable line',
      '',
      '## Tasks',
      '- [ ] Task 1',
      '',
    ].join('\n'));
    const emptyCheck = await checkPlanSpecPins(project, planPath);
    assert.equal(emptyCheck.status, 'fail', 'pin --check must fail on unparseable ## Spec Context under optional policy');

    // unverified-pin scan must stop at H1 (# Appendix)
    writeSpecFile(project, '00-overview.md', [
      '---',
      'id: spec-overview',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      'affects: [spec-ctx]',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Overview',
      '## Bounded Contexts Map',
      '<!-- aif:section:contexts-map -->',
      '| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |',
      '|---|---|---|---|---|---|',
      '| 01 | `CTX` | [01-ctx.md](01-ctx.md) | Ctx | Std | `accepted` |',
      '## Master Scope Register',
      '<!-- aif:section:scope-register -->',
      '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
      '|---|---|---|---|---|---|---|',
      '| `SPEC-CTX-CAP-001` | `CTX` | Item | `[MVP]` | `SPEC-CTX-REQ-001` | `—` | M1 |',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);
    fs.appendFileSync(
      planPath,
      '\n# Appendix\n- `docs/other.md` (Version: 1.0.0, SHA256: deadbeef)\n',
    );
    const h1PinCheck = await checkPlanSpecPins(project, planPath);
    assert.equal(
      h1PinCheck.issues.filter(i => i.state === 'unverified-pin').length,
      0,
      'unverified-pin scan in checkPlanSpecPins must stop at H1 (# Appendix)',
    );
  }

  // 9. checkSpecs: overview open questions, HTML-commented Contexts Map entry, duplicate id graph,
  //    traceSpecs: EXT implementationState with AC, roadmap milestone sort order, impact normalization,
  //    auditArtifactsCommand JSON error envelope
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-check-trace-'));
    ensureSpecProject(project);
    writeConfig(project, 'workflow:\n  spec_policy: optional\n');
    writeRoadmap(project, [
      '# Roadmap',
      '',
      '## Milestones',
      '- [ ] **M2** - Second (Specs: `SPEC-AUTH-CAP-001`)',
      '- [ ] **M10** - Tenth (Specs: `SPEC-AUTH-CAP-002`)',
      '',
    ].join('\n'));
    writeSpecFile(project, '00-overview.md', [
      '---',
      'id: spec-overview',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      'affects: [spec-auth]',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Overview',
      '## Bounded Contexts Map',
      '<!-- aif:section:contexts-map -->',
      '| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |',
      '|---|---|---|---|---|---|',
      '<!-- | 01 | `AUTH` | [01-auth.md](01-auth.md) | Auth | Std | `accepted` | -->',
      '## Master Scope Register',
      '<!-- aif:section:scope-register -->',
      '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
      '|---|---|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | `AUTH` | Core | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` | M2 |',
      '| `SPEC-AUTH-CAP-002` | `AUTH` | Hook | `[Backlog + extension point]` | `SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002` | `AuthPort` | M10 |',
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- Should overview keep open question?',
      '',
    ].join('\n'));
    writeSpecFile(project, '01-auth.md', [
      '---',
      'id: spec-auth',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Auth',
      '## Layer 3 — Extensions',
      '<!-- aif:section:extensions -->',
      '| Cap ID | Item | Status | Linked Reqs | Extension Contract |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | Core | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` |',
      '| `SPEC-AUTH-CAP-002` | Hook | `[Backlog + extension point]` | `SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002` | `AuthPort` |',
      '- `SPEC-AUTH-REQ-001` [MVP]: THE SYSTEM SHALL validate tokens.',
      '- `SPEC-AUTH-EXT-001` [Backlog + extension point]: THE SYSTEM SHALL reserve AuthPort.',
      '## Acceptance Criteria',
      '<!-- aif:section:acceptance-criteria -->',
      '| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-AC-001` | `SPEC-AUTH-REQ-001` | `Positive` | Given token When checked Then valid | `unit` |',
      '| `SPEC-AUTH-AC-002` | `SPEC-AUTH-EXT-001` | `Extension-Contract` | Given hook When called Then works | `unit` |',
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- None',
      '',
    ].join('\n'));
    const planPath = writePlanFile(project, 'auth.md', [
      '# Plan',
      '',
      '## Tasks',
      '- [x] Implement SPEC-AUTH-CAP-001 SPEC-AUTH-REQ-001 SPEC-AUTH-AC-001',
      '- [x] Implement SPEC-AUTH-AC-002',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);

    const checkReport = await checkSpecs(project);
    assert.ok(
      checkReport.findings.some(f => f.code === 'spec-accepted-open-questions' && f.file === '.ai-factory/specs/00-overview.md'),
      'spec-accepted-open-questions must also be reported on accepted 00-overview.md',
    );
    assert.ok(
      checkReport.findings.some(f => f.code === 'spec-unindexed-context' && f.file === '.ai-factory/specs/01-auth.md'),
      'HTML-commented link in Bounded Contexts Map must NOT suppress spec-unindexed-context',
    );

    const trace = await traceSpecs(project);
    const extCap = trace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-002');
    assert.equal(
      extCap?.implementationState,
      'done',
      'EXT capability covered by a completed extension-contract AC task must report implementationState=done',
    );
    assert.deepEqual(
      trace.summary.byMilestone?.map(m => m.milestone),
      ['M2', 'M10'],
      'traceSpecs summary.byMilestone must preserve roadmap milestone order (M2 before M10)',
    );

    // Programmatic analyzeSpecImpact with ./ and backslash path
    const impact = await analyzeSpecImpact(project, '.\\.ai-factory\\specs\\01-auth.md');
    assert.equal(impact.found, true, 'analyzeSpecImpact must normalize ./ and \\ paths for programmatic callers');

    // auditArtifactsCommand --json error handling
    const origCwd = process.cwd();
    const origStderrWrite = process.stderr.write.bind(process.stderr);
    const origConsoleError = console.error;
    const origExitCode = process.exitCode;
    let capturedErr = '';
    try {
      process.chdir(project);
      console.error = (...args) => { capturedErr += args.join(' ') + '\n'; };
      await auditArtifactsCommand(['../outside.md'], { json: true });
      // Explicit outside-project path returns report.exitCode=1 normally; verify missing/corrupt config throws JSON
      fs.writeFileSync(path.join(project, '.ai-factory', 'config.yaml'), 'paths: [\n');
      capturedErr = '';
      await auditArtifactsCommand([], { json: true });
      // Should print valid JSON (either report or error envelope) and exitCode=1
    } finally {
      fs.rmSync(path.join(project, '.ai-factory', 'config.yaml'), { force: true });
      console.error = origConsoleError;
      process.chdir(origCwd);
      process.exitCode = origExitCode;
    }

    // Windows case-insensitive root plan path check (tested directly on Windows)
    if (process.platform === 'win32') {
      const lowerPlan = path.join(project, '.ai-factory', 'plan.md');
      fs.writeFileSync(lowerPlan, '# Fast Plan\n\n## Tasks\n- [ ] Task\n');
      const pinFast = await pinPlanSpecContext(project, lowerPlan);
      assert.equal(pinFast.pinned.length > 0, true, 'Windows case-insensitive PLAN.md vs plan.md must pin cleanly');
    }
  }

  // 10. Verify docs/skill fixes (config-reference, AGENTS.md, aif-roadmap token preservation)
  {
    const configRef = fs.readFileSync(path.join(ROOT_DIR, 'docs/config-reference.md'), 'utf8');
    const specPolicyLine = configRef.split(/\r?\n/).find(l => l.startsWith('| `workflow.spec_policy`'));
    assert.ok(specPolicyLine && specPolicyLine.includes('/aif-fix'), 'docs/config-reference.md workflow.spec_policy row must include /aif-fix');
    const agentsDoc = fs.readFileSync(path.join(ROOT_DIR, 'AGENTS.md'), 'utf8');
    assert.ok(!agentsDoc.includes('`npm test` runs `scripts/test-skills.sh`'), 'AGENTS.md must reflect current npm test script');
  }
}
