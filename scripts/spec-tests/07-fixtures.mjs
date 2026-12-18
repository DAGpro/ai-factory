// Shared fixtures for the split review/audit regression suites (07 and 07b).

export function createSpecFixtures({ writeSpecFile }) {
  const writeOverview = (dir) => writeSpecFile(dir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const writeContext = (dir, fileName, id, dependsOn = []) =>
    writeSpecFile(dir, fileName, `---
id: ${id}
type: spec
status: accepted
version: 1.0.0
${dependsOn.length > 0 ? `depends_on: [${dependsOn.join(', ')}]\n` : ''}---
<!-- aif:spec-mode:modular -->
# ${id}

## 6. Requirements
- \`${id.toUpperCase()}-REQ-001\` [MVP]: THE SYSTEM SHALL behave.
`);
  return { writeOverview, writeContext };
}

export const pinRef = version => ({
  specFile: 'x.md',
  pinnedVersion: version,
  pinnedStatus: 'accepted',
  pinnedSha256: 'a'.repeat(64),
  rawSha256: 'a'.repeat(64),
  hasMetadataBlock: true,
});
