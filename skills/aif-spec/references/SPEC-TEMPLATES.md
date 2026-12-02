# Specification File Templates

Use these canonical templates when creating `00-overview.md` and `<NN>-<context>.md` in `paths.specs`.
Adapt human-readable headings, table captions, and prose to `language.artifacts` and `language.technical_terms`.
**Keep exact compatibility tokens unchanged:**
- `<!-- aif:spec-mode:modular -->`
- YAML frontmatter keys (`id`, `type`, `status`, `owners`, `version`, `updated`, `depends_on`, `affects`, `supersedes`)
- Requirement/AC IDs (`SPEC-*`)
- Status tags (`[MVP]`, `[Backlog + extension point]`, `[Backlog]`, `[Out of Scope]`)
- EARS keywords (`THE SYSTEM SHALL`, `WHEN`, `IF`, `THEN`, `WHILE`, `WHERE`) and `Given` / `When` / `Then`

> **Artifact graph (`ai-factory audit-artifacts`):** Spec files carry `type: spec` frontmatter (`id`, `depends_on`, `affects`). Once context files `<NN>-<slug>.md` with `id: spec-<slug>` exist, list them in `00-overview.md`'s `affects:` field (as synced by `/aif-spec context`) so `00-overview.md` has explicit outgoing links; leave `affects: []` for plan/doc targets unless those artifacts also carry frontmatter `id:` values (standard plan templates omit YAML frontmatter by default, and unknown target IDs fail `audit-artifacts`). If you run `audit-artifacts --strict`, add `implements:` / `documents:` frontmatter on linked plans or docs to clear unreferenced-spec warnings.

---

## 1. Template: `<paths.specs>/00-overview.md`

```markdown
---
id: spec-overview
type: spec
status: draft
owners: [product]
version: 1.0.0
updated: YYYY-MM-DD
affects: []
---
<!-- aif:spec-mode:modular -->

# Technical Specification Overview: [Project Name]

## 1. Product Goal, Market Positioning, and Boundaries
- **Goal:** [Concise statement of what the system solves]
- **Product Ambition:** [Modern replacement of incumbent / Category-wide next-gen platform / Vertical niche]
- **Target Actors:** [Roles / user groups / external systems]
- **Delivery & Tenancy Model:** [Self-hosted single-tenant / Managed multi-tenant SaaS / Hybrid]
- **Scaling Topology & Ops Feasibility:** [Modular monolith / API + workers / Microservices or Edge; confirmed fit with team & ops budget]
- **Chosen Paradigm & Positioning:** [Selected architectural/product paradigm and primary differentiator vs incumbents]
- **Rejected Legacy Patterns:** [Specific anti-patterns from named competitors/legacy systems explicitly avoided]
- **Architecture Alignment Note:** [Matches `ARCHITECTURE.md` / Suggests updating `/aif-architecture` for updated contexts]
- **Early Security Gate Trigger:** [Yes/No — contexts with user input, UI, uploads, or auth requiring `/aif-security-checklist` on first delivery milestones]

### Market Landscape & Competitor Pain-Point Matrix
| Class / Analog | Strengths | Systemic Weaknesses | Our Stance (Adopt / Reject / Differentiate) |
|---|---|---|---|
| [Incumbent / Archetype] | [What works well] | [Structural pain points] | [What we keep, avoid, or beat] |

### System Requirements & Solution Options Matrix
| System Requirement / Subsystem | Options Considered | Pros & Limitations | Selected Approach |
|---|---|---|---|
| [Key capability, e.g. Content Model / Extensibility / Scaling] | [Opt A vs Opt B vs Opt C] | [Concrete trade-offs] | [Chosen option + rationale] |

## 2. Domain Glossary
| Term | Definition (Plain Language) | Owning Context | Forbidden Synonyms |
|---|---|---|---|
| [Term] | [Clear definition] | [context-slug] | [synonyms to avoid] |

## 3. Bounded Contexts Map
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | `CTX` | [01-ctx.md](01-ctx.md) | [Core responsibility] | [Preset name] | `draft` |

## 4. Cross-Context Interactions & Domino Effects
| Source Context / Decision | Affected Context | Domino Impact & Required Contract |
|---|---|---|
| [01-ctx: Core choice] | [02-other] | [What must be stored/exposed/preserved] |

## 5. Master Scope Register
| Context | Item | Status | Extension Contract (if `[Backlog + extension point]`) | Target Stage |
|---|---|---|---|---|
| `CTX` | [Capability] | `[MVP]` | `—` | [Stage ID or TBD] |
| `CTX` | [Deferred hook] | `[Backlog + extension point]` | [Interface / Event / Column] | `Backlog` |
| `CTX` | [Excluded item] | `[Out of Scope]` | `—` | `Excluded` |

## 6. Cross-Cutting Non-Functional Requirements (EARS)
- `SPEC-NFR-AUTH-001` [MVP]: [Auth/session/ownership rule]
- `SPEC-NFR-SEC-001` [MVP]: [Input validation, secret/PII redaction, client-safe errors]
- `SPEC-NFR-RATE-001` [MVP]: [Rate limiting & abuse protection]
- `SPEC-NFR-PAGE-001` [MVP]: THE SYSTEM SHALL paginate all list/search endpoints and UI tables with default limit `<N>`, hard maximum `<M>`, and deterministic sorting.
- `SPEC-NFR-DEL-001` [MVP]: [Default deletion/archiving/snapshot policy]
- `SPEC-NFR-CONC-001` [MVP]: [Concurrency/idempotency policy]
- `SPEC-NFR-LOG-001` [MVP]: [Structured logging & audit trail]

## 7. Spec Changelog
| Version | Date | Author / Session | Summary of Changes | Affected Downstream Artifacts |
|---|---|---|---|---|
| 1.0.0 | YYYY-MM-DD | `/aif-spec init` | Initial overview, NFR baseline, and delivery sequence | `00-sequence.md` |
```

