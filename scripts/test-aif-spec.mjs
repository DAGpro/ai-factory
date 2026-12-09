#!/usr/bin/env node
// Regression coverage for /aif-roadmap ultra spec lifecycle, rendering, reference uniqueness,
// config schema, downstream contracts, subagent parity, and audit-artifacts compatibility.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { assertMatchesSchema, createSpecCliRunner } from './spec-test-helpers.mjs';
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_SPEC_PATH = path.join(ROOT_DIR, 'dist', 'core', 'spec.js');
if (!fs.existsSync(DIST_SPEC_PATH)) {
  console.error('Compiled CLI modules not found in dist/. Run "npm install && npm run build" before running scripts/test-aif-spec.mjs.');
  process.exit(1);
}

const { installSkills } = await import('../dist/core/installer.js');
const { getAgentConfig } = await import('../dist/core/agents.js');
const { WORKFLOW_SKILLS } = await import('../dist/core/transformer.js');
const { getConventionsRuleContent, getGuardrailsRuleContent } = await import('../dist/core/transformers/antigravity.js');
const { getSkillHint } = await import('../dist/cli/wizard/skill-hints.js');
const { registerSpecCommands } = await import('../dist/cli/commands/spec.js');
const {
  analyzeSpecImpact,
  checkPlanSpecPins,
  checkSpecs,
  computeSpecHash,
  getSpecStatus,
  isActiveSpecContent,
  isInsideProject,
  normalizeSpecForHash,
  parseSpecFrontmatter,
  pinPlanSpecContext,
  resolveSpecInputPath,
  resolveSpecProjectRoot,
  SPEC_FINDING_CODES,
  SPEC_PIN_WARNING_CODES,
  SPEC_TRACE_WARNING_CODES,
  traceSpecs,
} = await import('../dist/core/spec.js');
const { findLineNumber, extractSectionsOutsideFences, findSection, parseAcceptanceCriteriaRows, countOpenQuestions } = await import('../dist/core/spec/shared.js');
import { computeSpecHash as computeRefSpecHash, normalizeSpecForHash as normalizeRefSpecForHash } from '../skills/aif-roadmap/references/spec-hash.mjs';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-spec-test-'));

function exitCodeFromError(err) {
  if (!err || typeof err !== 'object') throw err;
  if (err.signal) assert.fail(`Command was terminated by signal ${err.signal}`);
  if (typeof err.status !== 'number') throw err;
  return err.status;
}

const ROADMAP_REFS = [
  'ROADMAP-REGULAR.md',
  'SPEC-METHODOLOGY.md',
  'SPEC-NFR-AND-LIFECYCLES.md',
  'SPEC-EARS-AND-GWT.md',
  'SPEC-TEMPLATES.md',
  'SPEC-UPDATE-AND-AUDIT.md',
];

