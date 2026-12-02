# Context Gates and Artifact Ownership Contract

Canonical contract for AI Factory workflow commands. This file defines:
- which command owns each artifact,
- which commands consume artifacts as read-only context,
- and how context gates behave in normal vs strict verification.

## Command-to-Artifact Matrix

| Command            | Primary write ownership                                                                                  | Read-only context                                                                                                                                     | Approved exceptions                                                                                                                                                   |
|--------------------|----------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `aif`              | `.ai-factory/DESCRIPTION.md`, `AGENTS.md` (setup map), skill installation and MCP config                 | Existing project files and context artifacts                                                                                                          | May invoke `aif-architecture` to create/update `.ai-factory/ARCHITECTURE.md` during setup                                                                             |
| `aif-architecture` | `.ai-factory/ARCHITECTURE.md`                                                                            | `.ai-factory/DESCRIPTION.md`                                                                                                                          | May update `DESCRIPTION.md` architecture pointer and `AGENTS.md` context table                                                                                        |
| `aif-roadmap`      | `.ai-factory/ROADMAP.md`                                                                                 | `.ai-factory/DESCRIPTION.md`, `.ai-factory/ARCHITECTURE.md`, at most one configured or marked-bundle `RESEARCH.md`                                   | `aif-implement` may mark completed milestones after implementation                                                                                                    |
| `aif-rules`        | `paths.rules_file` (default: `.ai-factory/RULES.md`)                                                    | Existing project context                                                                                                                              | None                                                                                                                                                                  |
| `aif-quality-setup` | Selected native quality configs, manifest/script entries, dev-dependency lockfiles and hook configuration/installation | Project context, rules, existing commands, CI and build files | Source fixes only under the selected autofix mode; CI/build/rules/docs changes go through their owner skills; no config.yaml writes |
| `aif-spec`         | `paths.specs/*` (`00-overview.md`, `00-sequence.md`, `<NN>-<context>.md`)                                | Description, architecture, rules, roadmap, research, active plans                                                                                     | `aif-implement` may mark completed delivery stages `[x]` in `00-sequence.md` (never editing normative `00-overview.md` or `<NN>-*.md`) |
| `aif-plan`         | `paths.plan`, `paths.plans/<id>.md`, `paths.plans/<id>/index.md` + linked phase files                   | `.ai-factory/DESCRIPTION.md`, `.ai-factory/ARCHITECTURE.md`, `paths.specs/*`, configured or bundled `RESEARCH.md` sources                             | `aif-improve` may refine existing plan files or complete ultra bundles                                                                                                 |
| `aif-improve`      | Selected plan/fix-plan file or marked ultra plan bundle                                                  | Description, architecture, `paths.specs/*`, rules, embedded Research Context, and its exact configured/bundled `RESEARCH.md` drift source             | May refine only the selected plan artifact                                                                                                                            |
| `aif-implement`    | Plan progress updates (checkboxes/task status)                                                           | resolved rules/architecture/description, `paths.specs/*`, skill-context, embedded Research Context, its exact configured/bundled `RESEARCH.md` drift source, limited patches | May update description/architecture only when stack/structure changed; may mark stage/milestone completion in `00-sequence.md` and `ROADMAP.md` |
| `aif-fix`          | `paths.fix_plan` (plan mode), `paths.patches/*.md`                                                       | Description, `paths.specs/*`, rules, skill-context, selected or linked configured/bundled `RESEARCH.md`, limited recent patches                       | None (context artifacts remain read-only by default)                                                                                                                  |
| `aif-evolve`       | `paths.evolutions/*.md`, `paths.evolutions/patch-cursor.json`, `.ai-factory/skill-context/*`            | `.ai-factory/DESCRIPTION.md`, `.ai-factory/patches/*.md` (processed incrementally)                                                                    | None                                                                                                                                                                  |
| `aif-docs`         | `README.md`, `paths.docs/*`, `AGENTS.md` documentation section                                            | Project/context files for factual docs                                                                                                                | README stays fixed; detailed docs location comes from `paths.docs`                                                                                                   |
| `aif-explore`      | regular `paths.research`, or one explicit ultra `<parent>/research/<slug>/` bundle                       | All context (including `paths.specs/*`) and codebase files for analysis                                                                               | Ultra always owns `INDEX.md` + `RESEARCH.md`; C4/ADR/dependency files are conditional                                                                                  |
| `aif-commit`       | Git commit object/message only                                                                           | Context artifacts are read-only gates                                                                                                                 | No context artifact writes by default                                                                                                                                 |
| `aif-review`       | Review output/comments only                                                                              | Context artifacts (including `paths.specs/*`) are read-only gates                                                                                     | No context artifact writes by default unless user explicitly asks                                                                                                     |
| `aif-verify`       | Verification report output                                                                               | Context gates (including `paths.specs/*`), embedded Research Context, and its exact configured/bundled `RESEARCH.md` drift source                     | May move to fix flow after user confirmation; no default context artifact writes                                                                                      |