---

## 1b. Template: `<paths.specs>/00-sequence.md`

`00-sequence.md` owns the **ordered delivery sequence and stage completion state** derived directly from the specification so spec-driven projects do not need a separate `ROADMAP.md`. Because `/aif-implement` checks off completed stages here, `00-sequence.md` is **never hashed** in `## Spec Context` (preventing false `WARN [spec-drift]` on active/parallel plans when a stage finishes). Keep `type: roadmap` so `audit-artifacts` indexes it alongside `00-overview.md` without requiring reverse `implements:` links on the tracker itself.

```markdown
---
id: spec-sequence
type: roadmap
status: draft
owners: [product]
version: 1.0.0
updated: YYYY-MM-DD
depends_on: [spec-overview]
affects: []
---
<!-- aif:spec-mode:modular -->

# Spec Delivery Sequence: [Project Name]

> Ordered implementation stages derived from `00-overview.md` and `<NN>-<context>.md`. When `paths.specs` is active, downstream `/aif-roadmap-next`, `/aif-plan`, `/aif-implement`, and `/aif-verify` follow this sequence directly instead of requiring a separate `ROADMAP.md`.

## Delivery Stages

- [ ] **Stage 1: [Name]** — [Goal summary] | Contexts: `01-<ctx>.md` | Covers: `SPEC-<CTX>-REQ-001..003, SPEC-NFR-AUTH-001` | Depends on: `none` | Size: `M`
- [ ] **Stage 2: [Name]** — [Goal summary] | Contexts: `01-<ctx>.md`, `02-<other>.md` | Covers: `SPEC-<CTX>-EXT-002, SPEC-<OTHER>-REQ-001..004` | Depends on: `Stage 1` | Size: `M`

## Completed

| Stage | Covers (`SPEC-*`) | Date |
|-------|-------------------|------|
```

**Stage formatting rules:**
- Order stages by vertical delivery dependencies (foundational auth/data/contracts first, then vertical slices, then `[Backlog + extension point]` seams).
- Quote exact stage names in plan `## Roadmap Linkage` (`Milestone: "Stage 1: [Name]"`); downstream tools resolve stages in order from `## Delivery Stages` just like `## Milestones`.
- Mark a stage `- [x]` and add a row to `## Completed` only when all its `Covers:` requirements/ACs are implemented and verified.

