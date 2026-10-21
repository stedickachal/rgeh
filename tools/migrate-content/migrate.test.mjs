import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  stripFrontmatter,
  parseFilename,
  slugify,
  classifyCategory,
  classifyRisk,
  quoteYaml,
  buildFrontmatter,
  parseFrontmatter,
  validateFrontmatter,
  planMigration,
  migrate,
  verifyMigration,
} from './migrate.mjs';

function makeRoot(files) {
  const root = mkdtempSync(join(tmpdir(), 'rgeh-migrate-'));
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  return root;
}

test('parseFilename splits year, descriptor, and source', () => {
  assert.deepEqual(
    parseFilename('2024知识一览：快3预测推荐--创新财经.md'),
    { year: 2024, descriptor: '知识一览：快3预测推荐', source: '创新财经' },
  );
  assert.deepEqual(
    parseFilename('2026 标准科普榜单快3最新倍投技巧--贸易动态.md'),
    { year: 2026, descriptor: '标准科普榜单快3最新倍投技巧', source: '贸易动态' },
  );
});

test('parseFilename recovers year from body timestamp for undated filenames', () => {
  const body = 'fast3 promo\n更新时间：2026年09月06日15时28分20秒';
  assert.deepEqual(
    parseFilename('21分钟分享：1000本金倍投计划表图--新会财经.md', body),
    { year: 2026, descriptor: '21分钟分享：1000本金倍投计划表图', source: '新会财经' },
  );
});

test('parseFilename reports clear errors for invalid filenames', () => {
  assert.throws(() => parseFilename('notes.txt'), /Not a Markdown file/);
  assert.throws(() => parseFilename('2026没有分隔符.md'), /separator/);
  assert.throws(() => parseFilename('2026标题--.md'), /empty title or source/);
  assert.throws(() => parseFilename('无年份标题--来源.md'), /valid publication year/);
  assert.throws(() => parseFilename('1899标题--来源.md'), /valid publication year/);
});

test('slugify is stable, ASCII-safe, and distinguishes similar Unicode titles', () => {
  const a = slugify('知识一览：快3预测推荐', '创新财经');
  const b = slugify('知识一览：快3预测推荐', '贸易动态');
  assert.match(a, /^[a-z0-9-]+-[a-z0-9-]+-[0-9a-f]{8}$/);
  assert.equal(a, slugify('知识一览：快3预测推荐', '创新财经'));
  assert.notEqual(a, b);
  assert.equal(slugify('!!!', '???'), 'article-source-00000000'.replace('00000000', slugify('!!!', '???').slice(-8)));
});

test('classifyCategory maps descriptors into controlled buckets', () => {
  assert.equal(classifyCategory('导师带赚稳赚技巧', '创新财经'), 'gambling-promotion');
  assert.equal(classifyCategory('快3预测规律走势分析', '先锋财经'), 'prediction-and-strategy');
  assert.equal(classifyCategory('抖音处罚通报', '邢台财经'), 'platform-and-regulatory');
  assert.equal(classifyCategory('年度科普榜单', '质检财经'), 'editorial-feature');
  assert.equal(classifyCategory('普通文章', '某来源'), 'general-reference');
});

test('classifyRisk scales with promotional signal density', () => {
  assert.equal(classifyRisk('这是一篇普通文档。'), 'low');
  assert.equal(classifyRisk('快3倍投技巧 预测 公式'), 'medium');
  assert.equal(classifyRisk([
    '导师带赚，两期必中，稳赚，包赔，回血上岸，存款返利，开户注册',
    '快3倍投预测计划群赔率彩金平台投注网赌',
  ].join('\n')), 'high');
});

test('frontmatter round-trips special characters and validates schema fields', () => {
  const meta = {
    title: '含 "引号" 与 \\ 反斜杠',
    year: 2026,
    category: 'editorial-feature',
    source: '创新财经',
    status: 'quarantined',
    risk_level: 'high',
    canonical_url: 'content/articles/2026/example-12345678.md',
  };
  const body = buildFrontmatter(meta) + '正文内容';
  assert.deepEqual(parseFrontmatter(body), meta);
  assert.equal(stripFrontmatter(body), '正文内容');
  assert.deepEqual(validateFrontmatter(meta), []);
  assert.equal(quoteYaml('a"b\\c'), '"a\\"b\\\\c"');
});