function read(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

try {
  // 0. Public API snapshot: refactors must not silently drop exported symbols.
  const expectedSpecBarrelExports = [
    'SPEC_FINDING_CODES', 'SPEC_PIN_WARNING_CODES', 'SPEC_TRACE_WARNING_CODES', 'analyzeSpecImpact',
    'checkPlanSpecPins', 'checkSpecs', 'compareCodePoints', 'computeSpecHash', 'detectDependencyCycles',
    'getSpecStatus', 'hashSpecFiles', 'isActiveSpecContent', 'isInsideProject', 'normalizeSpecForHash',
    'parsePlanSpecContext', 'parseSpecFrontmatter', 'pinPlanSpecContext', 'resolveSpecInputPath',
    'resolveSpecPaths', 'resolveSpecProjectRoot', 'traceSpecs',
  ].sort();
  const expectedSpecSharedExports = [
    'CAP_ID_RE', 'NFR_SPEC_ID_RE', 'REQ_LIKE_SPEC_ID_RE', 'SHA256_HEX_RE', 'SPEC_ID_EXACT_RE',
    'SPEC_MODULAR_MARKER', 'TASK_HEADING_RE', 'TRACE_REQ_LIKE_SPEC_ID_RE', 'VALID_SPEC_STATUSES',
    'assertBoundedPath', 'collectActivePlanFiles', 'collectScopeTokenBuckets', 'compareCodePoints',
    'computeSpecHash', 'countMarkerOccurrences', 'countOpenQuestions', 'countScopeTagsFromRows',
    'detectDependencyCycles', 'discoverSpecFiles', 'evaluatePlanSpecPinRef', 'extractDeclaredSpecIds',
    'extractNormativeSpecBody', 'extractSectionsOutsideFences', 'extractSpecTokens', 'findLineNumber',
    'findMalformedAcceptanceCriteriaRows', 'findPlanGuardrailMismatches', 'findPlanLeakLineInContent',
    'findPlanLeakLocation', 'findPlanScopeLeaks', 'findSection', 'findSpecContextSectionLines',
    'formatScopeLeakMessage', 'hashSpecFiles', 'isActiveSpecContent', 'isChangelogHeading',
    'isContextsMapHeading', 'isInsideProject', 'logDebug', 'normalizeRelPath', 'normalizeSpecForHash',
    'parseAcceptanceCriteriaRows', 'parseContextFileToIdMap', 'parseMarkdownTables',
    'parsePlanSpecContext', 'parseScopeTableRows', 'parseSpecFrontmatter', 'readPlanAndPhaseTokens',
    'readTextFilesMap', 'resolveColumnIndex', 'resolveExternalSpecFile', 'resolveScopeRowLinks',
    'resolveSpecInputPath', 'resolveSpecPaths', 'resolveSpecProjectRoot', 'splitFencedSegments',
    'stripBomAndNormalizeLf', 'stripFencedCodeBlocks', 'stripYamlInlineComment',
    'tryResolveExternalSpec',
  ].sort();
  assert.deepEqual(
    Object.keys(await import('../dist/core/spec.js')).sort(),
    expectedSpecBarrelExports,
    'src/core/spec.ts public exports changed',
  );
  assert.deepEqual(
    Object.keys(await import('../dist/core/spec/shared.js')).sort(),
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
  assert.ok(roadmapEntrypoint.includes('WebSearch') && roadmapEntrypoint.includes('WebFetch'),
    'aif-roadmap must declare WebSearch/WebFetch for ultra domain benchmarking');
  assert.ok(roadmapEntrypoint.includes('Anti-Anchoring Rule') && roadmapEntrypoint.includes('System Requirements & Solution Options Matrix'),
    'aif-roadmap ultra must enforce domain benchmarking, anti-anchoring, and solution options matrix');
  assert.ok(roadmapEntrypoint.includes('Intent & Scope Gate'),
    'aif-roadmap ultra must disambiguate broad prompts before benchmarking');
  assert.ok(roadmapEntrypoint.includes('paths.roadmap') && roadmapEntrypoint.includes('Mode U1') && roadmapEntrypoint.includes('Mode U2') && roadmapEntrypoint.includes('Mode U6'),
    'aif-roadmap ultra must build/sync ROADMAP.md delivery order and support interactive backlog promotion (Mode U6)');
  assert.ok(roadmapEntrypoint.includes('Fast-Track Discovery') && roadmapEntrypoint.includes('spec-check') && roadmapEntrypoint.includes('promote'),
    'aif-roadmap must support adaptive fast-track discovery, spec-check alias, promote subcommand, and smart spec subcommand routing');
  assert.ok(roadmapEntrypoint.includes('Bash(ai-factory audit-artifacts *)')
    && roadmapEntrypoint.includes('Bash(ai-factory spec *)')
    && roadmapEntrypoint.includes('Bash(node *spec-hash.mjs*)'),
    'aif-roadmap must authorize ai-factory audit-artifacts, spec CLI, and spec-hash.mjs');
  assert.ok(roadmapEntrypoint.includes('is_active_spec') && roadmapEntrypoint.includes('Incremental checkpoint'),
    'aif-roadmap must define unified is_active_spec and U1 incremental draft checkpoints');
  assert.ok(roadmapEntrypoint.includes('ROADMAP.md` is the source of truth') && roadmapEntrypoint.includes('## Completed'),
    'aif-roadmap must preserve ROADMAP.md source-of-truth and Completed table rules');

  const specEars = read('skills/aif-roadmap/references/SPEC-EARS-AND-GWT.md');
  assert.ok(specEars.includes('SPEC-<CTX>-CAP-NNN') && specEars.includes('SPEC-NFR-<AREA>-NNN'),
    'SPEC-EARS-AND-GWT.md must separate CAP from EXT and align SPEC-NFR-<AREA>-NNN');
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
    && specTemplates.includes('System Requirements & Solution Options Matrix'),
    'SPEC-TEMPLATES.md must include market pain-point and system solution options matrices in 00-overview.md');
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
    assert.ok(fs.existsSync(path.join(projectDir, ...refDir, 'spec-hash.mjs')),
      `${agentId}: missing bundled spec-hash.mjs helper`);
  }

  // 4. Cross-skill contracts and gate schema stability
  const planSkill = read('skills/aif-plan/SKILL.md');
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
  assert.ok(planSpecGate.includes('spec-hash.mjs') && planSpecGate.includes('SHA256: unverified') && !planSpecGate.includes('normalize each file in memory'),
    'PLAN-SPEC-GATE.md must use spec-hash.mjs / SHA256: unverified without in-memory normalization');
  assert.ok(read('skills/aif-plan/references/TASK-FORMAT.md').includes('Deferred (Backlog):')
    && read('skills/aif-plan/references/ULTRA-FORMAT.md').includes('Deferred (Backlog):'),
    'Plan templates must include Deferred (Backlog) in ## Spec Context');

  const improveSkill = read('skills/aif-improve/SKILL.md');
  assert.ok(improveSkill.includes('Bash(ai-factory spec *)') && improveSkill.includes('Bash(node *spec-hash.mjs*)'),
    'aif-improve must authorize ai-factory spec and spec-hash.mjs');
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
  assert.ok(verifySkill.includes('Bash(ai-factory spec *)') && verifySkill.includes('Bash(node *spec-hash.mjs*)'),
    'aif-verify must authorize ai-factory spec and spec-hash.mjs');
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
  fs.mkdirSync(path.join(auditDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(auditDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(auditDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
owners: [product, tech-lead]
affects: [plan-feature-auth]
---
<!-- aif:spec-mode:modular -->
# Product Specification Overview
`);
  fs.writeFileSync(path.join(auditDir, '.ai-factory/specs/01-auth.md'), `---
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
  fs.writeFileSync(path.join(auditDir, '.ai-factory/plans/feature-auth.md'), `---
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

## 3. Bounded Contexts Map
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Authentication | Standard | \`accepted\` |

## 5. Master Scope Register
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract (if \`[Backlog + extension point]\`) | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | \`—\` | Auth Foundation |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | OAuth | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`OAuthPort\` | \`Backlog\` |

## 7. Spec Changelog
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
  fs.mkdirSync(path.join(cliSpecDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(cliSpecDir, '.ai-factory/plans'), { recursive: true });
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
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/specs/00-overview.md'), baseOverview);
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/specs/01-auth.md'), authContext);
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/ROADMAP.md'), '# Project Roadmap\n\n## Milestones\n\n- [ ] **Auth Foundation** — Core login\n');

  const hashJson = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'hash', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(hashJson.status, 'ok');
  assert.equal(hashJson.files.length, 2);
  const overviewFileEntry = hashJson.files.find(f => f.file.endsWith('00-overview.md'));
  const authFileEntry = hashJson.files.find(f => f.file.endsWith('01-auth.md'));
  assert.ok(overviewFileEntry?.sha256, '00-overview.md hash entry must exist');
  assert.ok(authFileEntry?.sha256, '01-auth.md hash entry must exist');
  const overviewHash = overviewFileEntry.sha256;
  const authHash = authFileEntry.sha256;

  // Standard AI Factory plan WITHOUT YAML frontmatter, using ## Spec Context
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/plans/feature-auth.md'), `# Implementation Plan: Auth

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
  fs.mkdirSync(path.join(docsExampleDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(docsExampleDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(docsExampleDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/specs/00-overview.md'), overviewWithChangelogEdit);
  const checkAfterChangelog = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkAfterChangelog.status, 'pass',
    `Changelog-only edit must not trigger spec-drift: ${JSON.stringify(checkAfterChangelog)}`);

  // Normative edit MUST trigger WARN [spec-drift]
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/specs/00-overview.md'), overviewNormativeChange);
  const checkAfterNormative = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkAfterNormative.status, 'warn');
  assert.ok(checkAfterNormative.findings.some(f => f.code === 'spec-drift'),
    'Normative edit must emit spec-drift finding');

  // Accepted context with open questions must FAIL spec check
  fs.writeFileSync(path.join(cliSpecDir, '.ai-factory/specs/01-auth.md'),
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

## 7. Журнал изменений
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
  assert.equal(parsedScalarFm?.version, '1', 'Numeric YAML version (1.0) must coerce to string instead of being dropped');
  assert.equal(parseSpecFrontmatter(edgeSpec.replace('version: 1.0', 'version: 1.2'))?.version, '1.2',
    'Decimal YAML version (1.2) must coerce to string');
  assert.ok(parseSpecFrontmatter(eofFrontmatter), 'Frontmatter terminated at EOF must parse');
  assert.equal(isActiveSpecContent(edgeSpec), true, 'Marker inside fenced code block must not count as duplicate');
  assert.equal(isActiveSpecContent(`---\nid: docs\ntype: spec\n---\n\`\`\`md\n<!-- aif:spec-mode:modular -->\n\`\`\`\n`), false,
    'Marker solely inside fenced code block must not activate spec');
  assert.equal(computeSpecHash(edgeSpec), computeSpecHash(edgeSpecMutatedVolatile),
    'Zero-indent affects list and localized anchored changelog must not affect hash');
  assert.notEqual(computeSpecHash(edgeSpec), computeSpecHash(edgeSpecMutatedCodeComment),
    'HTML comment inside fenced code block must be preserved in normalized hash');
  assert.equal(normalizeSpecForHash(edgeSpec), normalizeRefSpecForHash(edgeSpec),
    'spec-hash.mjs and src/core/spec.ts must produce identical normalized output');
  assert.equal(computeSpecHash(edgeSpec), computeRefSpecHash(edgeSpec),
    'spec-hash.mjs and src/core/spec.ts must produce identical SHA-256');
  const blockScalarSpec = `---\nid: spec-block\ntype: spec\nstatus: draft\ndescription: |\n  line one\n  # kept as block scalar content\n  line two\n---\nBody\n`;
  const blockScalarMutated = blockScalarSpec.replace('# kept as block scalar content', '# changed block scalar content');
  assert.notEqual(computeSpecHash(blockScalarSpec), computeSpecHash(blockScalarMutated),
    'Frontmatter block scalar content starting with # must affect the hash');
  assert.equal(computeSpecHash(blockScalarSpec), computeRefSpecHash(blockScalarSpec),
    'spec-hash.mjs and src/core/spec.ts must stay identical on block scalars');
  const overviewWithContextStatusBump = baseOverview.replace('| `accepted` |', '| `draft` |');
  assert.equal(computeSpecHash(baseOverview), computeSpecHash(overviewWithContextStatusBump),
    'Bounded Contexts Map Status column changes must not cause false overview drift');
  assert.equal(computeSpecHash(overviewWithContextStatusBump), computeRefSpecHash(overviewWithContextStatusBump),
    'spec-hash.mjs and src/core/spec.ts must stay identical on Bounded Contexts Map normalization');
  for (const sample of [baseOverview, overviewWithContextStatusBump, authContext, edgeSpec, eofFrontmatter, 'No frontmatter body\n']) {
    const once = normalizeSpecForHash(sample);
    const twice = normalizeSpecForHash(once);
    assert.equal(twice, once, 'normalizeSpecForHash must be idempotent');
  }

  // Deterministic differential fuzz: bundled spec-hash.mjs must stay a faithful mirror of shared.ts.
  let parityFuzzSeed = 0x2f6e2b1;
  const parityFuzzRand = () => {
    parityFuzzSeed = (parityFuzzSeed * 1103515245 + 12345) & 0x7fffffff;
    return parityFuzzSeed / 0x7fffffff;
  };
  const parityFuzzFragments = [
    '---', '---\n', 'id: SPEC-AUTH-CAP-001', 'type: spec', 'status: accepted', 'version: 1.0.0',
    'updated: 2026-12-08', 'owners:', '  - alice', 'owner: [alice, "bob # x"]',
    'depends_on: [SPEC-A-REQ-001, SPEC-B-REQ-002]', 'affects:\n  - SPEC-X-CAP-001',
    'description: >\n  line one\n\n  line two', 'note: "a: b, c" # comment', 'plain: value # comment',
    'block: |\n  code: x\n  ---\n  y',
    '# Heading', '## Section', '## Spec Changelog', '## Bounded Contexts Map',
    '<!-- aif:section:changelog -->', '<!-- aif:section:contexts-map -->', '<!-- aif:spec-mode:modular -->',
    '<!-- comment -->', 'text <!-- inline --> more',
    '```', '```js', '~~~',
    '| Cap ID | Status | Linked Reqs |', '|---|---|---|',
    '| `SPEC-A-CAP-001` | [MVP] | `SPEC-A-REQ-001` |', '| `SPEC-A-CAP-002` | draft | x |',
    '- bullet `code` here', '`unclosed code', '`` double `tick` ``', 'plain line',
    '', '', 'trailing   ', '\ttabbed', 'CRLF\r\nline', '\uFEFFbom',
  ];
  for (let caseIdx = 0; caseIdx < 2000; caseIdx += 1) {
    const parts = [];
    const partCount = 1 + Math.floor(parityFuzzRand() * 12);
    for (let i = 0; i < partCount; i += 1) {
      parts.push(parityFuzzFragments[Math.floor(parityFuzzRand() * parityFuzzFragments.length)]);
    }
    const fuzzed = parts.join(parityFuzzRand() < 0.2 ? '\r\n' : '\n');
    assert.equal(normalizeSpecForHash(fuzzed), normalizeRefSpecForHash(fuzzed),
      `spec-hash.mjs and src/core/spec.ts must agree on fuzz case ${caseIdx}`);
    assert.equal(computeSpecHash(fuzzed), computeRefSpecHash(fuzzed),
      `spec-hash.mjs and src/core/spec.ts must produce identical SHA-256 on fuzz case ${caseIdx}`);
  }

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
  fs.mkdirSync(path.join(goldenDir, '.ai-factory/specs'), { recursive: true });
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
  fs.mkdirSync(path.join(legacyDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(legacyDir, '.ai-factory/specs/2025-old-plan.md'), '# Archived Plan\nOld notes.\n');
  const legacyCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: legacyDir,
    encoding: 'utf8',
  }));
  assert.equal(legacyCheck.status, 'warn', 'Legacy unmarked files in paths.specs must warn, not fail');
  assert.ok(legacyCheck.findings.some(f => f.code === 'spec-inactive-dir'),
    'Legacy paths.specs must emit spec-inactive-dir');

  // 10b. A context file carrying the modular marker with broken frontmatter is a broken spec, not a legacy file.
  const brokenHeaderDir = path.join(TEMP_DIR, 'broken-header-spec');
  fs.mkdirSync(path.join(brokenHeaderDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(brokenHeaderDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  fs.writeFileSync(path.join(brokenHeaderDir, '.ai-factory/specs/01-broken.md'), `---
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
  const ruDir = path.join(TEMP_DIR, 'ru-spec-fixture');
  fs.mkdirSync(path.join(ruDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(ruDir, '.ai-factory/plans'), { recursive: true });
  const ruOverview = `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Обзор спецификации

## 3. Карта контекстов
| # | ID | Файл | Ответственность | Пресет | Статус |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Авторизация | Standard | \`accepted\` |

## 5. Мастер-реестр охвата
<!-- aif:section:scope-register -->
| ID возможности | Контекст | Элемент | Статус | Связанные требования | Контракт | Целевой этап |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Вход | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Этап 1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog]\` | — | promote to [MVP] later | Backlog |

## 7. Журнал изменений
<!-- aif:section:changelog -->
| Версия | Дата | Автор | Изменения | Артефакты |
|---|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Начальная версия | — |
`;
  const ruAuth = `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Контекст: Авторизация

## 4. Уровень 3 — Расширения
<!-- aif:section:extensions -->
| ID | Возможность | Статус | Требования | Контракт | Обоснование |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Вход | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Базовый вход |
| \`SPEC-AUTH-CAP-002\` | SSO | \`[Backlog]\` | — | — | В будущем promote to \`[MVP]\` |

## 6. Требования
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN пользователь вводит пароль, THE SYSTEM SHALL проверять хэш.

## 7. Критерии приёмки
<!-- aif:section:acceptance-criteria -->
| AC ID | Связанные требования | Категория | Given / When / Then | Проверка |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** ok | \`unit\` |

## 8. Открытые вопросы
<!-- aif:section:open-questions -->
- [x] Решённый вопрос о формате токена
---
`;
  fs.writeFileSync(path.join(ruDir, '.ai-factory/specs/00-overview.md'), ruOverview);
  fs.writeFileSync(path.join(ruDir, '.ai-factory/specs/01-auth.md'), ruAuth);
  fs.writeFileSync(path.join(ruDir, '.ai-factory/ROADMAP.md'), '- [ ] **Этап 1** — Вход\n');
  const ruHashes = JSON.parse(execFileSync(process.execPath, [
    path.join(ROOT_DIR, 'skills/aif-roadmap/references/spec-hash.mjs'),
    '--json',
    '.ai-factory/specs/00-overview.md',
    '.ai-factory/specs/01-auth.md',
  ], { cwd: ruDir, encoding: 'utf8' }));
  fs.writeFileSync(path.join(ruDir, '.ai-factory/plans/auth.md'), `# План
## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: ${ruHashes.files[0].sha256})
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${ruHashes.files[1].sha256})
`);
  const ruCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: ruDir,
    encoding: 'utf8',
  }));
  assert.equal(ruCheck.status, 'pass', `Localized Russian spec must pass strict check: ${JSON.stringify(ruCheck)}`);
  assert.equal(ruCheck.contexts[0].mvpCount, 1, 'Backlog row mentioning [MVP] in Rationale must not count as MVP');
  assert.equal(ruCheck.contexts[0].backlogCount, 1);
  assert.equal(ruCheck.contexts[0].openQuestionsCount, 0, 'Resolved [x] items and --- must not count as open questions');

  // Numbered open question on accepted Russian spec MUST fail
  fs.writeFileSync(path.join(ruDir, '.ai-factory/specs/01-auth.md'), `${ruAuth}\n1. Нерешённый вопрос по 2FA\n`);
  const ruFailReport = await checkSpecs(ruDir);
  assert.equal(ruFailReport.status, 'fail');
  assert.ok(ruFailReport.findings.some(f => f.code === 'spec-accepted-open-questions'));

  // 12. Negative lifecycle, graph, traceability, unpinned plan, and boundary checks
  const negDir = path.join(TEMP_DIR, 'neg-spec-fixture');
  fs.mkdirSync(path.join(negDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(negDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(negDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(negDir, '.ai-factory/specs/01-a.md'), `---
id: spec-a
type: spec
depends_on: [spec-b]
---
<!-- aif:spec-mode:modular -->
`);
  fs.writeFileSync(path.join(negDir, '.ai-factory/specs/02-b.md'), `---
id: spec-b
type: spec
status: superseded
depends_on: [spec-a]
---
<!-- aif:spec-mode:modular -->
`);
  fs.writeFileSync(path.join(negDir, '.ai-factory/specs/03-draft.md'), `---
id: spec-draft-ctx
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
Body v1
`);
  const draftHashBefore = computeSpecHash(fs.readFileSync(path.join(negDir, '.ai-factory/specs/03-draft.md'), 'utf8'));
  fs.writeFileSync(path.join(negDir, '.ai-factory/specs/03-draft.md'), `---
id: spec-draft-ctx
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
Body v2
`);
  fs.writeFileSync(path.join(negDir, '.ai-factory/plans/p1.md'), `# Plan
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
    fs.mkdirSync(path.join(symlinkDir, '.ai-factory/specs'), { recursive: true });
    let symlinkCreated = false;
    try {
      fs.symlinkSync(path.join(outsideDir, 'secret.md'), path.join(symlinkDir, '.ai-factory/specs/01-escape.md'));
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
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
  fs.mkdirSync(path.join(brokenLinkDir, '.ai-factory/specs'), { recursive: true });
  const brokenTarget = path.join(brokenLinkDir, 'missing-target.md');
  fs.writeFileSync(brokenTarget, '# Temporary target\n');
  let brokenLinkCreated = false;
  try {
    fs.symlinkSync(brokenTarget, path.join(brokenLinkDir, '.ai-factory/specs/01-broken.md'));
    brokenLinkCreated = true;
  } catch {
    brokenLinkCreated = false;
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
  const tracePinDir = path.join(TEMP_DIR, 'trace-pin-fixture');
  fs.mkdirSync(path.join(tracePinDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth'), { recursive: true });
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/config.yaml'), `workflow:\n  spec_policy: required\n`);
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-05
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Overview

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | MFA | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1 |
| \`SPEC-AUTH-CAP-003\` | \`AUTH\` | SAML | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-003\` | \`SamlPort\` | Backlog |
| \`SPEC-AUTH-CAP-004\` | \`AUTH\` | Audit | \`[Backlog]\` | — | — | Backlog |
`);
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-05
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login succeeds, THE SYSTEM SHALL issue a token.
- \`SPEC-AUTH-REQ-002\` [MVP]: WHEN MFA is enabled, THE SYSTEM SHALL verify TOTP.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`SamlPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** token | \`integration\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** mfa **When** verify **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-003\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** port **When** compiled **Then** passes | \`unit\` |
| \`SPEC-AUTH-AC-099\` | \`SPEC-AUTH-REQ-001\` | \`Boundary\` | **Given** orphan **When** checked **Then** ok | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);

  // Standalone fast plan without ## Spec Context is exempt under spec_policy: required,
  // while a full/ultra plan without ## Spec Context MUST fail with spec-context-missing.
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/PLAN.md'), '# Fast Plan\n\n## Tasks\n- [ ] Quick fix\n');
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Auth Plan

## Settings
- Commit strategy: per-task

## Phase Index
1. [Phase 1](phase-01.md) — Tasks 1

## Tasks
- [ ] Task 1: Implement SPEC-AUTH-CAP-001 and SPEC-AUTH-REQ-001
`);
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md'), `## Task 1: Implement login
Covers SPEC-AUTH-AC-001 and SPEC-AUTH-AC-099.
`);

  const missingCtxReport = await checkSpecs(tracePinDir);
  assert.equal(missingCtxReport.status, 'fail', 'Full/ultra plan without ## Spec Context must fail under spec_policy: required');
  assert.ok(missingCtxReport.findings.some(f => f.code === 'spec-context-missing' && f.file.endsWith('index.md')));
  assert.ok(!missingCtxReport.findings.some(f => f.file.endsWith('PLAN.md') && f.code === 'spec-context-missing'),
    'Standalone fast plan PLAN.md must remain exempt from spec-context-missing');

  // Verify --format github emits ::error annotation
  let ghOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'github'], {
      cwd: tracePinDir,
      encoding: 'utf8',
    });
  } catch (err) {
    ghOut = err.stdout ?? '';
  }
  assert.ok(ghOut.includes('::error file=.ai-factory/plans/ultra-auth/index.md,title=spec-context-missing::'),
    `--format github must emit GitHub error annotation, got: ${ghOut}`);

  // Dry-run pin does not modify disk
  const dryPin = await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/ultra-auth', { dryRun: true });
  assert.equal(dryPin.dryRun, true);
  assert.equal(dryPin.pinned.length, 2);
  assert.ok(!fs.readFileSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth/index.md'), 'utf8').includes('## Spec Context'));

  // CLI spec pin updates ultra index.md deterministically and passes spec check --strict
  const pinCliOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '.ai-factory/plans/ultra-auth', '--json',
  ], { cwd: tracePinDir, encoding: 'utf8' }));
  assert.equal(pinCliOut.status, 'ok');
  assert.equal(pinCliOut.updated, true);
  const pinnedCheck = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'check', '--strict', '--json',
  ], { cwd: tracePinDir, encoding: 'utf8' }));
  assert.equal(pinnedCheck.status, 'pass',
    `After ai-factory spec pin, spec check --strict must pass: ${JSON.stringify(pinnedCheck)}`);

  // Re-pin preserves custom In-Scope Requirements while refreshing hashes
  const indexPath = path.join(tracePinDir, '.ai-factory/plans/ultra-auth/index.md');
  fs.writeFileSync(
    indexPath,
    fs.readFileSync(indexPath, 'utf8')
      .replace(/In-Scope Requirements:[^\n]+/, 'In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001'),
  );
  await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/ultra-auth');
  assert.ok(fs.readFileSync(indexPath, 'utf8').includes('In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001'),
    'spec pin must preserve existing In-Scope Requirements selection');

  // Adding external markdown links to specs inside ultra index.md must NOT cause traceSpecs
  // to scan the spec files as phase files (no false MVP coverage or false Backlog leak).
  fs.writeFileSync(
    indexPath,
    `${fs.readFileSync(indexPath, 'utf8')}\n## References\n- [Overview](../../specs/00-overview.md)\n- [Auth Spec](../../specs/01-auth.md)\n`,
  );
  // Non-ultra directory without <!-- aif:plan-mode:ultra --> must be ignored by checkSpecs
  fs.mkdirSync(path.join(tracePinDir, '.ai-factory/plans/scratch-notes'), { recursive: true });
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/plans/scratch-notes/index.md'), '# Scratch notes\n');
  const checkWithSpecLinks = await checkSpecs(tracePinDir);
  assert.ok(!checkWithSpecLinks.findings.some(f => f.file?.includes('scratch-notes/index.md')),
    'Non-ultra directory index.md without marker must be ignored by checkSpecs');

  // spec trace detects covered (CAP-001), partial (CAP-002), extReserved (CAP-003 without EXT task), deferred (CAP-004).
  // Pinning Extension Points Reserved alone must NOT mark CAP-003 as covered without an actual task.
  const traceReport = await traceSpecs(tracePinDir);
  assert.equal(traceReport.summary.mvpCovered, 1);
  assert.equal(traceReport.summary.mvpPartial, 1);
  assert.equal(traceReport.summary.extCovered, 0, 'Pinning Extension Points Reserved without a task must keep EXT as reserved');
  assert.equal(traceReport.summary.extReserved, 1);
  assert.equal(traceReport.summary.leaked, 0);

  // Adding an actual task referencing SPEC-AUTH-EXT-001 moves CAP-003 to extCovered; removing it restores extReserved.
  const phase01Path = path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md');
  const originalPhase01 = fs.readFileSync(phase01Path, 'utf8');
  fs.writeFileSync(
    phase01Path,
    `${originalPhase01}\n- [ ] Reserve seam SPEC-AUTH-EXT-001 and verify SPEC-AUTH-AC-003\n`,
  );
  const traceExtCoveredReport = await traceSpecs(tracePinDir);
  assert.equal(traceExtCoveredReport.summary.extCovered, 1, 'Plan task referencing EXT seam must mark CAP-003 as extCovered');
  assert.equal(traceExtCoveredReport.summary.extReserved, 0);
  fs.writeFileSync(phase01Path, originalPhase01);
  const traceReservedReport = await traceSpecs(tracePinDir);
  assert.equal(traceReservedReport.summary.extCovered, 0);
  assert.equal(traceReservedReport.summary.extReserved, 1);

  let traceStrictStatus = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--strict', '--json'], {
      cwd: tracePinDir,
      encoding: 'utf8',
    });
  } catch (err) {
    traceStrictStatus = exitCodeFromError(err);
  }
  assert.equal(traceStrictStatus, 1, 'spec trace --strict must exit 1 when an MVP capability is partial/uncovered');

  // Adding a negative/risk mention of SPEC-AUTH-CAP-004 outside task implementation must NOT trigger leaked
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md'),
    `## Task 1: Implement login
Covers SPEC-AUTH-AC-001 and SPEC-AUTH-AC-099.
- Out of Scope: SPEC-AUTH-CAP-004 (do not implement SPEC-AUTH-CAP-004).

## Phase Risks and Mitigations
- Risk: Accidental scope creep from SPEC-AUTH-CAP-004.
`,
  );
  const nonLeakedTrace = await traceSpecs(tracePinDir);
  assert.equal(nonLeakedTrace.summary.leaked, 0, 'Negative/risk mention of Backlog ID in phase file must not count as leaked');

  // Adding SPEC-AUTH-CAP-004 (Backlog) to tasks triggers leaked detection
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md'),
    '## Task 1\n- [ ] Implement SPEC-AUTH-CAP-004\n',
  );
  const leakedTrace = await traceSpecs(tracePinDir);
  assert.equal(leakedTrace.summary.leaked, 1, 'Backlog item referenced in task checklist must be flagged as leaked');

  // Missing specs under workflow.spec_policy: required fails spec check
  const reqMissingDir = path.join(TEMP_DIR, 'required-missing-specs');
  fs.mkdirSync(path.join(reqMissingDir, '.ai-factory'), { recursive: true });
  fs.writeFileSync(path.join(reqMissingDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
  const reqMissingReport = await checkSpecs(reqMissingDir);
  assert.equal(reqMissingReport.status, 'fail');
  assert.ok(reqMissingReport.findings.some(f => f.code === 'spec-missing' && f.level === 'fail'));

  // 14. Fence-aware pinPlanSpecContext, comma-separated --context, scope refresh on re-pin, and unknown statusTag in traceSpecs
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/specs/02-billing.md'), `---
id: spec-billing
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-05
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Billing

## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);
  const fencePlanPath = path.join(tracePinDir, '.ai-factory/plans/fenced-plan.md');
  fs.writeFileSync(fencePlanPath, `# Fenced Plan

\`\`\`markdown
## Spec Context
Fake block inside fence

## Tasks
- [ ] Fake task inside fence
\`\`\`

## Tasks
- [ ] Real task
`);
  const fencePinOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '.ai-factory/plans/fenced-plan.md', '--context', 'auth,billing', '--json',
  ], { cwd: tracePinDir, encoding: 'utf8' }));
  assert.equal(fencePinOut.status, 'ok');
  assert.deepEqual(
    fencePinOut.pinned.map(p => p.file),
    ['.ai-factory/specs/00-overview.md', '.ai-factory/specs/01-auth.md', '.ai-factory/specs/02-billing.md'],
    'Comma-separated --context auth,billing must pin overview and both selected contexts',
  );
  const fencedPlanText = fs.readFileSync(fencePlanPath, 'utf8');
  const realSpecCtxPos = fencedPlanText.indexOf('\n## Spec Context\nSpecs:');
  const realTasksPos = fencedPlanText.indexOf('\n## Tasks\n- [ ] Real task');
  const fenceEndPos = fencedPlanText.indexOf('\n```\n');
  assert.ok(realSpecCtxPos > fenceEndPos && realSpecCtxPos < realTasksPos,
    'pinPlanSpecContext must insert ## Spec Context outside fenced code blocks and before real ## Tasks');
  assert.ok(fencedPlanText.includes('Fake block inside fence'),
    'pinPlanSpecContext must preserve fenced example blocks untouched');

  // Re-pin refreshes Deferred (Backlog) / Excluded (Out of Scope) from overview while keeping In-Scope / Extension Points
  const overviewPath = path.join(tracePinDir, '.ai-factory/specs/00-overview.md');
  fs.writeFileSync(
    overviewPath,
    fs.readFileSync(overviewPath, 'utf8').replace(
      '| `SPEC-AUTH-CAP-004` | `AUTH` | Audit | `[Backlog]` | — | — | Backlog |',
      '| `SPEC-AUTH-CAP-004` | `AUTH` | Audit | `[Out of Scope]` | — | — | Excluded |',
    ),
  );
  await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/ultra-auth');
  const refreshedIndexText = fs.readFileSync(indexPath, 'utf8');
  assert.ok(refreshedIndexText.includes('Deferred (Backlog): —'),
    'Re-pin must refresh Deferred (Backlog) from overview scope register');
  assert.ok(refreshedIndexText.includes('Excluded (Out of Scope): SPEC-AUTH-CAP-004'),
    'Re-pin must refresh Excluded (Out of Scope) from overview scope register');

  // Re-pin when ## Spec Context sits at EOF without trailing newline
  const eofCtxPlanPath = path.join(tracePinDir, '.ai-factory/plans/eof-ctx-plan.md');
  fs.writeFileSync(eofCtxPlanPath, '# EOF Context Plan\n\n## Spec Context');
  await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/eof-ctx-plan.md');
  const eofPinnedText = fs.readFileSync(eofCtxPlanPath, 'utf8');
  assert.equal(eofPinnedText.match(/^## Spec Context/gm)?.length, 1,
    'Re-pinning ## Spec Context at EOF without trailing newline must not duplicate the heading');

  // All-superseded specs directory must reject pinning instead of writing an empty Specs: block
  const supersededDir = path.join(TEMP_DIR, 'all-superseded-specs');
  fs.mkdirSync(path.join(supersededDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(supersededDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(supersededDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->

# Old Overview
`);
  fs.writeFileSync(path.join(supersededDir, '.ai-factory/plans/plan.md'), '# Plan\n\n## Tasks\n- [ ] Task 1\n');
  await assert.rejects(
    pinPlanSpecContext(supersededDir, '.ai-factory/plans/plan.md'),
    /No active non-superseded specification files were selected to pin/,
    'pinPlanSpecContext must fail instead of writing an empty Specs: list when all specs are superseded',
  );

  // Malformed status tag in Master Scope Register maps to coverage: 'unknown', not 'excluded'
  fs.writeFileSync(
    overviewPath,
    `${fs.readFileSync(overviewPath, 'utf8')}| \`SPEC-AUTH-CAP-099\` | \`AUTH\` | Bad | \`[INVALID]\` | — | — | M1 |\n`,
  );
  const unknownCapTrace = await traceSpecs(tracePinDir);
  const unknownCap = unknownCapTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-099');
  assert.equal(unknownCap?.coverage, 'unknown', 'Malformed status tag must map to coverage "unknown" rather than "excluded"');

  // 15. Review improvements: top-level checklist negative mention, --context In-Scope scoping, combined selector rejection, and superseded --context skip
  const scopedDir = path.join(TEMP_DIR, 'scoped-pin-fixture');
  fs.mkdirSync(path.join(scopedDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(scopedDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-06
---
<!-- aif:spec-mode:modular -->

# Overview

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |
| 05 | \`NOTIFY\` | [05-notify.md](05-notify.md) | Notify | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`SsoPort\` | Backlog |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoices | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M2 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | Tax | \`[Backlog + extension point]\` | \`SPEC-BILLING-EXT-001, SPEC-BILLING-AC-002\` | \`TaxPort\` | Backlog |
| \`SPEC-BILLING-CAP-003\` | \`BILLING\` | Dunning | \`[Backlog]\` | — | — | Backlog |
| \`SPEC-NOTIFY-CAP-001\` | \`NOTIFY\` | Alerts | \`[MVP]\` | \`SPEC-NOTIFY-REQ-001, SPEC-NOTIFY-AC-001\` | — | M1 |
`);
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify password.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`SsoPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** u **When** l **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/02-billing.md'), `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Billing

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: WHEN invoice runs, THE SYSTEM SHALL store invoice.
- \`SPEC-BILLING-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`TaxPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** i **When** c **Then** ok | \`unit\` |
| \`SPEC-BILLING-AC-002\` | \`SPEC-BILLING-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/03-legacy.md'), `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Legacy
`);
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/05-notify.md'), `---
id: spec-notify
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Notify

## 6. Requirements
- \`SPEC-NOTIFY-REQ-001\` [MVP]: WHEN alert triggers, THE SYSTEM SHALL send email.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-NOTIFY-AC-001\` | \`SPEC-NOTIFY-REQ-001\` | \`Positive\` | **Given** a **When** s **Then** ok | \`unit\` |
`);

  const scopedPlanPath = path.join(scopedDir, '.ai-factory/plans/auth-only.md');
  fs.writeFileSync(scopedPlanPath, `# Auth Only Plan

## Tasks
- [ ] Implement SPEC-AUTH-CAP-001
- [ ] Do not implement SPEC-BILLING-CAP-003
`);

  const scopedPin = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
    contexts: ['auth'],
  });
  assert.ok(scopedPin.specContextBlock.includes('In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001\n'),
    `--context auth must scope In-Scope Requirements to AUTH only, got:\n${scopedPin.specContextBlock}`);
  assert.ok(scopedPin.specContextBlock.includes('Extension Points Reserved: SPEC-AUTH-EXT-001 (SsoPort)\n'),
    `--context auth must scope Extension Points Reserved to AUTH only, got:\n${scopedPin.specContextBlock}`);
  assert.ok(scopedPin.specContextBlock.includes('Deferred (Backlog): SPEC-BILLING-CAP-003\n'),
    '--context auth must keep overview Deferred (Backlog) guardrails');

  const scopedTrace = await traceSpecs(scopedDir);
  assert.equal(scopedTrace.summary.leaked, 0,
    'Top-level checklist negative mention ("Do not implement SPEC-BILLING-CAP-003") must not flag leaked');

  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/01-auth.md'],
      contexts: ['auth'],
    }),
    /Cannot combine --specs and --context/,
    'pinPlanSpecContext must reject combining --specs and --context',
  );

  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      contexts: ['legacy'],
    }),
    /Context "legacy" not found in active specifications/,
    'pinPlanSpecContext --context must ignore superseded specifications',
  );

  // 16. Review fixes: re-pin with explicit --context, CLI option order, MVP task-only trace,
  //     shared NFR leak guard, superseded AC exclusion, localized phase headings, and --specs guards
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      contexts: ['billing'],
    }),
    /Refusing to drop 1 spec reference\(s\) from ## Spec Context \(\.ai-factory\/specs\/01-auth\.md\)/,
    'Explicit --context selection must not silently drop existing pins without --prune',
  );

  const repinBilling = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
    contexts: ['billing'],
    prune: true,
  });
  assert.ok(repinBilling.specContextBlock.includes('In-Scope Requirements: SPEC-BILLING-CAP-001, SPEC-BILLING-REQ-001\n'),
    `Re-pinning with --context billing must refresh In-Scope Requirements, got:\n${repinBilling.specContextBlock}`);
  assert.ok(repinBilling.specContextBlock.includes('Extension Points Reserved: SPEC-BILLING-EXT-001 (TaxPort)\n'),
    `Re-pinning with --context billing must refresh Extension Points Reserved, got:\n${repinBilling.specContextBlock}`);
  assert.ok(
    repinBilling.skipped.some(s => s.file === '.ai-factory/specs/01-auth.md' && s.reason === 'unselected'),
    `--prune must report dropped references as unselected, got: ${JSON.stringify(repinBilling.skipped)}`,
  );

  // CLI: --context before <planPath> (comma-separated and repeatable) must parse planPath cleanly
  const cliBeforeOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '--context', 'auth,billing', '.ai-factory/plans/auth-only.md', '--dry-run', '--json',
  ], { cwd: scopedDir, encoding: 'utf8' }));
  assert.equal(cliBeforeOut.status, 'ok');
  assert.equal(cliBeforeOut.pinned.length, 3);

  const cliRepeatOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '--context', 'auth', '--context', 'billing', '.ai-factory/plans/auth-only.md', '--dry-run', '--json',
  ], { cwd: scopedDir, encoding: 'utf8' }));
  assert.equal(cliRepeatOut.status, 'ok');
  assert.equal(cliRepeatOut.pinned.length, 3);

  // --specs validation guards: directory, non-spec markdown, and superseded-only
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs'],
    }),
    /Spec path is not a file/,
    '--specs must reject directories',
  );
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/notes.md'), '# Just notes\n');
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/notes.md'],
    }),
    /not an active modular spec/,
    '--specs must reject non-spec markdown files',
  );
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/03-legacy.md'],
      prune: true,
    }),
    /No active non-superseded specification files were selected to pin/,
    '--specs must not pin superseded specs',
  );

  // Fresh fixture for task-only MVP trace, shared NFR non-leak, superseded orphanAcs exclusion,
  // non-checkbox task sub-bullets, localized phase headings, and trace --strict under required policy
  const traceFixDir = path.join(TEMP_DIR, 'trace-fix-fixture');
  fs.mkdirSync(path.join(traceFixDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(traceFixDir, '.ai-factory/plans/ultra-ru'), { recursive: true });
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-NFR-SEC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | MFA | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1 |
| \`SPEC-AUTH-CAP-003\` | \`AUTH\` | Audit | \`[Backlog]\` | \`SPEC-NFR-SEC-001\` | — | Backlog |
`);
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify credentials.
- \`SPEC-AUTH-REQ-002\` [MVP]: WHEN MFA runs, THE SYSTEM SHALL verify TOTP.
- \`SPEC-NFR-SEC-001\` [MVP]: THE SYSTEM SHALL audit security events.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** u **When** l **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** m **When** v **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/specs/02-old.md'), `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Old

