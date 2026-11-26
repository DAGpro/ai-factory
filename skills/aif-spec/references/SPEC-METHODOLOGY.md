# Domain-Driven Specification Methodology

Use this methodology in `/aif-spec init` and `/aif-spec context <slug>`.
The goal is to eliminate guesswork for downstream planning and autonomous execution without requiring deep domain-engineering expertise from the user.

## Communication Principles

- **Plain language first:** Explain every domain or technical concept (idempotency, soft delete, optimistic locking, cursor pagination, event port) in plain terms tied to concrete business consequences before asking the user to decide.
- **One decision at a time:** Follow the Runtime-aware questions contract. Never dump a 20-question form on the user.
- **Surface trade-offs explicitly:** Every option must state what the user gains, what it limits, and how it affects other contexts.
- **Never guess product behavior:** If the user is unsure, propose a concrete safe default with its consequences and get explicit confirmation.

## 1. Domain Decomposition & Glossary (`init`)

1. **Identify Bounded Contexts:** Split the product into cohesive business subsystems (for example: `auth`, `users`, `catalog`, `orders`, `billing`, `notifications`, `admin-audit`). Avoid splitting by technical layer (`controllers`, `database`) — split by business responsibility and owned data.
2. **Define Context Boundaries:** For each context, state:
   - What entities and business rules it **owns**;
   - What it explicitly **does not own** (delegated to sibling contexts);
   - Which external actors or systems interact with it.
3. **Build the Unified Glossary (`00-overview.md`):**
   - Every ambiguous term (e.g., "Order", "Draft", "Customer", "Workspace", "Active") gets one canonical name, one crisp definition, one owning context, and a list of forbidden synonyms so plans and code never drift into naming ambiguity.

## 2. Three-Layer Breakdown Per Context (`context <slug>`)

Walk through each context in three explicit layers:

### Layer 1: Work Model and Presets (Business Modes)
Present 2–4 coherent operating presets ordered from simplest to most feature-rich:
- **Basic / Minimal preset:** smallest viable operating model (e.g., single-tenant, single currency, email/password only).
- **Standard preset:** typical production operating model (e.g., multi-role, verification, audit trail).
- **Advanced / Enterprise preset:** strict compliance or multi-org workflows (e.g., approval chains, quotas, SSO).

Record the chosen preset and any explicit per-dimension overrides.

### Layer 2: Core Functionality (Mandatory Components)
Identify the non-negotiable components required for the context to work at all. For each core component:
1. Present 2–3 realistic implementation approaches.
2. List **Pros**, **Constraints/Limitations**, and **Domino Effect** on other contexts.
   - Example domino effect: Choosing "immutable order snapshots at checkout" in `orders` requires `catalog` to preserve historical SKU prices/names (or store snapshots in `orders`) and affects `billing` refunds.
3. Record the agreed decision and propagate domino impacts into `00-overview.md` and affected sibling contexts.

### Layer 3: Extensible Functionality (Scope Triage)
Enumerate secondary, growth, or edge capabilities for the context and classify **every** item into exactly one of four statuses:

| Status Tag | Meaning | Planning / Implementation Rule |
|---|---|---|
| `[MVP]` | Required in initial release | Must have EARS requirements, ACs, and be scheduled in `ROADMAP.md` / `/aif-plan`. |
| `[Backlog + extension point]` *(ru: `[Backlog + точка расширения]`)* | Deferred feature, but MVP must reserve a clean seam | **Must** specify the exact MVP extension contract (e.g., interface/port name, domain event, nullable DB column, reserved enum value, config hook) so future work does not require breaking rewrites. |
| `[Backlog]` | Deferred feature with no MVP work | Explicitly excluded from MVP tasks; no stubs or speculative abstractions allowed in MVP code. |
| `[Out of Scope]` | Explicitly forbidden/excluded from the project boundaries | Downstream `/aif-plan`, `/aif-implement`, `/aif-verify`, and `/aif-review` MUST reject attempts to implement it as scope creep. |

## 3. Cross-Context Contradiction Check

Before finalizing `00-overview.md` or any `<NN>-<context>.md`, explicitly verify:
1. **Authority & Ownership:** No two contexts claim write ownership of the same entity or state transition.
2. **Lifecycle Alignment:** If Context A archives or deletes Entity X, Context B (which references X) defines matching behavior (snapshot copy, cascade, restrict, or tombstone).
3. **Preset Consistency:** Choices in Layer 2/3 do not contradict the Layer 1 preset or Cross-Cutting NFRs (e.g., choosing anonymous checkout while NFR requires strict per-user audit attribution).
4. **Extension Seam Integrity:** Every `[Backlog + extension point]` names a real boundary compatible with `ARCHITECTURE.md`.

Resolve any contradiction with the user before setting `status: accepted`.
