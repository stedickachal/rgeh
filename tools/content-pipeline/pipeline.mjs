#!/usr/bin/env node
/**
 * Orchestrates the modular content pipeline:
 *   parser -> validator -> taxonomy resolver -> index builder -> renderer
 *
 * Usage:
 *   node tools/content-pipeline/pipeline.mjs [--root <dir>] [--config <file>] [--dry-run] [--verify] [--report <file>] [--help]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTaxonomy, DEFAULT_TAXONOMY_PATH, validateTaxonomy } from './config.mjs';
import {
  parseFilename,
  stripFrontmatter,
  parseFrontmatter,
  extractTimestamp,
  slugify,
  extractEditorialLabel,
} from './parser/parser.mjs';
import {
  buildFrontmatter,
  quoteYaml,
  validateFrontmatter,
  assertValidFrontmatter,
  compareFrontmatter,
} from './validator/validator.mjs';
import {
  classifyCategory,
  classifyRisk,
  buildCanonicalUrl,
  createSlugAllocator,
  resolveMetadata,
} from './taxonomy/resolver.mjs';
import {
  buildIndex,
  writeIndex,
  verifyIndex,
  sortRecords,
  compareRecords,
} from './indexer/indexer.mjs';
import {
  escapeCell,
  summarizeIndex,
  renderIndexMarkdown,
  renderVerificationReport,
} from './renderer/renderer.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..', '..');

export {
  loadTaxonomy,
  DEFAULT_TAXONOMY_PATH,
  validateTaxonomy,
  parseFilename,
  stripFrontmatter,
  parseFrontmatter,
  extractTimestamp,
  slugify,
  extractEditorialLabel,
  buildFrontmatter,
  quoteYaml,
  validateFrontmatter,
  assertValidFrontmatter,
  compareFrontmatter,
  classifyCategory,
  classifyRisk,
  buildCanonicalUrl,
  createSlugAllocator,
  resolveMetadata,
  buildIndex,
  writeIndex,
  verifyIndex,
  sortRecords,
  compareRecords,
  escapeCell,
  summarizeIndex,
  renderIndexMarkdown,
  renderVerificationReport,
};

/** Plan the full pipeline without touching the filesystem. */
export function planPipeline(root = DEFAULT_ROOT, config = loadTaxonomy()) {
  const rootDir = resolve(root);
  if (!existsSync(rootDir)) throw new Error(`Root directory does not exist: ${rootDir}`);
  const entries = readdirSync(rootDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(config.filename.extension.toLowerCase()))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, config.output.locale || 'zh-Hans-CN'));

  const allocateSlug = createSlugAllocator(config);
  const planned = [];
  for (const filename of entries) {
    const raw = readFileSync(join(rootDir, filename), 'utf8');
    const parsed = parseFilename(filename, raw, config);
    const body = stripFrontmatter(raw, config);
    const { slug, meta } = resolveMetadata(parsed, body, allocateSlug, config);
    planned.push({
      filename,
      slug,
      meta,
      absPath: join(rootDir, meta.canonical_url),
      content: buildFrontmatter(meta, config) + body,
    });
  }
  const { index, migrationMap } = buildIndex(planned, config);
  const report = renderIndexMarkdown(index, config);
  return { entries, planned, index, migrationMap, report, config };
}

/** Remove migrated source files from the root directory after their copies are written. */
export function removeRootSources(root, entries) {
  const rootDir = resolve(root);
  for (const filename of entries) {
    const from = join(rootDir, filename);
    if (existsSync(from)) unlinkSync(from);
  }
}

/** Run the pipeline (or preview it when dryRun is true). */
