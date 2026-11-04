#!/usr/bin/env node
/**
 * Load and validate config/validation-rules.json.
 *
 * Keeps limits, encoding requirements, link policy, and fail-fast behaviour
 * config-driven instead of hard-coded in validator checks.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VALIDATION_RULES_PATH = resolve(__dirname, '..', '..', '..', 'config', 'validation-rules.json');

