#!/usr/bin/env node
/**
 * Deterministic Markdown renderer for the content index report.
 */
import { loadTaxonomy } from '../config.mjs';
import { sortRecords } from '../indexer/indexer.mjs';

/** Escape a pipe-safe Markdown table cell. */
export function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** Aggregate counts for a set of index records. */
export function summarizeIndex(records) {
  const countBy = (key) => {
    const map = new Map();
    for (const rec of records) {
      const k = String(rec[key] ?? '(none)');
      map.set(k, (map.get(k) || 0) + 1);
    }
    return Object.fromEntries([...map].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN')));
  };
  return {
    total: records.length,
    byYear: countBy('year'),
    byCategory: countBy('category'),
    byRiskLevel: countBy('risk_level'),
    byStatus: countBy('status'),
  };
}

/** Render a stable Markdown index report from index records. */
