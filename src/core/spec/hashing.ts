import { createHash } from 'crypto';
import { splitFrontmatter } from '../../utils/frontmatter.js';
import { logDebug } from './log.js';
import {
  compareCodePoints,
  extractInlineHeadingSectionTags,
  findSetextHeadingLines,
  findUnclosedHtmlCommentOpener,
  isMarkdownSeparatorRow,
  SECTION_MARKER_RE,
  splitFencedSegments,
  splitMarkdownTableRow,
  stripBomAndNormalizeLf,
  stripFencedCodeBlocks,
  stripHtmlCommentsFromLine,
  stripHtmlCommentsOutsideInlineCode,
  stripInlineCodeSpans,
} from './markdown.js';

// Keep these alias lists identical to skills/aif-roadmap/references/spec-hash.mjs (asserted by scripts/spec-tests).
// Version of the normalized-hash contract. `v2` adds comment-aware fence scanning, Setext
// section boundaries, structured-changelog-only exclusion, and unclosed-comment tail parity.
// Mirrored as NORMALIZATION_VERSION in spec-hash.mjs.
export const SPEC_HASH_NORMALIZATION_VERSION = 'v2';
// A changelog section is excluded from the hash, so requirement-shaped text hidden inside one
// would be invisible to pin drift. Keep such a section in the hash (and fail it in spec check).
// Covers English modals (SHALL/MUST/SHOULD/NEVER/ALWAYS, case-insensitive) and common Russian
// obligation words, since artifact language is configurable. Mirrored byte-for-byte in
// spec-hash.mjs.
export const NORMATIVE_CHANGELOG_CONTENT_RE = /\bthe\s+system\s+(?:shall|must|will|should)\b|\b(?:shall|must)\s+not\s+(?:be\s+)?(?:implemented|enforced|allowed|permitted|required)\b|\b(?:shall|must|should|never|always)\b|\b(?:is|are|was|were)\s+not\s+(?:allowed|permitted|supported|implemented|enforced)\b|\b(?:is|are)\s+prohibited\b|(?:^|[^\p{L}\p{N}_])(?:должен|должна|должно|должны|обязан|обязана|обязано|следует|запрещено|нельзя|не\s+допуска(?:ется|ются)|не\s+разреша(?:ется|ются)|запреща(?:ется|ются)|запрещ[её]н[аоы]?|подлежит)(?=$|[^\p{L}\p{N}_])/iu;

// A changelog entry starts with a version or a date (`1.2.3`, `v1.2.3`, `[1.2.3]`,
// `2026-12-15`, `15.12.2026`). Free-form prose is not a changelog entry and stays in the hash.
const CHANGELOG_ENTRY_RE =
  /^(?:\[)?v?\d+(?:\.\d+){0,3}(?:[-\s.:\]]|$)|\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}/i;
const CHANGELOG_TABLE_HEADER_RE = /(?:version|date|дата|версия|change|изменен|summary|author|автор)/i;

/**
 * True when every line of a changelog block is a recognized entry: version/date bullets with
 * continuations, a versioned table, comments/markers, blank lines, or horizontal rules.
 * Used by both hashing (exclude only structured changelogs) and check (reject free-form prose).
 */
