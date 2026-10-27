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
export function verifyIndex(root, config = loadTaxonomy()) {
  const rootDir = resolve(root);
  const indexPath = join(rootDir, config.output.index_filename);
  const mapPath = join(rootDir, config.output.migration_map_filename);
  if (!existsSync(indexPath) || !existsSync(mapPath)) {
    return { ok: false, errors: ['missing content/index.json or content/migration-map.json'] };
  }
  let index;
  let map;
  try {
    index = JSON.parse(readFileSync(indexPath, 'utf8'));
    map = JSON.parse(readFileSync(mapPath, 'utf8'));
  } catch (err) {
    return { ok: false, errors: [`invalid index/map JSON: ${err.message}`] };
  }
  const errors = [];
  if (!Array.isArray(index) || !Array.isArray(map)) {
    return { ok: false, errors: ['index/map must be arrays'] };
  }
  if (index.length !== map.length) errors.push('index and migration-map length differ');

  const slugs = new Set();
  for (const entry of index) {
    const fmErrs = validateFrontmatter(entry, config);
    if (fmErrs.length) errors.push(`${entry.slug}: ${fmErrs.join(', ')}`);
    if (slugs.has(entry.slug)) errors.push(`duplicate slug: ${entry.slug}`);
    slugs.add(entry.slug);
    const path = join(rootDir, entry.canonical_url);
    if (!existsSync(path)) {
      errors.push(`missing migrated file: ${entry.canonical_url}`);
      continue;
    }
    const fm = parseFrontmatter(readFileSync(path, 'utf8'), config);
    if (!fm) errors.push(`missing frontmatter: ${entry.canonical_url}`);
    else {
      for (const err of compareFrontmatter(fm, entry, config)) {
        errors.push(`${entry.canonical_url}: ${err}`);
      }
    }
  }
  for (const record of map) {
    if (!slugs.has(record.slug)) errors.push(`map slug not in index: ${record.slug}`);
    if (existsSync(join(rootDir, record.from))) errors.push(`unmigrated root file remains: ${record.from}`);
  }
  return { ok: errors.length === 0, errors, count: index.length };
}
