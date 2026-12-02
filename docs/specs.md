[← Development Workflow](workflow.md) · [Back to README](../README.md) · [Research →](research.md)

# Domain-Driven Technical Specifications

`/aif-spec` creates, updates, and checks structured product specifications in `paths.specs` (default: `.ai-factory/specs/`). It closes the gap between high-level project context (`DESCRIPTION.md`) and milestone-specific plans (`paths.plans/`).

## Artifact Separation

| Artifact | Purpose | Lifetime | Owner |
|----------|---------|----------|-------|
| `.ai-factory/DESCRIPTION.md` | High-level project overview, stack, short feature summary | Project-wide summary | `/aif` |
| `paths.specs/` (`00-overview.md`, `00-sequence.md`, `<NN>-<context>.md`) | Authoritative domain glossary, bounded contexts, behavioral contracts (EARS), state machines, NFRs, `[MVP]` / `[Backlog]` / `[Out of Scope]` boundaries, and the ordered delivery sequence (`00-sequence.md`) | Long-lived product spec + delivery sequence | `/aif-spec` (`/aif-implement` marks completed stages in `00-sequence.md`) |
| `paths.research` / `research/<slug>/` | Per-milestone technical investigation, codebase reconnaissance, hypotheses, ADRs | Task / milestone scoped | `/aif-explore` |
| `paths.plan`, `paths.plans/` | Executable step-by-step tasks referencing committed spec/research revisions | Feature / branch scoped | `/aif-plan` |

## Commands

```text
/aif-spec                  # Full interactive Domain-Driven Specification across contexts
/aif-spec init             # Initialize 00-overview.md and first context files
/aif-spec context <name>   # Add or deepen a specific bounded context file
/aif-spec update           # Propose spec amendments via Change Log + revision bump
/aif-spec check            # Audit internal consistency, EARS/GWT format, and cross-context conflicts
/aif-spec status           # Read-only coverage summary, context map, and active SHA256 revisions
```

### Legacy `paths.specs` Safety Check

AI Factory 2.x previously documented `paths.specs` as an unused placeholder for archived plans. Before writing to `paths.specs`, `/aif-spec` inspects existing files:
- Files bearing `<!-- aif:spec-mode:modular -->` (and `type: spec` frontmatter) are recognized as Domain-Driven Specification artifacts.
- Unmarked markdown files (such as legacy archived plans) trigger a stop and ask the user whether to preserve them untouched alongside, relocate/archive them first, or configure a different `paths.specs` directory — `/aif-spec` never overwrites or deletes unrecognized files.

## Pre-Spec Discovery & Three-Layer Methodology

Before creating `00-overview.md` or proposing bounded contexts, `/aif-spec init` runs a **Domain Discovery, Benchmarking & Clarification** step:
- Audits `DESCRIPTION.md`, starter scaffolding, and speculative/example folders in `ARCHITECTURE.md` as **unverified hypotheses** rather than fixed product contexts, separating real domain code from setup drafts.
- Runs an **Intent & Scope Gate** for broad or benchmark-anchored prompts to clarify product ambition (modern-stack replacement, category-wide next-gen platform, or vertical niche) before deep benchmarking.
- Compares 3–4 modern implementation archetypes and competitor classes (using `WebSearch`/`WebFetch` when available, or structured domain analysis offline), capturing a **Market Landscape & Competitor Pain-Point Matrix** and a **System Requirements & Solution Options Matrix** while explicitly rejecting legacy anti-patterns (*Anti-Anchoring rule*).
- Clarifies foundational positioning axes one decision at a time — target audience & differentiator, separated **delivery & ownership model** vs. **deployment & scaling topology**, extensibility/isolation boundary, and operational complexity budget — running an explicit **Feasibility Check** before locking bounded contexts.

Once positioning is confirmed, `/aif-spec` decomposes the system into bounded contexts and guides the user (or product leads) through three structured layers per context without assuming deep domain jargon:

1. **Operating Model & Presets** — concrete business modes and preconfigured profiles from basic to advanced.
2. **Core Functionality** — mandatory capabilities with implementation options, trade-offs, and explicit **domino effects** across neighboring contexts.
3. **Extensible Scope Decisions** — each capability receives one explicit status:
   - `[MVP]` — included in immediate implementation;
   - `[Backlog + extension point]` — deferred implementation with an explicit MVP structural hook (interface/port, domain event, nullable column/table);
   - `[Backlog]` — deferred without MVP structural hooks;
   - `[Out of Scope]` — explicitly excluded from the project boundary.

