#!/usr/bin/env node
/**
 * Deterministic index builder and verifier for migrated content.
 *
 * Ordering, filenames, and JSON formatting are all driven by
 * config/taxonomy.json `output` settings.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadTaxonomy } from '../config.mjs';
import { parseFrontmatter } from '../parser/parser.mjs';
import {
  validateFrontmatter,
  compareFrontmatter,
} from '../validator/validator.mjs';

/** Deterministic comparator over configured index sort keys. */
export function compareRecords(a, b, keys = loadTaxonomy().output.index_sort) {
  const locale = loadTaxonomy().output.locale || 'zh-Hans-CN';
  for (const key of keys) {
    const av = a[key] ?? '';
    const bv = b[key] ?? '';
    const result = typeof av === 'number' && typeof bv === 'number'
      ? av - bv
      : String(av).localeCompare(String(bv), locale);
    if (result !== 0) return result;
  }
  return String(a.canonical_url ?? '').localeCompare(String(b.canonical_url ?? ''), locale);
}

/** Sort a copy of records deterministically. */
export function sortRecords(records, config = loadTaxonomy()) {
  return [...records].sort((a, b) => compareRecords(a, b, config.output.index_sort));
}

/** Build sorted index and migration-map arrays from planned entries. */
export function buildIndex(entries, config = loadTaxonomy()) {
  return {
    index: sortRecords(entries.map(({ slug, meta }) => ({ slug, ...meta })), config),
    migrationMap: sortRecords(entries.map((e) => ({
      from: e.filename,
      to: e.meta.canonical_url,
      slug: e.slug,
      year: e.meta.year,
      title: e.meta.title,
      source: e.meta.source,
      category: e.meta.category,
      risk_level: e.meta.risk_level,
      status: e.meta.status,
      canonical_url: e.meta.canonical_url,
    })), config),
  };
}

/** Write content/index.json and content/migration-map.json with stable formatting. */
export function writeIndex(root, index, migrationMap, config = loadTaxonomy()) {
  const rootDir = resolve(root);
  const indent = config.output.json_indent ?? 2;
  const targets = [
    [config.output.index_filename, index],
    [config.output.migration_map_filename, migrationMap],
  ];
  for (const [relPath, data] of targets) {
    const absPath = join(rootDir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, JSON.stringify(data, null, indent) + '\n', 'utf8');
  }
}

/** Verify that index, migration map, and migrated frontmatter agree. */
