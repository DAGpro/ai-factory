export const CAP_ID_RE = /^SPEC-[A-Z0-9-]+-CAP-\d+$/;
export const SPEC_ID_BODY_PATTERN = 'SPEC-(?:[A-Z0-9-]+-)?(?:CAP|REQ|INV|NFR|EXT|AC)-\\d+|SPEC-NFR-(?:[A-Z0-9-]+-)?\\d+';
const SPEC_ID_TOKEN_RE = new RegExp(SPEC_ID_BODY_PATTERN, 'g');
// Canonical SPEC IDs are uppercase. Keep every ID regex case-sensitive so a lowercase
// declaration can never validate here and then disappear from token-based checks.
export const SPEC_ID_EXACT_RE = new RegExp(`^(?:${SPEC_ID_BODY_PATTERN})$`);

export const REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR)-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const TRACE_REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?(?:REQ|INV|NFR|EXT)-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const NFR_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9-]+-)?NFR-\d+$|^SPEC-NFR-(?:[A-Z0-9-]+-)?\d+$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export function extractSpecTokens(text: string): string[] {
  return [...text.matchAll(SPEC_ID_TOKEN_RE)].map(m => m[0]);
}
