#!/usr/bin/env node
/**
 * Public surface for the editorial compliance module.
 */
export {
  DEFAULT_COMPLIANCE_RULES_PATH,
  loadComplianceRules,
  validateComplianceRules,
  clearComplianceRulesCache,
  normalizeText,
  configureNormalization,
  compileRule,
  writeComplianceRules,
} from './rules.mjs';
export {
  classifyText,
  classifyDocument,
  maxSeverity,
  contentHash,
} from './classifier.mjs';
export {
  hashBody,
  escapeCell,
  applyCompliance,
  buildReviewQueue,
  renderReviewQueue,
  writeReviewQueue,
  loadReviewDecisions,
  isDecisionCurrent,
  evaluateReleaseGate,
  renderGateReport,
} from './review-queue.mjs';