test('validateFrontmatter rejects missing and invalid fields', () => {
  const errors = validateFrontmatter({
    title: '', year: 1999, category: '', source: '',
    status: 'draft', risk_level: 'critical', canonical_url: 'wrong/path.md',
  });
  assert.ok(errors.includes('invalid title'));
  assert.ok(errors.includes('invalid year'));
  assert.ok(errors.includes('invalid status: draft'));
  assert.ok(errors.includes('invalid risk_level: critical'));
  assert.ok(errors.some((e) => e.startsWith('invalid canonical_url')));
  assert.deepEqual(validateFrontmatter({}), [
    'missing title', 'missing year', 'missing category', 'missing source',
    'missing status', 'missing risk_level', 'missing canonical_url',
    'invalid title', 'invalid year', 'invalid status: undefined',
    'invalid risk_level: undefined', 'invalid canonical_url: undefined',
  ]);
});

test('migrate writes year directories, frontmatter, index, and migration map', () => {
  const root = makeRoot({
    '2024知识一览：快3预测推荐--创新财经.md': '导师带赚 必中 稳赚 倍投 包赔 回血 上岸 彩金 赔率 存款 返利',
    '2026 标准科普榜单快3最新倍投技巧--贸易动态.md': '快3倍投预测 公式',
    '21分钟分享：1000本金倍投计划表图--新会财经.md': '普通内容 更新时间：2026年09月06日15时28分20秒',
  });
  try {
    const plan = planMigration(root);
    assert.equal(plan.entries.length, 3);
    assert.equal(plan.index.filter((x) => x.year === 2026).length, 2);
    assert.equal(plan.index.filter((x) => x.year === 2024).length, 1);
    assert.equal(new Set(plan.index.map((x) => x.slug)).size, 3);

    const res = migrate(root);
    assert.equal(res.index.length, 3);
    const index = JSON.parse(readFileSync(join(root, 'content', 'index.json'), 'utf8'));
    const map = JSON.parse(readFileSync(join(root, 'content', 'migration-map.json'), 'utf8'));
    assert.equal(index.length, 3);
    assert.equal(map.length, 3);
    for (const rec of map) {
      assert.equal(existsSync(join(root, rec.to)), true);
      assert.equal(existsSync(join(root, rec.from)), false);
      const fm = parseFrontmatter(readFileSync(join(root, rec.to), 'utf8'));
      assert.equal(fm.canonical_url, rec.to);
      assert.equal(fm.year, rec.year);
      assert.equal(fm.status, 'quarantined');
      assert.deepEqual(validateFrontmatter(fm), []);
    }
    const years = readdirSync(join(root, 'content', 'articles')).sort();
    assert.deepEqual(years, ['2024', '2026']);
    assert.equal(verifyMigration(root).ok, true);
    assert.equal(verifyMigration(root).count, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('dry-run does not mutate filesystem', () => {
  const root = makeRoot({ '2026安全常识：快3技巧攻略分析--醴陵财经.md': '正文' });
  try {
    migrate(root, { dryRun: true });
    assert.equal(existsSync(join(root, 'content')), false);
    assert.equal(existsSync(join(root, '2026安全常识：快3技巧攻略分析--醴陵财经.md')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verifyMigration reports missing files and stale root articles', () => {
  const root = makeRoot({ '2026安全常识：快3技巧攻略分析--醴陵财经.md': '正文' });
  try {
    const result = verifyMigration(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes('missing content/index.json')));
    migrate(root);
    assert.equal(verifyMigration(root).ok, true);
    writeFileSync(join(root, '2026新文件--来源.md'), '正文');
    writeFileSync(join(root, 'content', 'index.json'), JSON.stringify([{
      title: 'x', year: 2026, category: 'x', source: 'x', status: 'quarantined',
      risk_level: 'low', canonical_url: 'content/articles/2026/missing.md', slug: 'missing',
    }], null, 2));
    const broken = verifyMigration(root);
    assert.equal(broken.ok, false);
    assert.ok(broken.errors.some((e) => e.includes('missing migrated file')));
    assert.ok(broken.errors.some((e) => e.includes('unmigrated root file remains')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('migrate handles duplicate source/descriptor collisions with unique slugs', () => {
  const body = '正文 更新时间：2026年09月06日15时28分20秒';
  const root = makeRoot({
    '2026标题--来源.md': body,
    '2027标题--来源.md': body,
  });
  try {
    const result = migrate(root);
    assert.equal(result.index.length, 2);
    assert.equal(new Set(result.index.map((x) => x.slug)).size, 2);
    assert.equal(verifyMigration(root).ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
