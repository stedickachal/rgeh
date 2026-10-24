#!/usr/bin/env node
/**
 * Typed, validated loader for config/taxonomy.json.
 *
 * Every pipeline module receives an explicit taxonomy object instead of reading
 * hard-coded keyword tables or globbing from process.cwd().
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TAXONOMY_PATH = resolve(__dirname, '..', '..', 'config', 'taxonomy.json');

const taxonomyCache = new Map();

/** Validate the structural invariants of a taxonomy config object. */
export function validateTaxonomy(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Taxonomy config must be a JSON object');
  }
  const requiredSections = ['filename', 'slug', 'frontmatter', 'risk', 'taxonomy', 'output'];
  for (const section of requiredSections) {
    if (!config[section] || typeof config[section] !== 'object') {
      throw new Error(`Taxonomy config is missing section: ${section}`);
    }
  }
  const { filename, frontmatter, risk, taxonomy, output } = config;
  for (const key of ['extension', 'source_delimiter', 'year_pattern', 'timestamp_pattern', 'frontmatter_pattern']) {
    if (typeof filename[key] !== 'string' || !filename[key]) {
      throw new Error(`Invalid filename.${key} in taxonomy config`);
    }
  }
  if (!Number.isInteger(filename.year_min) || !Number.isInteger(filename.year_max)
      || filename.year_min > filename.year_max) {
    throw new Error('Invalid filename year bounds in taxonomy config');
  }
  if (!Array.isArray(frontmatter.required) || frontmatter.required.length === 0) {
    throw new Error('Invalid frontmatter.required in taxonomy config');
  }
  if (!Array.isArray(frontmatter.status) || !Array.isArray(frontmatter.risk_level)) {
    throw new Error('Invalid frontmatter enum values in taxonomy config');
  }
  if (!Array.isArray(risk.signals) || risk.signals.length === 0
      || !Number.isInteger(risk.high_threshold) || !Number.isInteger(risk.medium_threshold)
      || risk.high_threshold <= risk.medium_threshold) {
    throw new Error('Invalid risk thresholds or signals in taxonomy config');
  }
  if (!Array.isArray(taxonomy.buckets) || taxonomy.buckets.length === 0
      || typeof taxonomy.default_category !== 'string') {
    throw new Error('Invalid taxonomy buckets in taxonomy config');
  }
  for (const bucket of taxonomy.buckets) {
    if (typeof bucket.name !== 'string' || !Array.isArray(bucket.patterns)) {
      throw new Error('Invalid taxonomy bucket definition');
    }
  }
  if (!Array.isArray(output.index_sort) || output.index_sort.length === 0) {
    throw new Error('Invalid output.index_sort in taxonomy config');
  }
  return config;
}

/** Load and validate a taxonomy config from disk (memoized by absolute path). */
export function loadTaxonomy(configPath = DEFAULT_TAXONOMY_PATH, { cache = true } = {}) {
  const absPath = resolve(configPath);
  if (cache && taxonomyCache.has(absPath)) return taxonomyCache.get(absPath);
  let raw;
  try {
    raw = readFileSync(absPath, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read taxonomy config ${absPath}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in taxonomy config ${absPath}: ${err.message}`);
  }
  validateTaxonomy(parsed);
  const config = Object.freeze({ ...parsed, configPath: absPath });
  if (cache) taxonomyCache.set(absPath, config);
  return config;
}

/** Clear the memoized config cache (useful for tests that edit config files). */
export function clearTaxonomyCache() {
  taxonomyCache.clear();
}
