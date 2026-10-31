#!/usr/bin/env node
/**
 * Frontmatter serialization, parsing, and schema validation driven by
 * config/taxonomy.json (mirrors config/content-schema.json constraints).
 */
import { loadTaxonomy } from '../config.mjs';

/** Quote a scalar as a safe YAML double-quoted string. */
export function quoteYaml(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Render normalized YAML frontmatter in the config-defined field order. */
export function buildFrontmatter(meta, config = loadTaxonomy()) {
  const order = config.frontmatter.field_order;
  const lines = ['---'];
  for (const field of order) {
    const value = meta[field];
    lines.push(`${field}: ${field === 'year' ? Number(value) : quoteYaml(value)}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

/** Validate a frontmatter object against the taxonomy schema constraints. */
export function validateFrontmatter(meta, config = loadTaxonomy()) {
  const fm = config.frontmatter;
  const { filename: rules } = config;
  const errors = [];
  for (const field of fm.required) {
    if (meta?.[field] === undefined || meta[field] === null || meta[field] === '') {
      errors.push(`missing ${field}`);
    }
  }
  if (typeof meta?.title !== 'string' || meta.title.length < 1) errors.push('invalid title');
  if (!Number.isInteger(meta?.year) || meta.year < rules.year_min || meta.year > rules.year_max) {
    errors.push('invalid year');
  }
  if (typeof meta?.category !== 'string' || meta.category.length < 1) errors.push('invalid category');
  if (typeof meta?.source !== 'string' || meta.source.length < 1) errors.push('invalid source');
  if (!fm.status.includes(meta?.status)) errors.push(`invalid status: ${meta?.status}`);
  if (!fm.risk_level.includes(meta?.risk_level)) errors.push(`invalid risk_level: ${meta?.risk_level}`);
  const expectedPath = `${fm.canonical_url_prefix}/${meta?.year}/`;
  if (typeof meta?.canonical_url !== 'string' || !meta.canonical_url.startsWith(expectedPath)
      || !meta.canonical_url.endsWith('.md')) {
    errors.push(`invalid canonical_url: ${meta?.canonical_url}`);
  }
  return errors;
}

/** Validate a frontmatter object and throw a descriptive error on failure. */
export function assertValidFrontmatter(meta, label = 'frontmatter', config = loadTaxonomy()) {
  const errors = validateFrontmatter(meta, config);
  if (errors.length) throw new Error(`${label}: ${errors.join(', ')}`);
  return meta;
}

/** Check that parsed frontmatter agrees with an index entry on all fields. */
export function compareFrontmatter(parsed, expected, config = loadTaxonomy()) {
  const errors = [];
  for (const field of config.frontmatter.required) {
    if (String(parsed[field]) !== String(expected[field])) {
      errors.push(`frontmatter.${field} differs from index`);
    }
  }
  return errors;
}
