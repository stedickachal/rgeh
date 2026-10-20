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

/** Normalize a Unicode descriptor into a stable, filesystem-safe ASCII slug. */
export function slugify(descriptor, source = '') {
  const asciiPart = (s) => s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const ascii = asciiPart(descriptor) || 'article';
  const sourceSlug = asciiPart(source) || 'source';
  // FNV-1a over code points disambiguates CJK titles with identical ASCII residue.
  const hash = [...`${descriptor}--${source}`].reduce(
    (acc, ch) => Math.imul(acc ^ ch.codePointAt(0), 16777619) >>> 0, 2166136261,
  ).toString(16).padStart(8, '0');
  return `${ascii}-${sourceSlug}-${hash}`;
}

/** Map a free-form editorial label into a controlled category bucket. */
export function classifyCategory(descriptor, source = '') {
  const text = `${descriptor} ${source}`.toLowerCase();
  for (const bucket of CATEGORY_BUCKETS) {
    if (bucket.patterns.some((p) => text.includes(p))) return bucket.name;
  }
  return 'general-reference';
}

/** Assign a risk level from gambling/promotional signals found in the body. */
export function classifyRisk(body) {
  const text = stripFrontmatter(body);
  const score = RISK_SIGNALS.reduce((n, word) => n + (text.includes(word) ? 1 : 0), 0);
  if (score >= 8) return 'high';
  if (score >= 4) return 'medium';
  return 'low';
}

/** Quote a scalar as a safe YAML double-quoted string. */
export function quoteYaml(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Render normalized YAML frontmatter. */
export function buildFrontmatter(meta) {
  return [
    '---',
    `title: ${quoteYaml(meta.title)}`,
    `year: ${meta.year}`,
    `category: ${quoteYaml(meta.category)}`,
    `source: ${quoteYaml(meta.source)}`,
    `status: ${quoteYaml(meta.status)}`,
    `risk_level: ${quoteYaml(meta.risk_level)}`,
    `canonical_url: ${quoteYaml(meta.canonical_url)}`,
    '---',
    '',
  ].join('\n');
}

/** Parse a simple flat scalar YAML frontmatter block into an object. */
export function parseFrontmatter(body) {
  const match = FRONTMATTER_RE.exec(body);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    const raw = kv[2].trim();
    fields[kv[1]] = raw.startsWith('"')
      ? raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : (/^\d+$/.test(raw) ? Number(raw) : raw);
  }
  return fields;
}

/** Validate a frontmatter object against config/content-schema.json constraints. */
export function validateFrontmatter(meta) {
  const errors = [];
  for (const field of REQUIRED_FIELDS) {
    if (meta[field] === undefined || meta[field] === null || meta[field] === '') {
      errors.push(`missing ${field}`);
    }
  }
  if (typeof meta.title !== 'string' || meta.title.length < 1) errors.push('invalid title');
  if (!Number.isInteger(meta.year) || meta.year < 2000 || meta.year > 2100) errors.push('invalid year');
  if (!VALID_STATUS.has(meta.status)) errors.push(`invalid status: ${meta.status}`);
  if (!VALID_RISK.has(meta.risk_level)) errors.push(`invalid risk_level: ${meta.risk_level}`);
  const expectedPath = `content/articles/${meta.year}/`;
  if (typeof meta.canonical_url !== 'string' || !meta.canonical_url.startsWith(expectedPath)
      || !meta.canonical_url.endsWith('.md')) {
    errors.push(`invalid canonical_url: ${meta.canonical_url}`);
  }
  return errors;
}

/** Plan the migration for every root-level .md file without touching the filesystem. */
export function planMigration(root) {
  const rootDir = resolve(root);
  const entries = readdirSync(rootDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));

  const usedSlugs = new Set();
  const index = [];
  const migrationMap = [];
  const writes = [];

  for (const filename of entries) {
    const raw = readFileSync(join(rootDir, filename), 'utf8');
    const { year, descriptor, source } = parseFilename(filename, raw);
    const slugBase = slugify(descriptor, source);
    let slug = slugBase;
    let counter = 2;
    while (usedSlugs.has(slug)) slug = `${slugBase}-${counter++}`;
    usedSlugs.add(slug);

    const canonicalUrl = `content/articles/${year}/${slug}.md`;
    const body = stripFrontmatter(raw).replace(/^\uFEFF/, '').replace(/^\s+/, '');
    const meta = {
      title: descriptor,
      year,
      category: classifyCategory(descriptor, source),
      source,
      status: 'quarantined',
      risk_level: classifyRisk(body),
      canonical_url: canonicalUrl,
    };
    const errors = validateFrontmatter(meta);
    if (errors.length) throw new Error(`${filename}: ${errors.join(', ')}`);

    writes.push({ absPath: join(rootDir, canonicalUrl), content: buildFrontmatter(meta) + body });
    index.push({ slug, ...meta });
    migrationMap.push({
      from: filename,
      to: canonicalUrl,
      slug,
      year,
      title: meta.title,
      source: meta.source,
      category: meta.category,
      risk_level: meta.risk_level,
      status: meta.status,
      canonical_url: canonicalUrl,
    });
  }
  return { index, migrationMap, writes, entries };
}

