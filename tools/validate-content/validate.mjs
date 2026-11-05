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
export function collectMarkdownFiles(root, extension = '.md') {
  const rootDir = resolve(root);
  const found = [];
  const visit = (dir, recursive) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase().endsWith(extension.toLowerCase())) {
        found.push(full);
      } else if (recursive && entry.isDirectory() && !entry.name.startsWith('.')) {
        visit(full, true);
      }
    }
  };
  visit(rootDir, false);
  visit(join(rootDir, 'content'), true);
  return found.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
}

/** Parse CLI options for the corpus validator. */
export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    root: DEFAULT_ROOT,
    config: null,
    rules: null,
    report: null,
    json: false,
    noFailFast: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--no-fail-fast') opts.noFailFast = true;
    else if (arg === '--root' || arg === '--config' || arg === '--rules' || arg === '--report') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      opts[arg.slice(2)] = resolve(value);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return opts;
}

/** Validate a corpus and return a structured report. */
export function validateCorpus(root = DEFAULT_ROOT, {
  config = loadTaxonomy(),
  rules = loadValidationRules(),
  failFast = rules.diagnostics.fail_fast,
} = {}) {
  const rootDir = resolve(root);
  if (!existsSync(rootDir)) {
    throw new ValidationError([{
      code: 'E_INVALID_INPUT',
      severity: 'error',
      path: rootDir,
      line: 1,
      message: `Root directory does not exist: ${rootDir}`,
    }]);
  }
  const files = collectMarkdownFiles(rootDir, config.filename.extension);
  if (files.length > rules.limits.max_total_files) {
    throw new ValidationError([{
      code: 'E_OVERSIZED_FILE',
      severity: 'error',
      path: rootDir,
      line: 1,
      message: `Corpus has ${files.length} files, exceeding limits.max_total_files (${rules.limits.max_total_files})`,
    }]);
  }
  const effectiveRules = failFast === rules.diagnostics.fail_fast
    ? rules
    : { ...rules, diagnostics: { ...rules.diagnostics, fail_fast: failFast } };
  const result = validateDocuments(files, { root: rootDir, config, rules: effectiveRules });
  return {
    ok: result.ok,
    root: rootDir,
    filesChecked: result.count,
    errorCount: result.errors.length,
    truncated: result.truncated,
    errors: result.errors,
  };
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log('Usage: node tools/validate-content/validate.mjs [--root <dir>] [--json] [--report <file>] [--no-fail-fast]');
    return { ok: true, errors: [] };
  }
  const config = loadTaxonomy(opts.config ?? undefined, { cache: false });
  const rules = loadValidationRules(opts.rules ?? undefined, { cache: false });
  const report = validateCorpus(opts.root, {
    config, rules, failFast: opts.noFailFast ? false : rules.diagnostics.fail_fast,
  });
  const text = opts.json
    ? JSON.stringify(report, null, 2) + '\n'
    : (report.ok
      ? `Validation passed (${report.filesChecked} file(s) checked).\n`
      : renderDiagnostics(report.errors, { truncated: report.truncated, root: report.root }));
  if (opts.report) {
    mkdirSync(dirname(opts.report), { recursive: true });
    writeFileSync(opts.report, text, 'utf8');
  }
  process.stdout.write(text);
  if (!report.ok) process.exitCode = rules.diagnostics.exit_code_on_error ?? 1;
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`Validation error: ${err.message}`);
    process.exitCode = 1;
  }
}
