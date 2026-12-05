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
  isActiveSpecContent,
  isInsideProject,
  normalizeSpecForHash,
  parseSpecFrontmatter,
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
    `${instantiateTemplate(templateBlocks[1])}\n`
      .replace('`SPEC-CORE-AC-001` | `SPEC-CORE-REQ-001`', '`SPEC-CORE-AC-001` | `SPEC-CORE-REQ-001`'),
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

  console.log('aif-roadmap ultra spec structural, packaging, CLI spec-hash/check, and audit-artifacts regressions passed.');
} finally {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
}