/** Remove migrated source files from the root directory after their copies are written. */
export function removeRootSources(root, entries) {
  const rootDir = resolve(root);
  for (const filename of entries) {
    const from = join(rootDir, filename);
    if (existsSync(from)) unlinkSync(from);
  }
}

/** Execute or preview the migration. */
export function migrate(root, { dryRun = false, removeSources = true } = {}) {
  const plan = planMigration(root);
  if (!dryRun) {
    const rootDir = resolve(root);
    for (const { absPath, content } of plan.writes) {
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, content, 'utf8');
    }
    writeFileSync(join(rootDir, 'content', 'index.json'), JSON.stringify(plan.index, null, 2) + '\n', 'utf8');
    writeFileSync(join(rootDir, 'content', 'migration-map.json'), JSON.stringify(plan.migrationMap, null, 2) + '\n', 'utf8');
    if (removeSources) removeRootSources(rootDir, plan.entries);
  }
  return plan;
}

/** Verify that migrated files, frontmatter, index, and migration map agree. */
export function verifyMigration(root) {
  const rootDir = resolve(root);
  const indexPath = join(rootDir, 'content', 'index.json');
  const mapPath = join(rootDir, 'content', 'migration-map.json');
  if (!existsSync(indexPath) || !existsSync(mapPath)) {
    return { ok: false, errors: ['missing content/index.json or content/migration-map.json'] };
  }
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  const errors = [];
  if (!Array.isArray(index) || !Array.isArray(map)) return { ok: false, errors: ['index/map must be arrays'] };
  if (index.length !== map.length) errors.push('index and migration-map length differ');

  const slugs = new Set();
  for (const entry of index) {
    const fmErrs = validateFrontmatter(entry);
    if (fmErrs.length) errors.push(`${entry.slug}: ${fmErrs.join(', ')}`);
    if (slugs.has(entry.slug)) errors.push(`duplicate slug: ${entry.slug}`);
    slugs.add(entry.slug);
    const path = join(rootDir, entry.canonical_url);
    if (!existsSync(path)) {
      errors.push(`missing migrated file: ${entry.canonical_url}`);
      continue;
    }
    const fm = parseFrontmatter(readFileSync(path, 'utf8'));
    if (!fm) errors.push(`missing frontmatter: ${entry.canonical_url}`);
    else {
      for (const field of REQUIRED_FIELDS) {
        if (String(fm[field]) !== String(entry[field])) {
          errors.push(`${entry.canonical_url}: frontmatter.${field} differs from index`);
        }
      }
      if (fm.canonical_url !== entry.canonical_url) {
        errors.push(`${entry.canonical_url}: canonical_url mismatch`);
      }
    }
  }
  for (const record of map) {
    if (!slugs.has(record.slug)) errors.push(`map slug not in index: ${record.slug}`);
    if (existsSync(join(rootDir, record.from))) errors.push(`unmigrated root file remains: ${record.from}`);
  }
  return { ok: errors.length === 0, errors, count: index.length };
}

function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, dryRun: false, check: false, verify: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--verify') opts.verify = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--root') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('Missing value for --root');
      opts.root = resolve(value);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node tools/migrate-content/migrate.mjs [--root <dir>] [--dry-run|--check|--verify]');
    return;
  }
  if (!existsSync(opts.root)) throw new Error(`Root directory does not exist: ${opts.root}`);
  if (opts.verify) {
    const result = verifyMigration(opts.root);
    console.log(result.ok
      ? `Verified ${result.count} migrated article(s): frontmatter, index, and migration map agree.`
      : `Verification failed (${result.errors.length} error(s)):\n${result.errors.slice(0, 20).join('\n')}`);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  const result = migrate(opts.root, { dryRun: opts.dryRun || opts.check });
  const verb = opts.dryRun || opts.check ? 'Would migrate' : 'Migrated';
  console.log(`${verb} ${result.entries.length} article(s) into ${new Set(result.index.map((x) => x.year)).size} year directory(ies).`);
  console.log(`content/index.json and content/migration-map.json (${relative(opts.root, join(opts.root, 'content'))}).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`Migration error: ${err.message}`);
    process.exitCode = 1;
  }
}
