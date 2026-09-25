import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseArgs,
  parseFilename,
  detectEncodingIssues,
  analyzeContent,
  buildInventory,
  summarize,
  renderMarkdown,
  main,
} from './inventory.mjs';

const encoder = new TextEncoder();

test('parseFilename extracts year, title, category and source', () => {
  assert.deepEqual(parseFilename('2024知识一览：快3预测推荐--创新财经.md'), {
    filename: '2024知识一览：快3预测推荐--创新财经.md',
    stem: '2024知识一览：快3预测推荐--创新财经',
    year: '2024',
    title: '知识一览：快3预测推荐',
    category: '知识一览',
    source: '创新财经',
  });
});
