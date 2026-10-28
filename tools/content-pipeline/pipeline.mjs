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
