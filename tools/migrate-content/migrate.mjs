#!/usr/bin/env node
/**
 * Migrates root-level Markdown articles into year-based content directories with
 * normalized YAML frontmatter, a content index, and a migration map.
 *
 * Usage:
 *   node tools/migrate-content/migrate.mjs [--root <dir>] [--dry-run] [--check]
 *   node tools/migrate-content/migrate.mjs --verify [--root <dir>]
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { join, resolve, relative, basename, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..', '..');

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const YEAR_RE = /^(\d{4})\s*/;
const SEPARATOR_RE = /--/;
const TIMESTAMP_RE = /更新时间[：:]\s*(\d{4})年(\d{2})月(\d{2})日/;
const REQUIRED_FIELDS = ['title', 'year', 'category', 'source', 'status', 'risk_level', 'canonical_url'];
const VALID_STATUS = new Set(['archived', 'review', 'quarantined']);
const VALID_RISK = new Set(['high', 'medium', 'low']);

const RISK_SIGNALS = [
  '必中', '稳赚', '倍投', '导师带赚', '包赔', '回血', '上岸', '彩金',
  '赔率', '存款', '返利', '开户', '注册', '计划群', '预测', '快3',
  '投注', '网赌', '平台', '官方', '特码', '送彩金', '技巧', '公式',
];

const CATEGORY_BUCKETS = [
  { name: 'gambling-promotion', patterns: ['导师', '稳赚', '必中', '包赔', '回血', '上岸', '倍投', '计划群', '送彩金', '开户', '彩金', '投注', '网赌', '赔率', '下载', 'app', '平台'] },
  { name: 'prediction-and-strategy', patterns: ['预测', '技巧', '规律', '走势', '公式', '口诀', '方案', '计划', '推荐', '安全', '开奖'] },
  { name: 'platform-and-regulatory', patterns: ['处罚', '公告', '通知', '官方', '功能', '说明', '投诉', '举报', '曝光', '通报', '警示', '风控'] },
  { name: 'editorial-feature', patterns: ['科普', '知识', '榜单', '百科', '攻略', '专题', '解读', '盘点', '汇总', '观察', '调查', '测评', '专栏', '资讯'] },
];

/** Remove an existing YAML frontmatter block, if present. */
export function stripFrontmatter(body) {
  return body.replace(FRONTMATTER_RE, '');
}

/** Split a root-level Markdown filename into year, title/descriptor, and source. */
export function parseFilename(filename, body = '') {
  if (!filename.endsWith('.md')) {
    throw new Error(`Not a Markdown file: ${filename}`);
  }
  const stem = basename(filename, extname(filename));
  const yearMatch = YEAR_RE.exec(stem);
  let year = yearMatch ? Number(yearMatch[1]) : null;
  let remainder = yearMatch ? stem.slice(yearMatch[0].length).trim() : stem.trim();

  if (year === null) {
    // Undated legacy filenames inherit the year from their body update timestamp.
    const ts = TIMESTAMP_RE.exec(body);
    if (ts) year = Number(ts[1]);
  }
  if (year === null || year < 2000 || year > 2100) {
    throw new Error(`Cannot determine a valid publication year for: ${filename}`);
  }

  const sepIndex = remainder.search(SEPARATOR_RE);
  if (sepIndex === -1) {
    throw new Error(`Filename is missing the "--<source>" separator: ${filename}`);
  }
  const descriptor = remainder.slice(0, sepIndex).trim();
  const source = remainder.slice(sepIndex + 2).trim();
  if (!descriptor || !source) {
    throw new Error(`Filename has an empty title or source: ${filename}`);
  }
  return { year, descriptor, source };
}
