// Fixtures shared by more than one spec test part. Every consumer builds its own copy under a
// distinct directory name, so parts stay independent of execution order.

/**
 * Spec project with AUTH + BILLING contexts used by the review/impact/changelog regressions.
 */
export function createReview2Dir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecsDir, fs, path, writeRoadmap, writeSpecFile } = ctx;
  const review2Dir = path.join(TEMP_DIR, dirName);
  ensureSpecsDir(review2Dir);
  fs.mkdirSync(path.join(review2Dir, '.ai-factory/plans/ultra-auth'), { recursive: true });
  writeRoadmap(review2Dir, '- [ ] **M1** — Core\n');
  writeSpecFile(review2Dir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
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
  writeSpecFile(review2Dir, '01-auth.md', `---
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
  writeSpecFile(review2Dir, '02-billing.md', `---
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
  return review2Dir;
}

/**
 * Overview with a malformed Contexts Map / Scope Register used to check line-number
 * diagnostics on open-questions, unindexed-context, AC broken-link, context-missing,
 * malformed-table header, and SPEC tokens inside HTML comments.
 */
export function createLineDiagDir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecProject, path, writeConfig, writeSpecFile } = ctx;
  const lineDiagDir = path.join(TEMP_DIR, dirName);
  ensureSpecProject(lineDiagDir);
  writeConfig(lineDiagDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(lineDiagDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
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
  return lineDiagDir;
}

/**
 * Rich spec/plan fixture (overview + contexts, ultra and fast plans) used by the pin/trace suite.
 */
export function createTracePinDir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecsDir, fs, path, writeConfig, writeRoadmap, writeSpecFile } = ctx;
  const tracePinDir = path.join(TEMP_DIR, dirName);
  ensureSpecsDir(tracePinDir);
  fs.mkdirSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth'), { recursive: true });
  writeConfig(tracePinDir, `workflow:\n  spec_policy: required\n`);
  writeRoadmap(tracePinDir, '- [ ] **M1** — Core\n');
  writeSpecFile(tracePinDir, '00-overview.md', `---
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

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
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
  // Only prepared fixtures are shared with later parts; deterministic values (cliPath,
  // runSpecCliInProcess) are built once in the runner so a failure here cannot starve them.
  return tracePinDir;
}

/** Plan entrypoint used by the scoped-pin suite and its downstream consumers. */
export const IDENTITY_PLAN_REL = '.ai-factory/plans/identity-plan.md';

/**
 * Project with a superseded 00-overview.md and an active context, used to check pinning and
 * status behavior when the overview is historical.
 */
export function createSupOverviewDir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecProject, path, writePlanFile, writeSpecFile } = ctx;
  const supOverviewDir = path.join(TEMP_DIR, dirName);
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
  return supOverviewDir;
}
