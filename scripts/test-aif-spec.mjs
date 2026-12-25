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
import { assertMatchesSchema, assertSkillAuthorizesSpecTooling, createSpecCliRunner, ensurePlansDir, ensureSpecProject, ensureSpecsDir, expectFinding, expectNoFinding, findFinding, findingsOf, parseCliJson, withContextGuards, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } from './spec-test-helpers.mjs';
import { runPart1 } from './spec-tests/01-structure-and-contracts.mjs';
import { runPart2 } from './spec-tests/02-pin-and-trace.mjs';
import { runPart3 } from './spec-tests/03-review-regressions.mjs';
import { runPart4 } from './spec-tests/04-audit-fixes-and-impact.mjs';
import { runPart5 } from './spec-tests/05-comprehensive-audit-fixes.mjs';
import { runPart6 } from './spec-tests/06-scope-and-metadata-checks.mjs';
import { runPart7 } from './spec-tests/07-review-audit-regressions.mjs';
import { runPart8 } from './spec-tests/08-audit-and-review-fixes.mjs';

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
  parsePlanSpecContext,
  parseSpecFrontmatter,
  pinPlanSpecContext,
  resolveSpecInputPath,
  resolveSpecProjectRoot,
  SPEC_FINDING_CODES,
  SPEC_PIN_WARNING_CODES,
  SPEC_TRACE_WARNING_CODES,
  traceSpecs,
} = await import('../dist/core/spec.js');
const { findLineNumber, extractDeclaredSpecIds, extractSectionsOutsideFences, extractSpecTokens, findSection, findMalformedAcceptanceCriteriaRows, parseAcceptanceCriteriaRows, countOpenQuestions, readPlanAndPhaseTokens, SPEC_ID_EXACT_RE, isAcId, isCapId, isExtId } = await import('../dist/core/spec/shared.js');
const { parseRoadmapMilestones, resolveRoadmapMilestone } = await import('../dist/core/spec/roadmap.js');
const { evaluateSpecCheckGate } = await import('../dist/core/spec/check.js');

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-spec-test-'));

function exitCodeFromError(err) {
  if (!err || typeof err !== 'object') throw err;
  if (err.signal) assert.fail(`Command was terminated by signal ${err.signal}`);
  if (typeof err.status !== 'number') throw err;
  return err.status;
}

const ROADMAP_REFS = [
  'ROADMAP-REGULAR.md',
  'ROADMAP-FORMAT.md',
  'SPEC-METHODOLOGY.md',
  'SPEC-NFR-AND-LIFECYCLES.md',
  'SPEC-EARS-AND-GWT.md',
  'SPEC-TEMPLATES.md',
  'SPEC-UPDATE-AND-AUDIT.md',
  'SPEC-RESEARCH-HANDOFF.md',
];

function read(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

try {
  const ctx = {
    // Runner locals and fixtures
    ROOT_DIR, TEMP_DIR, ROADMAP_REFS, WORKFLOW_SKILLS, Command,
    cliPath: path.join(ROOT_DIR, 'dist/cli/index.js'),
    runSpecCliInProcess: createSpecCliRunner({ Command, registerSpecCommands }),
    read, exitCodeFromError,
    // Assertions and test helpers
    assert, assertMatchesSchema, assertSkillAuthorizesSpecTooling, createSpecCliRunner,
    expectFinding, expectNoFinding, findFinding, findingsOf, parseCliJson,
    ensurePlansDir, ensureSpecProject, ensureSpecsDir,
    writeConfig, writePlanFile, writeRoadmap, writeSpecFile,
    // Node and package imports
    execFileSync, fs, os, path, spawnSync,
    getAgentConfig, getConventionsRuleContent, getGuardrailsRuleContent, getSkillHint, installSkills,
    // Core spec API
    SPEC_FINDING_CODES, SPEC_ID_EXACT_RE, SPEC_PIN_WARNING_CODES, SPEC_TRACE_WARNING_CODES,
    analyzeSpecImpact, checkPlanSpecPins, checkSpecs, computeSpecHash, countOpenQuestions, evaluateSpecCheckGate,
    extractDeclaredSpecIds, extractSectionsOutsideFences, extractSpecTokens, findLineNumber, findSection,
    findMalformedAcceptanceCriteriaRows, getSpecStatus, isActiveSpecContent, isAcId, isCapId, isExtId,
    isInsideProject, normalizeSpecForHash, parseAcceptanceCriteriaRows, parsePlanSpecContext,
    parseRoadmapMilestones, parseSpecFrontmatter, pinPlanSpecContext, readPlanAndPhaseTokens,
    registerSpecCommands, resolveRoadmapMilestone, resolveSpecInputPath, resolveSpecProjectRoot, traceSpecs,
  };
  const guardedCtx = withContextGuards(ctx);
  await runPart1(guardedCtx);
  const { scopedDir } = await runPart2(guardedCtx);
  await runPart3(guardedCtx, { scopedDir });
  await runPart4(guardedCtx);
  await runPart5(guardedCtx);
  await runPart6(guardedCtx);
  await runPart7(guardedCtx);
  await runPart8(guardedCtx);
} finally {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
}
