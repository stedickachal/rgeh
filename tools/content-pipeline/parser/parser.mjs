#!/usr/bin/env node
/**
 * Config-driven Markdown filename, filename-title, and frontmatter parser.
 *
 * All extraction patterns and title rules come from config/taxonomy.json.
 */
import { basename, extname } from 'node:path';
import { loadTaxonomy } from '../config.mjs';

/** Compile a regex from config with a contextual error message. */
function compilePattern(pattern, label) {
  try {
    return new RegExp(pattern);
  } catch (err) {
    throw new Error(`Invalid ${label} regex in taxonomy config: ${err.message}`);
  }
}

/** Split a root filename into year, descriptor, editorial label, and source. */
export function parseFilename(filename, body = '', config = loadTaxonomy()) {
  const { filename: rules, frontmatter: fmRules } = config;
  if (typeof filename !== 'string' || extname(filename).toLowerCase() !== rules.extension.toLowerCase()) {
    throw new Error(`Not a Markdown file: ${filename}`);
  }
  const stem = basename(filename, extname(filename));
  const yearRe = compilePattern(rules.year_pattern, 'filename.year_pattern');
  const tsRe = compilePattern(rules.timestamp_pattern, 'filename.timestamp_pattern');
  const labelRe = rules.label_pattern ? compilePattern(rules.label_pattern, 'filename.label_pattern') : null;

  const yearMatch = yearRe.exec(stem);
  let year = yearMatch ? Number(yearMatch[1]) : null;
  let remainder = yearMatch ? stem.slice(yearMatch[0].length).trim() : stem.trim();

  if (year === null) {
    const ts = tsRe.exec(body || '');
    if (ts) year = Number(ts[1]);
  }
  if (year === null || !Number.isInteger(year) || year < rules.year_min || year > rules.year_max) {
    throw new Error(`Cannot determine a valid publication year for: ${filename}`);
  }

  const sep = rules.source_delimiter;
  const sepIndex = remainder.indexOf(sep);
  if (sepIndex === -1) {
    throw new Error(`Filename is missing the "${sep}<source>" separator: ${filename}`);
  }
  const descriptor = remainder.slice(0, sepIndex).trim();
  const source = remainder.slice(sepIndex + sep.length).trim();
  if (!descriptor || !source) {
    throw new Error(`Filename has an empty title or source: ${filename}`);
  }

  return {
    filename,
    stem,
    year,
    title: descriptor,
    descriptor,
    source,
    editorial_label: extractEditorialLabel(descriptor, config),
    canonical_fields: fmRules.field_order,
  };
}

/** Derive an editorial label from the descriptor using config-driven title rules. */
export function extractEditorialLabel(descriptor, config = loadTaxonomy()) {
  const titleRules = config.filename.title_rules || {};
  const delimiters = titleRules.label_delimiters || ['：', ':', '｜', '|'];
  const maxLength = titleRules.label_max_length ?? 24;
  const escaped = delimiters.map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
  const re = new RegExp(`^([^${escaped}]{2,${maxLength}})([${escaped}]|\\s)`);
  const match = re.exec(descriptor || '');
  return match ? match[1].trim() : null;
}

/** Strip leading UTF-8 BOM and any pre-existing YAML frontmatter block. */
export function stripFrontmatter(body, config = loadTaxonomy()) {
  const re = compilePattern(config.filename.frontmatter_pattern, 'filename.frontmatter_pattern');
  return String(body ?? '').replace(/^\uFEFF/, '').replace(re, '').replace(/^\s+/, '');
}

/** Parse a flat scalar YAML frontmatter block into an object, or null if absent. */
export function parseFrontmatter(body, config = loadTaxonomy()) {
  const re = compilePattern(config.filename.frontmatter_pattern, 'filename.frontmatter_pattern');
  const match = re.exec(String(body ?? ''));
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    const raw = kv[2].trim();
    fields[kv[1]] = raw.startsWith('"')
      ? raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : (/^\d+$/.test(raw) ? Number(raw) : raw);
  }
  return fields;
}

/** Extract the body update timestamp when present (YYYY-MM-DD), else null. */
export function extractTimestamp(body, config = loadTaxonomy()) {
  const re = compilePattern(config.filename.timestamp_pattern, 'filename.timestamp_pattern');
  const match = re.exec(String(body ?? ''));
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/** Normalize a Unicode descriptor into a stable, filesystem-safe ASCII slug. */
export function slugify(descriptor, source = '', config = loadTaxonomy()) {
  const { slug: rules } = config;
  const asciiPart = (s) => String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const ascii = asciiPart(descriptor) || rules.fallback_ascii;
  const sourceSlug = asciiPart(source) || rules.fallback_source;
  const fnv = [...`${descriptor}--${source}`].reduce(
    (acc, ch) => Math.imul(acc ^ ch.codePointAt(0), rules.fnv_prime) >>> 0,
    rules.fnv_offset_basis,
  ).toString(16).padStart(rules.hash_hex_width, '0');
  return `${ascii}-${sourceSlug}-${fnv}`;
}