---

## 2. Template: `<paths.specs>/<NN>-<context-slug>.md`

```markdown
---
id: spec-<context-slug>
type: spec
status: draft
owners: [product]
version: 1.0.0
updated: YYYY-MM-DD
depends_on: [spec-overview]
affects: []
---
<!-- aif:spec-mode:modular -->

# Context Specification: [Context Name] (`<CTX>`)

## 1. Purpose and Boundaries
- **Owns:** [Entities, workflows, and invariants owned by this context]
- **Does NOT Own:** [Responsibilities explicitly delegated to sibling contexts]
- **Glossary Anchors:** [Key terms from 00-overview.md]

## 2. Layer 1 — Work Model and Presets
- **Evaluated Presets:**
  1. [Basic preset — description]
  2. [Standard preset — description]
  3. [Advanced preset — description]
- **Selected Preset:** [Chosen preset + rationale]

## 3. Layer 2 — Core Functionality & Domino Effects
| Component | Options Considered | Pros / Limitations | Chosen Option | Domino Effect on Other Contexts |
|---|---|---|---|---|
| [Core item] | [Opt A vs Opt B] | [Trade-offs] | [Opt A] | [Impact or none] |

## 4. Layer 3 — Extensions & Scope Triage
| ID | Capability | Status | Extension Point Contract (if applicable) | Rationale |
|---|---|---|---|---|
| `SPEC-<CTX>-EXT-001` | [Feature] | `[MVP]` | `—` | [Why MVP] |
| `SPEC-<CTX>-EXT-002` | [Feature] | `[Backlog + extension point]` | [Exact port / event / DB column in MVP] | [Why seam reserved] |
| `SPEC-<CTX>-EXT-003` | [Feature] | `[Backlog]` | `—` | [Deferred without seam] |
| `SPEC-<CTX>-EXT-004` | [Feature] | `[Out of Scope]` | `—` | [Explicitly excluded] |

## 5. Entity Lifecycles (State Machines)
### [Entity Name]
- **States:** `Draft`, `Active`, `Archived` (example)
- **Allowed Transitions:**
  | From | To | Trigger | Guard / Precondition | Side Effects & Snapshot Rules |
  |---|---|---|---|---|
  | `Draft` | `Active` | [Action] | [Condition] | [Persisted changes / events] |
- **Forbidden Transitions:**
  - `Archived → Active`: MUST fail with `[ERROR_CODE]` (`HTTP 409`).
- **Deletion, Archiving & Concurrency Policy:** [Soft/hard delete, cascade/restrict, optimistic lock / idempotency]

## 6. Behavioral Requirements (EARS)
- `SPEC-<CTX>-REQ-001` [MVP]: WHEN [trigger], THE SYSTEM SHALL [response].
- `SPEC-<CTX>-INV-001` [MVP]: THE SYSTEM SHALL [invariant].
- `SPEC-<CTX>-NFR-001` [MVP]: [Context-specific pagination/limits/security rule].
- `SPEC-<CTX>-EXT-002` [Backlog + extension point]: THE SYSTEM SHALL expose `[Port/Event/Field]` without active implementation in MVP.

## 7. Acceptance Criteria (`Given / When / Then`)
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| `SPEC-<CTX>-AC-001` | `SPEC-<CTX>-REQ-001` | `Positive` | **Given** ... **When** ... **Then** ... | `integration` |
| `SPEC-<CTX>-AC-002` | `SPEC-<CTX>-INV-001` | `Negative` | **Given** ... **When** ... **Then** ... | `unit` |
| `SPEC-<CTX>-AC-003` | `SPEC-<CTX>-NFR-001` | `Boundary` | **Given** ... **When** ... **Then** ... | `integration` |

## 8. Open Questions / Blockers
- [None, or explicit unresolved items blocking `status: accepted`]
```
