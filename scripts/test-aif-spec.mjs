#!/usr/bin/env node
// Regression coverage for /aif-roadmap ultra spec lifecycle, rendering, reference uniqueness,
// config schema, downstream contracts, subagent parity, and audit-artifacts compatibility.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSkills } from '../dist/core/installer.js';
import { getAgentConfig } from '../dist/core/agents.js';
import { WORKFLOW_SKILLS } from '../dist/core/transformer.js';
import { getConventionsRuleContent, getGuardrailsRuleContent } from '../dist/core/transformers/antigravity.js';
import { getSkillHint } from '../dist/cli/wizard/skill-hints.js';
import {
  checkSpecs,
  computeSpecHash,
  getSpecStatus,
  isActiveSpecContent,
  isInsideProject,
  normalizeSpecForHash,
  parseSpecFrontmatter,
  pinPlanSpecContext,
  traceSpecs,
} from '../dist/core/spec.js';
import { computeSpecHash as computeRefSpecHash, normalizeSpecForHash as normalizeRefSpecForHash } from '../skills/aif-roadmap/references/spec-hash.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-spec-test-'));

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
  const overviewHash = hashJson.files.find(f => f.file.endsWith('00-overview.md')).sha256;
  const authHash = hashJson.files.find(f => f.file.endsWith('01-auth.md')).sha256;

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
    checkFailedCode = err.status ?? 1;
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
    .replace('\n', '\r\n');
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

  // 9. Golden template instantiation test: SPEC-TEMPLATES.md templates must pass spec check --strict
  const templateBlocks = [...specTemplates.matchAll(/```markdown\r?\n([\s\S]*?)```/g)].map(m => m[1]);
  assert.ok(templateBlocks.length >= 3, 'SPEC-TEMPLATES.md must contain overview, context, and roadmap templates');
  const instantiateTemplate = (raw) => raw
    .replaceAll('<CTX>', 'CORE')
    .replaceAll('<context-slug>', 'core')
    .replaceAll('01-ctx.md', '01-core.md')
    .replaceAll('`CTX`', '`CORE`')
    .replaceAll('YYYY-MM-DD', '2026-12-05')
    .replaceAll('status: draft', 'status: accepted')
    .replaceAll('`draft`', '`accepted`')
    .replaceAll('affects: []', 'affects: [spec-core]')
    .replaceAll('[Milestone or TBD]', 'Core Milestone')
    .replace('- [None, or explicit unresolved items blocking `status: accepted`]', '- None');

  const goldenDir = path.join(TEMP_DIR, 'golden-template-fixture');
  fs.mkdirSync(path.join(goldenDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(goldenDir, '.ai-factory/specs/00-overview.md'), instantiateTemplate(templateBlocks[0]));
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/specs/01-core.md'),
    `${instantiateTemplate(templateBlocks[1])}\n`,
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
Covers SPEC-AUTH-AC-001.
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

  // spec trace detects covered (CAP-001), partial (CAP-002), extCovered (CAP-003), deferred (CAP-004)
  const traceReport = await traceSpecs(tracePinDir);
  assert.equal(traceReport.summary.mvpCovered, 1);
  assert.equal(traceReport.summary.mvpPartial, 1);
  assert.equal(traceReport.summary.extCovered, 1);
  assert.equal(traceReport.summary.extReserved, 0);
  assert.equal(traceReport.summary.leaked, 0);

  // Removing EXT from Extension Points Reserved shifts CAP-003 to extReserved
  fs.writeFileSync(
    indexPath,
    fs.readFileSync(indexPath, 'utf8')
      .replace(/Extension Points Reserved:[^\n]+/, 'Extension Points Reserved: —'),
  );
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
    traceStrictStatus = err.status ?? 1;
  }
  assert.equal(traceStrictStatus, 1, 'spec trace --strict must exit 1 when an MVP capability is partial/uncovered');

  // Adding a negative/risk mention of SPEC-AUTH-CAP-004 outside task implementation must NOT trigger leaked
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md'),
    `## Task 1: Implement login
Covers SPEC-AUTH-AC-001.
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
  assert.ok(scopedPin.specContextBlock.includes('In-Scope Requirements: SPEC-AUTH-CAP-001\n'),
    `--context auth must scope In-Scope Requirements to AUTH only, got:\n${scopedPin.specContextBlock}`);
  assert.ok(scopedPin.specContextBlock.includes('Extension Points Reserved: SPEC-AUTH-EXT-001\n'),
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
  const repinBilling = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
    contexts: ['billing'],
  });
  assert.ok(repinBilling.specContextBlock.includes('In-Scope Requirements: SPEC-BILLING-CAP-001\n'),
    `Re-pinning with --context billing must refresh In-Scope Requirements, got:\n${repinBilling.specContextBlock}`);
  assert.ok(repinBilling.specContextBlock.includes('Extension Points Reserved: SPEC-BILLING-EXT-001\n'),
    `Re-pinning with --context billing must refresh Extension Points Reserved, got:\n${repinBilling.specContextBlock}`);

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

  // Non-checkbox bullet inside ## Tasks + shared SPEC-NFR-SEC-001 must cover CAP-001 without leaking CAP-003,
  // and localized ## Задача 1 heading in ultra phase must be scanned.
  fs.writeFileSync(path.join(traceFixDir, '.ai-factory/plans/empty-pinned.md'), `# Full Plan