## Artifact Update Policy (Recommended)

- **Owner writes only:** An artifact should be updated by its owner command.
- **Implement may do factual deltas:** `aif-implement` may update `.ai-factory/DESCRIPTION.md` and `.ai-factory/ARCHITECTURE.md` only when implementation materially changed stack/structure; it may mark roadmap milestones complete when evidence is clear.
- **Verify stays read-only:** `aif-verify` reports drift and suggests owner commands; it does not update context artifacts by default.
- **Rules are explicit:** Only `aif-rules` edits the resolved RULES.md artifact. Other commands may propose candidate rules and instruct the user to run `/aif-rules`.

## Context Gates (commit/review/verify)

These commands evaluate context consistency against:
- `.ai-factory/ARCHITECTURE.md`
- `paths.specs/*` (optional by default; required when `workflow.spec_policy: required`, or active whenever `## Spec Context` / spec files exist)
- `.ai-factory/ROADMAP.md` (optional, graceful if missing)
- the resolved RULES.md artifact (optional, graceful if missing)

Gate outputs must use:
- `WARN` for non-blocking mismatches or missing optional files
- `ERROR` for blocking violations

For machine-readable orchestration, supported quality gates append a final `aif-gate-result` JSON block using lowercase `pass` / `warn` / `fail` status values. The human `WARN` / `ERROR` labels above remain readable report labels, not the machine contract.

### Architecture Gate
- **Pass:** Changes follow documented module/layer boundaries.
- **Warn:** Architecture document appears stale or mapping is ambiguous.
- **Fail:** Clear boundary/dependency violation against explicit architecture rules.

### Rules Gate
- **Pass:** Changes comply with explicit project rules.
- **Warn:** Rule relevance is uncertain or cannot be verified confidently.
- **Fail:** Clear violation of an explicit rule in the resolved RULES.md artifact.

### Roadmap Gate
- **Pass:** Changes align with an active stage in `00-sequence.md` (when `paths.specs` is active) or an active milestone in `.ai-factory/ROADMAP.md`.
- **Warn:** Both `00-sequence.md` and `.ai-factory/ROADMAP.md` are missing (do not warn about missing `ROADMAP.md` when `00-sequence.md` is active), ambiguous stage/milestone mapping, or no linkage for `feat`/`fix`/`perf` work.
- **Fail (strict verify only):** Clear mismatch with active stage/roadmap direction after all available context is considered.

### Spec Gate (when `paths.specs` or `## Spec Context` is active)
- **Pass:** All `In-Scope` `SPEC-*` requirements, state transitions, NFRs (pagination, concurrency, deletion, auth/security), and reserved `[Backlog + extension point]` contracts are implemented and verified without `[Out of Scope]` leakage, and `## Spec Context` `SHA256` digests of normative files (`00-overview.md` and `<NN>-*.md`, excluding `00-sequence.md`) match disk.
- **Warn:** Non-blocking spec drift (`WARN [spec-drift]`), missing `paths.specs` under `workflow.spec_policy: recommended`, or minor ambiguity routed to `/aif-spec`.
- **Fail:** Contradiction with an active `SPEC-*` requirement/invariant, missing `In-Scope` `[MVP]` capability or NFR bound, implementation of an `[Out of Scope]` item (`scope-creep`), or missing `paths.specs` under `workflow.spec_policy: required` in strict verify.
- **Note on `aif-gate-result`:** When a failure is caused by a spec gap or drift requiring product/spec-team decisions via `/aif-spec`, keep `suggested_next.command: null` and name `/aif-spec` in `suggested_next.reason` and the Markdown report.

## Standalone Rules Gate

`/aif-rules-check` is the standalone, read-only rules-only companion to these context gates.

- It evaluates the resolved rules hierarchy plus changed files/diff and reports `PASS` / `WARN` / `FAIL`.
- Missing or non-applicable rules remain `WARN`.
- Explicit hard-rule violations may become `FAIL`.
- This does not change the human `WARN` / `ERROR` reporting labels used by `/aif-commit`, `/aif-review`, and `/aif-verify`; `/aif-review` and `/aif-verify` still append the shared machine-readable gate result when they act as quality gates.

## Threshold Decisions (Resolved)

### Verify normal mode
- Architecture/rules clear violations: **fail**
- Roadmap mismatch: **warn** unless contradiction is explicit and severe
- Missing milestone linkage for `feat`/`fix`/`perf`: **warn**

### Verify strict mode
- Architecture clear violations: **fail**
- Rules clear violations: **fail**
- Roadmap clear mismatch: **fail**
- Missing milestone linkage for `feat`/`fix`/`perf` when `.ai-factory/ROADMAP.md` exists: **warn**

### Commit and review mode
- Context gates are read-only and non-destructive.
- Missing roadmap linkage for `feat`/`fix`/`perf`: **warn** by default.
- Blocking behavior is only allowed when explicitly requested by the user or policy extension.
