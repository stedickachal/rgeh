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
import { loadValidationRules, DEFAULT_VALIDATION_RULES_PATH } from './validator/rules.mjs';
import { validateDocument, extractSlug } from './validator/document-validator.mjs';
import { renderDiagnostics, ValidationError } from './validator/errors.mjs';
import { lineOfFrontmatterKey } from './validator/checks.mjs';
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
import {
  DEFAULT_COMPLIANCE_RULES_PATH,
  loadComplianceRules,
  applyCompliance,
  buildReviewQueue,
  renderReviewQueue,
  writeReviewQueue,
  loadReviewDecisions,
  evaluateReleaseGate,
  renderGateReport,
} from './compliance/index.mjs';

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
  loadComplianceRules,
  applyCompliance,
  buildReviewQueue,
  renderReviewQueue,
  writeReviewQueue,
  loadReviewDecisions,
  evaluateReleaseGate,
  renderGateReport,
};

/** Plan the full pipeline without touching the filesystem. */
export function planPipeline(root = DEFAULT_ROOT, {
  config = loadTaxonomy(),
  complianceRules = loadComplianceRules(),
  compliance = true,
} = {}) {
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
  const classified = compliance ? applyCompliance(planned, { rules: complianceRules }) : planned;
  const { index, migrationMap } = buildIndex(classified, config);
  const report = renderIndexMarkdown(index, config);
  const reviewQueue = buildReviewQueue(classified, { rules: complianceRules });
  return {
    entries,
    planned: classified,
    index,
    migrationMap,
    report,
    reviewQueue,
    reviewQueueMarkdown: renderReviewQueue(reviewQueue, { rules: complianceRules }),
    config,
    complianceRules,
  };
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
export function runPipeline(root = DEFAULT_ROOT, {
  dryRun = false,
  config = loadTaxonomy(),
  complianceRules = loadComplianceRules(),
  compliance = true,
  releaseGate = true,
  decisions = null,
} = {}) {
  const plan = planPipeline(root, { config, complianceRules, compliance });
  const gate = releaseGate
    ? evaluateReleaseGate(plan.planned, { root, rules: complianceRules, decisions })
    : { ok: true, flaggedCount: 0, pendingCount: 0, approvedCount: 0, removedCount: 0, blockers: [], queue: [] };
  plan.gate = gate;
  if (!dryRun) {
    if (!gate.ok) {
      throw new Error(`Release gate blocked: ${gate.pendingCount} item(s) require editorial decision`);
    }
    const rootDir = resolve(root);
    for (const { absPath, content } of plan.planned) {
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, content, 'utf8');
    }
    writeIndex(rootDir, plan.index, plan.migrationMap, config);
    const reportPath = join(rootDir, config.output.report_filename);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, plan.report, 'utf8');
    writeReviewQueue(rootDir, gate.queue, { rules: complianceRules });
    removeRootSources(rootDir, plan.entries);
  }
  return plan;
}

/** Parse CLI arguments with explicit errors. */
export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    root: DEFAULT_ROOT,
    config: DEFAULT_TAXONOMY_PATH,
    rules: DEFAULT_COMPLIANCE_RULES_PATH,
    dryRun: false,
    verify: false,
    gate: false,
    noCompliance: false,
    report: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--dry-run' || arg === '--check') opts.dryRun = true;
    else if (arg === '--verify') opts.verify = true;
    else if (arg === '--gate') opts.gate = true;
    else if (arg === '--no-compliance') opts.noCompliance = true;
    else if (arg === '--root' || arg === '--config' || arg === '--rules' || arg === '--report') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      opts[arg.slice(2)] = resolve(value);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return opts;
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log('Usage: node tools/content-pipeline/pipeline.mjs [--root <dir>] [--config <file>] [--rules <file>] [--dry-run|--verify|--gate] [--no-compliance] [--report <file>]');
    return;
  }
  const config = loadTaxonomy(opts.config, { cache: false });
  const complianceRules = loadComplianceRules(opts.rules, { cache: false });
  if (!existsSync(opts.root)) throw new Error(`Root directory does not exist: ${opts.root}`);
  if (opts.verify) {
    const result = verifyIndex(opts.root, config);
    const text = renderVerificationReport(result);
    if (opts.report) {
      mkdirSync(dirname(opts.report), { recursive: true });
      writeFileSync(opts.report, text, 'utf8');
    }
    console.log(text.trimEnd());
    if (!result.ok) process.exitCode = 1;
    return;
  }
  const plan = runPipeline(opts.root, { dryRun: opts.dryRun, config });
  if (opts.report) {
    mkdirSync(dirname(opts.report), { recursive: true });
    writeFileSync(opts.report, plan.report, 'utf8');
  }
  const verb = opts.dryRun ? 'Would migrate' : 'Migrated';
  const years = new Set(plan.index.map((x) => x.year)).size;
  console.log(`${verb} ${plan.entries.length} article(s) into ${years} year directory(ies).`);
  console.log(`Wrote ${relative(opts.root, join(opts.root, config.output.index_filename))}, ${relative(opts.root, join(opts.root, config.output.report_filename))}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`Content pipeline error: ${err.message}`);
    process.exitCode = 1;
  }
}
