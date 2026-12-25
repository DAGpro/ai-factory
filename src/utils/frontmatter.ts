import { parse as parseYaml } from 'yaml';

export interface FrontmatterSplit {
  rawYaml: string;
  body: string;
}

/**
 * Split a leading YAML frontmatter block from a markdown document.
 * The closing delimiter is a whole `---` line, not the first `\n---\n` substring:
 * a block scalar may legitimately contain an indented `---` line.
 *
 * `skills/aif-roadmap/references/spec-hash.mjs` keeps a dependency-free mirror for standalone
 * use outside the CLI; normalization parity is covered by `scripts/spec-tests`.
 */
export function splitFrontmatter(
  content: string,
  options: { normalizeLineEndings?: boolean; stripBom?: boolean } = {},
): FrontmatterSplit | null {
  // Callers that already normalized line endings (spec hashing) must opt out: a second
  // `\r\n` pass would turn `\r\r\n` into `\n` here but not in the bundled spec-hash mirror.
  // The BOM strip is also opt-out: the spec hashing path already stripped exactly one BOM, and
  // stripping a second one here made `\uFEFF\uFEFF---` hash differently from the mirror.
  const withoutBom = options.stripBom === false ? content : content.replace(/^\uFEFF/, '');
  // Normalize lone CR too: hashing/scanners normalize `\r\n|\r`, and a CR-only file whose
  // frontmatter is invisible here would hash deterministically yet be reported as unmarked.
  const normalized = options.normalizeLineEndings === false ? withoutBom : withoutBom.replace(/\r\n|\r/g, '\n');
  if (!normalized.startsWith('---\n')) return null;

  const lines = normalized.split('\n');
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) {
      return {
        rawYaml: lines.slice(1, i).join('\n'),
        body: lines.slice(i + 1).join('\n'),
      };
    }
  }
  return null;
}

export type FrontmatterInspection =
  | { kind: 'none' }
  | { kind: 'valid'; fields: Record<string, unknown> }
  | { kind: 'invalid' };

/**
 * Inspect leading YAML frontmatter, distinguishing absent/empty blocks (`none`),
 * valid YAML mappings (`valid`), and malformed or non-mapping blocks (`invalid`).
 */
export function inspectFrontmatterObject(content: string): FrontmatterInspection {
  const split = splitFrontmatter(content);
  if (!split) return { kind: 'none' };
  try {
    const parsed: unknown = parseYaml(split.rawYaml, { schema: 'failsafe' });
    if (parsed === null || parsed === undefined) return { kind: 'none' };
    if (Array.isArray(parsed)) return { kind: 'invalid' };
    if (typeof parsed !== 'object') {
      // A bare scalar between two `---` lines is a thematic-break pair, not frontmatter;
      // treating it as invalid made audit-artifacts fail ordinary markdown.
      return { kind: 'none' };
    }
    return { kind: 'valid', fields: parsed as Record<string, unknown> };
  } catch {
    return { kind: 'invalid' };
  }
}

/**
 * Parse frontmatter into a mapping with the YAML `failsafe` schema, which keeps every
 * scalar as written (`on` stays "on", `1.10` stays "1.10" instead of becoming 1.1).
 * Returns null when the document has no frontmatter or it is not a mapping.
 */
export function parseFrontmatterObject(content: string): Record<string, unknown> | null {
  const inspected = inspectFrontmatterObject(content);
  return inspected.kind === 'valid' ? inspected.fields : null;
}
