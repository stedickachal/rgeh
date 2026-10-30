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
