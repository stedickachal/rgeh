#!/usr/bin/env node
/**
 * Top-level structured document validation with fail-fast diagnostics.
 *
 * Usage:
 *   node tools/content-pipeline/validator/document-validator.mjs <file> [--root <dir>] [--json] [--config <file>] [--rules <file>]
 *
 * Exposes `validateDocument` and `validateDocuments` for programmatic use.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTaxonomy, DEFAULT_TAXONOMY_PATH } from '../config.mjs';
import { ERROR_CODES, createDiagnostic, createDiagnosticCollector, formatDiagnostic, renderDiagnostics, ValidationError } from './errors.mjs';
import { loadValidationRules, DEFAULT_VALIDATION_RULES_PATH } from './rules.mjs';
import {
  displayPath,
  validateRawBytes,
  parseFrontmatterStrict,
  validateMetadataFields,
  validateInternalLinks,
} from './checks.mjs';

/** Derive a probable slug from a canonical_url, filename, or path. */
export function extractSlug(pathOrCanonical) {
  const base = String(pathOrCanonical ?? '').split(/[\\/]/).pop() || '';
  return base.replace(/\.md$/i, '');
}

/** Validate one Markdown document from a byte buffer (or UTF-8 string). */
