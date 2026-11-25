#!/usr/bin/env node
/**
 * Fixture registry for deterministic, isolated unit tests.
 *
 * Each fixture is a self-contained Markdown document stored under
 * tests/fixtures/articles/. Tests may load either raw text or UTF-8 bytes.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = join(__dirname, 'articles');

export const FIXTURE_FILES = Object.freeze({
  valid: 'valid-article.md',
  malformed: 'malformed-frontmatter.md',
  duplicate: 'duplicate-keys.md',
  highRisk: 'high-risk-obfuscated.md',
  clean: 'clean-article.md',
  brokenLink: 'broken-internal-link.md',
  undated: 'undated-timestamp-recovery.md',
  duplicateSlugA: 'duplicate-slug-a.md',
  duplicateSlugB: 'duplicate-slug-b.md',
});

/** Read a fixture as UTF-8 text. */
export function readFixture(name) {
  const filename = FIXTURE_FILES[name] ?? name;
  return readFileSync(join(FIXTURES_DIR, filename), 'utf8');
}

/** Read a fixture as a Buffer (for byte-level boundary checks). */
export function fixtureBytes(name) {
  return readFileSync(join(FIXTURES_DIR, FIXTURE_FILES[name] ?? name));
}

/** Build canonical valid frontmatter with selectable overrides. */
export function validMeta(overrides = {}) {
  return {
    title: '知识一览：快3预测推荐',
    year: 2026,
    category: 'gambling-promotion',
    source: '创新财经',
    status: 'quarantined',
    risk_level: 'high',
    canonical_url: 'content/articles/2026/knowledge-preview-a1b2c3d4.md',
    ...overrides,
  };
}
