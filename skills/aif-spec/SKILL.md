---
name: aif-spec
description: Create, refine, and audit modular domain-driven product specifications (TZ) with bounded contexts, 3-layer analysis, EARS rules, state machines, NFRs, and Given/When/Then criteria. Use when specifying product requirements, decomposing contexts, or updating specs.
argument-hint: "[init | context <slug> | update [<target>] | promote | check | status] [topic]"
allowed-tools: Read Write Edit Glob Grep Bash(mkdir *) Bash(shasum -a 256 *) Bash(sha256sum *) WebSearch WebFetch Task AskUserQuestion Questions
disable-model-invocation: true
---

# Domain-Driven Specification (TZ)

## Runtime-aware questions

Apply this contract whenever the workflow asks the user to decide:

- `AskUserQuestion` and `Questions` below describe the intended interaction, not a required tool name. Use only a question tool actually exposed and permitted in the current session/mode, with its advertised schema. Do not guess aliases, probe unavailable tools, or assume `questionnaire` exists. A frontmatter entry alone does not make a tool available.
- Ask one focused question at a time with clearly labelled options. Batch independent questions only if the actual tool schema supports it; respect its field names, limits, and selection semantics. For open-ended input, use native free-text support or plain text if the schema cannot represent the question. Use the resolved UI language.
- If no usable question tool exists (or it reports unavailable in this mode), ask the same question in plain text with numbered options and allow a free-text answer. Pause work that depends on that answer; independent read-only investigation may continue. Missing UI does not make the session autonomous.
- An empty/cancelled response, a preselected option, or elapsed time is not an answer or approval. Reuse an answer already given in the session instead of asking again.
- In a subagent/background run or explicit non-interactive mode (including `HANDOFF_MODE=1`), do not prompt the user directly. Use declared defaults only for optional preferences within the authorized scope and report assumptions. If a required decision, approval, or material scope/behavior choice remains unresolved, stop dependent work and return the missing decision and options to the parent/caller using its existing blocked/failure contract. Never invent consent or select a new scope to avoid blocking.

## Shared project skill-context

Before mode routing or work, read existing files relative to the current project root in this order (reuse them if already loaded):

1. `.ai-factory/skill-context/global-skill-context.md` — all bundled skills.
2. `.ai-factory/skill-context/aif-spec/SKILL.md` — this skill.

Missing files are skipped; an existing unreadable file stops dependent work with its path.
Precedence: individual > build (when applicable) > global > skill defaults; retain non-conflicting instructions and check all outputs against the effective rules.
These layers customize workflow; they do not replace the project's rules/architecture hierarchy or relax explicit requirements, ownership, scope, safety/privacy, validation, or approval boundaries. Report conflicts with those boundaries instead of overriding them.
`global` is a project-local layer, not home-directory configuration. Custom/extension skills do not automatically use it.

## Selective reference loading

Resolve reference paths beside this installed entrypoint, including flat workflows. Read a reference in full only when its stated condition applies, before the dependent step; do not preload all references. If a selected reference is missing or unreadable, STOP before that step and report its path. The entrypoint dispatch and hard boundaries apply to every reference. Project skill-context overrides and managed extension injections retain their existing precedence. Keep managed `aif-ext` blocks in the entrypoint; never move them into references.

## Purpose and Scope

Create, maintain, and audit the long-lived product specification under configured `paths.specs` (default: `.ai-factory/specs/`). Every `/aif-spec` run uses the full Domain-Driven Specification methodology (bounded contexts, glossary, 3-layer analysis, domino effect, state machines, cross-cutting NFRs, EARS behavioral rules, and Given/When/Then acceptance criteria). For small one-off tasks without a product spec, users stay on `/aif-plan fast`, `/aif-explore`, or `/aif-fix`.

**This skill never implements application code and never writes plans.**

---

## Step 0: Load Config and Project Context

**FIRST:** Read `.ai-factory/config.yaml` if it exists to resolve:
- **Paths:** `paths.specs` (default `.ai-factory/specs/`), `paths.description`, `paths.architecture`, `paths.roadmap`, `paths.research`, `paths.rules_file`, `paths.rules`, `paths.plan`, `paths.plans`, `paths.archive`
- **Workflow:** `workflow.spec_policy` (`optional` | `recommended` | `required`; default `optional`)
- **Language:**
  - `language.ui` (default `en`) — all user-facing questions, explanations, summaries, and next-step guidance
  - `language.artifacts` (fallback `language.ui`, then `en`) — generated/updated spec files under `paths.specs`
  - `language.technical_terms` (`keep` | `translate` | `mixed`, default `keep`)