## 6. Requirements
- \`SPEC-OLD-REQ-001\` [MVP]: WHEN old runs, THE SYSTEM SHALL exit.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-OLD-AC-001\` | \`SPEC-OLD-REQ-001\` | \`Positive\` | **Given** o **When** r **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/plans/empty-pinned.md'), `# Empty Pinned Plan

## Tasks
- [ ] Setup project scaffolding
`);
  await pinPlanSpecContext(traceFixDir, '.ai-factory/plans/empty-pinned.md');

  // Even after spec pin populated In-Scope Requirements with SPEC-AUTH-CAP-001 and SPEC-AUTH-CAP-002,
  // traceSpecs must report mvpCovered=0 and mvpPartial=2 when no tasks reference them.
  const emptyTrace = await traceSpecs(traceFixDir);
  assert.equal(emptyTrace.summary.mvpCovered, 0, 'Pinning ## Spec Context alone must not mark MVP capabilities as covered');
  assert.equal(emptyTrace.summary.mvpPartial, 2, 'MVP capabilities without task references must remain partial');
  assert.deepEqual(emptyTrace.orphanAcs, [], 'Superseded spec ACs must not appear in orphanAcs');

  // Non-checkbox bullet inside ## Tasks + REQ/AC/NFR covers CAP-001 without leaking CAP-003,
  // while touching only SPEC-NFR-SEC-001 keeps CAP-001 partial with missingReqs/missingAcs.
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/plans/empty-pinned.md'), `# Full Plan

