#!/usr/bin/env node
/**
 * Review queue generation, approval tracking, and release gate enforcement.
 *
 * Flagged articles are routed to status "review" (or "quarantined" on critical
 * gambling promotion) and listed in content/review-queue.md. The release gate
 * blocks until every flagged article has an explicit "approved" or "removed"
 * decision whose content hash matches the current article content.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { loadComplianceRules } from './rules.mjs';
import { classifyDocument } from './classifier.mjs';
import { stripFrontmatter, parseFrontmatter } from '../parser/parser.mjs';

/** Compute a deterministic SHA-256 hash of an article body. */
export function hashBody(body) {
  return createHash('sha256').update(String(body ?? ''), 'utf8').digest('hex');
}

/** Escape a Markdown table cell value. */
export function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** Apply compliance classification to a planned pipeline entry. */
export function applyCompliance(entries, { rules = loadComplianceRules() } = {}) {
  return entries.map((entry) => {
    const body = stripFrontmatter(entry.content ?? entry.body ?? '', rules);
    const classification = classifyDocument({
      filename: entry.filename ?? '',
      title: entry.meta?.title ?? '',
      body,
    }, { rules });
    const isFlagged = classification.disposition === 'review';
    const hasCriticalGambling = classification.findings.some(
      (f) => f.severity === 'critical'
        && (f.category === 'gambling-promotion' || f.category === 'guaranteed-profit'),
    );
    const status = isFlagged
      ? (hasCriticalGambling ? 'quarantined' : rules.review_policy.review_status)
      : rules.review_policy.clean_status;
    const meta = {
      ...(entry.meta ?? {}),
      status,
      risk_level: classification.risk_level,
    };
    return {
      ...entry,
      meta,
      content: typeof entry.content === 'string' ? entry.content : undefined,
      body,
      compliance: {
        ...classification,
        flagged: isFlagged,
        content_hash: hashBody(body),
      },
    };
  });
}

/** Build structured queue rows for flagged entries, sorted by severity and score. */
export function buildReviewQueue(entries, { rules = loadComplianceRules() } = {}) {
  const severityRank = { critical: 0, high: 1, medium: 2, low: 3 };
  return entries
    .filter((entry) => entry.compliance?.flagged || entry.status === 'review' || entry.status === 'quarantined')
    .map((entry) => ({
      canonical_url: entry.meta?.canonical_url ?? entry.canonical_url ?? '',
      title: entry.meta?.title ?? entry.title ?? '',
      filename: entry.filename ?? '',
      source: entry.meta?.source ?? '',
      status: entry.meta?.status ?? entry.status,
      risk_level: entry.compliance?.risk_level ?? entry.meta?.risk_level ?? 'high',
      score: entry.compliance?.score ?? 0,
      severity: entry.compliance?.severity ?? 'high',
      categories: entry.compliance?.categories ?? [],
      matched_rules: entry.compliance?.matched_rules ?? [],
      content_hash: entry.compliance?.content_hash ?? '',
      decision: entry.decision ?? 'pending',
    }))
    .sort((a, b) => {
      const rank = (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9);
      if (rank !== 0) return rank;
      if (b.score !== a.score) return b.score - a.score;
      return a.canonical_url.localeCompare(b.canonical_url, rules.output?.locale ?? 'zh-Hans-CN');
    });
}

/** Render the human-readable review queue Markdown document. */
export function renderReviewQueue(items, { rules = loadComplianceRules(), generatedAt = '2026-11-23' } = {}) {
  const lines = [
    '# Editorial Review Queue',
    '',
    `Generated: ${generatedAt}`,
    '',
    `Flagged items pending editorial decision: ${items.filter((i) => i.decision === 'pending').length} / ${items.length}`,
    '',
    'Items flagged by `config/compliance-rules.json` must receive an explicit `approved` or `removed`',
    'decision in `content/review-decisions.json` before a release build can succeed.',
    '',
    '| Status | Decision | Severity | Score | Risk | Categories | Rules | Content path | Title |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const item of items) {
    lines.push(`| ${escapeCell(item.status)} | ${escapeCell(item.decision)} | ${escapeCell(item.severity)} | ${item.score} | ${escapeCell(item.risk_level)} | ${escapeCell(item.categories.join(', '))} | ${escapeCell(item.matched_rules.join(', '))} | \`${escapeCell(item.canonical_url)}\` | ${escapeCell(item.title)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

/** Write the review queue file to disk. */
export function writeReviewQueue(root, items, options = {}) {
  const rules = options.rules ?? loadComplianceRules();
  const relPath = rules.release_gate.review_queue_filename;
  const absPath = join(resolve(root), relPath);
  mkdirSync(dirname(absPath), { recursive: true });
  writeFileSync(absPath, renderReviewQueue(items, { rules, ...options }), 'utf8');
  return absPath;
}

/** Load review decisions; returns an empty map when no decision file exists. */
export function loadReviewDecisions(root, { rules = loadComplianceRules() } = {}) {
  const absPath = join(resolve(root), rules.release_gate.decisions_filename);
  if (!existsSync(absPath)) return {};
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(absPath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid review decisions file ${absPath}: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Review decisions file must be a JSON object: ${absPath}`);
  }
  return parsed;
}