**Preserve machine-readable tokens across all artifact languages:**
- `<!-- aif:spec-mode:modular -->` marker in `00-overview.md` and `<NN>-<context>.md`
- YAML frontmatter keys/enums for `ai-factory audit-artifacts`: `id`, `type: spec`, `status` (`draft`, `accepted`, `superseded`), `owners`, `version`, `updated`, `depends_on`, `affects`, `supersedes`
- Requirement/AC IDs (`SPEC-<CTX>-REQ-NNN`, `SPEC-<CTX>-NFR-NNN`, `SPEC-<CTX>-INV-NNN`, `SPEC-<CTX>-EXT-NNN`, `SPEC-<CTX>-AC-NNN`, `SPEC-NFR-*`)
- Scope status tags: `[MVP]`, `[Backlog + extension point]`, `[Backlog]`, `[Out of Scope]`
- EARS keywords (`THE SYSTEM SHALL`, `WHEN`, `IF`, `THEN`, `WHILE`, `WHERE`) and `Given` / `When` / `Then` labels (keep uppercase/canonical tokens intact; write domain clauses in `artifact_language`)

**Read context artifacts (read-only) if present:**
- Resolved `paths.description` — initial product summary and tech stack (treat as a starting draft, not complete behavioral scope)
- Resolved `paths.architecture` — technical stack, chosen pattern, and module rules (treat example/template folders in `ARCHITECTURE.md` as **unverified structural hypotheses**, NOT authoritative product bounded contexts when no domain code implements them yet)
- Resolved rules hierarchy (`paths.rules_file`, `rules.base`, relevant `rules.<area>`)
- Resolved `paths.roadmap` — existing milestones (if any)
- Relevant `paths.research` or active marked ultra research bundle (if any)

**Read `.ai-factory/skill-context/aif-spec/SKILL.md`** — MANDATORY if it exists; apply rules to all outputs and check before saving.

---

## Legacy `paths.specs` Safety Check (MANDATORY before any write)

Historical AI Factory versions documented `paths.specs` as a legacy directory for archived plans (now owned by `paths.archive`). Before creating or modifying files in `paths.specs`:

1. `Glob` all `*.md` files inside `paths.specs`.
2. If files exist that have neither `<!-- aif:spec-mode:modular -->` nor `type: spec` frontmatter (e.g., legacy implementation plans or notes):
   - Do **NOT** overwrite, delete, or automatically move those legacy files.
   - Report the exact paths found and ask the user whether to:
     1. Keep them untouched and write new spec files alongside (only if filenames do not collide with `00-overview.md` or `<NN>-<context>.md`),
     2. Stop so the user can move/archive them via `/aif-archive` or manually first, or
     3. Configure a different `paths.specs` directory in `.ai-factory/config.yaml`.
   - In non-interactive / `HANDOFF_MODE=1`, STOP and return the legacy-collision blocker.

---

## Step 1: Route Mode

Parse `$ARGUMENTS`:
- `init [topic/vision]` → **Mode 1: Initialize Overview & Context Map**
- `context <slug> [notes]` → **Mode 2: 3-Layer Context Specification**
- `update <target> [change]` → **Mode 3: Controlled Spec Update**
- `update` (without `<target>`): if `[Backlog]` or `[Backlog + extension point]` items exist, ask the user via `Runtime-aware questions` whether to update a target spec (**Mode 3**) or promote backlog items (**Mode 6: `promote`**); otherwise proceed to **Mode 3** and ask which target to update. In `HANDOFF_MODE=1`, stop and return the unresolved target/mode decision.
- `promote [notes]` → **Mode 6: Interactive Backlog Promotion**
- `check` → **Mode 4: Read-Only Spec Consistency Audit**
- `status` → **Mode 5: Read-Only Coverage & Scope Summary**
- No explicit subcommand:
  - If `<paths.specs>/00-overview.md` does not exist → **Mode 1 (`init`)** using `$ARGUMENTS` as `[topic/vision]`.
  - If `<paths.specs>/00-overview.md` exists and `$ARGUMENTS` contains free-text topic/notes → preserve the text and ask whether to treat it as a new `context <slug>`, an `update <target>`, `promote`, or a fresh `init` re-baseline (or run `check`/`status`).
  - If `<paths.specs>/00-overview.md` exists and `$ARGUMENTS` is empty → ask user which action to perform (`context`, `promote`, `update`, `check`, `status`).

In `HANDOFF_MODE=1` or subagent runs:
- `check` and `status` may run read-only.
- `init`, `context`, `update`, and `promote` require interactive user product decisions — never invent product scope, presets, or `[MVP]`/`[Out of Scope]` choices autonomously. Stop and return unresolved material decisions to the caller.

---

## Mode Procedures (Selective Reference Loading)

