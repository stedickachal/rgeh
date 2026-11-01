#!/usr/bin/env node
/**
 * Boundary validation checks for raw Markdown input, frontmatter, metadata,
 * and internal links. Each check emits structured diagnostics with file paths
 * and 1-based line numbers via `createDiagnostic`.
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createDiagnostic, ERROR_CODES } from './errors.mjs';

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

/** Convert a path to a stable POSIX-style relative label for diagnostics. */
export function displayPath(path, root = null) {
  if (path == null) return '<input>';
  if (root && isAbsolute(path)) {
    const rel = relative(resolve(root), resolve(path));
    return rel.split(sep).join('/');
  }
  return String(path).replace(/\\/g, '/');
}

/** Compute the 1-based line number for a character offset in text. */
export function lineAtOffset(text, offset) {
  let line = 1;
  const end = Math.min(Math.max(offset, 0), text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** Check raw bytes against encoding, size, and empty-body boundaries. */
export function validateRawBytes(bytes, { path = '<input>', rules } = {}) {
  const limits = rules?.limits ?? {};
  const encoding = rules?.encoding ?? {};
  const diagnostics = [];
  if (!bytes || !ArrayBuffer.isView(bytes)) {
    diagnostics.push(createDiagnostic(ERROR_CODES.INVALID_INPUT, {
      path, line: 1, message: 'Input must be a byte buffer', hint: 'Pass a Buffer or Uint8Array',
    }));
    return { text: '', diagnostics, ok: false };
  }
  const maxBytes = limits.max_file_bytes ?? 1048576;
  const minBytes = limits.min_file_bytes ?? 1;
  if (bytes.byteLength > maxBytes) {
    diagnostics.push(createDiagnostic(ERROR_CODES.OVERSIZED_FILE, {
      path, line: 1,
      message: `File is ${bytes.byteLength} bytes, exceeding the ${maxBytes}-byte limit`,
      hint: 'Increase limits.max_file_bytes or split the document',
    }));
  }
  if (bytes.byteLength < minBytes) {
    diagnostics.push(createDiagnostic(ERROR_CODES.EMPTY_BODY, {
      path, line: 1, message: 'File is empty', hint: 'Provide non-empty Markdown content',
    }));
    return { text: '', diagnostics, ok: false };
  }

  let text;
  if (encoding.require_utf8 !== false) {
    try {
      text = UTF8_DECODER.decode(bytes);
    } catch {
      diagnostics.push(createDiagnostic(ERROR_CODES.UNSUPPORTED_ENCODING, {
        path, line: 1,
        message: 'File is not valid UTF-8 (unsupported encoding)',
        hint: 'Re-save the file as UTF-8 without BOM or transcode it',
      }));
      return { text: '', diagnostics, ok: false };
    }
  } else {
    text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  }
  if (encoding.reject_nul_byte !== false && text.includes('\u0000')) {
    const line = lineAtOffset(text, text.indexOf('\u0000'));
    diagnostics.push(createDiagnostic(ERROR_CODES.UNSUPPORTED_ENCODING, {
      path, line, message: 'File contains NUL bytes (binary or non-UTF-8 text)',
      hint: 'Convert the file to plain UTF-8 text',
    }));
  }
  if (encoding.reject_bom && text.startsWith('\uFEFF')) {
    diagnostics.push(createDiagnostic(ERROR_CODES.UNSUPPORTED_ENCODING, {
      path, line: 1, message: 'File starts with an unsupported UTF-8 BOM',
      hint: 'Strip the BOM before writing the document',
    }));
  }
  if (!text.replace(/^\uFEFF/, '').trim()) {
    diagnostics.push(createDiagnostic(ERROR_CODES.EMPTY_BODY, {
      path, line: 1, message: 'Document body is empty or whitespace only',
      hint: 'Add document content or frontmatter',
    }));
  }
  const maxLine = limits.max_line_length;
  if (Number.isInteger(maxLine) && maxLine > 0) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > maxLine) {
        diagnostics.push(createDiagnostic(ERROR_CODES.OVERSIZED_FILE, {
          path, line: i + 1,
          message: `Line length ${lines[i].length} exceeds the ${maxLine}-character limit`,
          hint: 'Wrap long lines or increase limits.max_line_length',
        }));
      }
    }
  }
  return { text, diagnostics, ok: diagnostics.length === 0 };
}

