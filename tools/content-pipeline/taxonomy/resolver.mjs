#!/usr/bin/env node
/**
 * Config-driven taxonomy resolution: category bucket, risk classification,
 * canonical URL, and deterministic slug allocation.
 */
import { loadTaxonomy } from '../config.mjs';
import { slugify } from '../parser/parser.mjs';
import { assertValidFrontmatter } from '../validator/validator.mjs';

/** Map a free-form descriptor/source into a controlled category bucket. */
