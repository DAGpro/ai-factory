#!/usr/bin/env node
// Regression coverage for /aif-spec installation, rendering, reference uniqueness,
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

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-spec-test-'));

const SPEC_REFS = [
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
  const specEntrypoint = read('skills/aif-spec/SKILL.md');
  const specLines = specEntrypoint.split(/\r?\n/).length;
  assert.ok(specLines <= 500, `skills/aif-spec/SKILL.md must be <= 500 lines (got ${specLines})`);
  assert.ok(specEntrypoint.includes('## Runtime-aware questions'), 'aif-spec must include Runtime-aware questions');
  assert.ok(specEntrypoint.includes('.ai-factory/skill-context/aif-spec/SKILL.md'), 'aif-spec must load individual skill context');
  assert.ok(specEntrypoint.includes('global-skill-context.md'), 'aif-spec must load global-skill-context.md');
  assert.ok(!specEntrypoint.includes('build-skill-context.md'), 'aif-spec must NOT belong to build-skill-context.md');
  assert.ok(specEntrypoint.includes('<!-- aif:spec-mode:modular -->'), 'aif-spec must enforce legacy paths.specs marker check');
  assert.ok(specEntrypoint.includes('WebSearch') && specEntrypoint.includes('WebFetch'),
    'aif-spec must declare WebSearch/WebFetch for domain benchmarking');
  assert.ok(specEntrypoint.includes('Anti-Anchoring Rule') && specEntrypoint.includes('unverified structural hypotheses'),
    'aif-spec must enforce domain benchmarking and non-authoritative ARCHITECTURE.md example folders');
  assert.ok(specEntrypoint.includes('Intent & Scope Gate') && specEntrypoint.includes('System Requirements & Solution Options Matrix'),
    'aif-spec must disambiguate broad prompts before benchmarking and synthesize system solution options');
  assert.ok(specEntrypoint.includes('Fast-Track Discovery') && specEntrypoint.includes('Mode 6') && specEntrypoint.includes('promote'),
    'aif-spec must support adaptive fast-track discovery and interactive backlog promotion (Mode 6)');
  assert.ok(specEntrypoint.includes('without `<target>`') && specEntrypoint.includes('Runtime-aware questions'),
    'aif-spec must disambiguate bare update without target instead of silently promoting');
  const specMethodology = read('skills/aif-spec/references/SPEC-METHODOLOGY.md');
  assert.ok(specMethodology.includes('Anti-Anchoring') && specMethodology.includes('Separate Facts from Setup Hypotheses') && specMethodology.includes('Fast-Track Discovery'),
    'SPEC-METHODOLOGY.md must document pre-spec benchmarking, hypothesis boundaries, and fast-track discovery');
  assert.ok(specMethodology.includes('Intent & Ambition Disambiguation')
    && specMethodology.includes('Delivery & Ownership Model')
    && specMethodology.includes('Deployment & Scaling Topology')
    && specMethodology.includes('Feasibility Check'),
    'SPEC-METHODOLOGY.md must separate delivery from scaling topology and enforce ops feasibility checks');
  const specTemplates = read('skills/aif-spec/references/SPEC-TEMPLATES.md');
  assert.ok(specTemplates.includes('Market Landscape & Competitor Pain-Point Matrix')
    && specTemplates.includes('System Requirements & Solution Options Matrix'),
    'SPEC-TEMPLATES.md must include market pain-point and system solution options matrices in 00-overview.md');
  assert.ok(!specTemplates.includes('00-sequence.md') && !specEntrypoint.includes('00-sequence.md'),
    'aif-spec must feed into ROADMAP.md via /aif-roadmap without maintaining a separate 00-sequence.md');
  assert.ok(!specTemplates.includes('Target Stage') && !specTemplates.includes('[Stage ID or TBD]'),
    'SPEC-TEMPLATES.md must not retain removed 00-sequence Target Stage placeholders');
  assert.ok(specTemplates.includes('Target Milestone'),
    'SPEC-TEMPLATES.md Master Scope Register must align with Target Milestone');
  const specUpdate = read('skills/aif-spec/references/SPEC-UPDATE-AND-AUDIT.md');
  assert.ok(specUpdate.includes('Interactive Backlog Promotion (`promote`)') && specUpdate.includes('Target Milestone'),
    'SPEC-UPDATE-AND-AUDIT.md must document interactive backlog promotion into Target Milestone');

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
  for (const ref of SPEC_REFS) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'skills/aif-spec/references', ref)), `Missing reference: ${ref}`);
    assert.deepEqual(refOwners.get(ref), ['aif-spec'], `Reference ${ref} must be uniquely owned by aif-spec`);
  }

  // 2. CLI transformer metadata and Antigravity rules
  assert.ok(WORKFLOW_SKILLS.has('aif-spec'), 'WORKFLOW_SKILLS must include aif-spec');
  const hint = getSkillHint('aif-spec');
  assert.ok(hint && hint !== 'AI Factory workflow skill', `aif-spec must have a dedicated skill hint (got: ${hint})`);
  assert.ok(getGuardrailsRuleContent().includes('/aif-spec'), 'Antigravity guardrails rule must reference /aif-spec');
  assert.ok(getConventionsRuleContent().includes('aif-spec/'), 'Antigravity conventions rule must reference aif-spec/');

  // 3. Multi-agent installation and command rendering
  const agentExpectations = [
    { agentId: 'claude', skillPath: ['.claude', 'skills', 'aif-spec', 'SKILL.md'], refDir: ['.claude', 'skills', 'aif-spec', 'references'], prefix: '/aif-' },
    { agentId: 'antigravity', skillPath: ['.agents', 'skills', 'aif-spec', 'SKILL.md'], refDir: ['.agents', 'skills', 'aif-spec', 'references'], prefix: '/aif-' },
    { agentId: 'codex', skillPath: ['.codex', 'skills', 'aif-spec', 'SKILL.md'], refDir: ['.codex', 'skills', 'aif-spec', 'references'], prefix: '$aif-' },
    { agentId: 'kilocode', skillPath: ['.kilocode', 'workflows', 'aif-spec.md'], refDir: ['.kilocode', 'workflows', 'references'], prefix: '/aif:' },
    { agentId: 'qwen', skillPath: ['.qwen', 'skills', 'aif-spec', 'SKILL.md'], refDir: ['.qwen', 'skills', 'aif-spec', 'references'], prefix: '/skills aif-' },
  ];

  for (const { agentId, skillPath, refDir, prefix } of agentExpectations) {
    const agent = getAgentConfig(agentId);
    const projectDir = path.join(TEMP_DIR, `install-${agentId}`);
    const installed = await installSkills({
      projectDir,
      skillsDir: agent.skillsDir,
      skills: ['aif-spec'],
      agentId,
    });
    assert.deepEqual(installed, ['aif-spec'], `${agentId}: installSkills must report aif-spec`);
    const renderedSkill = fs.readFileSync(path.join(projectDir, ...skillPath), 'utf8');
    assert.ok(renderedSkill.includes(`${prefix}plan`), `${agentId}: rendered SKILL must rewrite skill prefixes to ${prefix}`);
    for (const ref of SPEC_REFS) {
      const targetRef = path.join(projectDir, ...refDir, ref);
      assert.ok(fs.existsSync(targetRef), `${agentId}: missing rendered reference ${ref}`);
      const refContent = fs.readFileSync(targetRef, 'utf8');
      if (agentId === 'codex' || agentId === 'kilocode' || agentId === 'qwen') {
        assert.ok(refContent.includes(`${prefix}plan`) || refContent.includes(`${prefix}spec`),
          `${agentId}: reference ${ref} must render ${prefix} command prefixes`);
      }
    }
  }

  // 4. Cross-skill contracts and gate schema stability
  const planSkill = read('skills/aif-plan/SKILL.md');
  assert.ok(planSkill.includes('workflow.spec_policy'), 'aif-plan must honor workflow.spec_policy');
  assert.ok(planSkill.includes('ERROR [spec-gap]'), 'aif-plan must enforce No-Silent-Assumptions Gate');
  assert.ok(planSkill.includes('blocked_external'), 'aif-plan must return blocked_external in HANDOFF_MODE=1 on spec gap');
  assert.ok(planSkill.includes('## Spec Context'), 'aif-plan must emit ## Spec Context');
  assert.ok(planSkill.includes('normalizing `CRLF` line endings to `LF`'),
    'aif-plan must normalize CRLF to LF before computing ## Spec Context SHA256');

  const improveSkill = read('skills/aif-improve/SKILL.md');
  assert.ok(improveSkill.includes('## Spec Context'), 'aif-improve must preserve ## Spec Context');
  assert.ok(improveSkill.includes('WARN [spec-drift]'), 'aif-improve must detect spec drift');
  assert.ok(improveSkill.includes('normalizing `CRLF` line endings to `LF`'),
    'aif-improve must normalize CRLF to LF before checking ## Spec Context SHA256');

  const implementDiscovery = read('skills/aif-implement/references/IMPLEMENT-DISCOVERY.md');
  const implementCompletion = read('skills/aif-implement/references/IMPLEMENT-COMPLETION.md');
  const implementTask = read('skills/aif-implement/references/IMPLEMENT-TASK.md');
  assert.ok(implementDiscovery.includes('WARN [spec-drift]') && implementDiscovery.includes('CRLF → LF'),
    'aif-implement must check spec drift with CRLF -> LF normalization');
  assert.ok(implementCompletion.includes('Keep `paths.specs` strictly read-only'),
    'aif-implement completion must keep paths.specs read-only');
  assert.ok(implementTask.includes('ERROR [spec-gap]') && implementTask.includes('blocked_external'),
    'aif-implement must halt with blocked_external on spec-gap');

  const verifySkill = read('skills/aif-verify/SKILL.md');
  const verifyOwnership = read('skills/aif-verify/references/CONTEXT-GATES-AND-OWNERSHIP.md');
  const verifyConsistency = read('skills/aif-verify/references/VERIFY-CONSISTENCY.md');
  assert.ok(verifyOwnership.includes('| `aif-spec`'), 'aif-verify ownership table must include aif-spec');
  assert.ok(verifyOwnership.includes('Spec Gate'),
    'aif-verify context gates must define Spec Gate');
  assert.ok(verifySkill.includes('fast`/`fix') && verifyOwnership.includes('fast`/`fix'),
    'aif-verify strict spec_policy: required must exempt standalone fast/fix plans without ## Spec Context');
  assert.ok(verifyConsistency.includes('[Out of Scope]') && verifyConsistency.includes('CRLF → LF'),
    'aif-verify consistency must check [Out of Scope] leakage and LF-normalized spec SHA256');
  assert.ok(read('skills/aif-roadmap/SKILL.md').includes('paths.specs'),
    'aif-roadmap must read paths.specs when generating ROADMAP.md');
  assert.ok(read('skills/aif-review/SKILL.md').includes('paths.specs'),
    'aif-review must check paths.specs in context gates');
  assert.ok(verifyOwnership.includes('suggested_next.command: null') && verifyConsistency.includes('suggested_next.command: null'),
    'aif-verify must preserve suggested_next.command allowlist via null when routing to /aif-spec');

  const gateContract = read('skills/aif-verify/references/GATE-RESULT-CONTRACT.md');
  assert.ok(!gateContract.includes('"/aif-spec"'), 'GATE-RESULT-CONTRACT allowlist must remain untouched');

  // 5. Subagent parity (Claude, Antigravity, Codex) for core spec-consuming workflows
  const LOG_FIX = process.env.LOG_LEVEL === 'debug' || Boolean(process.env.DEBUG_FIX);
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
    if (LOG_FIX) console.log('[FIX] Checking subagent paths.specs parity:', rel);
    assert.ok(read(rel).includes('paths.specs'), `${rel} must reference paths.specs`);
  }
  assert.ok(read('subagents/claude/agents/plan-coordinator.md').includes('spec-gap')
    && read('subagents/claude/agents/plan-coordinator.md').includes('spec-missing'),
    'claude plan-coordinator must propagate spec-gap and spec-missing blockers');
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

  console.log('aif-spec lifecycle, rendering, traceability, and audit-artifacts regressions passed.');
} finally {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
}