## Tasks
- [ ] Task 1: Enforce security logging
  - Implements SPEC-NFR-SEC-001
`);
  await pinPlanSpecContext(traceFixDir, '.ai-factory/plans/empty-pinned.md');
  const partialNfrOnlyTrace = await traceSpecs(traceFixDir);
  assert.equal(partialNfrOnlyTrace.summary.mvpCovered, 0, 'Touching only shared/single NFR without REQ and AC must remain partial');
  assert.equal(partialNfrOnlyTrace.summary.mvpPartial, 2);

  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/plans/empty-pinned.md'), `# Full Plan

## Tasks
- [ ] Task 1: Enforce security logging
  - Implements SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, and SPEC-NFR-SEC-001
`);
  await pinPlanSpecContext(traceFixDir, '.ai-factory/plans/empty-pinned.md');
  const fullSubBulletTrace = await traceSpecs(traceFixDir);
  assert.equal(fullSubBulletTrace.summary.mvpCovered, 1, 'Task sub-bullet inside ## Tasks must count toward MVP coverage');
  assert.equal(fullSubBulletTrace.summary.leaked, 0, 'Shared SPEC-NFR-SEC-001 linked by MVP must not trigger Backlog leak');

  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/plans/ultra-ru/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra RU

## Phase Index
1. [Фаза 1](phase-01.md) — Задачи 1

## Задачи
- [ ] Задача 1: MFA
`);
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/plans/ultra-ru/phase-01.md'), `## Задача 1: MFA
Покрывает SPEC-AUTH-REQ-002 и SPEC-AUTH-AC-002.
`);
  const ruTrace = await traceSpecs(traceFixDir);
  assert.equal(ruTrace.summary.mvpCovered, 2, 'Localized ## Задача heading in ultra phase must be traced');

  // spec trace --strict must exit 1 and explain spec_policy: required when active=false
  let requiredTraceStatus = 0;
  let requiredTraceOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--strict'], {
      cwd: reqMissingDir,
      encoding: 'utf8',
    });
  } catch (err) {
    requiredTraceStatus = exitCodeFromError(err);
    requiredTraceOut = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
  }
  assert.equal(requiredTraceStatus, 1, 'spec trace --strict must exit 1 when workflow.spec_policy: required and specs are missing');
  assert.ok(
    requiredTraceOut.includes('spec_policy: required') && requiredTraceOut.includes('spec-missing'),
    `spec trace --strict text output must explain workflow.spec_policy: required failure, got: ${requiredTraceOut}`,
  );

  // FIX_PLAN.md exempt from spec-context-missing when unpinned, yet validated if it carries ## Spec Context
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/FIX_PLAN.md'), '# Fix Plan\n\n## Fix Checklist\n- [ ] Quick fix\n');
  const fixExemptCheck = await checkSpecs(tracePinDir);
  assert.ok(!fixExemptCheck.findings.some(f => f.file?.endsWith('FIX_PLAN.md') && f.code === 'spec-context-missing'),
    'FIX_PLAN.md without ## Spec Context must be exempt from spec-context-missing under spec_policy: required');
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/FIX_PLAN.md'),
    '# Fix Plan\n\n## Spec Context\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  const fixPinnedCheck = await checkSpecs(tracePinDir);
  assert.ok(fixPinnedCheck.findings.some(f => f.file?.endsWith('FIX_PLAN.md') && f.code === 'spec-unpinned'),
    'FIX_PLAN.md carrying ## Spec Context must still be checked for unpinned/drifted specs');

  // All-superseded specs under workflow.spec_policy: required must not trigger spec-context-missing on plans
  fs.writeFileSync(path.join(supersededDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
  const supersededCheck = await checkSpecs(supersededDir);
  assert.ok(!supersededCheck.findings.some(f => f.code === 'spec-context-missing'),
    'All-superseded specs directory must not trigger spec-context-missing under spec_policy: required');

  // In-project symlinked spec passed to --specs deduplicates via canonical path (gracefully skipped if OS denies symlinks)
  let inProjSymlinkCreated = false;
  const aliasSpecAbs = path.join(scopedDir, '.ai-factory/specs/04-auth-alias.md');
  try {
    fs.symlinkSync(path.join(scopedDir, '.ai-factory/specs/01-auth.md'), aliasSpecAbs);
    inProjSymlinkCreated = true;
  } catch {
    inProjSymlinkCreated = false;
  }
  if (inProjSymlinkCreated) {
    const symlinkPin = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/01-auth.md', '.ai-factory/specs/04-auth-alias.md'],
      dryRun: true,
    });
    const authPins = symlinkPin.pinned.filter(p => p.file.includes('01-auth') || p.file.includes('04-auth-alias'));
    assert.equal(authPins.length, 1, 'In-project symlinked spec passed alongside its target must deduplicate to 1 pinned entry');
    assert.equal(authPins[0].file, '.ai-factory/specs/01-auth.md');
  }

  // Re-pinning scoped plan without flags preserves scope boundary when placeholder '—' is present,
  // inserts ## Spec Context before localized ## Задачи, and ignores Requirements Reconciliation in traceSpecs
  const notifyPlanRel = '.ai-factory/plans/notify-only.md';
  const notifyPlanAbs = path.join(scopedDir, notifyPlanRel);
  fs.writeFileSync(notifyPlanAbs, `# План уведомлений\n\n## Задачи\n- [ ] Задача 1: SPEC-NOTIFY-REQ-001\n`);
  await pinPlanSpecContext(scopedDir, notifyPlanRel, { contexts: ['notify'] });
  const notifyPinnedText = fs.readFileSync(notifyPlanAbs, 'utf8');
  assert.ok(
    notifyPinnedText.indexOf('## Spec Context') > -1 &&
      notifyPinnedText.indexOf('## Spec Context') < notifyPinnedText.indexOf('## Задачи'),
    `pinPlanSpecContext must insert ## Spec Context before localized ## Задачи heading, got:\n${notifyPinnedText}`,
  );

  fs.writeFileSync(
    notifyPlanAbs,
    `${notifyPinnedText.replace(
      '## Задачи',
      `## Requirements Reconciliation\n| Decision | Source | Evidence |\n|---|---|---|\n| Defer SPEC-BILLING-CAP-003 | 00-overview.md | backlog check |\n| Note SPEC-BILLING-REQ-001 belongs to billing | 02-billing.md | separate plan |\n\n## Задачи`,
    )}`,
  );
  const repinnedNotify = await pinPlanSpecContext(scopedDir, notifyPlanRel);
  assert.ok(
    repinnedNotify.specContextBlock.includes('Extension Points Reserved: —\n') &&
      !repinnedNotify.specContextBlock.includes('SPEC-BILLING-EXT-001') &&
      !repinnedNotify.specContextBlock.includes('SPEC-AUTH-EXT-001'),
    `Re-pinning scoped plan without flags must keep Extension Points Reserved: — without leaking unpinned EXT IDs, got:\n${repinnedNotify.specContextBlock}`,
  );

  const scopedReTrace = await traceSpecs(scopedDir);
  assert.equal(
    scopedReTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'partial',
    'Requirements Reconciliation must not mark SPEC-BILLING-CAP-001 as covered',
  );
  assert.ok(
    !scopedReTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-002')?.plans.includes(notifyPlanRel),
    'Re-pinned notify plan must not be attributed to SPEC-BILLING-CAP-002',
  );
  assert.equal(scopedReTrace.summary.leaked, 0, 'Table row in Requirements Reconciliation must not trigger false Backlog leak');

  // 17. Review suggestion regressions: localized/multiline negative mentions, phase ## Tasks plural,
  //     --context Context ID lookup, curated Extension Points preservation, hyphenated SPEC-NFR-<AREA>-NNN,
  //     and trace --strict / dry-run CLI fixes.
  fs.writeFileSync(
    path.join(scopedDir, '.ai-factory/specs/00-overview.md'),
    fs.readFileSync(path.join(scopedDir, '.ai-factory/specs/00-overview.md'), 'utf8')
      .replace(
        '| 05 | `NOTIFY` | [05-notify.md](05-notify.md) | Notify | Standard | `accepted` |',
        '| 05 | `NOTIFY` | [05-notify.md](05-notify.md) | Notify | Standard | `accepted` |\n| 06 | `IDENTITY` | [06-user-identity.md](06-user-identity.md) | Identity | Standard | `accepted` |',
      )
      .replace(
        '| `SPEC-NOTIFY-CAP-001` | `NOTIFY` | Alerts | `[MVP]` | `SPEC-NOTIFY-REQ-001, SPEC-NOTIFY-AC-001` | — | M1 |',
        '| `SPEC-NOTIFY-CAP-001` | `NOTIFY` | Alerts | `[MVP]` | `SPEC-NOTIFY-REQ-001, SPEC-NOTIFY-AC-001, SPEC-NFR-RATE-LIMIT-001` | — | M1 |\n| `SPEC-IDENTITY-CAP-001` | `IDENTITY` | SSO ID | `[MVP]` | `SPEC-IDENTITY-REQ-001, SPEC-IDENTITY-AC-001` | — | M1 |',
      ) + '\n## 6. Cross-Cutting NFRs\n- `SPEC-NFR-RATE-LIMIT-001` [MVP]: THE SYSTEM SHALL rate-limit endpoints.\n',
  );
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/specs/06-user-identity.md'), `---
id: spec-user-identity
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Identity

