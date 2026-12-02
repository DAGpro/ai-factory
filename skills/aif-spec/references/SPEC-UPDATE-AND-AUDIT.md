# Controlled Spec Update and Consistency Audit

Use this reference for `/aif-spec update <target>`, `/aif-spec check`, and `/aif-spec status`.

## 1. Controlled Update Protocol (`update`)

Specification changes mid-project must never silently invalidate active work. Follow these steps strictly:

1. **Locate and Read Full Spec Scope:**
   - Read `<paths.specs>/00-overview.md`, `<paths.specs>/00-sequence.md` (if present), and all `<NN>-*.md` context files.
   - Read `paths.roadmap` (only if present in hybrid/legacy projects) and scan active plans (`paths.plan`, `paths.plans/*.md`, `paths.plans/*/index.md`) in read-only mode to find any `## Spec Context` or `SPEC-*` IDs affected by the change.
2. **Impact & Domino Analysis:**
   - Classify the requested change:
     - **Clarification (non-breaking):** resolves ambiguity without changing existing `accepted` behavior;
     - **Behavioral change / Extension promotion:** alters an existing `REQ`/`INV`/`NFR`, state transition, data model, or moves an item between `[Out of Scope]` / `[Backlog]` / `[MVP]`;
     - **Superseding change:** replaces an earlier rule (`status: superseded` or explicit changelog deprecation).
   - Check every sibling context for domino effects (shared entities, events, deletion rules, NFR overrides).
   - Check `00-sequence.md` stages and every active plan referencing the affected files/IDs.
3. **Explicit User Confirmation (Mandatory):**
   - Present a concise Impact Summary:
     - Modified spec files and `SPEC-*` IDs;
     - Domino impacts on sibling contexts;
     - Affected delivery stages in `00-sequence.md` (and whether any completed `[x]` stage must be reopened);
     - Active plans whose `## Spec Context` SHA256 will drift (`WARN [spec-drift]`).
   - Ask for explicit confirmation before writing. In `HANDOFF_MODE=1` or non-interactive runs, do **NOT** execute spec mutations — return the proposed impact as a blocker for human/spec-team decision.
4. **Apply Update Atomically:**
   - Update target `<NN>-<context>.md`, `00-overview.md` (Glossary, Domino table, Scope Register, `affects` links when contexts are added or superseded, `version` bump, `updated` date, `Spec Changelog`), and `00-sequence.md` (add/update affected stages without resetting unrelated `[x]` stages).
   - Do **NOT** edit `paths.plan`, `paths.plans/*`, or `paths.roadmap` from `/aif-spec`. Output the exact follow-up commands (`/aif-improve` / `/aif-plan` rebase, `/aif-roadmap-next`) for the user.

## 2. Read-Only Spec Audit (`check`)

Run all checks below without modifying any file. Classify findings as `FAIL` (blocking) or `WARN` (advisory):

1. **Structural & Discovery Integrity:**
   - `00-overview.md` exists and contains `<!-- aif:spec-mode:modular -->` exactly once (`FAIL` if missing when other spec files exist).
   - `00-sequence.md` exists and contains `<!-- aif:spec-mode:modular -->` (`WARN` if missing when contexts are defined; `FAIL` if `00-sequence.md` exists with broken dependencies or unmapped stages).
   - Every `<NN>-*.md` context file is listed in `00-overview.md` Bounded Contexts Map (`WARN` if unindexed).
   - YAML frontmatter `id` values are unique; `depends_on` / `affects` point to existing `id`s with no cycles (consistent with `ai-factory audit-artifacts`).
2. **ID & Coverage Integrity:**
   - No duplicate `SPEC-*` IDs across all files (`FAIL`).
   - Every `[MVP]` capability has at least one EARS `REQ`/`INV`/`NFR` and at least one `AC` (`FAIL`).
   - Every `[Backlog + extension point]` capability defines a concrete extension contract (`EXT` ID + interface/event/column) (`FAIL` if missing).
   - No item is marked `[MVP]` while contradicting an `[Out of Scope]` exclusion (`FAIL`).
   - When `00-sequence.md` exists, every `[MVP]` and `[Backlog + extension point]` `SPEC-*` requirement is scheduled in at least one delivery stage, no `[Out of Scope]` item is scheduled (`FAIL`), and `Depends on:` has no cycles (`FAIL`).
3. **Lifecycle & Cross-Cutting NFR Completeness:**
   - Stateful entities have both allowed AND explicitly forbidden transitions (`WARN` if forbidden transitions omitted).
   - Deletion/archiving/snapshot and concurrency/idempotency policies are defined (`WARN`/`FAIL` if stateful mutations lack them).
   - Pagination rule (`default` + `max` limit + deterministic sort) exists for list/search interfaces (`FAIL` if missing when lists exist).
   - Auth/authorization, validation, rate limiting, and error-redaction NFRs are resolved (`N/A` allowed only with rationale).
4. **EARS & Meaning Quality:**
   - Scan for vague adjectives/phrases without observable criteria (*"properly", "fast", "as needed", "etc."*).
   - Ensure no `Open Questions` remain on contexts marked `status: accepted` (`FAIL` if `accepted` still has blocking open questions).
5. **Downstream Drift Check (Advisory):**
   - Compare SHA256 of normative spec files (`00-overview.md` and `<NN>-*.md`, excluding `00-sequence.md`) against `## Spec Context` in active plans; report any stale active plan as `WARN [spec-drift]`.

## 3. Coverage & Status Summary (`status`)

Read-only report in `ui_language`:
- Spec location (`paths.specs`), overview version, profile, and status (`draft` / `accepted`).
- Delivery sequence progress from `00-sequence.md`: completed vs. open stages (`X/Y`), resolved vs. remaining `[MVP]` `SPEC-*` IDs, and next ready stage.
- Table of contexts: `Slug | Status | [MVP] count | [Backlog + ext] count | [Backlog] count | [Out of Scope] count | Resolved / Total MVP | Open questions`.
- Active plans linked via `## Spec Context` and whether their spec SHA256 matches current normative files on disk.
