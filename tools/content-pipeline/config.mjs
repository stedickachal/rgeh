#!/usr/bin/env node
/**
 * Typed, validated loader for config/taxonomy.json.
 *
 * Every pipeline module receives an explicit taxonomy object instead of reading
 * hard-coded keyword tables or globbing from process.cwd().
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TAXONOMY_PATH = resolve(__dirname, '..', '..', 'config', 'taxonomy.json');

const taxonomyCache = new Map();

/** Validate the structural invariants of a taxonomy config object. */
