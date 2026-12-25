// Split from scripts/test-aif-spec.mjs: original lines 70-1043.
export async function runPart1(ctx) {
  const { Command, ROADMAP_REFS, ROOT_DIR, TEMP_DIR, WORKFLOW_SKILLS, assert, checkSpecs, computeSpecHash, createSpecCliRunner, execFileSync, exitCodeFromError, fs, getAgentConfig, getConventionsRuleContent, getGuardrailsRuleContent, getSkillHint, installSkills, isActiveSpecContent, isInsideProject, normalizeSpecForHash, os, parseSpecFrontmatter, path, read, registerSpecCommands, spawnSync, ensureSpecProject, ensureSpecsDir, writePlanFile, writeRoadmap, writeSpecFile, assertSkillAuthorizesSpecTooling } = ctx;
  const expectedSpecBarrelExports = [
    'SPEC_FINDING_CODES', 'SPEC_PIN_WARNING_CODES', 'SPEC_TRACE_WARNING_CODES', 'analyzeSpecImpact',
    'checkPlanSpecPins', 'checkSpecs', 'compareCodePoints', 'computeSpecHash', 'detectDependencyCycles',
    'getSpecStatus', 'hashSpecFiles', 'isActiveSpecContent', 'isInsideProject', 'normalizeSpecForHash',
    'parsePlanSpecContext', 'parseSpecFrontmatter', 'pinPlanSpecContext', 'resolveSpecInputPath',
    'resolveSpecPaths', 'resolveSpecProjectRoot', 'traceSpecs',
  ].sort();
  const expectedSpecSharedExports = [
    'NFR_SPEC_ID_RE', 'REQ_LIKE_SPEC_ID_RE', 'SHA256_HEX_RE', 'SPEC_ID_EXACT_RE',
    'SPEC_MODULAR_MARKER', 'TASK_HEADING_RE', 'TRACE_REQ_LIKE_SPEC_ID_RE', 'VALID_SPEC_STATUSES',
    'assertBoundedPath', 'assertDiscoveredSpecsReadable', 'collectActivePlanFiles', 'collectScopeTokenBuckets', 'compareCodePoints',
    'computeSpecHash', 'countMarkerOccurrences', 'countOpenQuestions', 'countScopeTagsFromRows',
    'detectDependencyCycles', 'discoverSpecFiles', 'evaluatePlanSpecPinRef', 'extractDeclaredSpecIds',
    'extractNormativeSpecBody', 'extractSectionsOutsideFences', 'extractSpecTokens', 'findLineNumber',
    'findMalformedAcceptanceCriteriaRows', 'findPlanGuardrailMismatches', 'findPlanLeakLineInContent',
    'findPlanLeakLocation', 'findPlanScopeLeaks', 'findSection', 'findSpecContextSectionLines',
    'findUnpinnedTransitiveDependencies', 'formatScopeLeakMessage', 'hashSpecFiles', 'isActiveSpecContent', 'isAcId', 'isCapId', 'isChangelogHeading',
    'isContextsMapHeading', 'isExtId', 'isInsideProject', 'isOverviewSpecFile', 'logDebug', 'normalizeRelPath', 'normalizeSpecForHash',
    'parseAcceptanceCriteriaRows', 'parseContextFileToIdMap', 'parseMarkdownTables',
    'parsePlanSpecContext', 'parseScopeTableRows', 'parseSpecFrontmatter', 'readPlanAndPhaseTokens',
    'readTextFilesMap', 'resolveColumnIndex', 'resolveExternalSpecFile', 'resolveScopeRowLinks',
    'resolveSpecInputPath', 'resolveSpecPaths', 'resolveSpecProjectRoot', 'scanMarkdownLines', 'splitFencedSegments',
    'stripBomAndNormalizeLf', 'stripFencedCodeBlocks', 'stripYamlInlineComment',
    'tryResolveExternalSpec',
  ].sort();
  assert.deepEqual(
    Object.keys(await import('../../dist/core/spec.js')).sort(),
    expectedSpecBarrelExports,
    'src/core/spec.ts public exports changed',
  );
  assert.deepEqual(
    Object.keys(await import('../../dist/core/spec/shared.js')).sort(),
    expectedSpecSharedExports,
    'src/core/spec/shared.ts public exports changed',
  );

  // 1. Package files, entrypoint structure, and reference uniqueness
  assert.ok(!fs.existsSync(path.join(ROOT_DIR, 'skills/aif-spec')),
    'standalone skills/aif-spec must be removed in favor of /aif-roadmap ultra');
  const roadmapEntrypoint = read('skills/aif-roadmap/SKILL.md');
  const roadmapLines = roadmapEntrypoint.split(/\r?\n/).length;
  assert.ok(roadmapLines <= 500, `skills/aif-roadmap/SKILL.md must be <= 500 lines (got ${roadmapLines})`);
  assert.ok(roadmapEntrypoint.includes('## Runtime-aware questions'), 'aif-roadmap must include Runtime-aware questions');
  assert.ok(roadmapEntrypoint.includes('.ai-factory/skill-context/aif-roadmap/SKILL.md'), 'aif-roadmap must load individual skill context');
  assert.ok(roadmapEntrypoint.includes('global-skill-context.md'), 'aif-roadmap must load global-skill-context.md');
  assert.ok(!roadmapEntrypoint.includes('build-skill-context.md'), 'aif-roadmap must NOT belong to build-skill-context.md');
  assert.ok(roadmapEntrypoint.includes('workflow.roadmap_mode'), 'aif-roadmap must resolve workflow.roadmap_mode');
  assert.ok(roadmapEntrypoint.includes('<!-- aif:spec-mode:modular -->'), 'aif-roadmap ultra must enforce legacy paths.specs marker check');
  assert.ok(roadmapEntrypoint.includes('<!-- aif:research-mode:ultra -->` exactly once'),
    'aif-roadmap must preserve research ultra bundle validation');
  const roadmapAllowedTools = roadmapEntrypoint.split('---')[1] ?? '';
  assert.ok(roadmapAllowedTools.includes('Skill') && roadmapAllowedTools.includes('AskUserQuestion') && roadmapAllowedTools.includes('Questions'),
    'aif-roadmap must declare Skill and question tools for delegated research');
  assert.ok(roadmapEntrypoint.includes('references/SPEC-RESEARCH-HANDOFF.md')
    && roadmapEntrypoint.includes('Research delegation:')
    && roadmapEntrypoint.includes('delegate each selected variant to installed `/aif-explore`')
    && roadmapEntrypoint.includes('## Roadmap Handoff')
    && roadmapEntrypoint.includes('Research Sources'),
    'aif-roadmap ultra must delegate research to /aif-explore, consume Roadmap Handoff, and record Research Sources');
  assert.ok(roadmapEntrypoint.includes('Anti-Anchoring Rule') && roadmapEntrypoint.includes('System Requirements & Solution Options Matrix'),
    'aif-roadmap ultra must enforce domain benchmarking, anti-anchoring, and solution options matrix');
  assert.ok(roadmapEntrypoint.includes('Intent & Scope Gate'),
    'aif-roadmap ultra must disambiguate broad prompts before benchmarking');
  assert.ok(roadmapEntrypoint.includes('paths.roadmap') && roadmapEntrypoint.includes('Mode U1') && roadmapEntrypoint.includes('Mode U2') && roadmapEntrypoint.includes('Mode U6'),
    'aif-roadmap ultra must build/sync ROADMAP.md delivery order and support interactive backlog promotion (Mode U6)');
  assert.ok(roadmapEntrypoint.includes('Fast-Track Discovery') && roadmapEntrypoint.includes('spec-check') && roadmapEntrypoint.includes('audit') && roadmapEntrypoint.includes('promote') && roadmapEntrypoint.includes('accept') && roadmapEntrypoint.includes('roadmap-sync') && roadmapEntrypoint.includes('.drafts') && roadmapEntrypoint.includes('--dry-run'),
    'aif-roadmap must support adaptive fast-track discovery, spec-check/audit aliases, promote/accept/roadmap-sync subcommands, resumable .drafts checkpoints, --dry-run, and smart spec subcommand routing');
  assert.ok(roadmapEntrypoint.includes('Bash(ai-factory audit-artifacts *)')
    && roadmapEntrypoint.includes('Bash(ai-factory spec *)'),
    'aif-roadmap must authorize ai-factory audit-artifacts and spec CLI');
  assertSkillAuthorizesSpecTooling('aif-roadmap', roadmapEntrypoint);
  assert.ok(roadmapEntrypoint.includes('is_active_spec') && roadmapEntrypoint.includes('Incremental checkpoint'),
    'aif-roadmap must define unified is_active_spec and U1 incremental draft checkpoints');
  assert.ok(roadmapEntrypoint.includes('ROADMAP.md` is the source of truth') && roadmapEntrypoint.includes('## Completed'),
    'aif-roadmap must preserve ROADMAP.md source-of-truth and Completed table rules');

  const specEars = read('skills/aif-roadmap/references/SPEC-EARS-AND-GWT.md');
  assert.ok(specEars.includes('SPEC-<CTX>-CAP-NNN') && specEars.includes('SPEC-APP-<KIND>-NNN'),
    'SPEC-EARS-AND-GWT.md must separate CAP from EXT and align cross-cutting IDs with the APP context');
  const specMethodology = read('skills/aif-roadmap/references/SPEC-METHODOLOGY.md');
  assert.ok(specMethodology.includes('Anti-Anchoring') && specMethodology.includes('Separate Facts from Setup Hypotheses') && specMethodology.includes('Fast-Track Discovery'),
    'SPEC-METHODOLOGY.md must document pre-spec benchmarking, hypothesis boundaries, and fast-track discovery');
  assert.ok(specMethodology.includes('Intent & Ambition Disambiguation')
    && specMethodology.includes('Delivery & Ownership Model')
    && specMethodology.includes('Deployment & Scaling Topology')
    && specMethodology.includes('Feasibility Check'),
    'SPEC-METHODOLOGY.md must separate delivery from scaling topology and enforce ops feasibility checks');
  const specTemplates = read('skills/aif-roadmap/references/SPEC-TEMPLATES.md');
  assert.ok(specTemplates.includes('Market Landscape & Competitor Pain-Point Matrix')
    && specTemplates.includes('System Requirements & Solution Options Matrix')
    && specTemplates.includes('**Research Sources:**'),
    'SPEC-TEMPLATES.md must include market pain-point, system solution options, and Research Sources fields in 00-overview.md');
  assert.ok(specMethodology.includes('Research Completeness Offer')
    && specMethodology.includes('1 to all')
    && specMethodology.includes('## Roadmap Handoff'),
    'SPEC-METHODOLOGY.md must document the research offer, 1-to-all variant selection, and Roadmap Handoff consumption');
  const researchHandoff = read('skills/aif-roadmap/references/SPEC-RESEARCH-HANDOFF.md');
  for (const heading of [
    '### Positioning & Boundaries',
    '### Market Landscape',
    '### Solution Options',
    '### Bounded Context Candidates',
    '### Glossary Candidates',
    '### Cross-Cutting Constraints',
    '### Architecture Conflicts',
    '### Open Questions & Risks',
  ]) {
    assert.ok(researchHandoff.includes(heading), `SPEC-RESEARCH-HANDOFF.md must define exact heading ${heading}`);
  }
  for (const lens of [
    'Market & solution archetypes',
    'Architecture & technology options',
    'Domain model & context boundaries',
    'Cross-cutting & operational constraints',
    'Actors, workflows & presets',
  ]) {
    assert.ok(researchHandoff.includes(lens), `SPEC-RESEARCH-HANDOFF.md must define optional research lens ${lens}`);
  }
  assert.ok(researchHandoff.includes('3–5 tailored, ready-to-send research prompt variants')
    && researchHandoff.includes('$ARGUMENTS')
    && researchHandoff.includes('Evidence & Hypothesis Audit')
    && researchHandoff.includes('Custom 1:')
    && researchHandoff.includes('refined prompt')
    && researchHandoff.includes('original wording')
    && researchHandoff.includes('Selecting 1 to All Variants')
    && researchHandoff.includes('--dry-run')
    && researchHandoff.includes('do not execute `/aif-explore`')
    && researchHandoff.includes('HANDOFF_MODE=1')
    && researchHandoff.includes('user-only')
    && researchHandoff.includes('ask the user to run it')
    && researchHandoff.includes('keep paths, markers, brief envelope labels (`Research for /aif-roadmap ultra (Mode U1).`, `Research variant:`, `Research topic:`, `Research prompt:`), and the exact headings unchanged')
    && researchHandoff.includes('**Privacy rule:**')
    && researchHandoff.includes('never include confidential product secrets, internal URLs, or proprietary user data')
    && researchHandoff.includes('Research Sources')
    && researchHandoff.includes('selected_prompts')
    && researchHandoff.includes('bundles'),
    'SPEC-RESEARCH-HANDOFF.md must define dynamic prompt generation, custom prompt refinement with confirmation, 1-to-all selection, dry-run/handoff boundaries, privacy rule, untranslated brief envelope, user-only fallback, and checkpoint fields');
  assert.ok(roadmapEntrypoint.includes('after each confirmed block (delegated research, positioning, glossary + contexts, cross-cutting requirements)'),
    'aif-roadmap Session checkpoint must include delegated research');
  const exploreSkill = read('skills/aif-explore/SKILL.md');
  const exploreUltraFormat = read('skills/aif-explore/references/ULTRA-RESEARCH-FORMAT.md');
  assert.ok(exploreSkill.includes('Ultra is strictly opt-in.')
    && exploreSkill.includes('delegated `/aif-roadmap` research brief')
    && exploreSkill.includes('Research for /aif-roadmap ultra (Mode U1).')
    && exploreSkill.includes('## Roadmap Handoff')
    && exploreSkill.includes('WebSearch') && exploreSkill.includes('WebFetch')
    && exploreSkill.includes('**Privacy rule:** never include confidential product secrets, internal URLs, or proprietary user data in external `WebSearch` or `WebFetch` queries.')
    && exploreSkill.includes('When the resolved mode is ultra (from the leading token, `workflow.explore_mode: ultra`, or a delegated `/aif-roadmap` research brief)'),
    'aif-explore must accept delegated /aif-roadmap briefs as explicit ultra opt-in, enforce WebSearch/WebFetch privacy, support Roadmap Handoff, and keep optional web lookup tools');
  assert.ok(exploreUltraFormat.includes('## Optional Roadmap Handoff')
    && exploreUltraFormat.includes('delegated `/aif-roadmap` research brief')
    && exploreUltraFormat.includes('outside both marker blocks')
    && exploreUltraFormat.includes('If a Roadmap Handoff was requested'),
    'ULTRA-RESEARCH-FORMAT.md must define the optional Roadmap Handoff placement and integrity gate');
  assert.ok(!specTemplates.includes('00-sequence.md') && !roadmapEntrypoint.includes('00-sequence.md'),
    'aif-roadmap ultra must drive ROADMAP.md directly without maintaining a separate 00-sequence.md');
  assert.ok(specTemplates.includes('Target Milestone') && specTemplates.includes('Linked Reqs') && specTemplates.includes('SPEC-<CTX>-CAP-001'),
    'SPEC-TEMPLATES.md must include Cap ID, Linked Reqs, and Target Milestone');
  for (const anchor of ['contexts-map', 'scope-register', 'changelog', 'extensions', 'acceptance-criteria', 'open-questions']) {
    assert.ok(specTemplates.includes(`<!-- aif:section:${anchor} -->`),
      `SPEC-TEMPLATES.md must include <!-- aif:section:${anchor} -->`);
  }
  assert.ok(specTemplates.includes('Template: `paths.roadmap` (`ROADMAP.md` in Ultra Mode)'),
    'SPEC-TEMPLATES.md must include canonical ROADMAP.md ultra template');
  const roadmapRegular = read('skills/aif-roadmap/references/ROADMAP-REGULAR.md');
  const roadmapFormat = read('skills/aif-roadmap/references/ROADMAP-FORMAT.md');
  assert.ok(roadmapRegular.includes('ROADMAP-FORMAT.md') && specTemplates.includes('ROADMAP-FORMAT.md') && roadmapFormat.includes('## Completed'),
    'regular and ultra roadmap references must share the canonical ROADMAP-FORMAT.md instead of duplicating the template');
  const specUpdate = read('skills/aif-roadmap/references/SPEC-UPDATE-AND-AUDIT.md');
  assert.ok(specUpdate.includes('Interactive Backlog Promotion (`promote`)')
    && specUpdate.includes('Dependency-closure check:')
    && specUpdate.includes('Dependency-closure rule')
    && specUpdate.includes('draft → accepted')
    && specUpdate.includes('Apply Update Atomically (Staging & Recovery)')
    && specUpdate.includes('Target Milestone'),
    'SPEC-UPDATE-AND-AUDIT.md must document dependency closure across update/promote, lifecycle approval, atomic recovery, and Target Milestone audit');

  const refOwners = new Map();
  for (const dir of fs.readdirSync(path.join(ROOT_DIR, 'skills'))) {
    const refsDir = path.join(ROOT_DIR, 'skills', dir, 'references');
    if (!fs.existsSync(refsDir)) continue;
    for (const file of fs.readdirSync(refsDir)) {
      if (file.endsWith('.md')) {
        refOwners.set(file, [...(refOwners.get(file) ?? []), dir]);
      }
    }
  }
  for (const ref of ROADMAP_REFS) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'skills/aif-roadmap/references', ref)), `Missing reference: ${ref}`);
    assert.deepEqual(refOwners.get(ref), ['aif-roadmap'], `Reference ${ref} must be uniquely owned by aif-roadmap`);
  }

  // 2. CLI transformer metadata and Antigravity rules
  assert.ok(WORKFLOW_SKILLS.has('aif-roadmap'), 'WORKFLOW_SKILLS must include aif-roadmap');
  assert.ok(!WORKFLOW_SKILLS.has('aif-spec'), 'WORKFLOW_SKILLS must not include removed aif-spec');
  const hint = getSkillHint('aif-roadmap');
  assert.ok(hint && hint.includes('ultra'), `aif-roadmap hint must reflect roadmap & ultra specs (got: ${hint})`);
  assert.ok(getGuardrailsRuleContent().includes('/aif-roadmap ultra'), 'Antigravity guardrails rule must reference /aif-roadmap ultra');
  assert.ok(!getGuardrailsRuleContent().includes('/aif-spec'), 'Antigravity guardrails rule must not reference removed /aif-spec');
  assert.ok(getConventionsRuleContent().includes('aif-roadmap/'), 'Antigravity conventions rule must reference aif-roadmap/');
  assert.ok(!getConventionsRuleContent().includes('aif-spec/'), 'Antigravity conventions rule must not reference removed aif-spec/');

  // 3. Multi-agent installation and command rendering
  const agentExpectations = [
    { agentId: 'claude', skillPath: ['.claude', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.claude', 'skills', 'aif-roadmap', 'references'], prefix: '/aif-' },
    { agentId: 'antigravity', skillPath: ['.agents', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.agents', 'skills', 'aif-roadmap', 'references'], prefix: '/aif-' },
    { agentId: 'codex', skillPath: ['.codex', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.codex', 'skills', 'aif-roadmap', 'references'], prefix: '$aif-' },
    { agentId: 'kilocode', skillPath: ['.kilocode', 'workflows', 'aif-roadmap.md'], refDir: ['.kilocode', 'workflows', 'references'], prefix: '/aif:' },
    { agentId: 'qwen', skillPath: ['.qwen', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.qwen', 'skills', 'aif-roadmap', 'references'], prefix: '/skills aif-' },
  ];

  for (const { agentId, skillPath, refDir, prefix } of agentExpectations) {
    const agent = getAgentConfig(agentId);
    const projectDir = path.join(TEMP_DIR, `install-${agentId}`);
    const installed = await installSkills({
      projectDir,
      skillsDir: agent.skillsDir,
      skills: ['aif-roadmap'],
      agentId,
    });
    assert.deepEqual(installed, ['aif-roadmap'], `${agentId}: installSkills must report aif-roadmap`);
    const renderedSkill = fs.readFileSync(path.join(projectDir, ...skillPath), 'utf8');
    assert.ok(renderedSkill.includes(`${prefix}plan`), `${agentId}: rendered SKILL must rewrite skill prefixes to ${prefix}`);
    for (const ref of ROADMAP_REFS) {
      const targetRef = path.join(projectDir, ...refDir, ref);
      assert.ok(fs.existsSync(targetRef), `${agentId}: missing rendered reference ${ref}`);
      const refContent = fs.readFileSync(targetRef, 'utf8');
      if (agentId === 'codex' || agentId === 'kilocode' || agentId === 'qwen') {
        assert.ok(refContent.includes(`${prefix}plan`) || refContent.includes(`${prefix}roadmap`),
          `${agentId}: reference ${ref} must render ${prefix} command prefixes`);
      }
    }
  }

  // 4. Cross-skill contracts and gate schema stability
  const planSkill = read('skills/aif-plan/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-roadmap', read('skills/aif-roadmap/SKILL.md'));
  assertSkillAuthorizesSpecTooling('aif-plan', planSkill);
  const planSpecGate = read('skills/aif-plan/references/PLAN-SPEC-GATE.md');
  assert.ok(planSkill.includes('workflow.spec_policy'), 'aif-plan must honor workflow.spec_policy');
  assert.ok(planSkill.includes('ERROR [spec-gap]'), 'aif-plan must enforce No-Silent-Assumptions Gate');
  assert.ok(planSkill.includes('blocked_external'), 'aif-plan must return blocked_external in HANDOFF_MODE=1 on spec gap');
  assert.ok(planSkill.includes('## Spec Context') && planSkill.includes('Deferred (Backlog):'),
    'aif-plan must emit ## Spec Context with Deferred (Backlog)');
  assert.ok(planSkill.includes('/aif-roadmap ultra') && planSkill.includes('references/PLAN-SPEC-GATE.md'),
    'aif-plan must route missing/gapped specs to /aif-roadmap ultra and load PLAN-SPEC-GATE.md');
  assert.ok(planSpecGate.includes('WARN [spec-draft]') && planSpecGate.includes('superseded') && planSpecGate.includes('depends_on'),
    'PLAN-SPEC-GATE.md must enforce draft/superseded gating and transitive depends_on');
  assert.ok(!planSpecGate.includes('spec-hash.mjs') && planSpecGate.includes('SHA256: unverified') && !planSpecGate.includes('normalize each file in memory'),
    'PLAN-SPEC-GATE.md must use the ai-factory hash CLI (SHA256: unverified fallback) without in-memory normalization');
  assert.ok(read('skills/aif-plan/references/TASK-FORMAT.md').includes('Deferred (Backlog):')
    && read('skills/aif-plan/references/ULTRA-FORMAT.md').includes('Deferred (Backlog):'),
    'Plan templates must include Deferred (Backlog) in ## Spec Context');

  const improveSkill = read('skills/aif-improve/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-improve', improveSkill);
  assert.ok(improveSkill.includes('## Spec Context') && improveSkill.includes('Deferred (Backlog):'),
    'aif-improve must preserve ## Spec Context including Deferred (Backlog)');
  assert.ok(improveSkill.includes('WARN [spec-drift]') && improveSkill.includes('WARN [spec-draft]'),
    'aif-improve must detect spec drift and draft specs');

  const implementDiscovery = read('skills/aif-implement/references/IMPLEMENT-DISCOVERY.md');
  const implementCompletion = read('skills/aif-implement/references/IMPLEMENT-COMPLETION.md');
  const implementTask = read('skills/aif-implement/references/IMPLEMENT-TASK.md');
  assert.ok(implementDiscovery.includes('WARN [spec-drift]') && implementDiscovery.includes('WARN [spec-draft]'),
    'aif-implement must check spec drift and draft specs');
  assert.ok(implementCompletion.includes('Keep `paths.specs` strictly read-only'),
    'aif-implement completion must keep paths.specs read-only');
  assert.ok(implementTask.includes('ERROR [spec-gap]') && implementTask.includes('blocked_external') && implementTask.includes('Deferred (Backlog)'),
    'aif-implement must halt with blocked_external on spec-gap or Backlog breach');
  assert.ok(implementTask.includes('/aif-roadmap ultra update'),
    'aif-implement must route spec gaps in manual mode to /aif-roadmap ultra update');

  const verifySkill = read('skills/aif-verify/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-verify', verifySkill, { readOnly: true });
  assert.ok(
    verifySkill.includes('Bash(ai-factory spec pin --check *)') &&
      verifySkill.includes('Bash(ai-factory spec trace *)') &&
      verifySkill.includes('Bash(ai-factory spec status *)') &&
      !verifySkill.includes('Bash(ai-factory spec *)'),
    'aif-verify must authorize read-only spec commands only (check, pin --check, hash, trace, status — never pin writes)',
  );
  const verifyOwnership = read('skills/aif-verify/references/CONTEXT-GATES-AND-OWNERSHIP.md');
  const verifyConsistency = read('skills/aif-verify/references/VERIFY-CONSISTENCY.md');
  assert.ok(!verifyOwnership.includes('| `aif-spec`'), 'aif-verify ownership table must not list removed aif-spec');
  assert.ok(verifyOwnership.includes('Spec Gate') && verifyOwnership.includes('unpromoted `[Backlog]`'),
    'aif-verify context gates must define Spec Gate and reject unpromoted Backlog');
  assert.ok(verifySkill.includes('fast`/`fix') && verifyOwnership.includes('fast`/`fix'),
    'aif-verify strict spec_policy: required must exempt standalone fast/fix plans without ## Spec Context');
  assert.ok(verifyConsistency.includes('[Out of Scope]') && !verifyConsistency.includes('/aif-roadmap <update request>'),
    'aif-verify consistency must check [Out of Scope] and avoid /aif-roadmap <update request> collision');
  assert.ok(read('skills/aif-review/SKILL.md').includes('paths.specs') && read('skills/aif-review/SKILL.md').includes('WARN [spec-draft]'),
    'aif-review must check paths.specs and draft/Backlog boundaries in context gates');
  for (const sibling of [
    'skills/aif-qa/SKILL.md',
    'skills/aif-qa-check/SKILL.md',
    'skills/aif-explore/SKILL.md',
    'skills/aif-roadmap-next/SKILL.md',
    'skills/aif-plan-overview/SKILL.md',
    'skills/aif-security-checklist/SKILL.md',
  ]) {
    assert.ok(read(sibling).includes('paths.specs') || read(sibling).includes('## Spec Context'),
      `${sibling} must integrate paths.specs / Spec Context`);
  }
  assert.ok(verifyOwnership.includes('suggested_next.command: "/aif-roadmap"') && verifyConsistency.includes('suggested_next.command: "/aif-roadmap"'),
    'aif-verify must route spec-gate failures via /aif-roadmap in suggested_next.command');

  const gateContract = read('skills/aif-verify/references/GATE-RESULT-CONTRACT.md');
  assert.ok(!gateContract.includes('"/aif-spec"'), 'GATE-RESULT-CONTRACT allowlist must remain untouched');

  // 5. Subagent parity (Claude, Antigravity, Codex) for core spec-consuming workflows
  const specSubagents = [
    'subagents/claude/agents/plan-polisher.md',
    'subagents/claude/agents/plan-coordinator.md',
    'subagents/claude/agents/implement-coordinator.md',
    'subagents/claude/agents/implement-worker.md',
    'subagents/claude/agents/review-sidecar.md',
    'subagents/antigravity/agents/plan-polisher.md',
    'subagents/antigravity/agents/plan-coordinator.md',
    'subagents/antigravity/agents/implement-coordinator.md',
    'subagents/antigravity/agents/implement-worker.md',
    'subagents/antigravity/agents/review-sidecar.md',
    'subagents/codex/agents/plan-polisher.toml',
    'subagents/codex/agents/plan-coordinator.toml',
    'subagents/codex/agents/implement-coordinator.toml',
    'subagents/codex/agents/implement-worker.toml',
    'subagents/codex/agents/review-sidecar.toml',
  ];
  for (const rel of specSubagents) {
    assert.ok(read(rel).includes('paths.specs'), `${rel} must reference paths.specs`);
  }
  const claudePlanCoord = read('subagents/claude/agents/plan-coordinator.md');
  assert.ok(claudePlanCoord.includes('spec-gap') && claudePlanCoord.includes('spec-missing')
    && !claudePlanCoord.includes('```\nStatus: blocked_external\nBlocker: requirement-conflict\n```'),
    'claude plan-coordinator must propagate spec-gap and spec-missing blockers without literal requirement-conflict placeholder');
  assert.ok(read('subagents/antigravity/agents/plan-coordinator.md').includes('spec-gap')
    && read('subagents/antigravity/agents/plan-coordinator.md').includes('spec-missing'),
    'antigravity plan-coordinator must propagate spec-gap and spec-missing blockers');
  assert.ok(read('subagents/codex/agents/plan-coordinator.toml').includes('spec-gap')
    && read('subagents/codex/agents/plan-coordinator.toml').includes('spec-missing'),
    'codex plan-coordinator must propagate spec-gap and spec-missing blockers');
  assert.ok(read('subagents/claude/agents/implement-coordinator.md').includes('spec-gap'),
    'claude implement-coordinator must propagate spec-gap blocker');
  assert.ok(read('subagents/codex/agents/implement-coordinator.toml').includes('spec-gap'),
    'codex implement-coordinator must propagate spec-gap blocker');

  for (const planAgent of [
    'subagents/claude/agents/plan-coordinator.md',
    'subagents/claude/agents/plan-polisher.md',
    'subagents/antigravity/agents/plan-coordinator.md',
    'subagents/antigravity/agents/plan-polisher.md',
    'subagents/codex/agents/plan-coordinator.toml',
    'subagents/codex/agents/plan-polisher.toml',
  ]) {
    const content = read(planAgent);
    assert.ok(content.includes('requirement-conflict | spec-gap | spec-missing'),
      `${planAgent} must declare canonical planning blocker enum "requirement-conflict | spec-gap | spec-missing"`);
  }
  for (const implAgent of [
    'subagents/claude/agents/implement-coordinator.md',
    'subagents/claude/agents/implement-worker.md',
    'subagents/antigravity/agents/implement-coordinator.md',
    'subagents/antigravity/agents/implement-worker.md',
    'subagents/codex/agents/implement-coordinator.toml',
    'subagents/codex/agents/implement-worker.toml',
  ]) {
    const content = read(implAgent);
    assert.ok(content.includes('requirement-conflict | spec-gap'),
      `${implAgent} must declare canonical implementation blocker enum "requirement-conflict | spec-gap"`);
  }

  // 6. audit-artifacts compatibility on spec -> plan fixture
  const auditDir = path.join(TEMP_DIR, 'audit-fixture');
  ensureSpecProject(auditDir);
  writeSpecFile(auditDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
owners: [product, tech-lead]
affects: [plan-feature-auth]
---
<!-- aif:spec-mode:modular -->
# Product Specification Overview
`);
  writeSpecFile(auditDir, '01-auth.md', `---
id: spec-ctx-auth
type: spec
status: accepted
owners: [product]
depends_on: [spec-overview]
affects: [plan-feature-auth]
---
<!-- aif:spec-mode:modular -->
# Context: Auth
`);
  writePlanFile(auditDir, 'feature-auth.md', `---
id: plan-feature-auth
type: plan
status: active
owners: [engineering]
implements: [spec-overview, spec-ctx-auth]
---
# Implementation Plan: Auth
`);

  const cliPath = path.join(ROOT_DIR, 'dist/cli/index.js');
  const runSpecCliInProcess = createSpecCliRunner({ Command, registerSpecCommands });
  const auditOut = execFileSync(process.execPath, [cliPath, 'audit-artifacts', '--json'], {
    cwd: auditDir,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(auditOut);
  assert.equal(parsed.status, 'pass', `audit-artifacts must pass on linked spec+plan fixture: ${auditOut}`);
  assert.equal(parsed.artifacts, 3, 'audit-artifacts must index 2 spec files + 1 plan file');

  // 7. Behavioral & golden tests: isActiveSpecContent, normalized hashing (CRLF/LF & changelog noise),
  //    ai-factory spec hash|check|status, and audit-artifacts --strict on standard plans without frontmatter.
  const baseOverview = `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Technical Specification Overview: Demo

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Authentication | Standard | \`accepted\` |

## 5. Master Scope Register
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract (if \`[Backlog + extension point]\`) | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | \`—\` | Auth Foundation |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | OAuth | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`OAuthPort\` | \`Backlog\` |

## 7. Spec Changelog <!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes | Affected Downstream Artifacts |
|---|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial overview | \`—\` |
`;
  const overviewWithChangelogEdit = baseOverview
    .replace('version: 1.0.0', 'version: 1.1.0')
    .replace('updated: 2026-12-01', 'updated: 2026-12-05')
    .replace('owners: [product]', 'owners: [product, tech-lead]')
    .replace('Initial overview', 'Updated changelog for unrelated context');
  const overviewCrlf = baseOverview.replace(/\n/g, '\r\n');
  const overviewNormativeChange = baseOverview.replace('Login', 'Passwordless Login');

  assert.equal(isActiveSpecContent(baseOverview), true, 'Valid overview must satisfy isActiveSpecContent');
  assert.equal(isActiveSpecContent(baseOverview.replace('<!-- aif:spec-mode:modular -->', '')), false,
    'Overview missing modular marker must fail isActiveSpecContent');
  assert.equal(isActiveSpecContent(baseOverview.replace('type: spec', 'type: note')), false,
    'Overview with non-spec type must fail isActiveSpecContent');
  assert.equal(computeSpecHash(baseOverview), computeSpecHash(overviewCrlf),
    'Normalized spec hash must be identical across LF and CRLF line endings');
  assert.equal(normalizeSpecForHash(baseOverview), normalizeSpecForHash(overviewWithChangelogEdit),
    'Volatile frontmatter metadata and Spec Changelog edits must not alter normalized spec text');
  assert.notEqual(computeSpecHash(baseOverview), computeSpecHash(overviewNormativeChange),
    'Normative requirement changes must change the spec hash');

  const cliSpecDir = path.join(TEMP_DIR, 'spec-cli-fixture');
  ensureSpecProject(cliSpecDir);
  const authContext = `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
depends_on: [spec-overview]
affects: []
---
<!-- aif:spec-mode:modular -->

# Context Specification: Auth (\`AUTH\`)

## 6. Behavioral Requirements (EARS)
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN a user submits valid credentials, THE SYSTEM SHALL issue a session token.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`OAuthPort\`.

## 7. Acceptance Criteria (\`Given / When / Then\`)
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** valid user **When** login **Then** HTTP 200 | \`integration\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** stub **When** inspected **Then** compiles | \`unit\` |

## 8. Open Questions / Blockers
- None
`;
  writeSpecFile(cliSpecDir, '00-overview.md', baseOverview);
  writeSpecFile(cliSpecDir, '01-auth.md', authContext);
  writeRoadmap(cliSpecDir, '# Project Roadmap\n\n## Milestones\n\n- [ ] **Auth Foundation** — Core login\n');

  const hashJson = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'hash', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(hashJson.status, 'ok');
  assert.equal(hashJson.normalization, 'v1', 'spec hash --json must expose the normalization contract version');
  assert.equal(hashJson.files.length, 2);
  const overviewFileEntry = hashJson.files.find(f => f.file.endsWith('00-overview.md'));
  const authFileEntry = hashJson.files.find(f => f.file.endsWith('01-auth.md'));
  assert.ok(overviewFileEntry?.sha256, '00-overview.md hash entry must exist');
  assert.ok(authFileEntry?.sha256, '01-auth.md hash entry must exist');
  const overviewHash = overviewFileEntry.sha256;
  const authHash = authFileEntry.sha256;

  // Standard AI Factory plan WITHOUT YAML frontmatter, using ## Spec Context
  writePlanFile(cliSpecDir, 'feature-auth.md', `# Implementation Plan: Auth

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: ${overviewHash})
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${authHash})
In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001
Extension Points Reserved: SPEC-AUTH-EXT-001 (OAuthPort)
Deferred (Backlog): —
Excluded (Out of Scope): —
`);

  const strictAuditOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'audit-artifacts', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(strictAuditOut.status, 'pass',
    `audit-artifacts --strict must pass when a standard plan links specs via ## Spec Context: ${JSON.stringify(strictAuditOut)}`);

  // Documentation examples of ## Spec Context must not count as real spec references.
  const docsExampleDir = path.join(TEMP_DIR, 'audit-docs-example');
  ensureSpecsDir(docsExampleDir);
  fs.mkdirSync(path.join(docsExampleDir, 'docs'), { recursive: true });
  writeSpecFile(docsExampleDir, '00-overview.md', `---
id: spec-docs-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  fs.writeFileSync(path.join(docsExampleDir, 'docs/example.md'), `# Docs

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const docsExampleAudit = JSON.parse(execFileSync(process.execPath, [cliPath, 'audit-artifacts', '--json'], {
    cwd: docsExampleDir,
    encoding: 'utf8',
  }));
  assert.ok(
    docsExampleAudit.findings.some(f => f.message.includes('Spec is not referenced by code/tests/docs metadata')),
    `Documentation examples of ## Spec Context must not suppress orphan-spec warnings: ${JSON.stringify(docsExampleAudit.findings)}`,
  );

  const checkPass = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkPass.status, 'pass', `spec check --strict must pass on clean fixture: ${JSON.stringify(checkPass)}`);

  // Updating Spec Changelog & version only must NOT cause plan drift
  writeSpecFile(cliSpecDir, '00-overview.md', overviewWithChangelogEdit);
  const checkAfterChangelog = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkAfterChangelog.status, 'pass',
    `Changelog-only edit must not trigger spec-drift: ${JSON.stringify(checkAfterChangelog)}`);

  // Normative edit MUST trigger WARN [spec-drift]
  writeSpecFile(cliSpecDir, '00-overview.md', overviewNormativeChange);
  const checkAfterNormative = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkAfterNormative.status, 'warn');
  assert.ok(checkAfterNormative.findings.some(f => f.code === 'spec-drift'),
    'Normative edit must emit spec-drift finding');

  // Accepted context with open questions must FAIL spec check
  writeSpecFile(cliSpecDir, '01-auth.md',
    authContext.replace('- None', '- Unresolved session TTL decision'));
  let checkFailedCode = 0;
  let checkFailOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
      cwd: cliSpecDir,
      encoding: 'utf8',
    });
  } catch (err) {
    checkFailedCode = exitCodeFromError(err);
    checkFailOut = err.stdout ?? '';
  }
  assert.equal(checkFailedCode, 1, 'spec check must exit 1 on accepted spec with open questions');
  assert.ok(JSON.parse(checkFailOut).findings.some(f => f.code === 'spec-accepted-open-questions'),
    'spec check must report spec-accepted-open-questions');

  // 8. Normalization parity, idempotency, fenced code blocks, zero-indent lists, EOF frontmatter, scalar coercion
  const edgeSpec = `---
id: 123
type: spec
status: accepted
version: 1.0
affects:
- spec-other
- spec-third
depends_on:
- spec-base
---
<!-- aif:spec-mode:modular -->

# Context: Edge

\`\`\`markdown
<!-- aif:spec-mode:modular -->
<!-- code-comment-preserved -->
\`\`\`

## 7. Spec Changelog <!-- aif:section:changelog -->
<!-- aif:section:changelog -->
| 1.0 | 2026-12-01 | init | First | — |
`;
  const edgeSpecMutatedVolatile = edgeSpec
    .replace('version: 1.0', 'version: 2.0')
    .replace('- spec-third', '- spec-fourth')
    .replace('First', 'Second changelog entry')
    .replace(/\n/g, '\r\n');
  const edgeSpecMutatedCodeComment = edgeSpec.replace('code-comment-preserved', 'code-comment-changed');
  const eofFrontmatter = `---\nid: spec-eof\ntype: spec\nstatus: draft\nversion: 1.0.0\n---`;

  const parsedScalarFm = parseSpecFrontmatter(edgeSpec);
  assert.equal(parsedScalarFm?.id, '123', 'Numeric YAML id must coerce to string');
  assert.equal(parsedScalarFm?.version, '1.0', 'Numeric YAML version (1.0) must keep its trailing zero as a string');
  assert.equal(parseSpecFrontmatter(edgeSpec.replace('version: 1.0', 'version: 1.2'))?.version, '1.2',
    'Decimal YAML version (1.2) must stay as written');
  assert.ok(parseSpecFrontmatter(eofFrontmatter), 'Frontmatter terminated at EOF must parse');
  assert.equal(isActiveSpecContent(edgeSpec), true, 'Marker inside fenced code block must not count as duplicate');
  assert.equal(isActiveSpecContent(`---\nid: docs\ntype: spec\n---\n\`\`\`md\n<!-- aif:spec-mode:modular -->\n\`\`\`\n`), false,
    'Marker solely inside fenced code block must not activate spec');
  assert.equal(isActiveSpecContent(`---\nid: docs\ntype: spec\ndescription: "<!-- aif:spec-mode:modular -->"\n---\nBody\n`), false,
    'Marker solely inside frontmatter metadata must not activate spec');
  assert.equal(computeSpecHash(edgeSpec), computeSpecHash(edgeSpecMutatedVolatile),
    'Zero-indent affects list and anchored changelog must not affect hash');
  assert.notEqual(computeSpecHash(edgeSpec), computeSpecHash(edgeSpecMutatedCodeComment),
    'HTML comment inside fenced code block must be preserved in normalized hash');
  const blockScalarSpec = `---\nid: spec-block\ntype: spec\nstatus: draft\ndescription: |\n  line one\n  # kept as block scalar content\n  line two\n---\nBody\n`;
  const blockScalarMutated = blockScalarSpec.replace('# kept as block scalar content', '# changed block scalar content');
  assert.notEqual(computeSpecHash(blockScalarSpec), computeSpecHash(blockScalarMutated),
    'Frontmatter block scalar content starting with # must affect the hash');
  const overviewWithContextStatusBump = baseOverview.replace('| `accepted` |', '| `draft` |');
  assert.equal(computeSpecHash(baseOverview), computeSpecHash(overviewWithContextStatusBump),
    'Bounded Contexts Map Status column changes must not cause false overview drift');
  for (const sample of [baseOverview, overviewWithContextStatusBump, authContext, edgeSpec, eofFrontmatter, 'No frontmatter body\n']) {
    const once = normalizeSpecForHash(sample);
    const twice = normalizeSpecForHash(once);
    assert.equal(twice, once, 'normalizeSpecForHash must be idempotent');
  }

  // Section recognition is anchor-only: hashing must not reintroduce localized heading aliases.
  const coreHashSource = fs.readFileSync(path.join(ROOT_DIR, 'src/core/spec/hashing.ts'), 'utf8');
  assert.ok(
    !coreHashSource.includes('CHANGELOG_HEADING_ALIASES') && !coreHashSource.includes('CONTEXTS_MAP_HEADING_ALIASES'),
    'hashing.ts must identify sections by <!-- aif:section:... --> anchors only (no heading alias lists)',
  );
  const checkSource = fs.readFileSync(path.join(ROOT_DIR, 'src/core/spec/check.ts'), 'utf8');
  assert.ok(
    !checkSource.includes('isKnownNonChangelogHeading'),
    'check.ts must not depend on heading-name matching for changelog conflicts',
  );

  // 9. Golden template instantiation test: SPEC-TEMPLATES.md templates must pass spec check --strict
  const templateSections = specTemplates.split(/^## \d+\. Template: /m).slice(1);
  const findTemplate = (needle) => {
    const section = templateSections.find(s => s.split('\n')[0].includes(needle));
    assert.ok(section, `SPEC-TEMPLATES.md must contain a template section for ${needle}`);
    const block = section.match(/```markdown\r?\n([\s\S]*?)```/);
    assert.ok(block, `SPEC-TEMPLATES.md section for ${needle} must contain a markdown block`);
    return block[1];
  };
  const overviewTemplate = findTemplate('00-overview.md');
  const contextTemplate = findTemplate('<NN>-<context-slug>.md');
  const instantiateTemplate = (raw) => raw
    .replaceAll('<CTX>', 'CORE')
    .replaceAll('<context-slug>', 'core')
    .replaceAll('01-ctx.md', '01-core.md')
    .replaceAll('`CTX`', '`CORE`')
    .replaceAll('YYYY-MM-DD', '2026-12-05')
    .replaceAll('status: draft', 'status: accepted')
    .replaceAll('`draft`', '`accepted`')
    .replaceAll('[Milestone or TBD]', 'Core Milestone')
    .replace('- [None, or explicit unresolved items blocking `status: accepted`]', '- None');

  const goldenDir = path.join(TEMP_DIR, 'golden-template-fixture');
  ensureSpecsDir(goldenDir);
  // Only the overview links to the context; a context affecting itself is invalid.
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/specs/00-overview.md'),
    instantiateTemplate(overviewTemplate).replaceAll('affects: []', 'affects: [spec-core]'),
  );
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/specs/01-core.md'),
    `${instantiateTemplate(contextTemplate)}\n`,
  );
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/ROADMAP.md'),
    '# Project Roadmap\n\n## Milestones\n\n- [ ] **Core Milestone** — Core\n',
  );
  const goldenCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: goldenDir,
    encoding: 'utf8',
  }));
  assert.equal(goldenCheck.status, 'pass',
    `Instantiated SPEC-TEMPLATES.md templates must pass spec check --strict: ${JSON.stringify(goldenCheck)}`);

  // 10. Legacy paths.specs directory (no 00-overview.md, no active specs) must WARN (exit 0), not FAIL
  const legacyDir = path.join(TEMP_DIR, 'legacy-specs-dir');
  ensureSpecsDir(legacyDir);
  writeSpecFile(legacyDir, '2025-old-plan.md', '# Archived Plan\nOld notes.\n');
  const legacyCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: legacyDir,
    encoding: 'utf8',
  }));
  assert.equal(legacyCheck.status, 'warn', 'Legacy unmarked files in paths.specs must warn, not fail');
  assert.ok(legacyCheck.findings.some(f => f.code === 'spec-inactive-dir'),
    'Legacy paths.specs must emit spec-inactive-dir');

  // 10b. A context file carrying the modular marker with broken frontmatter is a broken spec, not a legacy file.
  const brokenHeaderDir = path.join(TEMP_DIR, 'broken-header-spec');
  ensureSpecsDir(brokenHeaderDir);
  writeSpecFile(brokenHeaderDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  writeSpecFile(brokenHeaderDir, '01-broken.md', `---
id: spec-broken
type: spec
status: "accepted
owners: [alice
---
<!-- aif:spec-mode:modular -->
# Broken Context
`);
  const brokenHeaderRun = spawnSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: brokenHeaderDir,
    encoding: 'utf8',
  });
  assert.equal(brokenHeaderRun.status, 1, 'Broken spec frontmatter must fail instead of being treated as a legacy file');
  const brokenHeaderCheck = JSON.parse(brokenHeaderRun.stdout);
  assert.ok(
    brokenHeaderCheck.findings.some(f => f.code === 'spec-invalid-frontmatter' && f.level === 'fail'),
    'Broken spec frontmatter must emit spec-invalid-frontmatter as a failure',
  );

  // 11. Localized Russian specs with section anchors, table column counting, and checkbox/HR open-question filtering
  const fullDir = path.join(TEMP_DIR, 'ru-spec-fixture');
  ensureSpecProject(fullDir);
  const fullOverview = `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Specification Overview

## 3. Contexts Map <!-- aif:section:contexts-map -->
| # | ID | File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Authentication | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 Foundation |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog]\` | — | promote to [MVP] later | Backlog |

## 7. Spec Changelog <!-- aif:section:changelog -->
<!-- aif:section:changelog -->
| Version | Date | Author | Changes | Artifacts |
|---|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial version | — |
`;
  const fullAuth = `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Context: Authentication

## 4. Layer 3 - Extensions
<!-- aif:section:extensions -->
| ID | Capability | Status | Requirements | Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core login |
| \`SPEC-AUTH-CAP-002\` | SSO | \`[Backlog]\` | — | — | Promote to \`[MVP]\` later |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN a user submits a password, THE SYSTEM SHALL verify the hash.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Reqs | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** ok | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- [x] Resolved question about the token format
---
`;
  writeSpecFile(fullDir, '00-overview.md', fullOverview);
  writeSpecFile(fullDir, '01-auth.md', fullAuth);
  writeRoadmap(fullDir, '- [ ] **M1 Foundation** — Login\n');
  const fullHashes = JSON.parse(execFileSync(process.execPath, [
    cliPath,
    'spec', 'hash', '--json',
    '.ai-factory/specs/00-overview.md',
    '.ai-factory/specs/01-auth.md',
  ], { cwd: fullDir, encoding: 'utf8' }));
  writePlanFile(fullDir, 'auth.md', `# Plan
## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: ${fullHashes.files[0].sha256})
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${fullHashes.files[1].sha256})
`);
  const fullCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: fullDir,
    encoding: 'utf8',
  }));
  assert.equal(fullCheck.status, 'pass', `Full spec fixture must pass strict check: ${JSON.stringify(fullCheck)}`);
  assert.equal(fullCheck.contexts[0].mvpCount, 1, 'Backlog row mentioning [MVP] in Rationale must not count as MVP');
  assert.equal(fullCheck.contexts[0].backlogCount, 1);
  assert.equal(fullCheck.contexts[0].openQuestionsCount, 0, 'Resolved [x] items and --- must not count as open questions');

  // Numbered open question on an accepted spec MUST fail
  writeSpecFile(fullDir, '01-auth.md', `${fullAuth}\n1. Unresolved 2FA question\n`);
  const fullFailReport = await checkSpecs(fullDir);
  assert.equal(fullFailReport.status, 'fail');
  assert.ok(fullFailReport.findings.some(f => f.code === 'spec-accepted-open-questions'));

  // 12. Negative lifecycle, graph, traceability, unpinned plan, and boundary checks
  const negDir = path.join(TEMP_DIR, 'neg-spec-fixture');
  ensureSpecProject(negDir);
  writeSpecFile(negDir, '00-overview.md', `---
id: spec-overview
type: spec
status: approved
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-999, SPEC-AUTH-AC-999\` | — | M1 |
`);
  writeSpecFile(negDir, '01-a.md', `---
id: spec-a
type: spec
depends_on: [spec-b]
---
<!-- aif:spec-mode:modular -->
`);
  writeSpecFile(negDir, '02-b.md', `---
id: spec-b
type: spec
status: superseded
depends_on: [spec-a]
---
<!-- aif:spec-mode:modular -->
`);
  writeSpecFile(negDir, '03-draft.md', `---
id: spec-draft-ctx
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
Body v1
`);
  const draftHashBefore = computeSpecHash(fs.readFileSync(path.join(negDir, '.ai-factory/specs/03-draft.md'), 'utf8'));
  writeSpecFile(negDir, '03-draft.md', `---
id: spec-draft-ctx
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
Body v2
`);
  writePlanFile(negDir, 'p1.md', `# Plan
## Spec Context
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
- \`.ai-factory/specs/03-draft.md\` (Version: 0.1.0, Status: draft, SHA256: ${draftHashBefore})
- \`.ai-factory/specs/99-missing.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);

  const negReport = await checkSpecs(negDir);
  assert.equal(negReport.status, 'fail');
  const codes = new Set(negReport.findings.map(f => f.code));
  for (const expectedCode of [
    'spec-invalid-status',
    'spec-invalid-supersedes',
    'spec-dependency-cycle',
    'spec-depends-on-superseded',
    'spec-broken-link',
    'spec-mvp-missing-links',
    'spec-unpinned',
    'spec-drift',
    'spec-draft',
    'spec-ref-missing',
  ]) {
    assert.ok(codes.has(expectedCode), `Expected finding code "${expectedCode}", got: ${[...codes].join(', ')}`);
  }

  // Boundary check: ..specs inside project is valid, ../outside escapes
  assert.equal(isInsideProject(path.resolve(TEMP_DIR), path.resolve(TEMP_DIR, '..specs')), true,
    'Directory named ..specs inside project must not trigger false-positive escape');
  assert.equal(isInsideProject(path.resolve(TEMP_DIR), path.resolve(TEMP_DIR, '../outside')), false,
    'Parent traversal ../outside must be rejected');

  // Symlink escape check (skip gracefully if OS denies unprivileged symlink creation)
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-spec-outside-'));
  try {
    fs.writeFileSync(path.join(outsideDir, 'secret.md'), '# Outside\n');
    const symlinkDir = path.join(TEMP_DIR, 'symlink-project');
    ensureSpecsDir(symlinkDir);
    let symlinkCreated = false;
    try {
      fs.symlinkSync(path.join(outsideDir, 'secret.md'), path.join(symlinkDir, '.ai-factory/specs/01-escape.md'));
      symlinkCreated = true;
    } catch (err) {
      symlinkCreated = false;
      console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping escaping spec symlink test`);
    }
    if (symlinkCreated) {
      const escReport = await checkSpecs(symlinkDir);
      assert.equal(escReport.status, 'fail');
      assert.ok(escReport.findings.some(f => f.code === 'spec-path-escape'),
        'Symlink escaping project boundary must fail with spec-path-escape');
    }
  } finally {
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }

  // Broken symlink inside specs must warn (not be reported as path escape)
  const brokenLinkDir = path.join(TEMP_DIR, 'broken-symlink-project');
  ensureSpecsDir(brokenLinkDir);
  const brokenTarget = path.join(brokenLinkDir, 'missing-target.md');
  fs.writeFileSync(brokenTarget, '# Temporary target\n');
  let brokenLinkCreated = false;
  try {
    fs.symlinkSync(brokenTarget, path.join(brokenLinkDir, '.ai-factory/specs/01-broken.md'));
    brokenLinkCreated = true;
  } catch (err) {
    brokenLinkCreated = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping broken spec symlink test`);
  }
  fs.rmSync(brokenTarget, { force: true });
  if (brokenLinkCreated) {
    const brokenReport = await checkSpecs(brokenLinkDir);
    assert.ok(brokenReport.findings.some(f => f.code === 'spec-broken-symlink' && f.level === 'warn'),
      'Broken spec symlink must warn with spec-broken-symlink');
    assert.ok(!brokenReport.findings.some(f => f.code === 'spec-path-escape'),
      'Broken spec symlink must not be reported as path escape');
  }

  // 13. spec pin, spec trace, workflow.spec_policy: required, and --format github
}