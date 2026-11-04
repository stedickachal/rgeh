#!/usr/bin/env node
/**
 * Structured diagnostic codes, error factory, and diagnostic collection/rendering
 * for the content validation layer.
 *
 * Every diagnostic carries a stable `code`, a repository-relative `path`, a
 * 1-based `line`, an optional `column`, a human-readable `message`, and an
 * optional `hint`. Diagnostics are deterministic and render identically in
 * JSON and text reports.
 */
import { relative, resolve } from 'node:path';

/** Stable machine-readable validation error codes. */
export const ERROR_CODES = Object.freeze({
  EMPTY_BODY: 'E_EMPTY_BODY',
  MALFORMED_FRONTMATTER: 'E_MALFORMED_FRONTMATTER',
  DUPLICATE_FRONTMATTER_KEY: 'E_DUPLICATE_FRONTMATTER_KEY',
  UNKNOWN_FRONTMATTER_KEY: 'E_UNKNOWN_FRONTMATTER_KEY',
  MISSING_REQUIRED_FIELD: 'E_MISSING_REQUIRED_FIELD',
  INVALID_YEAR: 'E_INVALID_YEAR',
  INVALID_CATEGORY: 'E_INVALID_CATEGORY',
  INVALID_FIELD: 'E_INVALID_FIELD',
  DUPLICATE_SLUG: 'E_DUPLICATE_SLUG',
  DUPLICATE_CANONICAL_URL: 'E_DUPLICATE_CANONICAL_URL',
  BROKEN_INTERNAL_LINK: 'E_BROKEN_INTERNAL_LINK',
  UNSUPPORTED_ENCODING: 'E_UNSUPPORTED_ENCODING',
  OVERSIZED_FILE: 'E_OVERSIZED_FILE',
  INVALID_INPUT: 'E_INVALID_INPUT',
  CONFIG_ERROR: 'E_CONFIG_ERROR',
});

