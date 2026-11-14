#!/usr/bin/env node
/**
 * Validated loader and text normalizer for config/compliance-rules.json.
 *
 * Normalization defeats common obfuscation used by gambling spam: full-width
 * characters, mathematical bold/digit glyphs, combining underlines, and zero-width
 * spaces inserted into brand or domain names.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COMPLIANCE_RULES_PATH = resolve(__dirname, '..', '..', '..', 'config', 'compliance-rules.json');

const rulesCache = new Map();

const REQUIRED_CATEGORIES = [
  'gambling-promotion',
  'guaranteed-profit',
  'download-payment-prompt',
  'misleading-official-claim',
];

/** Validate a compliance rules object and return it unchanged. */
export function validateComplianceRules(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Compliance rules must be a JSON object');
  }
  if (!Number.isInteger(config.version) || config.version < 1) {
    throw new Error('Compliance rules is missing a valid version');
  }
  const { scoring, review_policy: reviewPolicy, release_gate: releaseGate, rules } = config;
  if (!scoring || typeof scoring !== 'object') {
    throw new Error('Compliance rules is missing scoring');
  }
  if (!Number.isInteger(scoring.high_min_score) || !Number.isInteger(scoring.medium_min_score)
      || scoring.high_min_score <= scoring.medium_min_score) {
    throw new Error('Invalid scoring thresholds in compliance rules');
  }
  if (!Array.isArray(scoring.categories) || scoring.categories.length === 0) {
    throw new Error('Invalid scoring.categories in compliance rules');
  }
  if (!reviewPolicy || typeof reviewPolicy !== 'object'
      || typeof reviewPolicy.review_status !== 'string'
      || !Number.isInteger(reviewPolicy.min_score_for_review)) {
    throw new Error('Invalid review_policy in compliance rules');
  }
  if (!releaseGate || typeof releaseGate !== 'object'
      || !Array.isArray(releaseGate.block_on_frontmatter_status)
      || typeof releaseGate.review_queue_filename !== 'string') {
    throw new Error('Invalid release_gate in compliance rules');
  }
  if (!Array.isArray(rules) || rules.length === 0) {
    throw new Error('Compliance rules must define at least one rule');
  }
  const ids = new Set();
  for (const rule of rules) {
    if (!rule || typeof rule.id !== 'string' || !rule.id) {
      throw new Error('Every compliance rule requires a non-empty id');
    }
    if (ids.has(rule.id)) throw new Error(`Duplicate compliance rule id: ${rule.id}`);
    ids.add(rule.id);
    if (!scoring.categories.includes(rule.category)) {
      throw new Error(`Rule ${rule.id} uses an undeclared category: ${rule.category}`);
    }
    if (!['critical', 'high', 'medium', 'low'].includes(rule.severity)) {
      throw new Error(`Rule ${rule.id} has an invalid severity: ${rule.severity}`);
    }
    if (!Number.isInteger(rule.weight) || rule.weight < 1) {
      throw new Error(`Rule ${rule.id} has an invalid weight`);
    }
    if (!Array.isArray(rule.patterns) && !Array.isArray(rule.regex_patterns)) {
      throw new Error(`Rule ${rule.id} must define patterns or regex_patterns`);
    }
    for (const pattern of rule.patterns ?? []) {
      if (typeof pattern !== 'string' || !pattern) {
        throw new Error(`Rule ${rule.id} contains an invalid literal pattern`);
      }
    }
    for (const pattern of rule.regex_patterns ?? []) {
      if (typeof pattern !== 'string' || !pattern) {
        throw new Error(`Rule ${rule.id} contains an invalid regex pattern`);
      }
      try {
        new RegExp(pattern, 'gi');
      } catch (err) {
        throw new Error(`Rule ${rule.id} has an invalid regex "${pattern}": ${err.message}`);
      }
    }
  }
  for (const category of REQUIRED_CATEGORIES) {
    if (!scoring.categories.includes(category)
        || !rules.some((rule) => rule.category === category)) {
      throw new Error(`Missing compliance rule coverage for category: ${category}`);
    }
  }
  return config;
}

/** Load and validate compliance rules from disk (memoized by absolute path). */
export function loadComplianceRules(configPath = DEFAULT_COMPLIANCE_RULES_PATH, { cache = true } = {}) {
  const absPath = resolve(configPath);
  if (cache && rulesCache.has(absPath)) return rulesCache.get(absPath);
  let raw;
  try {
    raw = readFileSync(absPath, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read compliance rules ${absPath}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in compliance rules ${absPath}: ${err.message}`);
  }
  validateComplianceRules(parsed);
  const config = Object.freeze({ ...parsed, configPath: absPath });
  if (cache) rulesCache.set(absPath, config);
  return config;
}

/** Clear the memoized compliance rules cache. */
export function clearComplianceRulesCache() {
  rulesCache.clear();
}

/** Normalize text before matching so visually obfuscated spam is still detected. */
export function normalizeText(input) {
  let text = String(input ?? '');
  if (text.length === 0) return '';
  if (configNormalization.unicode_nfkc) text = text.normalize('NFKC');
  if (configNormalization.strip_combining_marks) {
    text = text.replace(/[\u0300-\u036f\u20d0-\u20ff\ufe20-\ufe2f]/g, '');
  }
  if (configNormalization.strip_zero_width) {
    text = text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
  }
  if (configNormalization.strip_control_chars) {
    // eslint-disable-next-line no-control-regex
    text = text.replace(/[\u0000-\u001f\u007f]/g, ' ');
  }
  if (configNormalization.collapse_whitespace) {
    text = text.replace(/\s+/g, ' ').trim();
  }
  return configNormalization.case_insensitive ? text.toLowerCase() : text;
}

const configNormalization = {
  unicode_nfkc: true,
  strip_combining_marks: true,
  strip_zero_width: true,
  strip_control_chars: true,
  collapse_whitespace: true,
  case_insensitive: true,
};

/** Apply config normalization flags to the normalizer. */
export function configureNormalization(normalization = {}) {
  Object.assign(configNormalization, normalization);
  return { ...configNormalization };
}

/** Compile a single rule's literal and regex patterns for fast reuse. */
export function compileRule(rule) {
  const literals = (rule.patterns ?? []).map((p) => normalizeText(p)).filter(Boolean);
  const regexes = (rule.regex_patterns ?? []).map((p) => new RegExp(p, 'gi'));
  return { ...rule, literals, regexes };
}

/** Persist a validated compliance rules object to disk. */
export function writeComplianceRules(config, configPath = DEFAULT_COMPLIANCE_RULES_PATH) {
  validateComplianceRules(config);
  const absPath = resolve(configPath);
  writeFileSync(absPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  return absPath;
}
