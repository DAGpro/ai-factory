#!/usr/bin/env node
// Zero-dependency deterministic SHA-256 helper for modular Domain-Driven Specifications.
// Kept in lockstep with src/core/spec/hashing.ts and src/core/spec/markdown.ts; scripts/spec-tests asserts parity.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);
const SECTION_MARKER_RE = /^\s*<!--\s*aif:section:([a-z0-9-]+)\s*-->\s*$/i;
const INLINE_SECTION_MARKER_RE = /<!--\s*aif:section:([a-z0-9-]+)\s*-->/gi;

// Section anchors are the language-independent contract; these heading aliases are a best-effort
// fallback for specs whose human-readable headings were translated and whose anchor was lost.
// Mirrored from src/core/spec/hashing.ts; scripts/spec-tests asserts both alias lists stay identical.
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

function headingMatchesAliases(headingLine, aliases) {
  if (!/^ {0,3}##\s+/.test(headingLine)) return false;
  // Inline section anchors are metadata, not part of the human-readable title.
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

function isChangelogHeading(headingLine) {
  return headingMatchesAliases(headingLine, CHANGELOG_HEADING_ALIASES);
}

function isContextsMapHeading(headingLine) {
  return headingMatchesAliases(headingLine, CONTEXTS_MAP_HEADING_ALIASES);
}

const KNOWN_NON_CHANGELOG_TAGS = new Set([
  'contexts-map',
  'scope-register',
  'extensions',
  'acceptance-criteria',
  'open-questions',
]);

// A changelog section is excluded from the hash, so requirement-shaped text hidden inside one
// would be invisible to pin drift. Keep such a section in the hash (and fail it in spec check).
// Mirrored byte-for-byte from src/core/spec/hashing.ts.
const NORMATIVE_CHANGELOG_CONTENT_RE = /\bthe\s+system\s+(?:shall|must|will|should)\b|\b(?:shall|must)\s+not\s+(?:be\s+)?(?:implemented|enforced|allowed|permitted|required)\b|\b(?:shall|must|should|never|always)\b|\b(?:is|are|was|were)\s+not\s+(?:allowed|permitted|supported|implemented|enforced)\b|\b(?:is|are)\s+prohibited\b|(?:^|[^\p{L}\p{N}_])(?:должен|должна|должно|должны|обязан|обязана|обязано|следует|запрещено|нельзя|не\s+допуска(?:ется|ются)|не\s+разреша(?:ется|ются)|запреща(?:ется|ются)|запрещ[её]н[аоы]?|подлежит)(?=$|[^\p{L}\p{N}_])/iu;
const CHANGELOG_ENTRY_RE =
  /^(?:\[)?v?\d+(?:\.\d+){0,3}(?:[-\s.:\]]|$)|\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}/i;
const CHANGELOG_TABLE_HEADER_RE = /(?:version|date|дата|версия|change|изменен|summary|author|автор)/i;

function isStructuredChangelogLines(lines) {
  let previousWasEntry = false;
  let inTable = false;
  let previousTableRowWasEntry = false;
  let inComment = false;

  // A table row is an entry when one of its cells starts with a version or a date.
  const tableRowHasEntry = (row) =>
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

function isKnownNonChangelogHeading(headingLine) {
  if (isContextsMapHeading(headingLine)) return true;
  return /^ {0,3}##\s+(?:\d+[.)]\s*)?(?:Product Goal|Domain Glossary|Cross-Context Interactions|Master Scope Register|Cross-Cutting Non-Functional Requirements|Cross-Cutting Requirements|Сквозные требования|Übergreifende Anforderungen|Exigences transverses|Requisitos transversales|横切需求|Cross-Cutting Acceptance Criteria|Сквозные критерии при[её]мки|Übergreifende Akzeptanzkriterien|Critères d['’]acceptation transverses|Criterios de aceptación transversales|横切验收标准|Purpose and Boundaries|Layer 1|Layer 2|Layer 3\s*[—–-]\s*Extensions|Entity Lifecycles|Behavioral Requirements|Acceptance Criteria|Open Questions|Цель продукта|Глоссарий|Взаимодействие контекстов|Мастер-реестр границ|Нефункциональные требования|Назначение и границы|Уровень 1|Уровень 2|Уровень 3|Жизненные циклы|Поведенческие требования|Критерии при[её]мки|Открытые вопросы|Produktziel|Domänenglossar|Kontextübergreifende Interaktionen|Master-Scope-Register|Übergreifende nicht-funktionale Anforderungen|Zweck und Grenzen|Ebene 1|Ebene 2|Ebene 3|Entitätslebenszyklen|Verhaltensanforderungen|Akzeptanzkriterien|Offene Fragen|Objectif produit|Glossaire du domaine|Interactions inter-contextes|Registre de portée|Exigences non fonctionnelles|Objectif et limites|Couche 1|Couche 2|Couche 3|Cycles de vie|Exigences comportementales|Critères d['’]acceptation|Questions ouvertes|Objetivo del producto|Glosario del dominio|Interacciones entre contextos|Registro maestro de alcance|Requisitos no funcionales|Propósito y límites|Capa 1|Capa 2|Capa 3|Ciclos de vida|Requisitos de comportamiento|Criterios de aceptación|Preguntas abiertas|产品目标|领域词汇表|跨上下文交互|主范围登记表|非功能性需求|目的与边界|第1层|第2层|第3层|实体生命周期|行为需求|验收标准|未决问题)(?=$|[\s,:(/—–-])/i.test(
    headingLine.trim(),
  );
}

function compareCodePoints(a, b) {
  const aIter = a[Symbol.iterator]();
  const bIter = b[Symbol.iterator]();
  while (true) {
    const aNext = aIter.next();
    const bNext = bIter.next();
    if (aNext.done || bNext.done) {
      return aNext.done === bNext.done ? 0 : aNext.done ? -1 : 1;
    }
    const aPoint = aNext.value.codePointAt(0) ?? 0;
    const bPoint = bNext.value.codePointAt(0) ?? 0;
    if (aPoint !== bPoint) return aPoint - bPoint;
  }
}

function splitFencedSegments(text) {
  const lines = text.split('\n');
  const segments = [];
  let currentLines = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inHtmlComment = false;

  const flush = () => {
    if (currentLines.length > 0) {
      segments.push({ inFence, lines: currentLines });
      currentLines = [];
    }
  };

  for (const line of lines) {
    if (!inFence) {
      // CommonMark: an HTML comment block ends at `-->`; a fence-looking line inside it is
      // literal text, not a fence opener.
      if (!inHtmlComment) {
        const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
        if (openMatch) {
          const marker = openMatch[1];
          const ch = marker[0];
          const rest = line.slice(openMatch[0].length);
          if (ch !== '`' || !rest.includes('`')) {
            flush();
            inFence = true;
            fenceChar = ch;
            fenceLen = marker.length;
            currentLines.push(line);
            continue;
          }
        }
      }
      inHtmlComment = stripHtmlCommentsFromLine(line, inHtmlComment).inHtmlComment;
      currentLines.push(line);
    } else {
      currentLines.push(line);
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        flush();
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  flush();
  return segments;
}

function extractFrontmatterSplit(normalizedLf) {
  if (!normalizedLf.startsWith('---\n')) {
    return null;
  }
  // The closing delimiter is a whole line `---` (YAML document end marker), not the first
  // `\n---\n` substring: a block scalar may legitimately contain an indented `---` line.
  const lines = normalizedLf.split('\n');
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

function stripYamlInlineComment(value) {
  let quote = '';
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

function normalizeYamlScalar(raw) {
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

function splitYamlInlineList(inner) {
  const items = [];
  let current = '';
  let quote = '';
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

function normalizeFrontmatterForHash(rawYaml) {
  const fmLines = rawYaml.split('\n');
  const entries = [];
  let current = null;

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

  const keptBlocks = [];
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

    let formatted;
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

function findClosingBacktickRunOnLine(index, start, runLen) {
  const positions = index.positionsByLen.get(runLen);
  if (!positions) return -1;
  const pos = positions[lowerBound(positions, start)];
  return pos !== undefined ? pos + runLen : -1;
}

function stripInlineCodeSpans(line) {
  const backtickIndex = indexBacktickRuns(line);
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i];
      i += 1;
      continue;
    }
    let runLen = 0;
    while (i + runLen < line.length && line[i + runLen] === '`') {
      runLen += 1;
    }
    const closedAt = findClosingBacktickRunOnLine(backtickIndex, i + runLen, runLen);
    if (closedAt >= 0) {
      i = closedAt;
    } else {
      out += line.slice(i, i + runLen);
      i += runLen;
    }
  }
  return out;
}

function extractInlineHeadingSectionTags(headingLine) {
  return [...stripInlineCodeSpans(headingLine).matchAll(INLINE_SECTION_MARKER_RE)].map(m =>
    m[1].toLowerCase(),
  );
}

function splitMarkdownTableRow(line) {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  let i = 0;
  let backtickFence = 0;
  const backtickIndex = indexBacktickRuns(inner);

  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '\\' && backtickFence === 0 && i + 1 < inner.length) {
      current += inner[i] + inner[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 0;
      while (i + run < inner.length && inner[i + run] === '`') {
        run += 1;
      }
      current += inner.slice(i, i + run);
      if (backtickFence === 0) {
        if (findClosingBacktickRunOnLine(backtickIndex, i + run, run) >= 0) {
          backtickFence = run;
        }
      } else if (backtickFence === run) {
        backtickFence = 0;
      }
      i += run;
      continue;
    }
    if (ch === '|' && backtickFence === 0) {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }

  cells.push(current.trim());
  return cells;
}

function isMarkdownSeparatorRow(line) {
  const trimmed = line.trim();
  // GFM delimiter rows may omit the leading pipe, and allow a single hyphen per cell (`|-|-|`).
  if (!trimmed.includes('|')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell));
}

function normalizeContextsMapSectionLines(lines) {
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

function findSetextHeadingLines(lines) {
  const indexes = new Set();
  for (let i = 1; i < lines.length; i += 1) {
    if (!/^ {0,3}(?:=+|-+)\s*$/.test(lines[i])) continue;
    const text = lines[i - 1];
    const trimmed = text.trim();
    if (!trimmed) continue;
    if (/^ {0,3}(?:#{1,6}\s|`{3,}|~{3,}|\||>)/.test(text)) continue;
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(text)) continue;
    // Indented code is not paragraph text (mirror of src/core/spec/markdown.ts).
    if (/^(?: {4}|\t)/.test(text)) continue;
    if (/^ {0,3}(?:=+|-+)\s*$/.test(text)) continue;
    if (trimmed.startsWith('<!--') || trimmed.endsWith('-->')) continue;
    indexes.add(i - 1);
  }
  return indexes;
}

/**
 * Opener of the last never-closed HTML comment, ignoring fenced code and the empty comment
 * forms `<!-->` / `<!--->`. Mirrored from src/core/spec/markdown.ts.
 */
function findUnclosedHtmlCommentOpener(text) {
  const lines = text.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inComment = false;
  let opener = null;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!inFence) {
      const openMatch = !inComment && line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        if (ch !== '`' || !rest.includes('`')) {
          inFence = true;
          fenceChar = ch;
          fenceLen = marker.length;
          continue;
        }
      }
    } else {
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      if (!inComment) continue;
    }

    let i = 0;
    while (i < line.length) {
      if (inComment) {
        const end = line.indexOf('-->', i);
        if (end < 0) break;
        i = end + 3;
        inComment = false;
        opener = null;
        continue;
      }
      if (line.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (line.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (line.startsWith('<!--', i)) {
        inComment = true;
        opener = { lineIndex, column: i };
        i += 4;
        continue;
      }
      i += 1;
    }
  }
  return inComment ? opener : null;
}

function stripChangelogSectionsOutsideFences(body) {
  const segments = splitFencedSegments(body);
  const unclosedOpener = findUnclosedHtmlCommentOpener(body);
  const blocks = [];
  let currentBlock = { headingLine: undefined, lines: [], preHeadingLines: [], hasUnclosedTail: false };

  let inHtmlComment = false;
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
        currentBlock = { headingLine: line, lines: [{ text: line, inFence: false }], preHeadingLines: [], hasUnclosedTail: false };
        if (unclosedOpener && lineCursor >= unclosedOpener.lineIndex) currentBlock.hasUnclosedTail = true;
      } else {
        currentBlock.lines.push({ text: line, inFence: false });
      }
      inHtmlComment = stripHtmlCommentsFromLine(line, inHtmlComment).inHtmlComment;
    }
  }
  blocks.push(currentBlock);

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
    // unrelated top-level content from the hash.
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
        continue;
      }
      block.lines.splice(idx, 1);
      blocks[i + 1].preHeadingLines.push(tail);
    }
  }

  const keptSegments = [];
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
    const afterStartsSubsection = new Array(blockLines.length).fill(false);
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
    const beforeIsCommentOnly = new Array(blockLines.length).fill(false);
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
    const markerBelongsToBlock = (idx) => {
      if (!block.headingLine || !/^ {0,3}##\s+/.test(block.headingLine)) {
        return false;
      }
      if (afterStartsSubsection[idx]) return false;
      return beforeIsCommentOnly[idx];
    };
    const hasSectionTag = (tag) =>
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
    // Only a structured changelog is excluded: free-form prose (which could hide a normative
    // rule) stays in the hash. An unclosed comment keeps its tail in the hash so the hash never
    // hides text that the ID scanners can see.
    // Only a heading that actually reads as a changelog is excluded: a marker alone must not
    // make an arbitrary section (`## Rules`) invisible to pin drift.
    const isStructuredChangelog =
      isChangelogHeadingBlock &&
      isStructuredChangelogLines(block.lines.map(entry => entry.text));
    if (!hasNormativeChangelogContent && !block.hasUnclosedTail && isStructuredChangelog) {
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
  return splitFencedSegments(reassembled)
    .map(seg => (seg.inFence ? seg.lines.join('\n') : stripHtmlCommentsOutsideInlineCode(seg.lines.join('\n'))))
    .join('\n');
}

