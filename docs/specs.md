[← Development Workflow](workflow.md) · [Back to README](../README.md) · [Research →](research.md)

# Domain-Driven Technical Specifications

`/aif-roadmap ultra` creates, updates, and checks structured product specifications in `paths.specs` (default: `.ai-factory/specs/`) alongside `paths.roadmap` (`ROADMAP.md`). It closes the gap between high-level project context (`DESCRIPTION.md`) and milestone-specific plans (`paths.plans/`).

## Artifact Separation

| Artifact | Purpose | Lifetime | Owner |
|----------|---------|----------|-------|
| `.ai-factory/DESCRIPTION.md` | High-level project overview, stack, short feature summary | Project-wide summary | `/aif` |
| `paths.specs/` (`00-overview.md`, `<NN>-<context>.md`) | Authoritative domain glossary, bounded contexts, behavioral contracts (EARS), state machines, NFRs, and `[MVP]` / `[Backlog]` / `[Out of Scope]` boundaries | Long-lived product spec | `/aif-roadmap ultra` |
| `paths.research` / `research/<slug>/` | Per-milestone technical investigation, codebase reconnaissance, hypotheses, ADRs | Task / milestone scoped | `/aif-explore` |
| `paths.plan`, `paths.plans/` | Executable step-by-step tasks referencing committed spec/research revisions | Feature / branch scoped | `/aif-plan` |

## Commands

```text
/aif-roadmap ultra                  # Full interactive Domain-Driven Specification + sequenced ROADMAP.md
/aif-roadmap ultra init             # Initialize 00-overview.md, first contexts, and ROADMAP.md
/aif-roadmap context <name>         # Add/deepen bounded context (auto-routed once 00-overview.md exists; or `ultra context <name>`)
/aif-roadmap promote                # Interactively promote [Backlog] / [Backlog + extension point] items to active scope + ROADMAP.md
/aif-roadmap update [target]        # Propose spec amendments via Change Log + revision bump (`--dry-run` previews writes)
/aif-roadmap accept [target]        # Confirm draft → accepted lifecycle after review (owner approval; `--dry-run` previews)
/aif-roadmap roadmap-sync           # Idempotently rebuild ROADMAP.md ordering from specs, preserving [x] history
/aif-roadmap spec-check             # Audit EARS/GWT format and cross-context consistency (also `ultra check` / `audit`)
/aif-roadmap status                 # Read-only coverage summary, context map, and active SHA256 revisions
```

### Legacy `paths.specs` Safety Check

AI Factory 2.x previously documented `paths.specs` as an unused placeholder for archived plans. Before writing to `paths.specs`, `/aif-roadmap ultra` inspects existing files (preferring exact `ai-factory spec check --dir <paths.specs> --json` findings when the CLI is available, with manual inspection as fallback):
- Active Domain-Driven Specification artifacts require **both** `<!-- aif:spec-mode:modular -->` (once outside fenced code blocks) **and** valid YAML frontmatter `type: spec` (`is_active_spec`), with a valid `status` (`draft`, `accepted`, or `superseded`) and section anchors (`<!-- aif:section:... -->`).
- `status` governs downstream authority: `accepted` is binding, `draft` triggers `WARN [spec-draft]` (blocking under `workflow.spec_policy: required`), and `superseded` is historical-only.
- Unmarked markdown files (such as legacy archived plans) trigger a stop in `/aif-roadmap ultra` and ask the user whether to preserve them untouched alongside, relocate/archive them first, or configure a different `paths.specs` directory — `/aif-roadmap ultra` never overwrites or deletes unrecognized files. When `paths.specs` contains only unmarked legacy files with no active specs, `ai-factory spec check` treats the spec suite as inactive (`WARN [spec-inactive-dir]`). A file that carries the modular marker but has invalid or non-spec YAML frontmatter is a broken spec, not a legacy file, and fails as `FAIL [spec-invalid-frontmatter]`.

## Pre-Spec Discovery & Three-Layer Methodology