## 6. Requirements
- \`SPEC-IDENTITY-REQ-001\` [MVP]: WHEN authenticating, THE SYSTEM SHALL resolve user identity.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-IDENTITY-AC-001\` | \`SPEC-IDENTITY-REQ-001\` | \`Positive\` | **Given** id **When** auth **Then** ok | \`unit\` |
`);
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n- [ ] **M2** — Billing\n');

  const identityPlanRel = '.ai-factory/plans/identity-plan.md';
  fs.writeFileSync(path.join(scopedDir, identityPlanRel), '# Identity Plan\n\n## Tasks\n- [ ] Task 1\n');
  const identityPin = await pinPlanSpecContext(scopedDir, identityPlanRel, {
    contexts: ['IDENTITY'],
    dryRun: true,
  });
  assert.ok(
    identityPin.pinned.some(p => p.file.endsWith('06-user-identity.md')) &&
      identityPin.specContextBlock.includes('In-Scope Requirements: SPEC-IDENTITY-CAP-001, SPEC-IDENTITY-REQ-001\n'),
    `--context IDENTITY must resolve via Bounded Contexts Map Context ID, got:\n${identityPin.specContextBlock}`,
  );

  // Curated Extension Points Reserved: — must remain preserved on re-pin without flags
  const curatedAuthPlanRel = '.ai-factory/plans/curated-auth.md';
  const curatedAuthPlanAbs = path.join(scopedDir, curatedAuthPlanRel);
  fs.writeFileSync(curatedAuthPlanAbs, `# Curated Auth Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: old)
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: old)
  In-Scope Requirements: SPEC-AUTH-CAP-001
  Extension Points Reserved: —

## Tasks
- [ ] Задача 1: Реализовать SPEC-AUTH-CAP-001
  - Не реализовывать SPEC-BILLING-CAP-003
  - Вне области (Out of Scope): SPEC-BILLING-CAP-003
  - Out of Scope:
    - \`SPEC-BILLING-CAP-003\`

### Out of Scope
- \`SPEC-BILLING-CAP-003\`
`);
  const repinnedCurated = await pinPlanSpecContext(scopedDir, curatedAuthPlanRel);
  assert.ok(
    repinnedCurated.specContextBlock.includes('In-Scope Requirements: SPEC-AUTH-CAP-001\n') &&
      repinnedCurated.specContextBlock.includes('Extension Points Reserved: —\n'),
    `Re-pin without flags must preserve curated In-Scope and Extension Points Reserved: —, got:\n${repinnedCurated.specContextBlock}`,
  );

  // Explicit --specs selection without 00-overview.md must not wipe curated scope lines
  const noOverviewDir = path.join(TEMP_DIR, 'explicit-no-overview');
  fs.mkdirSync(path.join(noOverviewDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(noOverviewDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(noOverviewDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract (if \`[Backlog + extension point]\`) | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Auth | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | - | M1 |
`);
  fs.writeFileSync(path.join(noOverviewDir, '.ai-factory/specs/01-auth.md'), `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Auth
`);
  const noOverviewPlanRel = '.ai-factory/plans/curated.md';
  fs.writeFileSync(path.join(noOverviewDir, noOverviewPlanRel), `# Curated

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: old)
In-Scope Requirements: SPEC-KEPT-001
Extension Points Reserved: SPEC-KEPT-EXT-001 (KeptPort)

## Tasks
- [ ] Task 1
`);
  const noOverviewPin = await pinPlanSpecContext(noOverviewDir, noOverviewPlanRel, {
    specs: ['.ai-factory/specs/01-auth.md'],
  });
  assert.ok(
    noOverviewPin.specContextBlock.includes('In-Scope Requirements: SPEC-KEPT-001\n') &&
      noOverviewPin.specContextBlock.includes('Extension Points Reserved: SPEC-KEPT-EXT-001 (KeptPort)\n'),
    `Explicit --specs without 00-overview.md must preserve curated In-Scope and Extension Points Reserved, got:\n${noOverviewPin.specContextBlock}`,
  );

  // Mixed line endings: a single CRLF must not convert an LF plan wholesale
  const mixedEolPlanRel = '.ai-factory/plans/mixed-eol.md';
  const mixedEolPlanAbs = path.join(noOverviewDir, mixedEolPlanRel);
  fs.writeFileSync(mixedEolPlanAbs, '# Mixed\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: old)\nIn-Scope Requirements: SPEC-KEPT-001\n\n## Tasks\n- [ ] Task 1\r\n- [ ] Task 2\n');
  await pinPlanSpecContext(noOverviewDir, mixedEolPlanRel, { specs: ['.ai-factory/specs/01-auth.md'] });
  const mixedEolContent = fs.readFileSync(mixedEolPlanAbs, 'utf8');
  assert.ok(!mixedEolContent.includes('\r\n'), 'Mostly-LF plan must keep LF endings after pin');
  assert.ok(mixedEolContent.includes('- [ ] Task 1\n- [ ] Task 2'), 'Mixed-EOL plan content must be preserved');

  // UTF-8 BOM is preserved and mixed endings normalize to the dominant LF
  const bomEolPlanRel = '.ai-factory/plans/bom-mixed-eol.md';
  const bomEolPlanAbs = path.join(noOverviewDir, bomEolPlanRel);
  fs.writeFileSync(
    bomEolPlanAbs,
    '\uFEFF# BOM Plan\r\n\r\n## Spec Context\r\nSpecs:\r\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: old)\nIn-Scope Requirements: SPEC-KEPT-001\n\n## Tasks\n- [ ] Task 1\n- [ ] Task 2\n- [ ] Task 3\n- [ ] Task 4\n',
  );
  await pinPlanSpecContext(noOverviewDir, bomEolPlanRel, { specs: ['.ai-factory/specs/01-auth.md'] });
  const bomEolContent = fs.readFileSync(bomEolPlanAbs, 'utf8');
  assert.ok(bomEolContent.startsWith('\uFEFF# BOM Plan'), 'UTF-8 BOM must be preserved at the start of the plan');
  assert.ok(!bomEolContent.includes('\r\n'), 'Mixed CRLF/LF plan must normalize to the dominant LF ending');
  assert.ok(bomEolContent.includes('## Spec Context'), 'BOM plan must keep its Spec Context');

  // Multiline frontmatter version must not inject a heading into ## Spec Context
  fs.writeFileSync(path.join(noOverviewDir, '.ai-factory/specs/02-weird.md'), `---
id: spec-weird
type: spec
status: accepted
version: "1.0\\n## Evil"
---
<!-- aif:spec-mode:modular -->
# Weird
`);
  const weirdPin = await pinPlanSpecContext(noOverviewDir, noOverviewPlanRel, {
    specs: ['.ai-factory/specs/02-weird.md'],
    prune: true,
  });
  assert.ok(
    !weirdPin.specContextBlock.split('\n').slice(1).some(l => l.startsWith('## ')),
    `Multiline version must not inject a heading into ## Spec Context, got:\n${weirdPin.specContextBlock}`,
  );
  assert.ok(weirdPin.specContextBlock.includes('(Version: 1.0 ## Evil, Status: accepted, SHA256: '),
    `Multiline version must be flattened, got:\n${weirdPin.specContextBlock}`);

  // Ultra phase file using plural ## Tasks heading with ### Task 1: must trace SPEC-IDENTITY-CAP-001
  fs.mkdirSync(path.join(scopedDir, '.ai-factory/plans/ultra-identity'), { recursive: true });
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/plans/ultra-identity/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Identity

## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  fs.writeFileSync(path.join(scopedDir, '.ai-factory/plans/ultra-identity/phase-01.md'), `## Tasks
### Task 1: Identity
Implements SPEC-IDENTITY-REQ-001 and SPEC-IDENTITY-AC-001.
`);
  await pinPlanSpecContext(scopedDir, '.ai-factory/plans/ultra-identity', { contexts: ['IDENTITY'] });

  // External spec pinned via --specs outside paths.specs stays pinned on flagless re-pin
  fs.mkdirSync(path.join(scopedDir, 'docs/extra-specs'), { recursive: true });
  const extraSpecRel = 'docs/extra-specs/09-extra.md';
  fs.writeFileSync(path.join(scopedDir, extraSpecRel), `---
id: spec-extra
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Extra
`);
  fs.writeFileSync(path.join(scopedDir, identityPlanRel), '# Identity External Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(scopedDir, identityPlanRel, { specs: [extraSpecRel] });
  const repinnedExtra = await pinPlanSpecContext(scopedDir, identityPlanRel);
  assert.ok(
    repinnedExtra.pinned.some(p => p.file === extraSpecRel),
    'Flagless re-pin must preserve previously pinned active spec outside paths.specs',
  );

  // Hyphenated SPEC-NFR-RATE-LIMIT-001 passes spec check --strict and localized negative mentions do not leak
  const scopedCheck = await checkSpecs(scopedDir);
  assert.ok(
    !scopedCheck.findings.some(f => f.id === 'SPEC-NFR-RATE-LIMIT-001' || f.message.includes('SPEC-NFR-RATE-LIMIT-001')),
    `Hyphenated SPEC-NFR-RATE-LIMIT-001 must be recognized cleanly, got: ${JSON.stringify(scopedCheck.findings)}`,
  );
  const finalScopedTrace = await traceSpecs(scopedDir);
  assert.equal(finalScopedTrace.summary.leaked, 0, 'Localized and multiline negative mentions must not trigger leaked');
  assert.equal(
    finalScopedTrace.capabilities.find(c => c.capId === 'SPEC-IDENTITY-CAP-001')?.coverage,
    'covered',
    'Ultra phase file with plural ## Tasks heading must trace MVP coverage',
  );
  assert.ok(
    finalScopedTrace.capabilities.find(c => c.capId === 'SPEC-NOTIFY-CAP-001')?.linkedReqs.includes('SPEC-NFR-RATE-LIMIT-001'),
    'Hyphenated SPEC-NFR-RATE-LIMIT-001 must appear in trace linkedReqs',
  );

  // CLI dry-run wording & non-strict required trace warning & strict unknown coverage failure
  const dryPinCliOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', identityPlanRel, '--dry-run',
  ], { cwd: scopedDir, encoding: 'utf8' });
  assert.ok(dryPinCliOut.includes('Dry-run: would pin'), `Expected improved dry-run message, got: ${dryPinCliOut}`);

  const warnTraceCliOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'trace',
  ], { cwd: reqMissingDir, encoding: 'utf8' });
  assert.ok(
    warnTraceCliOut.includes('WARN [spec-missing]') && warnTraceCliOut.includes('spec_policy: required'),
    `Non-strict spec trace under spec_policy: required must emit WARN [spec-missing], got: ${warnTraceCliOut}`,
  );

  let unknownTraceStrictStatus = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--strict', '--json'], {
      cwd: tracePinDir,
      encoding: 'utf8',
    });
  } catch (err) {
    unknownTraceStrictStatus = exitCodeFromError(err);
  }
  assert.equal(unknownTraceStrictStatus, 1, 'spec trace --strict must exit 1 when unknown capability status exists');

  // 18. Regression checks for review findings:
  //     (a) active external --specs ref passes checkSpecs without spec-ref-missing and omits unrelated overview scope
  assert.ok(
    !scopedCheck.findings.some(f => f.file === identityPlanRel && f.code === 'spec-ref-missing'),
    `checkSpecs must accept active external spec pinned via --specs, got: ${JSON.stringify(scopedCheck.findings)}`,
  );
  assert.ok(
    repinnedExtra.specContextBlock.includes('Deferred (Backlog): —\n'),
    `External --specs pin without 00-overview.md must not inherit unpinned overview Deferred rows, got:\n${repinnedExtra.specContextBlock}`,
  );

  //     (b) checklist items under ### Out of Scope, negative parent bullets, or ## Definition of Done must not leak
  const checklistLeakDir = path.join(TEMP_DIR, 'checklist-leak-fixture');
  fs.mkdirSync(path.join(checklistLeakDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak'), { recursive: true });
  fs.writeFileSync(path.join(checklistLeakDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001, SPEC-NFR-SEC-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | ExtHook | \`[Backlog + extension point]\` | \`SPEC-CORE-EXT-001, SPEC-CORE-AC-002, SPEC-NFR-SEC-001\` | \`HookPort\` | Backlog |
| \`SPEC-CORE-CAP-003\` | \`CORE\` | Later | \`[Backlog]\` | — | — | Backlog |

## 6. Cross-Cutting NFRs
- \`SPEC-NFR-SEC-001\` [MVP]: THE SYSTEM SHALL validate inputs.
`);
  fs.writeFileSync(path.join(checklistLeakDir, '.ai-factory/specs/01-core.md'), `---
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
  fs.writeFileSync(path.join(checklistLeakDir, '.ai-factory/specs/02-retired.md'), `---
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
  fs.writeFileSync(path.join(checklistLeakDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Leak Guard Plan

## Phase Index
1. [Phase 1](phase-01.md) — Task 1

## Tasks
- [ ] Task 1: Implement SPEC-CORE-REQ-001 and SPEC-NFR-SEC-001
- [ ] Do not implement:
  - [ ] SPEC-CORE-CAP-003

### Out of Scope
- [ ] Verify SPEC-CORE-CAP-003 remains disabled

## Definition of Done
- [ ] Confirm SPEC-CORE-CAP-003 is absent
`);
  fs.writeFileSync(path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak/phase-01.md'), `## Task 1: Core
Implements SPEC-CORE-REQ-001 and SPEC-NFR-SEC-001.

### Out of Scope
- [ ] Keep SPEC-CORE-CAP-003 out of MVP
`);
  await pinPlanSpecContext(checklistLeakDir, '.ai-factory/plans/ultra-leak');
  // Clear Extension Points Reserved so CAP-002 should remain reserved despite shared SPEC-NFR-SEC-001 in Task 1
  const ultraLeakIdx = path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak/index.md');
  fs.writeFileSync(
    ultraLeakIdx,
    fs.readFileSync(ultraLeakIdx, 'utf8').replace(/Extension Points Reserved:[^\n]+/, 'Extension Points Reserved: —'),
  );
  const leakAndExtTrace = await traceSpecs(checklistLeakDir);
  assert.equal(leakAndExtTrace.summary.leaked, 0,
    'Checkboxes under ### Out of Scope, negative parent bullets, or ## Definition of Done must not trigger leaked');
  assert.equal(leakAndExtTrace.capabilities.find(c => c.capId === 'SPEC-CORE-CAP-002')?.coverage, 'reserved',
    'Shared SPEC-NFR-SEC-001 must not mark [Backlog + extension point] capability as covered');

  const checkWithSupersededCtx = await checkSpecs(checklistLeakDir);
  assert.ok(
    !checkWithSupersededCtx.findings.some(f => f.file?.endsWith('02-retired.md') && (f.code === 'spec-unindexed-context' || f.code === 'spec-unknown-cap')),
    `checkSpecs must skip overview cross-checks on superseded context files, got: ${JSON.stringify(checkWithSupersededCtx.findings)}`,
  );

  //     (c) Superseded 00-overview.md must not populate ## Spec Context or report getSpecStatus.active=true
  const supOverviewDir = path.join(TEMP_DIR, 'superseded-overview-pin');
  fs.mkdirSync(path.join(supOverviewDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(supOverviewDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(supOverviewDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(supOverviewDir, '.ai-factory/specs/01-active.md'), `---
id: spec-active
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Active
`);
  fs.writeFileSync(path.join(supOverviewDir, '.ai-factory/plans/p.md'), '# Plan\n\n## Tasks\n- [ ] Task 1\n');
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
  fs.mkdirSync(path.join(noScopeDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(noScopeDir, '.ai-factory/specs/00-overview.md'), `---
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
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'invalid', '--json'], {
      cwd: scopedDir,
      encoding: 'utf8',
    });
  } catch (err) {
    badFormatExit = exitCodeFromError(err);
  }
  assert.equal(badFormatExit, 1, 'spec check --format invalid --json must reject invalid --format');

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
  fs.mkdirSync(path.join(symlinkPlanDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(symlinkPlanDir, '.ai-factory/plans'), { recursive: true });
  fs.mkdirSync(path.join(symlinkPlanDir, 'shared-plans'), { recursive: true });
  fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/specs/00-overview.md'), `---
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
    } catch {
      planSymlinkOk = false;
    }
    if (planSymlinkOk) {
      const symPlanCheck = await checkSpecs(symlinkPlanDir);
      assert.ok(
        symPlanCheck.findings.some(f => f.file === 'shared-plans/linked-plan.md' && f.code === 'spec-unpinned'),
        `In-project symlinked plan must be checked by checkSpecs, got: ${JSON.stringify(symPlanCheck.findings)}`,
      );
      assert.ok(
        !symPlanCheck.findings.some(f => f.file?.includes('outside-plan.md') || f.file?.includes('escaped.md')),
        'Escaping symlinked plan in plansDir must be skipped safely',
      );
      fs.symlinkSync(path.join(outsidePlanDir, 'outside-plan.md'), path.join(symlinkPlanDir, '.ai-factory/specs/09-escape.md'));
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, 'shared-plans/linked-plan.md'),
        /resolves via symlink outside project directory/,
        'pinPlanSpecContext must reject escaping symlink in specsDir',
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

  // Shared cross-cutting SPEC-NFR-* across multiple [MVP] CAPs must not cause false-positive coverage
  const sharedNfrDir = path.join(TEMP_DIR, 'shared-nfr-trace');
  fs.mkdirSync(path.join(sharedNfrDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(sharedNfrDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(sharedNfrDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-NFR-SEC-001\` | — | M1 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, SPEC-NFR-SEC-001\` | — | M2 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | TaxExt | \`[Backlog + extension point]\` | \`SPEC-BILLING-EXT-001, SPEC-BILLING-AC-002\` | \`TaxPort\` | Backlog |

## 6. Cross-Cutting NFRs
- \`SPEC-NFR-SEC-001\` [MVP]: THE SYSTEM SHALL validate inputs.
`);
  fs.writeFileSync(path.join(sharedNfrDir, '.ai-factory/specs/01-auth.md'), `---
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
  fs.writeFileSync(path.join(sharedNfrDir, '.ai-factory/specs/02-billing.md'), `---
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
  fs.writeFileSync(path.join(sharedNfrDir, '.ai-factory/specs/03-old-billing.md'), `---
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
  fs.writeFileSync(path.join(sharedNfrDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Auth\n- [ ] **M2** — Billing\n');
  fs.writeFileSync(path.join(sharedNfrDir, '.ai-factory/plans/auth-only.md'), `# Auth Plan

## 1. Tasks
- [ ] Task 1: Implement SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, and SPEC-NFR-SEC-001
`);
  const sharedNfrTrace = await traceSpecs(sharedNfrDir);
  assert.equal(sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage, 'covered',
    'SPEC-AUTH-CAP-001 referenced via indented REQ in ## 1. Tasks must be covered');
  assert.equal(sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage, 'partial',
    'Shared SPEC-NFR-SEC-001 in Auth plan must not mark unimplemented SPEC-BILLING-CAP-001 as covered');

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
  fs.mkdirSync(path.join(supOvCheckDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(supOvCheckDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(supOvCheckDir, '.ai-factory/specs/01-new.md'), `---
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
  fs.mkdirSync(path.join(allSupDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(allSupDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
  fs.writeFileSync(path.join(allSupDir, '.ai-factory/specs/00-overview.md'), `---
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

  // Pre-heading prose clears pending section tag, and empty section tag does not leak to following section
  const tagLeakDir = path.join(TEMP_DIR, 'section-tag-leak');
  fs.mkdirSync(path.join(tagLeakDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(tagLeakDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(tagLeakDir, '.ai-factory/specs/01-tag.md'), `---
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
  fs.writeFileSync(path.join(tagLeakDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Tag\n');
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
  fs.mkdirSync(path.join(tagLeakDir, '.ai-factory/plans'), { recursive: true });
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
    fs.symlinkSync(sharedUltraTarget, path.join(tagLeakDir, '.ai-factory/plans/linked-ultra'), 'dir');
    ultraDirSymlinkOk = true;
  } catch {
    ultraDirSymlinkOk = false;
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
  fs.mkdirSync(path.join(headingTraceDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(headingTraceDir, '.ai-factory/plans/u1'), { recursive: true });
  fs.writeFileSync(path.join(headingTraceDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(headingTraceDir, '.ai-factory/specs/01-h.md'), `---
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
  fs.writeFileSync(path.join(headingTraceDir, '.ai-factory/plans/u1/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Heading Trace
## Phase Index
1. [Phase 1](phase-01.md) — Tasks 1-2
`);
  fs.writeFileSync(path.join(headingTraceDir, '.ai-factory/plans/u1/phase-01.md'), `## Task 1: Implement SPEC-H-REQ-001 and SPEC-H-AC-001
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
  } catch {
    brokenSymlinkCreated = false;
  }
  if (brokenSymlinkCreated) {
    fs.writeFileSync(path.join(headingTraceDir, '.ai-factory/plans/broken-ref.md'), `# Broken Ref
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
  fs.writeFileSync(path.join(headingTraceDir, '.ai-factory/plans/escape-ref.md'), `# Escape Ref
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
  fs.mkdirSync(path.join(ctxNfrDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(ctxNfrDir, '.ai-factory/plans/u1'), { recursive: true });
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/specs/01-billing.md'), `---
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
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/plans/u1/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Numbered Phase Heading
## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/plans/u1/phase-01.md'), `## 1. Task: Implement charge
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
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/specs/00-overview.md'), `${fs.readFileSync(path.join(ctxNfrDir, '.ai-factory/specs/00-overview.md'), 'utf8')}| \`SPEC-BILLING-CAP-003\` | \`BILLING\` | Crypto | \`[Backlog]\` | — | — | Backlog |\n`);
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/plans/u1/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Numbered Phase Heading
## 1. Phase Index
1. [Phase 1](phase-01.md) — Task 1

## 5. Out of Scope
- [ ] Confirm SPEC-BILLING-CAP-003 is absent

## 6. Definition of Done
- [ ] Verify SPEC-BILLING-CAP-003 stays excluded
`);
  fs.writeFileSync(path.join(ctxNfrDir, '.ai-factory/plans/u1/phase-01.md'), `## 1. Task: Implement charge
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
  fs.mkdirSync(path.join(strictGhDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(strictGhDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(strictGhDir, '.ai-factory/specs/notes.md'), '# Unmarked legacy file\n');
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
  fs.mkdirSync(path.join(extOnlyDir, '.ai-factory/plans'), { recursive: true });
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
  fs.mkdirSync(path.join(preHeadingDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(preHeadingDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(preHeadingDir, '.ai-factory/specs/01-pre.md'), `---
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
  fs.writeFileSync(path.join(preHeadingDir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Pre\n');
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
  assert.match(
    JSON.parse(blockedRefreshRes.stdout).error,
    /Refusing to drop 2 spec reference\(s\)/,
    'Flagless spec pin refresh must explain the dropped refs and point to --prune',
  );
  const partialRefreshRes = await runSpecCliInProcess(scopedDir, ['pin', partialRefreshPlanRel, '--prune', '--json']);
  assert.equal(partialRefreshRes.status, 0);
  const partialRefreshOut = JSON.parse(partialRefreshRes.stdout);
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
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/plans/auth-plan.md'), `# Auth Plan

## Tasks
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
Plain prose paragraph at indent 0 mentioning SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002.
`);
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/plans/billing-plan.md'), `# Billing Plan

## Tasks
- [ ] Task 1: Implement SPEC-BILLING-REQ-001 and SPEC-BILLING-AC-001
  - Do not implement SPEC-AUTH-REQ-001
`);
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/plans/ultra-auth/index.md'), `<!-- aif:plan-mode:ultra -->
# Ultra Auth

## Phase Index
1. [Phase 1](phase-01.md) — Reset
`);
  fs.writeFileSync(path.join(review2Dir, '.ai-factory/plans/ultra-auth/phase-01.md'), `## Tasks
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
  assert.equal(unpinnedVerPlan?.versionStale, undefined, 'Unpinned plan entry must not set versionStale: true');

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
  fs.mkdirSync(path.join(auditFixDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(auditFixDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/ROADMAP.md'), '# Roadmap\n\n- [ ] **M1** — Core\n- [ ] **M2** — Next\n');
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/specs/01-core.md'), `---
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
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/plans/m1-plan.md'), `# M1 Plan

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
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: recommended\n');
  const recMissingM1 = await checkPlanSpecPins(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.equal(recMissingM1.status, 'pass', 'Non-standalone plan without Spec Context must not fail pin --check under recommended');

  // Under required policy, single-plan pin --check on PLAN.md & FIX_PLAN.md still passes, while m1-plan.md fails until pinned
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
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
  fs.mkdirSync(path.join(planWithoutSpecsDir, '.ai-factory/plans'), { recursive: true });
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
  fs.mkdirSync(path.join(badMetaDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(badMetaDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(badMetaDir, '.ai-factory/plans/p.md'), '# Plan\n\n## Tasks\n- [ ] T1\n');
  fs.writeFileSync(path.join(badMetaDir, '.ai-factory/specs/00-overview.md'), '---\nid: ov\ntype: spec\n---\n<!-- aif:spec-mode:modular -->\n# Ov\n');
  await assert.rejects(
    pinPlanSpecContext(badMetaDir, '.ai-factory/plans/p.md'),
    /missing a valid frontmatter status/,
    'pinPlanSpecContext must reject specs missing frontmatter status',
  );
  fs.writeFileSync(path.join(badMetaDir, '.ai-factory/specs/00-overview.md'), '---\nid: ov\ntype: spec\nstatus: accepted\n---\n<!-- aif:spec-mode:modular -->\n# Ov\n');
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
  fs.writeFileSync(path.join(supOverviewDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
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
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/plans/a-b.md'), '# AB\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001\n');
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/plans/a_b.md'), '# AB2\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001\n');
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
  fs.mkdirSync(path.join(review3Dir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(review3Dir, '.ai-factory/plans/ultra-leak'), { recursive: true });
  fs.writeFileSync(path.join(review3Dir, '.ai-factory/ROADMAP.md'), '- [ ] **M1** — Core\n');
  fs.writeFileSync(path.join(review3Dir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(review3Dir, '.ai-factory/specs/01-core.md'), `---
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
  } catch {
    // Windows without Developer Mode / sandboxed environment blocks symlink/junction creation.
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
  fs.mkdirSync(path.join(pinLineDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(pinLineDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(pinLineDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(pinLineDir, '.ai-factory/specs/01-core.md'), `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001\` | — |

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

  // (p) checkSpecs populates line numbers on open-questions, unindexed-context, AC broken-link, context-missing, malformed-table header,
  //     and findLineNumber skips HTML comments containing SPEC-* tokens above the real declaration
  const lineDiagDir = path.join(TEMP_DIR, 'line-diagnostics');
  fs.mkdirSync(path.join(lineDiagDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(lineDiagDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(lineDiagDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
  fs.writeFileSync(path.join(lineDiagDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(lineDiagDir, '.ai-factory/specs/01-core.md'), `---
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
    lineDiagReport.findings.find(f => f.code === code && (!fileSuffix || f.file?.endsWith(fileSuffix)));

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
  assertMatchesSchema(JSON.parse(lineDiagJsonRes.stdout), reportSchema.$defs.SpecCheckReport, reportSchema.$defs, 'SpecCheckReport.lineDiagnostics');

  // (r) parsePlanSpecContext ignores HTML-commented spec bullets inside ## Spec Context,
  //     and frontmatter graph findings report file & line
  const fmLineDir = path.join(TEMP_DIR, 'fm-graph-lines');
  fs.mkdirSync(path.join(fmLineDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(fmLineDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(fmLineDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  fs.writeFileSync(path.join(fmLineDir, '.ai-factory/specs/01-core.md'), `---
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
  fs.writeFileSync(path.join(fmLineDir, '.ai-factory/specs/02-old.md'), `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-old]
---
<!-- aif:spec-mode:modular -->
`);
  fs.writeFileSync(path.join(fmLineDir, '.ai-factory/plans/commented-ref.md'), `# Plan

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
  fs.mkdirSync(path.join(dupCycleDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(dupCycleDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(dupCycleDir, '.ai-factory/specs/01-a.md'), `---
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
  fs.writeFileSync(path.join(dupCycleDir, '.ai-factory/specs/02-b.md'), `---
id: spec-b
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-a]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-A-REQ-001\` [MVP]: Duplicate REQ.
`);
  fs.writeFileSync(path.join(dupCycleDir, '.ai-factory/specs/03-c.md'), `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  fs.writeFileSync(path.join(dupCycleDir, '.ai-factory/specs/04-d.md'), `---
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

  // (t) Inline <!-- aif:section:changelog --> and <!-- aif:section:contexts-map --> on localized H2 headings
  //     strip changelog and normalize contexts-map status in both shared.ts and spec-hash.mjs (ignoring backticked markers)
  const inlineHashSpecA = `---
id: spec-inline-hash
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## Контексты <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | draft |

## Заметка \`<!-- aif:section:changelog -->\`
- v1.0.0: Нормативный текст

## История изменений <!-- aif:section:changelog -->
- v1.0.0: Первоначальная версия
`;
  const inlineHashSpecB = `---
id: spec-inline-hash
type: spec
status: accepted
version: 1.0.1
---
<!-- aif:spec-mode:modular -->
## Контексты <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## Заметка \`<!-- aif:section:changelog -->\`
- v1.0.0: Нормативный текст

## История изменений <!-- aif:section:changelog -->
- v1.0.1: Обновлён только changelog
`;
  const inlineHashSpecC = inlineHashSpecB.replace('- v1.0.0: Нормативный текст', '- v1.0.0: Изменён нормативный текст');
  assert.equal(
    computeSpecHash(inlineHashSpecA),
    computeSpecHash(inlineHashSpecB),
    'Inline <!-- aif:section:changelog --> and <!-- aif:section:contexts-map --> must be ignored/normalized during hashing',
  );
  assert.equal(
    computeSpecHash(inlineHashSpecA),
    computeRefSpecHash(inlineHashSpecA),
    'shared.ts and spec-hash.mjs must match on inline heading section markers',
  );
  assert.equal(
    computeRefSpecHash(inlineHashSpecA),
    computeRefSpecHash(inlineHashSpecB),
    'spec-hash.mjs must match across inline changelog and contexts-map updates',
  );
  assert.notEqual(
    computeSpecHash(inlineHashSpecA),
    computeSpecHash(inlineHashSpecC),
    'Backticked <!-- aif:section:changelog --> on H2 heading must NOT strip normative section body',
  );

  // (u) findLineNumber strips BOM and prefers declaration lines (| `SPEC-...` / - `SPEC-...`) over earlier prose mentions
  const declLineDir = path.join(TEMP_DIR, 'decl-line-preference');
  fs.mkdirSync(path.join(declLineDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(declLineDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  fs.writeFileSync(path.join(declLineDir, '.ai-factory/specs/01-core.md'), `\uFEFF---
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
  fs.mkdirSync(path.join(mixedCaseMsDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(mixedCaseMsDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(mixedCaseMsDir, '.ai-factory/specs/00-overview.md'), `---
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
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Logout | \`[MVP]\` | \`SPEC-CORE-REQ-002, SPEC-CORE-AC-002\` | — | m1 |
`);
  fs.writeFileSync(path.join(mixedCaseMsDir, '.ai-factory/specs/01-core.md'), `---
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
  fs.mkdirSync(path.join(parseGuardDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(parseGuardDir, '.ai-factory/specs/00-overview.md'), `---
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

  fs.writeFileSync(path.join(parseGuardDir, '.ai-factory/specs/00-overview.md'), `---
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

  fs.writeFileSync(path.join(parseGuardDir, '.ai-factory/specs/00-overview.md'), `---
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

  fs.writeFileSync(path.join(parseGuardDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.mkdirSync(path.join(dupCtxDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(dupCtxDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(dupCtxDir, '.ai-factory/specs/00-overview.md'), `---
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

  const unknownFailOn = await runSpecCliInProcess(parseGuardDir, ['check', '--fail-on', 'not-a-code', '--json']);
  assert.ok(
    unknownFailOn.stderr.includes('unknown --fail-on finding code'),
    `Unknown --fail-on codes must warn on stderr, got: ${unknownFailOn.stderr}`,
  );

  // An existing but empty Bounded Contexts Map must not fall back to the whole overview.
  const ctxMapDir = path.join(TEMP_DIR, 'empty-contexts-map');
  fs.mkdirSync(path.join(ctxMapDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(ctxMapDir, '.ai-factory/specs/00-overview.md'), `---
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

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  fs.writeFileSync(path.join(ctxMapDir, '.ai-factory/specs/01-auth.md'), `---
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
  fs.mkdirSync(path.join(affectsDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(affectsDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(affectsDir, '.ai-factory/specs/01-legacy.md'), `---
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
  fs.mkdirSync(path.join(draftPolicyDir, '.ai-factory/specs'), { recursive: true });
  fs.mkdirSync(path.join(draftPolicyDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(draftPolicyDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
  fs.writeFileSync(path.join(draftPolicyDir, '.ai-factory/specs/00-overview.md'), `---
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
  fs.writeFileSync(path.join(draftPolicyDir, '.ai-factory/specs/01-draft.md'), `---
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
  fs.mkdirSync(path.join(metadataGuardDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(metadataGuardDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map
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
  fs.writeFileSync(path.join(metadataGuardDir, '.ai-factory/specs/01-auth.md'), `---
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
  fs.writeFileSync(path.join(metadataGuardDir, '.ai-factory/specs/nested/10-nested.md'), `---
id: spec-nested
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Nested
`);
  fs.writeFileSync(path.join(metadataGuardDir, '.ai-factory/plans/guard-plan.md'), `# Guard Plan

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
  assert.ok(!hasFinding('spec-orphan-requirement', f => f.id === 'SPEC-AUTH-REQ-002'),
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
  fs.writeFileSync(path.join(badPathDir, '.ai-factory/config.yaml'), 'paths:\n  specs: .ai-factory/config.yaml\n');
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
  assert.ok(
    implementSkill.includes('Bash(ai-factory spec *)') && implementSkill.includes('Bash(node *spec-hash.mjs*)'),
    'aif-implement must authorize spec hashing (ai-factory spec / spec-hash.mjs)',
  );

  if (process.platform === 'win32') {
    const specHashCliLower = path.join(ROOT_DIR, 'skills/aif-roadmap/references/spec-hash.mjs').toLowerCase();
    const specHashCaseOut = JSON.parse(execFileSync(process.execPath, [
      specHashCliLower, '--json', '.ai-factory/specs/00-overview.md',
    ], { cwd: metadataGuardDir, encoding: 'utf8' }));
    assert.equal(specHashCaseOut.status, 'ok',
      'spec-hash.mjs must run when invoked through a differently-cased Windows path');
  }

  const statusPlainDir = path.join(TEMP_DIR, 'status-no-version');
  fs.mkdirSync(path.join(statusPlainDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(statusPlainDir, '.ai-factory/specs/00-overview.md'), `---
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

  fs.mkdirSync(path.join(statusPlainDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(path.join(statusPlainDir, '.ai-factory/plans/pin-plan.md'), `# Pin Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const statusPinCheck = await checkSpecs(statusPlainDir);
  assert.ok(statusPinCheck.findings.some(f => f.code === 'spec-pin-missing-version'),
    `spec check must surface pinned specs without a version, got: ${JSON.stringify(statusPinCheck.findings)}`);

  console.log('aif-roadmap ultra spec structural, packaging, CLI spec-hash/check, and audit-artifacts regressions passed.');
} finally {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
}
