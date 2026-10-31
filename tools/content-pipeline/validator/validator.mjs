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
