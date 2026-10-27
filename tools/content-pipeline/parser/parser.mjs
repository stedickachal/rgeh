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
