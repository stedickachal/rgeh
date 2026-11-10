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
