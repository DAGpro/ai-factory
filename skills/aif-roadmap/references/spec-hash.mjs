#!/usr/bin/env node
// Zero-dependency deterministic SHA-256 helper for modular Domain-Driven Specifications.
// Kept byte-for-byte identical in normalization semantics to `src/core/spec/shared.ts` (re-exported via `src/core/spec.ts`).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);
const SECTION_MARKER_RE = /^\s*<!--\s*aif:section:([a-z0-9-]+)\s*-->\s*$/i;

function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function splitFencedSegments(text) {
  const lines = text.split('\n');
  const segments = [];
  let currentLines = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const flush = () => {
    if (currentLines.length > 0) {
      segments.push({ inFence, lines: currentLines });
      currentLines = [];
    }
  };

  for (const line of lines) {
    if (!inFence) {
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
  const endIndex = normalizedLf.indexOf('\n---\n', 4);
  if (endIndex >= 0) {
    return {
      rawYaml: normalizedLf.slice(4, endIndex),
      body: normalizedLf.slice(endIndex + 5),
    };
  }
  if (normalizedLf.endsWith('\n---')) {
    return {
      rawYaml: normalizedLf.slice(4, normalizedLf.length - 4),
      body: '',
    };
  }
  if (normalizedLf === '---\n---') {
    return { rawYaml: '', body: '' };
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
    const nonEmptyCont = entry.continuationLines
      .map(l => stripYamlInlineComment(l))
      .filter(l => l.trim() !== '' && !l.trimStart().startsWith('#'));

    let formatted;
    if (inlineTrimmed === '' && nonEmptyCont.length > 0 && nonEmptyCont.every(l => /^\s*-\s+/.test(l))) {
      const items = nonEmptyCont.map(l => normalizeYamlScalar(l.replace(/^\s*-\s+/, ''))).filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (inlineTrimmed.startsWith('[') && inlineTrimmed.endsWith(']')) {
      const items = inlineTrimmed
        .slice(1, -1)
        .split(',')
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

function hasClosingBacktickRun(text, start, runLen) {
  let j = start;
  while (j < text.length) {
    if (text[j] !== '`') {
      j += 1;
      continue;
    }
    let closeLen = 0;
    while (j + closeLen < text.length && text[j + closeLen] === '`') {
      closeLen += 1;
    }
    if (closeLen === runLen) {
      return true;
    }
    j += closeLen;
  }
  return false;
}

function splitMarkdownTableRow(line) {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  let i = 0;
  let backtickFence = 0;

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
        if (hasClosingBacktickRun(inner, i + run, run)) {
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
  if (!trimmed.startsWith('|')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function normalizeContextsMapSectionLines(lines) {
  const out = [...lines];
  let i = 0;

  while (i < out.length) {
    const trimmed = out[i].trim();
    if (trimmed.startsWith('|') && i + 1 < out.length && isMarkdownSeparatorRow(out[i + 1])) {
      const headers = splitMarkdownTableRow(trimmed);
      const explicitStatusCol = headers.findIndex(h => /^Status$/i.test(h));
      const statusCol = explicitStatusCol >= 0 ? explicitStatusCol : headers.length >= 6 ? headers.length - 1 : -1;
      i += 2;
      while (i < out.length && out[i].trim().startsWith('|')) {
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

function stripChangelogSectionsOutsideFences(body) {
  const segments = splitFencedSegments(body);
  const blocks = [];
  let currentBlock = { headingLine: undefined, lines: [], preHeadingLines: [] };

  for (const seg of segments) {
    if (seg.inFence) {
      for (const text of seg.lines) {
        currentBlock.lines.push({ text, inFence: true });
      }
      continue;
    }
    for (const line of seg.lines) {
      if (/^##\s+/.test(line)) {
        blocks.push(currentBlock);
        currentBlock = { headingLine: line, lines: [{ text: line, inFence: false }], preHeadingLines: [] };
      } else {
        currentBlock.lines.push({ text: line, inFence: false });
      }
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
    const match = tail.match(SECTION_MARKER_RE);
    if (match && (match[1].toLowerCase() === 'changelog' || match[1].toLowerCase() === 'contexts-map')) {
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
    const isChangelogHeading = Boolean(
      block.headingLine && /^##\s+(?:\d+\.\s*)?Spec Changelog\b/i.test(block.headingLine),
    );
    const hasSectionTag = (tag) =>
      block.preHeadingLines.some(line => {
        const m = line.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      }) ||
      block.lines.some(entry => {
        if (entry.inFence) return false;
        const m = entry.text.match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag);
      });

    if (isChangelogHeading || hasSectionTag('changelog')) {
      continue;
    }

    const isContextsMap =
      Boolean(block.headingLine && /^##\s+(?:\d+\.\s*)?Bounded Contexts Map\b/i.test(block.headingLine)) ||
      hasSectionTag('contexts-map');
    const rawLines = block.lines.map(entry => entry.text);
    const normalizedLines = isContextsMap ? normalizeContextsMapSectionLines(rawLines) : rawLines;
    if (normalizedLines.length > 0) {
      keptSegments.push(normalizedLines.join('\n'));
    }
  }

  const reassembled = keptSegments.join('\n');
  return splitFencedSegments(reassembled)
    .map(seg => (seg.inFence ? seg.lines.join('\n') : seg.lines.join('\n').replace(/<!--[\s\S]*?-->/g, '')))
    .join('\n');
}

export function normalizeSpecForHash(content) {
  const normalizedLf = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const split = extractFrontmatterSplit(normalizedLf);

  const text = split
    ? `${normalizeFrontmatterForHash(split.rawYaml)}${stripChangelogSectionsOutsideFences(split.body)}`
    : stripChangelogSectionsOutsideFences(normalizedLf);

  const lines = text.split('\n').map(line => line.replace(/[ \t]+$/g, ''));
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

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const files = args.filter(a => a !== '--json');
  if (files.length === 0) {
    console.error('Usage: node spec-hash.mjs [--json] <spec-file>...');
    process.exit(1);
  }

  const canonicalRoot = fs.realpathSync(process.cwd());
  const results = [];
  for (const file of files) {
    const abs = path.resolve(canonicalRoot, file);
    if (!isInsideProject(canonicalRoot, abs) || !fs.existsSync(abs)) {
      console.error(`Spec file not found or outside project: ${file}`);
      process.exit(1);
    }
    const real = fs.realpathSync(abs);
    if (!isInsideProject(canonicalRoot, real)) {
      console.error(`Spec file escapes project via symlink: ${file}`);
      process.exit(1);
    }
    const content = fs.readFileSync(real, 'utf8');
    const sha256 = computeSpecHash(content);
    const rel = path.relative(canonicalRoot, real).replaceAll('\\', '/');
    results.push({ file: rel, sha256 });
  }

  if (jsonMode) {
    console.log(JSON.stringify({ status: 'ok', files: results }, null, 2));
  } else {
    for (const r of results) {
      console.log(`${r.sha256}  ${r.file}`);
    }
  }
}