## Tasks
- [ ] Task 1: Enforce security logging
  - Implements SPEC-NFR-SEC-001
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
    requiredTraceStatus = err.status ?? 1;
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
      identityPin.specContextBlock.includes('In-Scope Requirements: SPEC-IDENTITY-CAP-001\n'),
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
    unknownTraceStrictStatus = err.status ?? 1;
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

  //     (d) CLI --format invalid --json rejects invalid format; already-up-to-date pin reports cleanly
  let badFormatExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'invalid', '--json'], {
      cwd: scopedDir,
      encoding: 'utf8',
    });
  } catch (err) {
    badFormatExit = err.status ?? 1;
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
- [ ] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-NFR-SEC-001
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
  let emptyCtxExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'pin', identityPlanRel, '--context', '', '--dry-run'], {
      cwd: scopedDir,
      encoding: 'utf8',
    });
  } catch (err) {
    emptyCtxExit = err.status ?? 1;
  }
  assert.equal(emptyCtxExit, 1, 'spec pin --context "" must fail with exit code 1');

  let emptySpecsExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'pin', identityPlanRel, '--specs', '', '--dry-run'], {
      cwd: scopedDir,
      encoding: 'utf8',
    });
  } catch (err) {
    emptySpecsExit = err.status ?? 1;
  }
  assert.equal(emptySpecsExit, 1, 'spec pin --specs "" must fail with exit code 1');

  // Pre-heading prose clears pending section tag, and empty section tag does not leak to following section
  const tagLeakDir = path.join(TEMP_DIR, 'section-tag-leak');
  fs.mkdirSync(path.join(tagLeakDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(tagLeakDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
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
  const ghNoticeOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'check', '--dir', 'specs%100', '--format', 'github',
  ], { cwd: tagLeakDir, encoding: 'utf8' });
  assert.ok(ghNoticeOut.includes('::notice title=spec-check::PASS (specs%25100): 1 context(s) verified.'),
    `GitHub notice must escape % in specsDir, got: ${ghNoticeOut}`);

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
  let emptyFormatExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', ''], {
      cwd: headingTraceDir,
      encoding: 'utf8',
    });
  } catch (err) {
    emptyFormatExit = err.status ?? 1;
  }
  assert.equal(emptyFormatExit, 1, 'spec check --format "" must fail with exit code 1');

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
Covers SPEC-BILLING-REQ-001 and SPEC-BILLING-NFR-001 without checkboxes.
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
Covers SPEC-BILLING-REQ-001 and SPEC-BILLING-NFR-001 without checkboxes.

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
  let strictGhExit = 0;
  let strictGhOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'github', '--strict'], {
      cwd: strictGhDir,
      encoding: 'utf8',
    });
  } catch (err) {
    strictGhExit = err.status ?? 1;
    strictGhOut = err.stdout ?? '';
  }
  assert.equal(strictGhExit, 1, 'spec check --format github --strict must exit 1 on warning findings');
  assert.ok(
    strictGhOut.includes('::error file=.ai-factory/specs/notes.md,title=spec-unmarked-file::'),
    `spec check --format github --strict must promote warnings to ::error annotations, got: ${strictGhOut}`,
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
  let emptyDirExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--dir', ''], {
      cwd: ctxNfrDir,
      encoding: 'utf8',
    });
  } catch (err) {
    emptyDirExit = err.status ?? 1;
  }
  assert.equal(emptyDirExit, 1, 'spec check --dir "" must fail explicitly instead of scanning project root');

  const preHeadingDir = path.join(TEMP_DIR, 'pre-heading-section-tag');
  fs.mkdirSync(path.join(preHeadingDir, '.ai-factory/specs'), { recursive: true });
  fs.writeFileSync(path.join(preHeadingDir, '.ai-factory/specs/00-overview.md'), `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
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
  const partialRefreshOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', partialRefreshPlanRel, '--json',
  ], { cwd: scopedDir, encoding: 'utf8' }));
  assert.deepEqual(
    partialRefreshOut.skipped,
    [
      { file: '.ai-factory/specs/03-legacy.md', reason: 'superseded' },
      { file: '.ai-factory/specs/99-removed.md', reason: 'missing-or-inactive' },
    ],
    `Flagless spec pin refresh must report skipped superseded/missing refs, got: ${JSON.stringify(partialRefreshOut.skipped)}`,
  );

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

  let conflictFormatExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json', '--format', 'github'], {
      cwd: singularPlanDir,
      encoding: 'utf8',
    });
  } catch (err) {
    conflictFormatExit = err.status ?? 1;
  }
  assert.equal(conflictFormatExit, 1, 'spec check --json --format github must reject conflicting output format flags');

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
### Task 1: Implement SPEC-SING-REQ-001
Details without repeating REQ ID.

### Task 2: Do not implement SPEC-SING-CAP-002
Guardrail only.
`);
  const h3Trace = await traceSpecs(singularPlanDir);
  assert.equal(h3Trace.summary.mvpCovered, 1, 'H3 task heading inside ## Tasks must count toward MVP coverage');
  assert.equal(h3Trace.summary.leaked, 0, 'Negative H3 task heading must not trigger leaked');

  let emptyPositionalErr = '';
  let emptyPositionalExit = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', ''], {
      cwd: singularPlanDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    emptyPositionalExit = err.status ?? 1;
    emptyPositionalErr = err.stderr ?? '';
  }
  assert.equal(emptyPositionalExit, 1, 'spec check "" must fail with exit code 1');
  assert.ok(
    emptyPositionalErr.includes('Specification directory argument must be non-empty.'),
    `Empty positional specsDir must not blame --dir, got: ${emptyPositionalErr}`,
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

  console.log('aif-roadmap ultra spec structural, packaging, CLI spec-hash/check, and audit-artifacts regressions passed.');
} finally {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
}
