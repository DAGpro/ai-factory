import { logDebug } from './log.js';

export const SPEC_ID_BODY_PATTERN = 'SPEC-(?:[A-Z0-9]+-)+(?:CAP|REQ|INV|NFR|EXT|AC)-\\d+|SPEC-NFR-(?:[A-Z0-9]+-)*\\d+';
// Canonical SPEC IDs are uppercase. Keep every ID regex case-sensitive so a lowercase
// declaration can never validate here and then disappear from token-based checks.
export const SPEC_ID_EXACT_RE = new RegExp(`^(?:${SPEC_ID_BODY_PATTERN})$`);

export const REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9]+-)+(?:REQ|INV|NFR)-\d+$|^SPEC-NFR-(?:[A-Z0-9]+-)*\d+$/;
export const TRACE_REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9]+-)+(?:REQ|INV|NFR|EXT)-\d+$|^SPEC-NFR-(?:[A-Z0-9]+-)*\d+$/;
export const NFR_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9]+-)+NFR-\d+$|^SPEC-NFR-(?:[A-Z0-9]+-)*\d+$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

const SPEC_TOKEN_CANDIDATE_RE = /SPEC-[A-Z0-9-]+/g;
const SPEC_ID_KIND_SET = new Set(['CAP', 'REQ', 'INV', 'NFR', 'EXT', 'AC']);
const ALNUM_UPPER_RE = /^[A-Z0-9]+$/;
const DIGITS_RE = /^\d+$/;

/**
 * Linear-time validator for canonical `SPEC-*` identifiers (avoids nested-hyphen backtracking).
 */
export function isValidSpecId(token: string): boolean {
  if (!token.startsWith('SPEC-')) return false;
  const parts = token.split('-');
  if (parts.length < 3 || parts[0] !== 'SPEC') return false;
  const last = parts[parts.length - 1];
  if (!DIGITS_RE.test(last)) return false;

  if (parts[1] === 'NFR') {
    for (let i = 2; i < parts.length - 1; i += 1) {
      if (!ALNUM_UPPER_RE.test(parts[i])) return false;
    }
    return true;
  }

  const kind = parts[parts.length - 2];
  if (parts.length < 4 || !SPEC_ID_KIND_SET.has(kind)) return false;
  for (let i = 1; i < parts.length - 2; i += 1) {
    if (!ALNUM_UPPER_RE.test(parts[i])) return false;
  }
  return true;
}

/**
 * Capability check that shares the canonical validator: a token is a CAP only when the
 * structural rules in `isValidSpecId` pass and its kind segment is `CAP`.
 */
export function isCapId(token: string): boolean {
  return isValidSpecId(token) && /-CAP-\d+$/.test(token);
}

/**
 * Extract canonical `SPEC-*` tokens in linear time (`O(n)`), immune to ReDoS on long `SPEC-A-A-...` runs.
 */
export function extractSpecTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(SPEC_TOKEN_CANDIDATE_RE)) {
    const parts = match[0].split('-');
    if (parts.length < 3 || parts[0] !== 'SPEC' || !parts.some(p => DIGITS_RE.test(p))) continue;
    let start = 0;
    while (start < parts.length) {
      if (parts[start] !== 'SPEC' || start + 2 >= parts.length) {
        start += 1;
        continue;
      }
      let matchedEnd = -1;
      let brokenAt = -1;
      if (parts[start + 1] === 'NFR') {
        for (let j = start + 2; j < parts.length; j += 1) {
          if (DIGITS_RE.test(parts[j])) {
            matchedEnd = j;
            break;
          }
          if (!ALNUM_UPPER_RE.test(parts[j])) {
            brokenAt = j;
            break;
          }
        }
      }
      if (matchedEnd < 0) {
        let nonNfrBrokenAt = -1;
        for (let j = start + 2; j < parts.length - 1; j += 1) {
          if (!ALNUM_UPPER_RE.test(parts[j - 1])) {
            nonNfrBrokenAt = j - 1;
            break;
          }
          if (SPEC_ID_KIND_SET.has(parts[j]) && DIGITS_RE.test(parts[j + 1])) {
            matchedEnd = j + 1;
            break;
          }
        }
        if (matchedEnd < 0) {
          brokenAt =
            brokenAt >= 0 && nonNfrBrokenAt >= 0
              ? Math.min(brokenAt, nonNfrBrokenAt)
              : Math.max(brokenAt, nonNfrBrokenAt);
        }
      }
      if (matchedEnd >= 0) {
        const candidate = parts.slice(start, matchedEnd + 1).join('-');
        // A completed ID followed by another uppercase/digit segment is only a legitimate
        // split when that segment starts a new SPEC ID (glued IDs). Otherwise
        // `SPEC-AUTH-REQ-001-999` would silently resolve to `SPEC-AUTH-REQ-001`, hiding a
        // typo or a malformed reference behind an existing ID.
        const nextSegment = parts[matchedEnd + 1];
        const continuesMalformedId =
          nextSegment !== undefined &&
          nextSegment !== 'SPEC' &&
          ALNUM_UPPER_RE.test(nextSegment);
        if (continuesMalformedId) {
          logDebug('[FIX] Rejected SPEC ID prefix followed by a non-ID uppercase segment', {
            candidate,
            nextSegment,
          });
        } else if (isValidSpecId(candidate)) {
          tokens.push(candidate);
        }
        start = matchedEnd + 1;
      } else if (brokenAt >= 0) {
        start = brokenAt + 1;
      } else {
        // The NFR scan just exhausted the whole suffix with no digit and no broken part:
        // no later start can match either, and rescanning from a nested SPEC-NFR made
        // crafted `SPEC-1-SPEC-NFR-SPEC-NFR-...` input quadratic.
        if (parts[start + 1] === 'NFR') break;
        // Non-NFR scan already checked every `KIND + DIGITS` boundary in the tail; only a nested
        // `SPEC-NFR-` can still match without re-scanning non-NFR segments.
        let nextNfrStart = -1;
        for (let k = start + 1; k < parts.length - 2; k += 1) {
          if (parts[k] === 'SPEC' && parts[k + 1] === 'NFR') {
            nextNfrStart = k;
            break;
          }
        }
        if (nextNfrStart >= 0) {
          start = nextNfrStart;
        } else {
          break;
        }
      }
    }
  }
  return tokens;
}
