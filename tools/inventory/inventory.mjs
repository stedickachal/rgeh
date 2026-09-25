#!/usr/bin/env node
/**
 * Corpus health inventory for root Markdown documents.
 *
 * Usage:
 *   node tools/inventory/inventory.mjs [--root <dir>] [--json <file>] [--markdown <file>] [--strict]
 *
 * Reports: category counts, duplicate titles, encoding issues (BOM, CRLF,
 * replacement chars, zero-width/invisible characters, invalid UTF-8),
 * metadata coverage (YAML front matter, headings, update timestamps, links),
 * and content duplication signatures.
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname as pathDirname } from 'node:path';
import { createHash } from 'node:crypto';
import { join, resolve, relative, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirnameCompat(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..', '..');

function dirnameCompat(p) {
  return p.slice(0, Math.max(0, p.lastIndexOf('\\') > p.lastIndexOf('/') ? p.lastIndexOf('\\') : p.lastIndexOf('/')));
}

/** Parse CLI args with clear errors instead of silent fallbacks. */
export function parseArgs(argv = process.argv.slice(2)) {
  const opts = { root: DEFAULT_ROOT, json: null, markdown: null, strict: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--root' || arg === '--json' || arg === '--markdown') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      opts[arg.slice(2)] = resolve(value);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

/** Split a root filename into date prefix, editorial title, and source suffix. */
export function parseFilename(filename) {
  const stem = basename(filename, extname(filename));
  // Source tag uses a double-hyphen delimiter; titles may contain single hyphens.
  const parts = stem.split('--');
  const titlePart = parts[0].trim();
  const source = parts.length > 1 ? parts.slice(1).join('--').trim() : null;
  const yearMatch = titlePart.match(/^(\d{4})\s*/);
  const year = yearMatch ? yearMatch[1] : null;
  const title = yearMatch ? titlePart.slice(yearMatch[0].length).trim() : titlePart;
  // Editorial labels end with a colon/fullwidth colon or a space-separated phrase.
  const labelMatch = title.match(/^([^：:｜|]{2,24})([：:｜|]|\s)/);
  const category = labelMatch ? labelMatch[1].trim() : (year ? 'undated-label' : 'untitled');
  return { filename, stem, year, title, category, source };
}

/** Detect encoding / control-character anomalies in a raw byte buffer. */
export function detectEncodingIssues(bytes, text) {
  const issues = [];
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    issues.push('utf8-bom');
  }
  if (text.includes('\uFFFD')) issues.push('replacement-char');
  if (text.includes('\u0000')) issues.push('nul-byte');
  // Round-trip check catches invalid UTF-8 byte sequences replaced by the decoder.
  const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
  try {
    strictUtf8.decode(bytes);
  } catch {
    issues.push('invalid-utf8');
  }
  const crlf = (text.match(/\r\n/g) || []).length;
  if (crlf > 0) issues.push(`crlf:${crlf}`);
  // Zero-width / bidi controls used to obfuscate promotional domains.
  if (/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/.test(text)) issues.push('invisible-control-chars');
  // Combining enclosing marks over ASCII domains (e.g. H̲F̲3̲3̲6̲.̲C̲C̲).
  if (/[\u20D0-\u20FF\u0330-\u033F]/.test(text)) issues.push('combining-obfuscation');
  // Mathematical bold / sans-serif alphanumerics used to disguise URLs.
  if (/[\uD835][\uDC00-\uDFFF]/.test(text)) issues.push('math-alphanumeric-obfuscation');
  return issues;
}

/** Extract lightweight metadata and duplicate-detection keys from Markdown text. */
export function analyzeContent(text, year = null) {
  const frontMatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.test(text);
  const headingMatch = text.match(/^\s*<h1[^>]*>([\s\S]*?)<\/h1>/im) || text.match(/^#{1,6}\s+(.+)$/m);
  const heading = headingMatch ? headingMatch[1].replace(/<[^>]+>/g, '').trim() : null;
  const timestampMatch = text.match(/更新时间[：:]\s*(\d{4})年(\d{2})月(\d{2})日/);
  const timestamp = timestampMatch
    ? `${timestampMatch[1]}-${timestampMatch[2]}-${timestampMatch[3]}`
    : null;
  const links = [...text.matchAll(/https?:\/\/[^\s)\]"'<>]+/gi)].map((m) => m[0]);
  const uniqueLinks = [...new Set(links)];
  const images = (text.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;
  const words = text.replace(/\s+/g, '').length;

  // Body signature: strip volatile first line (headline keywords) and timestamp/slogan.
  const bodyLines = text.split(/\r?\n/).slice(1)
    .map((line) => line.replace(/更新时间[：:].*$/, '').trim())
    .filter((line) => line.length > 0);
  const checksum = createHash('sha256').update(text).digest('hex').slice(0, 16);
  const bodySignature = createHash('sha256').update(bodyLines.join('\n')).digest('hex').slice(0, 16);

  return {
    frontMatter,
    heading,
    timestamp,
    uniqueLinks,
    images,
    words,
    bodySignature,
    checksum,
    missingMetadata: [
      !frontMatter ? 'front-matter' : null,
      !heading ? 'heading' : null,
      !timestamp ? 'update-timestamp' : null,
      !year ? 'filename-year' : null,
    ].filter(Boolean),
  };
}

/** Inventory every root-level .md file. */
export async function buildInventory(root = DEFAULT_ROOT) {
  const entries = (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.md')
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

  const files = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    const bytes = await readFile(path);
    const text = bytes.toString('utf8');
    const parsed = parseFilename(entry.name);
    const encodingIssues = detectEncodingIssues(bytes, text);
    const content = analyzeContent(text, parsed.year);
    files.push({
      ...parsed,
      bytes: bytes.length,
      lines: text.split(/\r?\n/).length,
      encodingIssues,
      ...content,
    });
  }
  return { root, files, summary: summarize(files) };
}

/** Aggregate counts, duplicate groups, and health metrics. */
export function summarize(files) {
  const countBy = (keyFn) => {
    const map = new Map();
    for (const f of files) {
      const key = keyFn(f) ?? '(none)';
      map.set(key, (map.get(key) || 0) + 1);
    }
    return Object.fromEntries([...map].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN')));
  };
  const groupBy = (keyFn) => {
    const map = new Map();
    for (const f of files) {
      const key = keyFn(f);
      if (key == null) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(f.filename);
    }
    return Object.fromEntries(
      [...map].filter(([, names]) => names.length > 1)
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-Hans-CN')),
    );
  };
  const issueCounts = {};
  const metadataCounts = {};
  for (const f of files) {
    for (const i of f.encodingIssues) {
      const key = i.startsWith('crlf:') ? 'crlf' : i;
      issueCounts[key] = (issueCounts[key] || 0) + 1;
    }
    for (const m of f.missingMetadata) {
      metadataCounts[m] = (metadataCounts[m] || 0) + 1;
    }
  }
  return {
    totalFiles: files.length,
    totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    categories: countBy((f) => f.category),
    years: countBy((f) => f.year),
    sources: countBy((f) => f.source),
    duplicateTitles: groupBy((f) => f.title),
    duplicateBodies: groupBy((f) => f.bodySignature),
    duplicateChecksums: groupBy((f) => f.checksum),
    duplicateHeadings: groupBy((f) => f.heading),
    duplicateLinkSets: groupBy((f) => f.uniqueLinks.join('|')),
    encodingIssues: issueCounts,
    missingMetadata: metadataCounts,
    filesWithEncodingIssues: files.filter((f) => f.encodingIssues.length > 0).length,
    filesMissingMetadata: files.filter((f) => f.missingMetadata.length > 0).length,
    uniqueLinkCount: new Set(files.flatMap((f) => f.uniqueLinks)).size,
    healthScore: files.length === 0 ? 0 : Math.round(
      100 * (1 - (
        files.filter((f) => f.encodingIssues.length > 0).length +
        files.filter((f) => f.missingMetadata.length > 0).length
      ) / (2 * files.length)),
    ),
  };
}

/** Render a human-readable corpus health report in Markdown. */
export function renderMarkdown(inv) {
  const s = inv.summary;
  const lines = [
    '# Repository Inventory',
    '',
    `Generated by \`node tools/inventory/inventory.mjs --root .\` from ${s.totalFiles} root Markdown files (${s.totalBytes.toLocaleString('en-US')} bytes).`,
    '',
    '## Health Summary',
    '',
    '| Metric | Value |',
    '| --- | ---: |',
    `| Root Markdown files | ${s.totalFiles} |`,
    `| Total bytes | ${s.totalBytes} |`,
    `| Distinct categories | ${Object.keys(s.categories).length} |`,
    `| Distinct source suffixes | ${Object.keys(s.sources).length} |`,
    `| Files with encoding issues | ${s.filesWithEncodingIssues} |`,
    `| Files missing metadata | ${s.filesMissingMetadata} |`,
    `| Duplicate title groups | ${Object.keys(s.duplicateTitles).length} |`,
    `| Duplicate body groups | ${Object.keys(s.duplicateBodies).length} |`,
    `| Exact-duplicate checksum groups | ${Object.keys(s.duplicateChecksums).length} |`,
    `| Distinct external URLs | ${s.uniqueLinkCount} |`,
    `| Health score (0-100) | ${s.healthScore} |`,
    '',
    '## Categories',
    '',
    '| Category | Count |',
    '| --- | ---: |',
    ...Object.entries(s.categories).map(([k, v]) => `| ${escapeCell(k)} | ${v} |`),
    '',
    '## Years',
    '',
    '| Year | Count |',
    '| --- | ---: |',
    ...Object.entries(s.years).map(([k, v]) => `| ${escapeCell(k)} | ${v} |`),
    '',
    '## Encoding Issues',
    '',
    '| Issue | Files |',
    '| --- | ---: |',
    ...Object.entries(s.encodingIssues).map(([k, v]) => `| ${escapeCell(k)} | ${v} |`),
    '',
    '## Missing Metadata',
    '',
    '| Missing field | Files |',
    '| --- | ---: |',
    ...Object.entries(s.missingMetadata).map(([k, v]) => `| ${escapeCell(k)} | ${v} |`),
    '',
    '## Duplicate Titles',
    '',
  ];
  const dupTitles = Object.entries(s.duplicateTitles);
  lines.push(dupTitles.length ? '| Title | Files |' : 'None detected.', '');
  if (dupTitles.length) {
    lines.push(...dupTitles.map(([k, v]) => `| ${escapeCell(k)} | ${v.map((n) => `\`${n}\``).join(', ')} |`), '');
  }
  lines.push('## Duplicate Body Signatures', '');
  const dupBodies = Object.entries(s.duplicateBodies);
  lines.push(dupBodies.length
    ? `Files sharing an identical body after removing the first line and update timestamp: ${dupBodies.length} groups, ${dupBodies.reduce((n, [, v]) => n + v.length, 0)} files.`
    : 'None detected.');
  lines.push('', `Exact byte-identical checksum groups: ${Object.keys(s.duplicateChecksums).length}.`);
  lines.push('', `Files sharing an identical outbound link set: ${Object.values(s.duplicateLinkSets).reduce((n, v) => n + v.length, 0)} across ${Object.keys(s.duplicateLinkSets).length} groups.`);
  lines.push('', '## Source Suffixes', '', '| Source | Count |', '| --- | ---: |',
    ...Object.entries(s.sources).map(([k, v]) => `| ${escapeCell(k)} | ${v} |`), '');
  return lines.join('\n');
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|');
}

/** CLI entry point. */
export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write('Usage: node tools/inventory/inventory.mjs [--root <dir>] [--json <file>] [--markdown <file>] [--strict]\n');
    return 0;
  }
  const inv = await buildInventory(opts.root);
  const report = renderMarkdown(inv);
  if (opts.markdown) {
    await mkdir(pathDirname(opts.markdown), { recursive: true });
    await writeFile(opts.markdown, report, 'utf8');
  }
  if (opts.json) {
    await mkdir(pathDirname(opts.json), { recursive: true });
    await writeFile(opts.json, `${JSON.stringify(inv, null, 2)}\n`, 'utf8');
  }
  if (!opts.markdown && !opts.json) {
    process.stdout.write(`Corpus health: ${inv.summary.totalFiles} files, ` +
      `${inv.summary.filesWithEncodingIssues} with encoding issues, ` +
      `${inv.summary.filesMissingMetadata} missing metadata, ` +
      `${Object.keys(inv.summary.duplicateTitles).length} duplicate title groups, ` +
      `${Object.keys(inv.summary.duplicateBodies).length} duplicate body groups.\n`);
    process.stdout.write(report);
  }
  if (opts.strict && (inv.summary.filesWithEncodingIssues > 0 || inv.summary.filesMissingMetadata > 0 || inv.summary.totalFiles === 0)) {
    process.stderr.write('Strict check failed: corpus health issues detected.\n');
    return 1;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exitCode = code, (err) => {
    process.stderr.write(`Error: ${err.stack || err.message}\n`);
    process.exitCode = 1;
  });
}