### Mode 1: Initialize Overview & Context Map (`init`)
Read in full before starting:
1. [3-layer methodology](references/SPEC-METHODOLOGY.md)
2. [NFR and lifecycle checklist](references/SPEC-NFR-AND-LIFECYCLES.md)
3. [Spec file templates](references/SPEC-TEMPLATES.md)

Workflow:
1. Run the Legacy `paths.specs` Safety Check.
2. **Evidence & Hypothesis Audit:** Read `$ARGUMENTS`, `DESCRIPTION.md`, `ARCHITECTURE.md`, and `RESEARCH.md` (if present); inspect existing code if not greenfield. Separate **verified domain code** from **setup drafts/starter boilerplate** (such as tentative `DESCRIPTION.md` scope or example folders in `ARCHITECTURE.md`) so early guesses never lock product design.
3. **Intent & Scope Gate (when the topic is broad or benchmark-anchored, e.g., "competitor to X"):**
   - Before running deep market benchmarking, ask 1 focused question to clarify product ambition: (a) a modern-stack replacement preserving the incumbent's deployment/UX ergonomics, (b) a category-wide next-gen platform competing against multiple classes of tools, or (c) a focused vertical/niche solution.
4. **Adaptive Domain Discovery, Benchmarking & Positioning (before context design):**
   - **Full Benchmarking (broad/greenfield or analog-anchored products):** Investigate modern architectural paradigms, best practices, and leading solutions in the target domain (`WebSearch`/`WebFetch` when exposed and online; otherwise structured comparative analysis noting external search was skipped). Apply the **Anti-Anchoring Rule** (never clone one analog, competitor, or template 1-to-1; compare **3–4 modern implementation archetypes** and build a **System Requirements & Solution Options Matrix**).
   - **Fast-Track Discovery (when scope/positioning is already clear):** When the user supplies detailed requirements, `RESEARCH.md` already settled system options, or the project is a focused internal tool / CLI / library without competitive market positioning, skip external competitor matrices (record `N/A — focused/user-specified scope` in `00-overview.md`) and jump directly to confirming remaining boundaries and topology.
   - Ask only unresolved **positioning questions** along separated axes — audience & differentiator, **delivery & tenancy model**, **deployment & scaling topology**, extensibility/isolation boundary, and **operational & complexity budget** (reuse answers already present in `$ARGUMENTS`/`RESEARCH.md`; batch independent axes only when the exposed question tool supports it per `Runtime-aware questions`). Flag incompatible expectations immediately and propose pragmatic compromises.
5. **Propose Bounded Contexts & Glossary:** Derive contexts from the **confirmed positioning, paradigm, system decisions, and verified codebase** (never copying speculative `ARCHITECTURE.md` folders blindly), explain domain terms simply without jargon, and confirm boundaries + glossary with the user one decision at a time. If agreed contexts diverge from `ARCHITECTURE.md` example folders/pattern, flag the mismatch and recommend updating `/aif-architecture` after `/aif-spec`.
6. **Cross-Cutting NFRs:** Walk through auth/sessions, authorization, security/validation, rate limiting, **pagination & limits in all list endpoints/views**, deletion/archiving/snapshot policies, concurrency/idempotency, observability, and confirm concrete rules.
7. Write `<paths.specs>/00-overview.md` (with `<!-- aif:spec-mode:modular -->`, `status: draft` until user accepts, market landscape & system decision matrix, benchmark/positioning summary, `SPEC-NFR-*` IDs, glossary, context map, scope register).
8. Offer to immediately specify the first context via Mode 2 (`context <slug>`) or stop so user can review `00-overview.md` (and update `/aif-architecture` if misaligned, or run `/aif-roadmap` once contexts are ready).

### Mode 2: 3-Layer Context Specification (`context <slug>`)
Read in full before starting:
1. [3-layer methodology](references/SPEC-METHODOLOGY.md)
2. [NFR and lifecycle checklist](references/SPEC-NFR-AND-LIFECYCLES.md)
3. [EARS and GWT specification guide](references/SPEC-EARS-AND-GWT.md)
4. [Spec file templates](references/SPEC-TEMPLATES.md)

