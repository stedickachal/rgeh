#!/usr/bin/env node
/**
 * Fixture registry for deterministic, isolated unit tests.
 *
 * Each fixture is a self-contained Markdown document stored under
 * tests/fixtures/articles/. Tests may load either raw text or UTF-8 bytes.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