/** Parse a leading YAML frontmatter block strictly, with line numbers. */
export function parseFrontmatterStrict(text, { path = '<input>', rules, config } = {}) {
  const fmRules = rules?.frontmatter ?? {};
  const limits = rules?.limits ?? {};
  const diagnostics = [];
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const startsWithDelimiter = /^---[ \t]*\r?\n/.test(source);
  if (!startsWithDelimiter) {
    if (fmRules.require_leading_delimiter !== false) {
      diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
        path, line: 1, message: 'Missing leading "---" frontmatter delimiter',
        hint: 'Start the document with a --- line followed by key: value fields',
      }));
    }
    return { fields: null, body: source, bodyLineOffset: 1, diagnostics, present: false };
  }

  const lines = source.split(/\r?\n/);
  let closingIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^---[ \t]*\r?$/.test(lines[i])) {
      closingIndex = i;
      break;
    }
  }
  if (closingIndex === -1) {
    diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
      path, line: 1, message: 'Unclosed frontmatter block (missing closing "---" delimiter)',
      hint: 'Add a closing --- line after the frontmatter fields',
    }));
    return { fields: null, body: '', bodyLineOffset: lines.length + 1, diagnostics, present: true };
  }

  const blockText = lines.slice(1, closingIndex).join('\n');
  const maxFmBytes = limits.max_frontmatter_bytes;
  if (Number.isInteger(maxFmBytes) && Buffer.byteLength(blockText, 'utf8') > maxFmBytes) {
    diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
      path, line: 2, message: `Frontmatter block exceeds ${maxFmBytes} bytes`,
      hint: 'Shorten or remove unnecessary frontmatter fields',
    }));
  }

  const allowedKeys = new Set(config?.frontmatter?.field_order ?? [
    'title', 'year', 'category', 'source', 'status', 'risk_level', 'canonical_url',
  ]);
  const keyRe = fmRules.key_pattern ? new RegExp(fmRules.key_pattern) : /^[a-z][a-z0-9_]*$/;
  const fields = {};
  const seen = new Map();
  for (let i = 1; i < closingIndex; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    if (!raw.trim()) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(raw);
    if (!match) {
      diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
        path, line: lineNo, message: `Malformed frontmatter line: ${raw.slice(0, 80)}`,
        hint: 'Use "key: value" syntax on each line',
      }));
      continue;
    }
    const key = match[1];
    const valueRaw = match[2].trim();
    if (fmRules.allow_duplicate_keys === false && seen.has(key)) {
      diagnostics.push(createDiagnostic(ERROR_CODES.DUPLICATE_FRONTMATTER_KEY, {
        path, line: lineNo, message: `Duplicate frontmatter key "${key}" (first seen on line ${seen.get(key)})`,
        hint: 'Keep exactly one declaration per key',
      }));
      continue;
    }
    seen.set(key, lineNo);
    if (fmRules.allow_unknown_keys === false && !allowedKeys.has(key)) {
      diagnostics.push(createDiagnostic(ERROR_CODES.UNKNOWN_FRONTMATTER_KEY, {
        path, line: lineNo, message: `Unknown frontmatter key "${key}"`,
        hint: `Allowed keys: ${[...allowedKeys].join(', ')}`,
      }));
    }
    if (!keyRe.test(key)) {
      diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
        path, line: lineNo, message: `Invalid frontmatter key "${key}"`,
      }));
    }
    if (valueRaw.startsWith('"')) {
      if (!/^"(?:[^"\\]|\\.)*"$/.test(valueRaw)) {
        diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
          path, line: lineNo, message: `Unterminated or invalid quoted value for "${key}"`,
          hint: 'Escape internal quotes and backslashes in double-quoted values',
        }));
        continue;
      }
      fields[key] = valueRaw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (valueRaw.startsWith("'")) {
      if (!/^'(?:[^'\\]|\\.)*'$/.test(valueRaw)) {
        diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
          path, line: lineNo, message: `Unterminated single-quoted value for "${key}"`,
        }));
        continue;
      }
      fields[key] = valueRaw.slice(1, -1).replace(/\\'/g, "'");
    } else if (valueRaw.includes(':') || /[\[\]{}#]/.test(valueRaw)) {
      diagnostics.push(createDiagnostic(ERROR_CODES.MALFORMED_FRONTMATTER, {
        path, line: lineNo, message: `Unsupported YAML structure in frontmatter key "${key}"`,
        hint: 'Use flat scalar values only',
      }));
    } else if (/^-?\d+$/.test(valueRaw)) {
      fields[key] = Number(valueRaw);
    } else {
      fields[key] = valueRaw;
    }
  }
  const bodyStart = closingIndex + 1;
  return {
    fields,
    body: lines.slice(bodyStart).join('\n').replace(/^\s+/, ''),
    bodyLineOffset: bodyStart + 1,
    diagnostics,
    present: true,
  };
}

/** Locate the 1-based line of a frontmatter key in the raw document text. */
export function lineOfFrontmatterKey(text, key) {
  const lines = String(text ?? '').split(/\r?\n/);
  const re = new RegExp(`^\\s*${key}\\s*:`);
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return i + 1;
  }
  return 1;
}