function stripHtmlCommentsFromLine(line, startInComment) {
  let outside = '';
  let inComment = startInComment;
  let i = 0;
  const backtickIndex = indexBacktickRuns(line);

  while (i < line.length) {
    if (inComment) {
      const end = line.indexOf('-->', i);
      if (end < 0) {
        return { outside, inHtmlComment: true };
      }
      i = end + 3;
      inComment = false;
      continue;
    }

    if (line[i] === '`') {
      let runLen = 0;
      while (i + runLen < line.length && line[i + runLen] === '`') {
        runLen += 1;
      }
      const closedAt = findClosingBacktickRunOnLine(backtickIndex, i + runLen, runLen);
      if (closedAt >= 0) {
        outside += line.slice(i, closedAt);
        i = closedAt;
        continue;
      }
      outside += line.slice(i, i + runLen);
      i += runLen;
      continue;
    }

    if (line.startsWith('<!--', i)) {
      // `<!-->` and `<!--->` are complete empty comments by the HTML spec.
      if (line.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (line.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      inComment = true;
      i += 4;
      continue;
    }

    outside += line[i];
    i += 1;
  }

  return { outside, inHtmlComment: inComment };
}

function lowerBound(values, target) {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Index backtick runs by length once so matching a closing run is a binary search instead of a
 * rescan of the paragraph (adversarial backtick inputs were superlinear).
 * Mirrored from src/core/spec/markdown.ts.
 */
function indexBacktickRuns(text) {
  const positionsByLen = new Map();
  const paragraphBreaks = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\n') {
      let k = i + 1;
      while (k < text.length && (text[k] === ' ' || text[k] === '\t')) k += 1;
      if (k < text.length && text[k] === '\n') paragraphBreaks.push(i);
      i += 1;
      continue;
    }
    if (text[i] !== '`') {
      i += 1;
      continue;
    }
    let runLen = 0;
    while (i + runLen < text.length && text[i + runLen] === '`') runLen += 1;
    const positions = positionsByLen.get(runLen);
    if (positions) positions.push(i);
    else positionsByLen.set(runLen, [i]);
    i += runLen;
  }
  return { positionsByLen, paragraphBreaks };
}

function findClosingBacktickRunInParagraph(index, text, start, runLen) {
  const positions = index.positionsByLen.get(runLen);
  if (!positions) return -1;
  const breakIdx = lowerBound(index.paragraphBreaks, start);
  const limit = breakIdx < index.paragraphBreaks.length ? index.paragraphBreaks[breakIdx] : text.length;
  const pos = positions[lowerBound(positions, start)];
  return pos !== undefined && pos < limit ? pos + runLen : -1;
}

function stripHtmlCommentsOutsideInlineCode(text) {
  let out = '';
  let i = 0;
  // Cache the next `-->` index. -2 = unknown, -1 = none in the remaining suffix.
  // Without the cache, every unterminated `<!--` rescans the rest of the file (O(n^2)).
  let nextCommentEnd = -2;
  let backtickIndex;
  while (i < text.length) {
    if (text[i] === '`') {
      let runLen = 0;
      while (i + runLen < text.length && text[i + runLen] === '`') {
        runLen += 1;
      }
      backtickIndex ??= indexBacktickRuns(text);
      const closedAt = findClosingBacktickRunInParagraph(backtickIndex, text, i + runLen, runLen);
      if (closedAt >= 0) {
        out += text.slice(i, closedAt);
        i = closedAt;
        continue;
      }
      out += text.slice(i, i + runLen);
      i += runLen;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      // `<!-->` and `<!--->` are complete empty comments by the HTML spec.
      if (text.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (text.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (nextCommentEnd === -2 || (nextCommentEnd >= 0 && nextCommentEnd < i)) {
        nextCommentEnd = text.indexOf('-->', i + 4);
      }
      if (nextCommentEnd >= 0) {
        i = nextCommentEnd + 3;
        continue;
      }
      // No closing delimiter anywhere after this opener: the remainder is literal text.
      out += text.slice(i);
      break;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

export const NORMALIZATION_VERSION = 'v2';

export function normalizeSpecForHash(content) {
  // One pass over \r\n and lone \r (mirror of stripBomAndNormalizeLf): replacing only \r\n is
  // not idempotent for `\r\r\n` and never normalizes CR-only files.
  const normalizedLf = content.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n');
  const split = extractFrontmatterSplit(normalizedLf);

  const text = split
    ? `${normalizeFrontmatterForHash(split.rawYaml)}${stripChangelogSectionsOutsideFences(split.body)}`
    : stripChangelogSectionsOutsideFences(normalizedLf);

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

export function computeSpecHash(content) {
  return createHash('sha256').update(normalizeSpecForHash(content), 'utf8').digest('hex');
}

function isInsideProject(rootDir, candidate) {
  const rel = path.relative(rootDir, candidate);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel.split(/[\\/]/)[0] !== '..';
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const selfPath = fileURLToPath(import.meta.url);
const isMain = Boolean(invokedPath) && (process.platform === 'win32'
  ? invokedPath.toLowerCase() === selfPath.toLowerCase()
  : invokedPath === selfPath);
if (isMain) {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const files = args.filter(a => a !== '--json');
  if (files.length === 0) {
    console.error('Usage: node spec-hash.mjs [--json] <spec-file-from-cwd>...');
    process.exit(1);
  }

  // Standalone helper: inputs are cwd-relative, but the project boundary (and reported paths)
  // anchor at the enclosing project like `ai-factory spec hash`, so running from a
  // subdirectory with project-root-relative paths does not fail with "outside project".
  const findProjectRoot = (startDir) => {
    let cursor = startDir;
    while (true) {
      try {
        if (fs.statSync(path.join(cursor, '.ai-factory')).isDirectory()) return cursor;
      } catch {
        // Missing or unreadable .ai-factory entry; continue walking upward.
      }
      if (fs.existsSync(path.join(cursor, '.git'))) return cursor;
      const parent = path.dirname(cursor);
      if (parent === cursor) return startDir;
      cursor = parent;
    }
  };
  const cwd = fs.realpathSync(process.cwd());
  const projectRoot = findProjectRoot(cwd);
  const results = [];
  for (const file of files) {
    const abs = path.resolve(cwd, file);
    if (!isInsideProject(projectRoot, abs) || !fs.existsSync(abs)) {
      console.error(`Spec file not found or outside project: ${file}`);
      process.exit(1);
    }
    const real = fs.realpathSync(abs);
    if (!isInsideProject(projectRoot, real)) {
      console.error(`Spec file escapes project via symlink: ${file}`);
      process.exit(1);
    }
    const content = fs.readFileSync(real, 'utf8');
    const sha256 = computeSpecHash(content);
    const rel = path.relative(projectRoot, real).replaceAll('\\', '/');
    results.push({ file: rel, sha256 });
  }

  if (jsonMode) {
    console.log(JSON.stringify({ status: 'ok', normalization: NORMALIZATION_VERSION, files: results }, null, 2));
  } else {
    for (const r of results) {
      console.log(`${r.sha256}  ${r.file}`);
    }
  }
}
