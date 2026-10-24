#!/usr/bin/env node
/**
 * Deterministic index builder and verifier for migrated content.
 *
 * Ordering, filenames, and JSON formatting are all driven by
 * config/taxonomy.json `output` settings.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadTaxonomy } from '../config.mjs';
import { parseFrontmatter } from '../parser/parser.mjs';
import {
  validateFrontmatter,
  compareFrontmatter,
} from '../validator/validator.mjs';

/** Deterministic comparator over configured index sort keys. */
