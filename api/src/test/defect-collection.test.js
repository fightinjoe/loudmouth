'use strict';

// Every reviewed defect in evals/fixtures/defects whose category has a deterministic check must stay caught by it.
// scripts/defects.mjs adds entries and reports coverage; docs/evals/defects.md describes the collection.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { readingSyllableMismatches } = require('../schema');

const DIR = join(__dirname, '../../../evals/fixtures/defects');
const entries = readdirSync(DIR).filter((name) => name.endsWith('.json'))
  .map((name) => ({ name, entry: JSON.parse(readFileSync(join(DIR, name), 'utf8')) }));

test('the defect collection is present and each entry names its request and defects', () => {
  assert.ok(entries.length > 0);
  for (const { name, entry } of entries) {
    assert.equal(`${entry.id}.json`, name);
    assert.ok(entry.request && typeof entry.request === 'object', name);
    assert.ok(entry.defects.length > 0, name);
  }
});

test('every collected reading-mismatch defect is caught by readingSyllableMismatches', () => {
  for (const { name, entry } of entries) {
    const lang = entry.request.language ?? entry.request.source?.snapshot?.lang;
    for (const defect of entry.defects.filter(({ category }) => category === 'reading-mismatch')) {
      const value = defect.received;
      assert.ok(readingSyllableMismatches(value.lang ?? lang, value.reading).length > 0, `${name} ${defect.pointer}`);
    }
  }
});
