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
