#!/usr/bin/env node
/**
 * Load and validate config/validation-rules.json.
 *
 * Keeps limits, encoding requirements, link policy, and fail-fast behaviour
 * config-driven instead of hard-coded in validator checks.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VALIDATION_RULES_PATH = resolve(__dirname, '..', '..', '..', 'config', 'validation-rules.json');

const rulesCache = new Map();

/** Validate structural invariants of a validation rules object. */
export function validateValidationRules(rules) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
    throw new Error('Validation rules must be a JSON object');
  }
  for (const section of ['encoding', 'limits', 'frontmatter', 'links', 'diagnostics']) {
    if (!rules[section] || typeof rules[section] !== 'object' || Array.isArray(rules[section])) {
      throw new Error(`Validation rules are missing section: ${section}`);
    }
  }
  const { limits } = rules;
  for (const key of ['max_file_bytes', 'min_file_bytes', 'max_frontmatter_bytes', 'max_error_count']) {
    if (!Number.isInteger(limits[key]) || limits[key] < 0) {
      throw new Error(`Invalid limits.${key} in validation rules`);
    }
  }
  if (limits.max_file_bytes <= limits.min_file_bytes) {
    throw new Error('limits.max_file_bytes must exceed limits.min_file_bytes');
  }
  if (typeof rules.diagnostics.fail_fast !== 'boolean') {
    throw new Error('Invalid diagnostics.fail_fast in validation rules');
  }
  if (!Array.isArray(rules.encoding.supported_encodings) || rules.encoding.supported_encodings.length === 0) {
    throw new Error('Invalid encoding.supported_encodings in validation rules');
  }
  return rules;
}
