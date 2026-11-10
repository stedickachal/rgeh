#!/usr/bin/env node
/**
 * Validated loader and text normalizer for config/compliance-rules.json.
 *
 * Normalization defeats common obfuscation used by gambling spam: full-width
 * characters, mathematical bold/digit glyphs, combining underlines, and zero-width
 * spaces inserted into brand or domain names.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COMPLIANCE_RULES_PATH = resolve(__dirname, '..', '..', '..', 'config', 'compliance-rules.json');

const rulesCache = new Map();

const REQUIRED_CATEGORIES = [
  'gambling-promotion',
  'guaranteed-profit',
  'download-payment-prompt',
  'misleading-official-claim',
];

/** Validate a compliance rules object and return it unchanged. */
