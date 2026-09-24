#!/usr/bin/env node
/**
 * Corpus health inventory for root Markdown documents.
 *
 * Usage:
 *   node tools/inventory/inventory.mjs [--root <dir>] [--json <file>] [--markdown <file>] [--strict]
 *
 * Reports: category counts, duplicate titles, encoding issues (BOM, CRLF,
 * replacement chars, zero-width/invisible characters, invalid UTF-8),
 * metadata coverage (YAML front matter, headings, update timestamps, links),
 * and content duplication signatures.
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname as pathDirname } from 'node:path';
import { createHash } from 'node:crypto';
import { join, resolve, relative, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirnameCompat(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..', '..');

function dirnameCompat(p) {
  return p.slice(0, Math.max(0, p.lastIndexOf('\\') > p.lastIndexOf('/') ? p.lastIndexOf('\\') : p.lastIndexOf('/')));
}

/** Parse CLI args with clear errors instead of silent fallbacks. */
export function parseArgs(argv = process.argv.slice(2)) {
  const opts = { root: DEFAULT_ROOT, json: null, markdown: null, strict: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--root' || arg === '--json' || arg === '--markdown') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      opts[arg.slice(2)] = resolve(value);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

/** Split a root filename into date prefix, editorial title, and source suffix. */
export function parseFilename(filename) {
  const stem = basename(filename, extname(filename));
  // Source tag uses a double-hyphen delimiter; titles may contain single hyphens.
  const parts = stem.split('--');
  const titlePart = parts[0].trim();
  const source = parts.length > 1 ? parts.slice(1).join('--').trim() : null;
  const yearMatch = titlePart.match(/^(\d{4})\s*/);
  const year = yearMatch ? yearMatch[1] : null;
  const title = yearMatch ? titlePart.slice(yearMatch[0].length).trim() : titlePart;
  // Editorial labels end with a colon/fullwidth colon or a space-separated phrase.
  const labelMatch = title.match(/^([^：:｜|]{2,24})([：:｜|]|\s)/);
  const category = labelMatch ? labelMatch[1].trim() : (year ? 'undated-label' : 'untitled');
  return { filename, stem, year, title, category, source };
}

/** Detect encoding / control-character anomalies in a raw byte buffer. */