Before creating `00-overview.md` or proposing bounded contexts, `/aif-roadmap ultra init` runs an **Adaptive Domain Discovery, Benchmarking & Clarification** step:
- Audits `DESCRIPTION.md`, starter scaffolding, and speculative/example folders in `ARCHITECTURE.md` as **unverified hypotheses** rather than fixed product contexts, separating real domain code from setup drafts.
- Runs an **Intent & Scope Gate** for broad or benchmark-anchored prompts to clarify product ambition (modern-stack replacement, category-wide next-gen platform, or vertical niche) before deep benchmarking.
- For broad/greenfield or analog-anchored products, compares 3–4 modern implementation archetypes and competitor classes (using `WebSearch`/`WebFetch` when available, or structured domain analysis offline), capturing a **Market Landscape & Competitor Pain-Point Matrix** and a **System Requirements & Solution Options Matrix** while explicitly rejecting legacy anti-patterns (*Anti-Anchoring rule*). For focused internal tools, CLIs, or user-supplied/pre-researched scopes, **Fast-Track Discovery** skips competitive matrices (`N/A — focused/user-specified scope`) and jumps directly to unresolved boundaries and contexts.
- Clarifies only unresolved positioning axes — target audience & differentiator, separated **delivery & ownership model** vs. **deployment & scaling topology**, extensibility/isolation boundary, and operational complexity budget — running an explicit **Feasibility Check** before locking bounded contexts.

Once positioning is confirmed, `/aif-roadmap ultra` decomposes the system into bounded contexts and guides the user (or product leads) through three structured layers per context without assuming deep domain jargon:

1. **Operating Model & Presets** — concrete business modes and preconfigured profiles from basic to advanced.
2. **Core Functionality** — mandatory capabilities with implementation options, trade-offs, and explicit **domino effects** across neighboring contexts.
3. **Extensible Scope Decisions** — each capability receives one explicit status:
   - `[MVP]` — included in immediate implementation;
   - `[Backlog + extension point]` — deferred implementation with an explicit MVP structural hook (interface/port, domain event, nullable column/table);
   - `[Backlog]` — deferred without MVP structural hooks;
   - `[Out of Scope]` — explicitly excluded from the project boundary.

Cross-cutting checks cover entity **State Machines**, deletion/archiving and snapshot policies, concurrency/idempotency rules, security/auth/rate-limit NFRs, and mandatory pagination/bounds on list interfaces. Capabilities use `SPEC-<CTX>-CAP-NNN`, extension contracts use `SPEC-<CTX>-EXT-NNN`, cross-cutting NFRs use `SPEC-NFR-<AREA>-NNN`, and behavioral rules use **EARS** notation (`THE SYSTEM SHALL`, `WHEN ...`, `IF ... THEN ...`, `WHILE ...`, `WHERE ...`) paired with `Given / When / Then` acceptance criteria (`SPEC-<CTX>-REQ-NNN` / `SPEC-<CTX>-AC-NNN`).

## Activation Policy (`workflow.spec_policy`)

Configure enforcement in `.ai-factory/config.yaml`:

| Policy | Planning Behavior when `paths.specs` is Missing | Planning Behavior when `paths.specs` is Present |
|--------|------------------------------------------------|-----------------------------------------------|
| `optional` (default) | Normal `/aif-plan` behavior, no warning or gate block | Loads active `SPEC-*`, commits `## Spec Context`, enforces No-Silent-Assumptions Gate |
| `recommended` | Emits non-blocking warning recommending `/aif-roadmap ultra`, continues planning | Same strict spec traceability and No-Silent-Assumptions enforcement |
| `required` | Blocks `full`/`ultra` planning (`ERROR [spec-missing]`; in `HANDOFF_MODE=1`, returns `handoff_outcome: blocked_external` and `blocker: spec-missing`) | Same strict spec traceability and No-Silent-Assumptions enforcement |

## Downstream Traceability (`aif-roadmap ultra → aif-plan`)

When `paths.specs` is active, specifications feed straight into the standard AI Factory planning and quality loop:

- **Roadmap (`ROADMAP.md`)**: `/aif-roadmap ultra` creates and updates `ROADMAP.md` milestones directly in delivery sequence from `[MVP]` capabilities, `[Backlog + extension point]` seams, cross-context domino dependencies, and `[Out of Scope]` exclusions (and `regular` `/aif-roadmap` reads `paths.specs` read-only to stay aligned).
- **Planning (`/aif-plan`, `/aif-improve`)**: Records `## Spec Context` in the plan entrypoint with spec file paths (`00-overview.md` and relevant `<NN>-<context>.md` plus transitive `depends_on`), version, status, normalized `SHA256` (via `ai-factory spec pin`, `ai-factory spec hash`, or the bundled zero-dependency `spec-hash.mjs` helper, excluding `Spec Changelog` / `<!-- aif:section:changelog -->` and volatile metadata; or `SHA256: unverified` when no hash tool is available), `In-Scope Requirements`, `Extension Points Reserved`, `Deferred (Backlog)`, and `Excluded (Out of Scope)` (without duplicating full spec prose). Missing behavioral/data/NFR rules (or `status: draft` under `workflow.spec_policy: required`) trigger `ERROR [spec-gap]` (`blocker: spec-gap` in `HANDOFF_MODE=1`) instead of silent assumptions; `/aif-improve` preserves `## Spec Context` and emits `WARN [spec-drift]` / `WARN [spec-unpinned]` if live specs changed or pins are unverified.
- **Implementation (`/aif-implement`)**: Treats plan `## Spec Context` as committed scope, reads live `paths.specs` as read-only contract context, emits `WARN [spec-drift]` if normalized spec `SHA256` changed after planning (`WARN [spec-draft]` if still `draft`), and stops on `ERROR [spec-gap]` or `[Backlog]` / `[Out of Scope]` conflicts rather than guessing.
- **Verification & Review (`/aif-verify`, `/aif-review`)**: `/aif-verify` runs a read-only **Spec Gate** and Spec Traceability Matrix checking `SPEC-*` coverage, extension-point hooks, NFRs (including list pagination), `[Backlog]` deferral, and `[Out of Scope]` leakage; `/aif-review` cross-checks changes against `accepted` `paths.specs` invariants, NFRs, `[Backlog]` deferral, and `[Out of Scope]` exclusions in its context gates. When a gate fails due to a spec gap or drift requiring `/aif-roadmap ultra`, `aif-gate-result` routes `suggested_next.command` to `"/aif-roadmap"` with `/aif-roadmap ultra` details in `suggested_next.reason`. Deterministic CLI helpers `ai-factory spec hash|check|status|trace|pin|impact` resolve the enclosing project root from subdirectories and support `workflow.spec_policy: required` enforcement, `Target Milestone` alignment, and offline plan drift checks:
  - `spec hash` / `spec status` verify digests and print a read-only coverage summary. `spec hash --json` reports the normalization contract version (`normalization: v1`), and pinned `## Spec Context` lines record it as `Norm: v1` so a future normalization change is distinguishable from a content change.
  - `spec check` audits specifications (structure, SHA-256 pins, AC metadata, orphan requirements and extension contracts, Contexts Map entries/status, scope-register context names, `affects` integrity, frontmatter owners/version/updated, ROADMAP `Specs:` references, plan guardrails); `--format github` emits CI annotations with `line=` when known, `--fail-on` promotes specific finding codes, and `[Backlog]`/`[Out of Scope]` task leaks are reported as `spec-scope-leak`.
  - `spec trace` builds `CAP`→`REQ`→`AC`→Plan coverage (`--format text|json|markdown|mermaid`, `--milestone <m>`, `--planned-only` for incremental milestone CI gates, milestone aggregates, and `[x]` completion state).
  - `spec pin` deterministically writes `## Spec Context`; `pin --check` / `--all-plans` verifies it for CI, matching `spec check` policy by exempting standalone `PLAN.md`/`FIX_PLAN.md` and enforcing missing-context checks under `required` or `--strict` (under `recommended`, a missing `## Spec Context` stays a `spec check` warning). It refuses to drop missing, inactive, superseded, or unselected (after an explicit `--specs`/`--context` selection) `## Spec Context` references unless `--prune` is passed, rejects specs without a valid frontmatter `status`, and warns `spec-pin-missing-version` / `spec-scope-leak` instead of silently pinning fallback metadata; `Deferred (Backlog)` and `Excluded (Out of Scope)` stay overview-wide guardrails even under `--context`. Only the canonical pin/scope lines are regenerated: tasks, notes, subsections, and commented-out content inside the section are preserved after the canonical block (`WARN [spec-context-rewritten]`). A pinned spec whose transitive `depends_on` closure is not fully pinned fails `pin --check` with `dependency-pin-missing`.
  - `spec impact` analyzes the downstream capabilities, ACs, contexts, and plans affected by a `SPEC-*` ID, artifact ID, or context slug.

  `spec check` is an audit: pin findings are graded by `workflow.spec_policy`, and drift stays advisory (`WARN [spec-drift]`). `spec pin --check` is a CI gate: it fails on missing, unpinned, malformed, superseded, drifted, or dependency-incomplete pins; a `draft` pin fails only under `workflow.spec_policy: required`; `--strict` additionally fails on version-stale pins and plans missing `## Spec Context`. An explicit `--dir` must point at an existing directory, and an unknown `--fail-on` code is a CLI error rather than a warning, so a typo can never leave a gate green.

## See Also

- [Development Workflow](workflow.md) — where `/aif-roadmap ultra` fits between setup and planning
- [Plan Files](plan-files.md) — `## Spec Context`, `## Research Context`, and traceability metadata
- [Quality Gates](quality-gates.md) — `aif-gate-result` schema and read-only context gate rules
- [Config Reference](config-reference.md) — `paths.specs` and `workflow.spec_policy` settings
