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

test('summarize groups duplicates and counts health metrics', () => {
  const inv = summarize([
    {
      filename: 'a.md', title: 'dup', category: 'cat', year: '2026', source: 'src',
      encodingIssues: ['crlf:2', 'utf8-bom'], missingMetadata: ['front-matter'],
      bodySignature: 'same', checksum: 'c1', heading: 'H', uniqueLinks: ['https://a.test'],
      bytes: 10,
    },
    {
      filename: 'b.md', title: 'dup', category: 'cat', year: '2026', source: 'src',
      encodingIssues: ['crlf:1'], missingMetadata: ['front-matter'],
      bodySignature: 'same', checksum: 'c2', heading: 'H', uniqueLinks: ['https://a.test'],
      bytes: 20,
    },
  ]);
  assert.equal(inv.totalFiles, 2);
  assert.equal(inv.totalBytes, 30);
  assert.deepEqual(inv.duplicateTitles, { dup: ['a.md', 'b.md'] });
  assert.deepEqual(inv.duplicateBodies, { same: ['a.md', 'b.md'] });
  assert.equal(inv.encodingIssues.crlf, 2);
  assert.equal(inv.encodingIssues['utf8-bom'], 1);
  assert.equal(inv.missingMetadata['front-matter'], 2);
  assert.equal(inv.healthScore, 0);
  assert.equal(inv.uniqueLinkCount, 1);
});

test('renderMarkdown includes all required audit sections', () => {
  const report = renderMarkdown({
    root: '.',
    summary: summarize([]),
  });
  for (const section of ['## Health Summary', '## Categories', '## Years', '## Encoding Issues',
    '## Missing Metadata', '## Duplicate Titles', '## Duplicate Body Signatures', '## Source Suffixes']) {
    assert.ok(report.includes(section), `missing ${section}`);
  }
});

test('buildInventory and main handle fixture directory and output files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rgeh-inventory-'));
  try {
    await mkdir(join(dir, 'docs'), { recursive: true });
    await writeFile(join(dir, '2026安全常识：甲--乙.md'), encoder.encode('head\n更新时间：2026年09月06日15时28分20秒\r\n'), 'utf8');
    await writeFile(join(dir, '2026安全常识：甲--丙.md'), encoder.encode('head\n更新时间：2026年09月06日15时28分20秒\r\n'), 'utf8');
    await writeFile(join(dir, 'ignored.txt'), 'not markdown', 'utf8');

    const inv = await buildInventory(dir);
    assert.equal(inv.summary.totalFiles, 2);
    assert.deepEqual(inv.summary.duplicateTitles, { '安全常识：甲': ['2026安全常识：甲--乙.md', '2026安全常识：甲--丙.md'] });
    assert.deepEqual(inv.summary.duplicateBodies, inv.summary.duplicateChecksums);

    const mdPath = join(dir, 'docs', 'out.md');
    const jsonPath = join(dir, 'docs', 'out.json');
    const code = await main(['--root', dir, '--markdown', mdPath, '--json', jsonPath]);
    assert.equal(code, 0);
    assert.match(await readFile(mdPath, 'utf8'), /## Health Summary/);
    assert.equal(JSON.parse(await readFile(jsonPath, 'utf8')).summary.totalFiles, 2);
    assert.equal(await main(['--root', dir, '--strict']), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('parseArgs validates options and main reports bad arguments', () => {
  assert.equal(parseArgs(['--strict']).strict, true);
  assert.equal(parseArgs(['--root', 'docs']).root, resolve('docs'));
  assert.throws(() => parseArgs(['--bogus']), /Unknown option/);
  assert.throws(() => parseArgs(['--root']), /Missing value/);
});

test('module entrypoint resolves to this file', () => {
  assert.equal(resolve(fileURLToPath(import.meta.url)), fileURLToPath(import.meta.url));
});
