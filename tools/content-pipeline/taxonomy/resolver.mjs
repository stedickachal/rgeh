#!/usr/bin/env node
/**
 * Config-driven taxonomy resolution: category bucket, risk classification,
 * canonical URL, and deterministic slug allocation.
 */
import { loadTaxonomy } from '../config.mjs';
import { slugify } from '../parser/parser.mjs';
import { assertValidFrontmatter } from '../validator/validator.mjs';

/** Map a free-form descriptor/source into a controlled category bucket. */
export function classifyCategory(descriptor, source = '', config = loadTaxonomy()) {
  const text = `${descriptor} ${source}`.toLowerCase();
  for (const bucket of config.taxonomy.buckets) {
    if (bucket.patterns.some((p) => text.includes(String(p).toLowerCase()))) {
      return bucket.name;
    }
  }
  return config.taxonomy.default_category;
}

/** Assign a risk level from config-defined promotional signal density. */
export function classifyRisk(body, config = loadTaxonomy()) {
  const text = String(body ?? '');
  const score = config.risk.signals.reduce((n, word) => n + (text.includes(word) ? 1 : 0), 0);
  if (score >= config.risk.high_threshold) return 'high';
  if (score >= config.risk.medium_threshold) return 'medium';
  return 'low';
}

/** Build a canonical repository-relative content path. */
export function buildCanonicalUrl(year, slug, config = loadTaxonomy()) {
  return `${config.frontmatter.canonical_url_prefix}/${year}/${slug}.md`;
}

/** Allocate collision-free slugs for a sequence of parsed descriptors. */
export function createSlugAllocator(config = loadTaxonomy()) {
  const used = new Set();
  return (descriptor, source) => {
    const base = slugify(descriptor, source, config);
    let slug = base;
    let counter = 2;
    while (used.has(slug)) slug = `${base}-${counter++}`;
    used.add(slug);
    return slug;
  };
}

/** Resolve a full normalized frontmatter record from a parsed file and its body. */
export function resolveMetadata(parsed, body, allocateSlug, config = loadTaxonomy()) {
  const slug = allocateSlug(parsed.descriptor, parsed.source);
  const meta = {
    title: parsed.title,
    year: parsed.year,
    category: classifyCategory(parsed.descriptor, parsed.source, config),
    source: parsed.source,
    status: config.frontmatter.default_status,
    risk_level: classifyRisk(body, config),
    canonical_url: buildCanonicalUrl(parsed.year, slug, config),
  };
  assertValidFrontmatter(meta, parsed.filename, config);
  return { slug, meta };
}