export function isStructuredChangelogLines(lines: string[]): boolean {
  let previousWasEntry = false;
  let inTable = false;
  let previousTableRowWasEntry = false;
  let inComment = false;

  // A table row is an entry when one of its cells starts with a version or a date.
  const tableRowHasEntry = (row: string): boolean =>
    row.split('|').some(cell => CHANGELOG_ENTRY_RE.test(cell.trim()));

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      previousWasEntry = false;
      inTable = false;
      previousTableRowWasEntry = false;
      continue;
    }
    if (/^ {0,3}#{1,2}\s+/.test(raw)) {
      previousWasEntry = false;
      inTable = false;
      previousTableRowWasEntry = false;
      continue;
    }
    if (inComment) {
      // Track real comment state: a prose line that merely ends with `-->` is not a comment.
      if (trimmed.includes('-->')) inComment = false;
      previousWasEntry = false;
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inComment = true;
      previousWasEntry = false;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      previousWasEntry = false;
      inTable = false;
      previousTableRowWasEntry = false;
      continue;
    }
    if (trimmed.startsWith('|')) {
      if (!inTable) {
        inTable = true;
        // A new table: a changelog-shaped header row, or a headerless row that is itself an
        // entry. Anything else is free-form and could hide a contract change.
        if (CHANGELOG_TABLE_HEADER_RE.test(trimmed)) {
          previousTableRowWasEntry = false;
          previousWasEntry = false;
          continue;
        }
        if (!tableRowHasEntry(trimmed)) return false;
        previousTableRowWasEntry = true;
        previousWasEntry = false;
        continue;
      }
      if (isMarkdownSeparatorRow(trimmed)) {
        previousWasEntry = false;
        continue;
      }
      // Data rows must be entries (or continuation of one): free-form rows could hide a
      // contract change in a section that is excluded from the hash.
      const hasEntry = tableRowHasEntry(trimmed);
      if (!hasEntry && !previousTableRowWasEntry) return false;
      previousTableRowWasEntry = hasEntry;
      previousWasEntry = false;
      continue;
    }
    inTable = false;
    previousTableRowWasEntry = false;
    const bullet = trimmed.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      if (!CHANGELOG_ENTRY_RE.test(bullet[1].trim())) return false;
      previousWasEntry = true;
      continue;
    }
    if (previousWasEntry && /^\s+\S/.test(raw)) continue;
    return false;
  }

  return true;
}
const CHANGELOG_HEADING_ALIASES = [
  'spec changelog',
  'changelog',
  'change log',
  'history',
  'журнал изменений',
  'история изменений',
  'änderungsprotokoll',
  'änderungshistorie',
  'journal des modifications',
  'historique des modifications',
  'registro de cambios',
  'historial de cambios',
  '变更日志',
  '更新日志',
  '变更记录',
  '変更履歴',
  '更新履歴',
  '변경 이력',
  '변경 내역',
  'registro de alterações',
  'histórico de alterações',
  'registro delle modifiche',
  'cronologia delle modifiche',
];
const CONTEXTS_MAP_HEADING_ALIASES = [
  'bounded contexts map',
  'contexts map',
  'карта контекстов',
  'карта ограниченных контекстов',
  'kontextkarte',
  'karte der bounded contexts',
  'carte des contextes',
  'mapa de contextos',
  '上下文映射',
  '上下文地图',
  'コンテキストマップ',
  '컨텍스트 맵',
  'mappa dei contesti',
];

