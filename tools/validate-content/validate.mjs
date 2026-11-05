#!/usr/bin/env node
/**
 * Corpus-level content validation CLI with structured diagnostics and fail-fast
 * behaviour. Validates Markdown frontmatter, boundaries, slugs, and links.
 *
 * Usage:
 *   node tools/validate-content/validate.mjs [--root <dir>] [--json] [--report <file>] [--no-fail-fast] [--config <file>] [--rules <file>]
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTaxonomy } from '../content-pipeline/config.mjs';
import { loadValidationRules } from '../content-pipeline/validator/rules.mjs';
import { validateDocuments } from '../content-pipeline/validator/document-validator.mjs';
import { renderDiagnostics, ValidationError } from '../content-pipeline/validator/errors.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..', '..');

/** Collect Markdown candidates from root (and recursively from content/). */
