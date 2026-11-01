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