function headingMatchesAliases(headingLine: string, aliases: string[]): boolean {
  if (!/^ {0,3}##\s+/.test(headingLine)) return false;
  // Inline section anchors are metadata, not part of the human-readable title:
  // `## История изменений <!-- aif:section:changelog -->` must still match its alias.
  const normalized = headingLine
    .replace(/<!--\s*aif:section:[a-z0-9-]+\s*-->/gi, '')
    .replace(/^ {0,3}##\s+/, '')
    .replace(/^\d+[.)]\s*/, '')
    .trim()
    .toLowerCase();
  return aliases.some(alias => {
    if (!normalized.startsWith(alias)) return false;
    const rest = normalized.slice(alias.length);
    // Only an exact heading, a trailing colon, or a parenthesized/bracketed suffix counts:
    // `## Changelog Policy` and `## Change log: audit requirements` are normative sections, not changelogs.
    return rest === '' || /^[:：]\s*$/.test(rest) || /^\s*[(（\[]/.test(rest);
  });
}

export function isChangelogHeading(headingLine: string): boolean {
  return headingMatchesAliases(headingLine, CHANGELOG_HEADING_ALIASES);
}

export function isContextsMapHeading(headingLine: string): boolean {
  return headingMatchesAliases(headingLine, CONTEXTS_MAP_HEADING_ALIASES);
}

export const KNOWN_NON_CHANGELOG_TAGS = new Set([
  'contexts-map',
  'scope-register',
  'extensions',
  'acceptance-criteria',
  'open-questions',
]);

export function isKnownNonChangelogHeading(headingLine: string): boolean {
  if (isContextsMapHeading(headingLine)) return true;
  return /^ {0,3}##\s+(?:\d+[.)]\s*)?(?:Product Goal|Domain Glossary|Cross-Context Interactions|Master Scope Register|Cross-Cutting Non-Functional Requirements|Cross-Cutting Requirements|Сквозные требования|Übergreifende Anforderungen|Exigences transverses|Requisitos transversales|横切需求|Cross-Cutting Acceptance Criteria|Сквозные критерии при[её]мки|Übergreifende Akzeptanzkriterien|Critères d['’]acceptation transverses|Criterios de aceptación transversales|横切验收标准|Purpose and Boundaries|Layer 1|Layer 2|Layer 3\s*[—–-]\s*Extensions|Entity Lifecycles|Behavioral Requirements|Acceptance Criteria|Open Questions|Цель продукта|Глоссарий|Взаимодействие контекстов|Мастер-реестр границ|Нефункциональные требования|Назначение и границы|Уровень 1|Уровень 2|Уровень 3|Жизненные циклы|Поведенческие требования|Критерии при[её]мки|Открытые вопросы|Produktziel|Domänenglossar|Kontextübergreifende Interaktionen|Master-Scope-Register|Übergreifende nicht-funktionale Anforderungen|Zweck und Grenzen|Ebene 1|Ebene 2|Ebene 3|Entitätslebenszyklen|Verhaltensanforderungen|Akzeptanzkriterien|Offene Fragen|Objectif produit|Glossaire du domaine|Interactions inter-contextes|Registre de portée|Exigences non fonctionnelles|Objectif et limites|Couche 1|Couche 2|Couche 3|Cycles de vie|Exigences comportementales|Critères d['’]acceptation|Questions ouvertes|Objetivo del producto|Glosario del dominio|Interacciones entre contextos|Registro maestro de alcance|Requisitos no funcionales|Propósito y límites|Capa 1|Capa 2|Capa 3|Ciclos de vida|Requisitos de comportamiento|Criterios de aceptación|Preguntas abiertas|产品目标|领域词汇表|跨上下文交互|主范围登记表|非功能性需求|目的与边界|第1层|第2层|第3层|实体生命周期|行为需求|验收标准|未决问题)(?=$|[\s,:(/—–-])/i.test(
    headingLine.trim(),
  );
}

function normalizeContextsMapSectionLines(lines: string[]): string[] {
  const out = [...lines];
  let i = 0;

  while (i < out.length) {
    const trimmed = out[i].trim();
    if (trimmed.includes('|') && i + 1 < out.length && isMarkdownSeparatorRow(out[i + 1])) {
      const headers = splitMarkdownTableRow(trimmed);
      const explicitStatusCol = headers.findIndex(h => /^Status$/i.test(h));
      const statusCol = explicitStatusCol >= 0 ? explicitStatusCol : headers.length >= 6 ? 5 : -1;
      i += 2;
      while (i < out.length && out[i].trim().includes('|')) {
        if (statusCol >= 0) {
          const cells = splitMarkdownTableRow(out[i]);
          if (cells.length > statusCol) {
            const cleanCell = cells[statusCol].replace(/`/g, '').trim().toLowerCase();
            if (
              explicitStatusCol >= 0 ||
              cleanCell === 'draft' ||
              cleanCell === 'accepted' ||
              cleanCell === 'superseded' ||
              cleanCell === '-' ||
              cleanCell === ''
            ) {
              cells[statusCol] = '-';
              out[i] = `| ${cells.join(' | ')} |`;
            }
          }
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }

  return out;
}

function stripChangelogSectionsOutsideFences(body: string): string {
  const segments = splitFencedSegments(body);
  const unclosedOpener = findUnclosedHtmlCommentOpener(body);
  const blocks: Array<{
    headingLine?: string;
    lines: Array<{ text: string; inFence: boolean }>;
    preHeadingLines: string[];
    hasUnclosedTail: boolean;
  }> = [];

  let currentBlock: {
    headingLine?: string;
    lines: Array<{ text: string; inFence: boolean }>;
    preHeadingLines: string[];
    hasUnclosedTail: boolean;
  } = { lines: [], preHeadingLines: [], hasUnclosedTail: false };

  let inHtmlComment = false;
  // Setext headings are section boundaries too: normalize once and track a line cursor across
  // fence segments so the text line (not the underline) opens the block.
  const setextHeadingIndexes = findSetextHeadingLines(body.split('\n'));
  let lineCursor = -1;
  for (const seg of segments) {
    if (seg.inFence) {
      for (const text of seg.lines) {
        lineCursor += 1;
        if (unclosedOpener && lineCursor >= unclosedOpener.lineIndex) currentBlock.hasUnclosedTail = true;
        currentBlock.lines.push({ text, inFence: true });
        if (inHtmlComment) {
          inHtmlComment = stripHtmlCommentsFromLine(text, true).inHtmlComment;
        }
      }
      continue;
    }
    for (const line of seg.lines) {
      lineCursor += 1;
      if (unclosedOpener && lineCursor >= unclosedOpener.lineIndex) currentBlock.hasUnclosedTail = true;
      // H1 is a section boundary too: text after a changelog `##` block under `# Appendix`
      // is not changelog and must stay in the hash. Ignore headings inside HTML comments.
      if (!inHtmlComment && (/^ {0,3}#{1,2}\s+/.test(line) || setextHeadingIndexes.has(lineCursor))) {
        blocks.push(currentBlock);
        currentBlock = {
          headingLine: line,
          lines: [{ text: line, inFence: false }],
          preHeadingLines: [],
          hasUnclosedTail: false,
        };
        if (unclosedOpener && lineCursor >= unclosedOpener.lineIndex) currentBlock.hasUnclosedTail = true;
      } else {
        currentBlock.lines.push({ text: line, inFence: false });
      }
      inHtmlComment = stripHtmlCommentsFromLine(line, inHtmlComment).inHtmlComment;
    }
  }
  blocks.push(currentBlock);

  // If a section marker sits immediately before a `## ` heading (allowing trailing blank lines),
  // carry it into that heading's block so the section tag stays attached. Do not steal the first
  // marker inside an otherwise empty section from that section itself.
  for (let i = 0; i < blocks.length - 1; i += 1) {
    const block = blocks[i];
    let idx = block.lines.length - 1;
    while (idx >= 0 && !block.lines[idx].inFence && block.lines[idx].text.trim() === '') {
      idx -= 1;
    }
    if (idx < 0 || block.lines[idx].inFence) continue;
    const tail = block.lines[idx].text;
    const match = stripInlineCodeSpans(tail).match(SECTION_MARKER_RE);
    // Only a `##` section adopts a trailing marker: carrying it onto an H1 would drop
    // unrelated top-level content from the hash, and a changelog marker must never hijack
    // a known normative section.
    const nextHeading = blocks[i + 1].headingLine ?? '';
    const markerTag = match ? match[1].toLowerCase() : '';
    // A marker placed before a heading may only tag the section it names: a changelog marker
    // must precede a changelog heading and a contexts-map marker must precede a contexts map.
    // Heading aliases are localized, so this is language-independent, and a marker that matches
    // nothing stays in the hash (fail-safe) instead of stripping a normative section. Authors of
    // custom-named sections can still place the marker inside the section.
    const markerTargetsNextHeading =
      markerTag === 'changelog'
        ? isChangelogHeading(nextHeading)
        : markerTag === 'contexts-map'
          ? isContextsMapHeading(nextHeading)
          : false;
    if (
      match &&
      (markerTag === 'changelog' || markerTag === 'contexts-map') &&
      /^ {0,3}##\s+/.test(nextHeading) &&
      markerTargetsNextHeading
    ) {
      const contentStart = block.headingLine ? 1 : 0;
      const hasBodyContentBeforeTail = block.lines
        .slice(contentStart, idx)
        .some(entry => entry.inFence || entry.text.trim() !== '');
      if (block.headingLine && !hasBodyContentBeforeTail) {
        logDebug('Keeping section marker attached to empty section heading', {
          heading: block.headingLine,
          tag: match[1].toLowerCase(),
        });
        continue;
      }
      block.lines.splice(idx, 1);
      blocks[i + 1].preHeadingLines.push(tail);
    }
  }

  const keptSegments: string[] = [];
  for (const block of blocks) {
    const isChangelogHeadingBlock = Boolean(
      block.headingLine && isChangelogHeading(block.headingLine),
    );
    const inlineHeadingTags =
      block.headingLine && /^ {0,3}##\s+/.test(block.headingLine)
        ? extractInlineHeadingSectionTags(block.headingLine)
        : [];
    // A standalone section marker tags this `##` block only when it appears right after
    // `## <Heading>` before any body content (or immediately before `## <Heading>` via
    // `preHeadingLines`, or inline on the `##` line). Markers after prose or inside `###`
    // subsections must never strip a normative `##` section from the hash.
    // Both facts are precomputed per block so each marker check is O(1) instead of rescanning
    // the whole block (adversarial marker pairs made the old backward scan quadratic).
    const blockLines = block.lines;
    const afterStartsSubsection = new Array<boolean>(blockLines.length).fill(false);
    {
      let firstRelevantAfter = -1;
      for (let idx = blockLines.length - 1; idx >= 0; idx -= 1) {
        if (firstRelevantAfter >= 0) {
          afterStartsSubsection[idx] =
            !blockLines[firstRelevantAfter].inFence &&
            /^#{3,6}\s+/.test(blockLines[firstRelevantAfter].text);
        }
        if (blockLines[idx].inFence || blockLines[idx].text.trim() !== '') {
          firstRelevantAfter = idx;
        }
      }
    }
    const beforeIsCommentOnly = new Array<boolean>(blockLines.length).fill(false);
    {
      let inComment = false;
      let sawFence = false;
      let sawContent = false;
      for (let idx = 1; idx < blockLines.length; idx += 1) {
        beforeIsCommentOnly[idx] = !sawFence && !sawContent && !inComment;
        if (blockLines[idx].inFence) {
          sawFence = true;
          continue;
        }
        const stripped = stripHtmlCommentsFromLine(blockLines[idx].text, inComment);
        inComment = stripped.inHtmlComment;
        if (stripped.outside.trim() !== '') sawContent = true;
      }
    }
    const markerBelongsToBlock = (idx: number): boolean => {
      if (!block.headingLine || !/^ {0,3}##\s+/.test(block.headingLine)) {
        return false;
      }
      if (afterStartsSubsection[idx]) return false;
      return beforeIsCommentOnly[idx];
    };
    const hasSectionTag = (tag: string): boolean =>
      inlineHeadingTags.includes(tag) ||
      block.preHeadingLines.some(line => {
        const m = stripInlineCodeSpans(line).match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      }) ||
      block.lines.some((entry, idx) => {
        if (entry.inFence) return false;
        const m = stripInlineCodeSpans(entry.text).match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag && markerBelongsToBlock(idx));
      });

    // Fail closed: only exclude a changelog-looking section when it does not contain
    // requirement-shaped text. Otherwise the exclusion would hide normative edits from pins.
    const hasNormativeChangelogContent =
      (isChangelogHeadingBlock || hasSectionTag('changelog')) &&
      NORMATIVE_CHANGELOG_CONTENT_RE.test(block.lines.map(entry => entry.text).join('\n'));
    if (hasNormativeChangelogContent) {
      logDebug('[FIX] Keeping normative-looking changelog section in normalized hash', {
        heading: block.headingLine ?? '(preamble)',
      });
    }
    // Only a structured changelog is excluded: free-form prose (which could hide a normative
    // rule) stays in the hash. An unclosed comment keeps its tail in the hash so the hash never
    // hides text that the ID scanners can see.
    // Only a heading that actually reads as a changelog is excluded: a marker alone must not
    // make an arbitrary section (`## Rules`) invisible to pin drift. Marker-tagged blocks with
    // other headings stay in the hash (fail closed); `spec check` still validates them.
    const isStructuredChangelog =
      isChangelogHeadingBlock &&
      isStructuredChangelogLines(block.lines.map(entry => entry.text));
    if (
      !hasNormativeChangelogContent &&
      !block.hasUnclosedTail &&
      isStructuredChangelog
    ) {
      continue;
    }

    const isContextsMap =
      Boolean(block.headingLine && isContextsMapHeading(block.headingLine)) ||
      hasSectionTag('contexts-map');
    const rawLines = block.lines.map(entry => entry.text);
    const normalizedLines = isContextsMap ? normalizeContextsMapSectionLines(rawLines) : rawLines;
    if (normalizedLines.length > 0) {
      keptSegments.push(normalizedLines.join('\n'));
    }
  }

  const reassembled = keptSegments.join('\n');
  // Strip HTML comments only outside fenced code blocks and inline code spans.
  return splitFencedSegments(reassembled)
    .map(seg => (seg.inFence ? seg.lines.join('\n') : stripHtmlCommentsOutsideInlineCode(seg.lines.join('\n'))))
    .join('\n');
}

export function extractNormativeSpecBody(content: string): string {
  const normalizedLf = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalizedLf);
  const body = split ? split.body : normalizedLf;
  return stripFencedCodeBlocks(stripChangelogSectionsOutsideFences(body));
}

/**
 * Strip volatile metadata (`version`, `updated`, `affects`, `owners`), `Spec Changelog` sections
 * (identified via `<!-- aif:section:changelog -->` or heading), and non-fenced HTML comments,
 * and normalize to LF with trimmed line endings and a single trailing newline.
 *
 * Mirror: skills/aif-roadmap/references/spec-hash.mjs reimplements this normalization for
 * zero-dependency skill use. Keep both in sync; scripts/test-aif-spec.mjs asserts parity,
 * including differential fuzzing.
 */
export function normalizeSpecForHash(content: string): string {
  const normalizedLf = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalizedLf);

  let text: string;
  if (split) {
    const normalizedFm = normalizeFrontmatterForHash(split.rawYaml);
    const normalizedBody = stripChangelogSectionsOutsideFences(split.body);
    text = `${normalizedFm}${normalizedBody}`;
  } else {
    text = stripChangelogSectionsOutsideFences(normalizedLf);
  }

  // Trim trailing spaces/tabs with a backward index scan: /[ \t]+$/ restarts at every
  // position of a long run, which is quadratic on adversarial whitespace (100k run -> seconds).
  const lines = text.split('\n').map(line => {
    let end = line.length;
    while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end -= 1;
    return end === line.length ? line : line.slice(0, end);
  });
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Compute deterministic SHA-256 hex digest of normalized specification content.
 */
export function computeSpecHash(content: string): string {
  const normalized = normalizeSpecForHash(content);
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);

export function toScalarString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    // Metadata is echoed into CLI output and plan markdown: strip ANSI sequences and control
    // characters at the boundary so every consumer inherits clean values.
    const trimmed = value
      .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
      .trim();
    return trimmed || undefined;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return undefined;
}

export function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => toScalarString(item) ?? '').filter(Boolean);
  }
  const single = toScalarString(value);
  return single ? [single] : [];
}

export function extractFrontmatterSplit(normalizedLf: string): { rawYaml: string; body: string } | null {
  // `normalizedLf` already went through stripBomAndNormalizeLf; do not normalize twice
  // (line endings or BOM) or the result diverges from the spec-hash mirror.
  return splitFrontmatter(normalizedLf, { normalizeLineEndings: false, stripBom: false });
}

export function stripYamlInlineComment(value: string): string {
  let quote: '' | '"' | "'" = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < value.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'" && value[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (ch === "'") quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

function normalizeYamlScalar(raw: string): string {
  const trimmed = stripYamlInlineComment(raw).trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = trimmed.slice(1, -1);
      if (first === '"' && inner.includes('\\')) {
        return trimmed;
      }
      if (first === "'" && inner.includes("''")) {
        return trimmed;
      }
      if (!/[,\[\]{}#:]/.test(inner) && inner.trim() === inner && inner !== '') {
        return inner;
      }
    }
  }
  return trimmed;
}

function splitYamlInlineList(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: '' | '"' | "'" = '';
  let depth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        i += 1;
        current += inner[i];
      } else if (ch === '"') {
        quote = '';
      }
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'" && inner[i + 1] === "'") {
        i += 1;
        current += inner[i];
      } else if (ch === "'") {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
      continue;
    }
    if ((ch === ']' || ch === '}') && depth > 0) {
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      items.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  items.push(current);
  return items;
}

