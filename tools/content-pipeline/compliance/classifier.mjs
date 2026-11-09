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
