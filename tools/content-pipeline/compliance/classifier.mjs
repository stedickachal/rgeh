#!/usr/bin/env node
/**
 * Rule-based editorial risk classifier.
 *
 * Evaluates normalized article text against config/compliance-rules.json,
 * produces deterministic findings, a numeric risk score, a category set, and
 * a disposition ("review" or "clean").
 */
import {
  loadComplianceRules,
  normalizeText,
  compileRule,
} from './rules.mjs';

const SEVERITY_ORDER = { low: 0, medium: 1, high: 2, critical: 3 };

/** Return the highest severity in a list of findings or null. */
export function maxSeverity(findings) {
  let highest = null;
  for (const finding of findings) {
    if (highest === null || SEVERITY_ORDER[finding.severity] > SEVERITY_ORDER[highest]) {
      highest = finding.severity;
    }
  }
  return highest;
}

/** Classify a single text (body, title, or filename) against compiled rules. */
export function classifyText(input, { rules = loadComplianceRules(), filename = '', title = '' } = {}) {
  const segments = [
    { field: 'title', text: normalizeText(title) },
    { field: 'filename', text: normalizeText(filename) },
    { field: 'body', text: normalizeText(input) },
  ].filter((segment) => segment.text.length > 0);

  if (segments.length === 0) {
    return {
      score: 0,
      risk_level: 'low',
      category: 'clean',
      severity: null,
      disposition: 'clean',
      matched_rules: [],
      findings: [],
      categories: [],
    };
  }

  const compiled = rules.rules.map(compileRule);
  const findings = [];
  let score = 0;

  for (const rule of compiled) {
    const hits = [];
    for (const segment of segments) {
      for (const literal of rule.literals) {
        if (segment.text.includes(literal) && !hits.some((h) => h.matched === literal)) {
          hits.push({ field: segment.field, matched: literal, source: 'literal' });
        }
      }
      for (const regex of rule.regexes) {
        regex.lastIndex = 0;
        const match = regex.exec(segment.text);
        if (match && !hits.some((h) => h.matched === match[0])) {
          hits.push({ field: segment.field, matched: match[0], source: 'regex' });
        }
      }
    }
    if (hits.length === 0) continue;
    score += rule.weight;
    findings.push({
      rule_id: rule.id,
      category: rule.category,
      severity: rule.severity,
      weight: rule.weight,
      title: rule.title,
      description: rule.description,
      hits: hits.slice(0, 8),
      hit_count: hits.length,
    });
  }

  findings.sort((a, b) => a.rule_id.localeCompare(b.rule_id, 'en'));
  const categories = [...new Set(findings.map((f) => f.category))].sort((a, b) => a.localeCompare(b, 'en'));
  const severity = maxSeverity(findings);
  const riskLevel = score >= rules.scoring.high_min_score
    ? 'high'
    : (score >= rules.scoring.medium_min_score ? 'medium' : 'low');
  const policy = rules.review_policy;
  const reviewByScore = score >= policy.min_score_for_review;
  const reviewBySeverity = severity !== null
    && SEVERITY_ORDER[severity] >= (SEVERITY_ORDER[policy.min_severity_for_review] ?? 1)
    && findings.some((f) => policy.review_categories.includes(f.category));
  const disposition = (reviewByScore || reviewBySeverity) ? 'review' : 'clean';

  return {
    score,
    risk_level: riskLevel,
    category: categories[0] ?? 'clean',
    severity,
    disposition,
    matched_rules: findings.map((f) => f.rule_id),
    findings,
    categories,
  };
}

/** Classify a document-like object with filename, title, and body. */
export function classifyDocument(document, options = {}) {
  const rules = options.rules ?? loadComplianceRules();
  const filename = document.filename ?? '';
  const title = document.title ?? '';
  const body = document.body ?? document.content ?? '';
  return classifyText(body, {
    rules,
    filename,
    title,
  });
}

/** Stable SHA-256 content hash used to invalidate stale review approvals. */
export function contentHash(content) {
  // Lazy import keeps the pure classifier usable in synchronous contexts.
  return import('node:crypto').then(({ createHash }) =>
    createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex'));
}
