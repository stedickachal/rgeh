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

test('parseFilename handles space-separated prefixes and multi-hyphen sources', () => {
  const parsed = parseFilename('2026 抖音官方公告分分快31000本金倍投计划--辽宁财经.md');
  assert.equal(parsed.year, '2026');
  assert.equal(parsed.category, '抖音官方公告分分快31000本金倍投计划');
  assert.equal(parsed.source, '辽宁财经');
});

test('parseFilename handles missing year and missing source', () => {
  const noYear = parseFilename('21分钟分享：1000本金倍投计划表图--新会财经.md');
  assert.equal(noYear.year, null);
  assert.equal(noYear.category, '21分钟分享');
  assert.equal(noYear.source, '新会财经');
  const noSource = parseFilename('plain-note.md');
  assert.equal(noSource.source, null);
  assert.equal(noSource.year, null);
  assert.equal(noSource.title, 'plain-note');
});

test('detectEncodingIssues catches BOM, CRLF, invalid UTF-8 and obfuscation', () => {
  const clean = detectEncodingIssues(encoder.encode('hello\nworld'), 'hello\nworld');
  assert.deepEqual(clean, []);

  const bom = encoder.encode('\uFEFFhello\n');
  assert.ok(detectEncodingIssues(bom, bom.toString('utf8')).includes('utf8-bom'));

  assert.ok(detectEncodingIssues(encoder.encode('a\r\nb'), 'a\r\nb').includes('crlf:1'));
  assert.ok(detectEncodingIssues(encoder.encode('\uFFFD'), '\uFFFD').includes('replacement-char'));
  assert.ok(detectEncodingIssues(encoder.encode('\u0000'), '\u0000').includes('nul-byte'));
  assert.ok(detectEncodingIssues(encoder.encode('\u200B'), '\u200B').includes('invisible-control-chars'));
  assert.ok(detectEncodingIssues(encoder.encode('H\u0332F'), 'H\u0332F').includes('combining-obfuscation'));
  assert.ok(detectEncodingIssues(encoder.encode('\uD835\uDF39'), '\uD835\uDF39').includes('math-alphanumeric-obfuscation'));

  const invalidBytes = new Uint8Array([0xff, 0xfe, 0x41]);
  assert.ok(detectEncodingIssues(invalidBytes, invalidBytes.toString('utf8')).includes('invalid-utf8'));
});

test('analyzeContent extracts metadata and computes stable signatures', () => {
  const text = [
    '---', 'title: sample', '---', '',
    '# Heading', '',
    'Body text with https://example.org/a and https://example.org/a',
    '更新时间：2026年09月06日15时28分20秒',
  ].join('\n');
  const a = analyzeContent(text, '2026');
  const b = analyzeContent(text, '2026');
  assert.equal(a.frontMatter, true);
  assert.equal(a.heading, 'Heading');
  assert.equal(a.timestamp, '2026-09-06');
  assert.deepEqual(a.uniqueLinks, ['https://example.org/a']);
  assert.deepEqual(a.missingMetadata, []);
  assert.equal(a.bodySignature, b.bodySignature);
  assert.equal(a.checksum, b.checksum);

  const bare = analyzeContent('just text', null);
  assert.deepEqual(bare.missingMetadata, ['front-matter', 'heading', 'update-timestamp', 'filename-year']);
});

test('analyzeContent strips timestamp from body signature but not checksum', () => {
  const one = analyzeContent('headline\nbody\n更新时间：2026年01月01日10时00分00秒', '2026');
  const two = analyzeContent('headline\nbody\n更新时间：2026年02月02日10时00分00秒', '2026');
  assert.equal(one.bodySignature, two.bodySignature);
  assert.notEqual(one.checksum, two.checksum);
});
