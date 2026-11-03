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
export function validateDocument(input, {
  path = '<input>',
  root = null,
  label = null,
  config = loadTaxonomy(),
  rules = loadValidationRules(),
  seenSlugs = null,
  seenCanonicalUrls = null,
} = {}) {
  const display = label ?? displayPath(path, root);
  const collector = createDiagnosticCollector({
    maxErrors: rules.limits.max_error_count,
    failFast: rules.diagnostics.fail_fast,
  });
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  const raw = validateRawBytes(bytes, { path: display, rules });
  collector.addAll(raw.diagnostics);
  if (raw.diagnostics.some((d) => d.code === ERROR_CODES.INVALID_INPUT
    || d.code === ERROR_CODES.UNSUPPORTED_ENCODING
    || d.code === ERROR_CODES.EMPTY_BODY)) {
    return { ok: false, errors: collector.errors, fields: null, body: '', diagnostics: collector };
  }

  const parsed = parseFrontmatterStrict(raw.text, { path: display, rules, config });
  collector.addAll(parsed.diagnostics);
  collector.addAll(validateMetadataFields(parsed.fields, {
    path: display, rawText: raw.text, config, rules,
  }));

  const body = parsed.present ? parsed.body : raw.text;
  const lineOffset = parsed.present ? parsed.bodyLineOffset : 1;
  if (rules.links.check_internal_links !== false && path && path !== '<input>') {
    collector.addAll(validateInternalLinks(body, { path, root, lineOffset, rules }));
  }

  const slug = extractSlug(parsed.fields?.canonical_url || path);
  if (seenSlugs && slug) {
    if (seenSlugs.has(slug)) {
      collector.add(ERROR_CODES.DUPLICATE_SLUG, {
        path: display, line: 1,
        message: `Duplicate slug "${slug}" (first seen in ${seenSlugs.get(slug)})`,
        hint: 'Give each article a unique canonical_url slug',
      });
    } else {
      seenSlugs.set(slug, display);
    }
  }
  const canonical = parsed.fields?.canonical_url;
  if (seenCanonicalUrls && typeof canonical === 'string') {
    if (seenCanonicalUrls.has(canonical)) {
      collector.add(ERROR_CODES.DUPLICATE_CANONICAL_URL, {
        path: display, line: 1,
        message: `Duplicate canonical_url "${canonical}" (first seen in ${seenCanonicalUrls.get(canonical)})`,
        hint: 'Canonical URLs must be unique across the corpus',
      });
    } else {
      seenCanonicalUrls.set(canonical, display);
    }
  }

  return {
    ok: collector.ok,
    errors: collector.errors,
    fields: parsed.fields,
    body,
    slug,
    diagnostics: collector,
  };
}

/** Validate a document from a filesystem path. */
export function validateFile(filePath, options = {}) {
  const absPath = resolve(filePath);
  const root = options.root ?? dirname(absPath);
  let bytes;
  try {
    const stat = statSync(absPath);
    if (stat.isDirectory()) {
      throw new Error('Path is a directory, not a Markdown file');
    }
    bytes = readFileSync(absPath);
  } catch (err) {
    const display = displayPath(absPath, root);
    const collector = createDiagnosticCollector({ failFast: true });
    collector.add(ERROR_CODES.INVALID_INPUT, {
      path: display, line: 1, message: `Cannot read file: ${err.message}`,
    });
    return { ok: false, errors: collector.errors, fields: null, body: '', diagnostics: collector };
  }
  return validateDocument(bytes, { ...options, path: absPath, root });
}

/** Validate a set of file paths with shared duplicate-slug detection. */
export function validateDocuments(filePaths, options = {}) {
  const seenSlugs = new Map();
  const seenCanonicalUrls = new Map();
  const results = [];
  const all = createDiagnosticCollector({
    maxErrors: options.rules?.limits?.max_error_count ?? 200,
    failFast: options.rules?.diagnostics?.fail_fast ?? true,
  });
  const root = options.root ?? null;
  for (const filePath of filePaths) {
    const result = validateFile(filePath, {
      ...options, root, seenSlugs, seenCanonicalUrls,
    });
    results.push(result);
    all.addAll(result.errors);
    if (all.truncated) break;
  }
  return {
    ok: all.ok,
    count: filePaths.length,
    errors: all.errors,
    truncated: all.truncated,
    results,
  };
}

/** Parse CLI arguments for the document validator. */
export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    files: [],
    root: null,
    config: DEFAULT_TAXONOMY_PATH,
    rules: DEFAULT_VALIDATION_RULES_PATH,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--root' || arg === '--config' || arg === '--rules') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      opts[arg.slice(2)] = resolve(value);
    } else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else opts.files.push(resolve(arg));
  }
  return opts;
}

/** CLI entry point: prints structured diagnostics and exits non-zero on error. */
export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log('Usage: node tools/content-pipeline/validator/document-validator.mjs <file...> [--root <dir>] [--config <file>] [--rules <file>] [--json]');
    return { ok: true, errors: [] };
  }
  if (opts.files.length === 0) throw new Error('At least one Markdown file path is required');
  const config = loadTaxonomy(opts.config, { cache: false });
  const rules = loadValidationRules(opts.rules, { cache: false });
  const root = opts.root ?? process.cwd();
  const summary = validateDocuments(opts.files, { root, config, rules });
  if (opts.json) {
    console.log(JSON.stringify({
      ok: summary.ok,
      count: summary.count,
      errorCount: summary.errors.length,
      truncated: summary.truncated,
      errors: summary.errors,
    }, null, 2));
  } else {
    console.log(renderDiagnostics(summary.errors, { truncated: summary.truncated, root }).trimEnd());
  }
  if (!summary.ok) process.exitCode = rules.diagnostics.exit_code_on_error ?? 1;
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    const diagnostic = err instanceof ValidationError
      ? formatDiagnostic(err.diagnostics[0])
      : err.message;
    console.error(`Validation error: ${diagnostic}`);
    process.exitCode = 1;
  }
}