/** Check whether a decision is valid for the current content revision. */
export function isDecisionCurrent(decision, contentHash, rules = loadComplianceRules()) {
  if (!decision || typeof decision !== 'object') return false;
  if (!['approved', 'removed'].includes(decision.decision)) return false;
  if (rules.release_gate.invalidate_approval_on_hash_change && decision.content_hash !== contentHash) {
    return false;
  }
  return true;
}

/** Enforce the release gate over planned entries and return a structured result. */
export function evaluateReleaseGate(entries, {
  root = resolve(__dirname, '..', '..', '..'),
  rules = loadComplianceRules(),
  decisions = null,
} = {}) {
  const decisionMap = decisions ?? loadReviewDecisions(root, { rules });
  const items = buildReviewQueue(entries, { rules });
  const blockers = [];
  const approved = [];
  const removed = [];

  for (const item of items) {
    const decision = decisionMap[item.canonical_url];
    const current = isDecisionCurrent(decision, item.content_hash, rules);
    const effective = current ? decision.decision : 'pending';
    const decisionState = { ...item, decision: effective };
    if (effective === 'approved') approved.push(decisionState);
    else if (effective === 'removed') removed.push(decisionState);
    else blockers.push({
      ...decisionState,
      reason: decision && !current ? 'stale_decision' : 'pending_decision',
    });
  }

  // Also block any entry whose frontmatter status is explicitly restricted.
  for (const entry of entries) {
    const canonicalUrl = entry.meta?.canonical_url ?? entry.canonical_url ?? '';
    const status = entry.meta?.status ?? entry.status;
    if (!rules.release_gate.block_on_frontmatter_status.includes(status)) continue;
    if (blockers.some((b) => b.canonical_url === canonicalUrl)) continue;
    if (approved.some((a) => a.canonical_url === canonicalUrl)) continue;
    if (removed.some((r) => r.canonical_url === canonicalUrl)) continue;
    blockers.push({
      canonical_url: canonicalUrl,
      title: entry.meta?.title ?? entry.title ?? '',
      status,
      decision: 'pending',
      reason: 'restricted_status',
    });
  }

  return {
    ok: blockers.length === 0,
    flaggedCount: items.length,
    pendingCount: blockers.length,
    approvedCount: approved.length,
    removedCount: removed.length,
    blockers,
    queue: items.map((item) => {
      const decision = decisionMap[item.canonical_url];
      return {
        ...item,
        decision: isDecisionCurrent(decision, item.content_hash, rules) ? decision.decision : 'pending',
      };
    }),
  };
}

/** Render a concise gate report for CLI output. */
export function renderGateReport(result, root = process.cwd()) {
  if (result.ok) {
    return `Release gate passed (${result.flaggedCount} flagged item(s), all approved or removed).\n`;
  }
  const lines = [
    `Release gate blocked: ${result.pendingCount} item(s) require editorial decision.`,
    `Approved: ${result.approvedCount}, Removed: ${result.removedCount}.`,
    '',
    'Pending items:',
  ];
  for (const blocker of result.blockers) {
    lines.push(`- [${blocker.reason}] ${relative(root, resolve(root, blocker.canonical_url))} (${blocker.severity}, score ${blocker.score}, ${blocker.matched_rules.join(', ')})`);
  }
  lines.push('', 'Review decisions: ' + 'content/review-decisions.json', 'Review queue: ' + 'content/review-queue.md');
  return lines.join('\n') + '\n';
}