Workflow:
1. Ensure `<paths.specs>/00-overview.md` exists (if missing, run `init` or ask user to confirm creating overview first). Read `00-overview.md` and only sibling `<NN>-*.md` files linked via `depends_on` or `Cross-Context Interactions` (avoid loading unrelated context files) to detect cross-context dependencies. If introducing a major new subsystem not yet benchmarked, compare modern implementation practices and ask clarifying positioning questions first.
2. **Layer 1 (Work Model & Presets):** Present 2–4 realistic business modes/presets from basic to advanced, explain trade-offs simply, and get user selection.
3. **Layer 2 (Core Functionality & Domino Effect):** Break down mandatory components, present implementation options with pros/limitations and **cross-context domino impact** on sibling contexts. Confirm choices.
4. **Layer 3 (Extensions & Scope Triage):** List optional/advanced capabilities and classify each with the user as `[MVP]`, `[Backlog + extension point]` (defining the exact MVP stub/port/event/column), `[Backlog]`, or `[Out of Scope]`.
5. **Hidden Requirements & Lifecycle Probe:** Define State Machines (states, allowed transitions + guards, **explicitly forbidden transitions**), deletion/archiving/snapshot rules, concurrency/race protections, and context-specific pagination/limits/NFRs. Check logical consistency against sibling contexts and `00-overview.md`.
6. **Formalize:** Author EARS requirements (`SPEC-<CTX>-REQ-*`, `SPEC-<CTX>-INV-*`, `SPEC-<CTX>-NFR-*`) and `Given / When / Then` acceptance criteria (`SPEC-<CTX>-AC-*`) with verification methods (`unit`, `integration`, `e2e`, `qa-manual`, `qa-agent`, `security-audit`, `static`).
7. Ask user whether to mark status as `accepted` or keep `draft`. Write `<paths.specs>/<NN>-<slug>.md` and synchronize `00-overview.md` (context table, domino matrix, scope register, glossary, `affects` links).

### Mode 3: Controlled Spec Update (`update <target>`)
Read in full before starting:
1. [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md)
2. [EARS and GWT specification guide](references/SPEC-EARS-AND-GWT.md)

Workflow:
1. Read `00-overview.md`, target context(s), `paths.roadmap` (if present), and scan active plans (`paths.plan`, `paths.plans/*.md`, `paths.plans/*/index.md`) in read-only mode for references to affected `SPEC-*` IDs.
2. Perform cross-context domino & contradiction analysis for the requested change.
3. Present exact proposed changes, affected `SPEC-*` IDs, and impacted downstream roadmap/plans; require **explicit user approval** before any write.
4. Update the target spec file(s) and `00-overview.md` (`version`, `updated`, `Spec Changelog`). Never silently rewrite `ROADMAP.md` or active plans — instruct the user to update `/aif-roadmap` or rebase affected plans with `/aif-improve` or `/aif-plan`.

### Mode 4 & Mode 5: Audit (`check`) and Summary (`status`)
Read in full before starting:
- [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md)
- For `check`, also read [NFR and lifecycle checklist](references/SPEC-NFR-AND-LIFECYCLES.md).

Both `check` and `status` are strictly **read-only** (no file edits). `check` reports gaps, cross-context contradictions, missing NFRs (e.g. missing pagination or deletion policy), vague EARS wording, unverified ACs, or broken `audit-artifacts` metadata. `status` reports context coverage (`[MVP]` / `[Backlog + extension point]` / `[Backlog]` / `[Out of Scope]` counts) and active `## Spec Context` plan drift.

### Mode 6: Interactive Backlog Promotion (`promote`)
Read in full before starting:
1. [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md)
2. [EARS and GWT specification guide](references/SPEC-EARS-AND-GWT.md)

Workflow:
1. Scan `00-overview.md` and all `<NN>-*.md` context files for `[Backlog + extension point]` and `[Backlog]` capabilities. If none exist, report that all cataloged items are already active or excluded, and stop.
2. Present a numbered list grouped by context (with `EXT` seam IDs and dependencies) and let the user select which items to promote into the next delivery wave via `AskUserQuestion` (multi-select when supported, or numbered selection).
3. Run the Mode 3 Controlled Update domino/drift check + Impact Summary confirmation, then promote selected items to active `[MVP]` scope (with `Target Milestone`), author/refine missing EARS `REQ`/`INV` and `Given / When / Then` `AC` criteria, and update `00-overview.md` (`version`, `updated`, `Spec Changelog`). Never edit `ROADMAP.md` or active plans directly — instruct the user to run `/aif-roadmap` to schedule the promoted milestones and `/aif-improve` or `/aif-plan` to rebase drifted plans.

---

## Artifact Ownership

- **Primary write ownership:** `paths.specs/*` (`00-overview.md` and `<NN>-<context>.md`) ONLY.
- **Read-only context:** `paths.description`, `paths.architecture`, `paths.roadmap`, `paths.research`, `paths.rules_file`, `paths.rules`, `paths.plan`, `paths.plans`, `config.yaml`, and all application source code.
- **No implementation / no plan or roadmap creation:** After finalizing or updating specs, recommend `/aif-roadmap` (to sequence `[MVP]` and extension points into `ROADMAP.md`) or `/aif-plan` (to plan a milestone/context), and stop.