function normalizeFrontmatterForHash(rawYaml: string): string {
  const fmLines = rawYaml.split('\n');
  const entries: Array<{ key: string; inlineRest: string; continuationLines: string[] }> = [];
  let current: { key: string; inlineRest: string; continuationLines: string[] } | null = null;

  for (const line of fmLines) {
    const keyMatch = line.match(/^([A-Za-z0-9_.-]+):(.*)$/);
    if (keyMatch) {
      if (current) entries.push(current);
      current = {
        key: keyMatch[1],
        inlineRest: keyMatch[2] ?? '',
        continuationLines: [],
      };
      continue;
    }
    if (current) {
      current.continuationLines.push(line);
    }
  }
  if (current) entries.push(current);

  const keptBlocks: Array<{ key: string; formatted: string }> = [];
  for (const entry of entries) {
    if (VOLATILE_FRONTMATTER_KEYS.has(entry.key.toLowerCase())) {
      continue;
    }

    const inlineTrimmed = stripYamlInlineComment(entry.inlineRest).trim();
    const isBlockScalar = /^[|>][+-]?\d*$/.test(inlineTrimmed);
    const continuation = isBlockScalar
      ? entry.continuationLines
      : entry.continuationLines.map(l => stripYamlInlineComment(l));
    const nonEmptyCont = continuation
      .filter(l => l.trim() !== '' && (isBlockScalar || !l.trimStart().startsWith('#')));

    let formatted: string;
    if (inlineTrimmed === '' && nonEmptyCont.length > 0 && nonEmptyCont.every(l => /^\s*-\s+/.test(l))) {
      const items = nonEmptyCont.map(l => normalizeYamlScalar(l.replace(/^\s*-\s+/, ''))).filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (inlineTrimmed.startsWith('[') && inlineTrimmed.endsWith(']')) {
      const items = splitYamlInlineList(inlineTrimmed.slice(1, -1))
        .map(item => normalizeYamlScalar(item))
        .filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (nonEmptyCont.length > 0) {
      formatted = `${entry.key}:${stripYamlInlineComment(entry.inlineRest)}\n${nonEmptyCont.join('\n')}`;
    } else {
      const normalizedScalar = normalizeYamlScalar(inlineTrimmed);
      formatted = normalizedScalar ? `${entry.key}: ${normalizedScalar}` : `${entry.key}:`;
    }

    keptBlocks.push({ key: entry.key, formatted });
  }

  keptBlocks.sort((a, b) => compareCodePoints(a.key, b.key));
  return keptBlocks.length > 0
    ? `---\n${keptBlocks.map(b => b.formatted).join('\n')}\n---\n`
    : '---\n---\n';
}
