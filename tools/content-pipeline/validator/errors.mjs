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

const CODE_SEVERITY = Object.freeze({
  E_EMPTY_BODY: 'error',
  E_MALFORMED_FRONTMATTER: 'error',
  E_DUPLICATE_FRONTMATTER_KEY: 'error',
  E_UNKNOWN_FRONTMATTER_KEY: 'error',
  E_MISSING_REQUIRED_FIELD: 'error',
  E_INVALID_YEAR: 'error',
  E_INVALID_CATEGORY: 'error',
  E_INVALID_FIELD: 'error',
  E_DUPLICATE_SLUG: 'error',
  E_DUPLICATE_CANONICAL_URL: 'error',
  E_BROKEN_INTERNAL_LINK: 'error',
  E_UNSUPPORTED_ENCODING: 'error',
  E_OVERSIZED_FILE: 'error',
  E_INVALID_INPUT: 'error',
  E_CONFIG_ERROR: 'error',
});

/** Create one normalized diagnostic object. */
export function createDiagnostic(code, { path = '<input>', line = 1, column = null, message = '', hint = null, severity } = {}) {
  if (!Object.hasOwn(ERROR_CODES, code) && !Object.values(ERROR_CODES).includes(code)) {
    throw new RangeError(`Unknown diagnostic code: ${code}`);
  }
  const numericLine = Number.isInteger(line) && line > 0 ? line : 1;
  return {
    code,
    severity: severity ?? CODE_SEVERITY[code] ?? 'error',
    path: String(path ?? '<input>'),
    line: numericLine,
    ...(Number.isInteger(column) && column > 0 ? { column } : {}),
    message: String(message || code),
    ...(hint ? { hint: String(hint) } : {}),
  };
}

/** Convenience factory bound to a diagnostic code. */
export function diagnostic(code, options) {
  return createDiagnostic(code, options);
}

/** Format one diagnostic as a deterministic single-line string. */
export function formatDiagnostic(d) {
  const location = `${d.path}:${d.line}${d.column ? `:${d.column}` : ''}`;
  return `[${d.code}] ${location}: ${d.message}${d.hint ? ` (hint: ${d.hint})` : ''}`;
}

/** Deterministically sort diagnostics by path, line, and code. */
export function sortDiagnostics(diagnostics, keys = ['path', 'line', 'code']) {
  return [...diagnostics].sort((a, b) => {
    for (const key of keys) {
      const av = a[key] ?? '';
      const bv = b[key] ?? '';
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv));
      if (cmp !== 0) return cmp;
    }
    return String(a.message ?? '').localeCompare(String(b.message ?? ''));
  });
}

/** Collect diagnostics with a configurable cap and fail-fast semantics. */
export function createDiagnosticCollector({ maxErrors = 200, failFast = true } = {}) {
  const items = [];
  let truncated = false;
  return {
    add(entryOrCode, options) {
      const item = typeof entryOrCode === 'string'
        ? createDiagnostic(entryOrCode, options)
        : createDiagnostic(entryOrCode.code, entryOrCode);
      if (items.length >= maxErrors) {
        truncated = true;
        return item;
      }
      items.push(item);
      return item;
    },
    addAll(entries) {
      for (const entry of entries) this.add(entry);
      return items;
    },
    get errors() {
      return sortDiagnostics(items);
    },
    get length() {
      return items.length;
    },
    get truncated() {
      return truncated;
    },
    get ok() {
      return items.length === 0;
    },
    /** Throw a structured ValidationError when any error exists (fail-fast). */
    throwIfErrors() {
      if (items.length === 0) return;
      throw new ValidationError(items, { truncated, failFast });
    },
  };
}

/** Error class carrying structured diagnostics for programmatic consumers. */
export class ValidationError extends Error {
  constructor(diagnostics, { truncated = false, failFast = true, root = null } = {}) {
    const sorted = sortDiagnostics(diagnostics);
    const first = sorted[0];
    const summary = first
      ? `${sorted.length} validation error(s); first: ${formatDiagnostic(first)}`
      : 'validation failed';
    super(summary);
    this.name = 'ValidationError';
    this.code = 'E_VALIDATION_FAILED';
    this.diagnostics = sorted;
    this.count = sorted.length;
    this.truncated = truncated;
    this.failFast = failFast;
    this.root = root;
  }

  toJSON() {
    return {
      ok: false,
      code: this.code,
      count: this.count,
      truncated: this.truncated,
      errors: this.diagnostics,
    };
  }

  renderText() {
    return renderDiagnostics(this.diagnostics, { truncated: this.truncated });
  }
}

/** Render a diagnostic list as a stable Markdown/text report. */
export function renderDiagnostics(diagnostics, { truncated = false, root = null } = {}) {
  const sorted = sortDiagnostics(diagnostics);
  if (sorted.length === 0) return 'Validation passed.\n';
  const base = root ? resolve(root) : null;
  const prefix = base ? `${relative(base, base) || '.'}/` : '';
  const lines = [
    `# Validation Failed (${sorted.length} error${sorted.length === 1 ? '' : 's'})`,
    '',
    ...sorted.map((d) => {
      const path = base && d.path.startsWith(base) ? `${prefix}${relative(base, d.path).replace(/\\/g, '/')}` : d.path;
      return `- ${formatDiagnostic({ ...d, path })}`;
    }),
  ];
  if (truncated) lines.push('', 'Additional errors were omitted due to max_error_count.');
  lines.push('');
  return lines.join('\n');
}