Cross-cutting checks cover entity **State Machines**, deletion/archiving and snapshot policies, concurrency/idempotency rules, security/auth/rate-limit NFRs, and mandatory pagination/bounds on list interfaces. Rules are written in **EARS** notation (`THE SYSTEM SHALL`, `WHEN ...`, `IF ... THEN ...`, `WHILE ...`, `WHERE ...`) paired with `Given / When / Then` acceptance criteria (`SPEC-<CTX>-REQ-NNN` / `SPEC-<CTX>-AC-NNN`).

## Activation Policy (`workflow.spec_policy`)

Configure enforcement in `.ai-factory/config.yaml`:

| Policy | Planning Behavior when `paths.specs` is Missing | Planning Behavior when `paths.specs` is Present |
|--------|------------------------------------------------|-----------------------------------------------|
| `optional` (default) | Normal `/aif-plan` behavior, no warning or gate block | Loads active `SPEC-*`, commits `## Spec Context`, enforces No-Silent-Assumptions Gate |
| `recommended` | Emits non-blocking warning recommending `/aif-spec`, continues planning | Same strict spec traceability and No-Silent-Assumptions enforcement |
| `required` | Blocks planning (`ERROR [spec-missing]`; in `HANDOFF_MODE=1`, returns `status: blocked_external` and `blocker: spec-missing`) | Same strict spec traceability and No-Silent-Assumptions enforcement |

## Delivery Sequence (`00-sequence.md`) & Downstream Traceability

When `paths.specs` is active, `/aif-spec` maintains `<paths.specs>/00-sequence.md` — an ordered checklist of vertical delivery stages (`Stage 1`, `Stage 2`, ...) mapped to `Contexts:`, `Covers:` (`SPEC-*` IDs), `Depends on:`, and `Size:`. This eliminates the need to maintain a separate `ROADMAP.md` alongside specs (`/aif-roadmap` remains the lightweight checklist for projects without specs):

- **Direction (`/aif-roadmap-next`)**: Reads `00-sequence.md` first when present (falling back to `ROADMAP.md` when absent) and passes the selected stage(s) into `/aif-plan`.
- **Planning (`/aif-plan`, `/aif-improve`)**: Records `## Roadmap Linkage` from `00-sequence.md` and `## Spec Context` in the plan entrypoint with normative file paths (`00-overview.md` and relevant `<NN>-<context>.md`), version, content `SHA256`, `In-Scope Requirements`, `Extension Points Reserved`, and `Excluded (Out of Scope)` (without duplicating full spec prose or hashing `00-sequence.md`). Missing behavioral/data/NFR rules when specs are active trigger `ERROR [spec-gap]` (`blocker: spec-gap` in `HANDOFF_MODE=1`) instead of silent assumptions.
- **Implementation (`/aif-implement`, `/aif-fix`)**: Treats plan `## Spec Context` as committed scope, reads live `paths.specs` as read-only contract context, emits `WARN [spec-drift]` if normative spec `SHA256` changed after planning, and marks completed stages `- [x]` in `00-sequence.md` (and `## Completed`) once all covered `SPEC-*` requirements are satisfied — without touching normative spec files or triggering false drift.
- **Verification & QA (`/aif-verify`, `/aif-qa`, `/aif-qa-check`)**: `/aif-verify` checks stage alignment against `00-sequence.md` (without warning about a missing `ROADMAP.md`) and runs a **Spec Gate** and Spec Traceability Matrix checking `SPEC-*` coverage, extension-point hooks, NFRs (including list pagination), and `[Out of Scope]` leakage. When a gate fails due to a spec gap or drift requiring `/aif-spec`, `aif-gate-result` preserves its existing `suggested_next.command` schema allowlist by setting `suggested_next.command: null` and explaining `/aif-spec` in `suggested_next.reason`.

## See Also

- [Development Workflow](workflow.md) — where `/aif-spec` fits between setup, roadmap, and planning
- [Plan Files](plan-files.md) — `## Spec Context`, `## Research Context`, and traceability metadata
- [Quality Gates](quality-gates.md) — `aif-gate-result` schema and read-only context gate rules
- [Config Reference](config-reference.md) — `paths.specs` and `workflow.spec_policy` settings
