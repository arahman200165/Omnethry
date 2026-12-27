import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  criteriaOf,
  definitionOf,
  emptyCriteria,
  excerptParts,
  fromNode,
  newRow,
  sourceMessage,
  toNode,
} from '../src/search.ts';

test('a filter comes back from a view as it was built', () => {
  const form = {
    match: 'any' as const,
    rows: [
      { field: 'kind' as const, values: ['note'], negate: false },
      { field: 'created' as const, values: ['2026-01-01', ''], negate: true },
    ],
  };
  assert.deepEqual(fromNode(toNode(form)), form);
});

test('a filter still being filled in asks for nothing', () => {
  assert.equal(toNode({ match: 'all', rows: [newRow('tag'), newRow('updated')] }), null);
});

test('a filter the builder cannot show is kept as the view holds it', () => {
  const nested = { all: [{ any: [{ field: 'kind', values: ['note'] }] }] };
  const criteria = criteriaOf({ ...definitionOf(emptyCriteria()), filter: nested });
  assert.deepEqual(definitionOf(criteria).filter, nested);
});

test('matched parts are marked without losing text', () => {
  const parts = excerptParts({ text: 'a pebble beach', highlights: [{ start: 2, length: 6 }] });
  assert.deepEqual(parts, [
    { text: 'a ', matched: false },
    { text: 'pebble', matched: true },
    { text: ' beach', matched: false },
  ]);
});

test('a shared capture has its own name', () => {
  assert.equal(sourceMessage('androidshare'), 'source.androidShare');
  assert.equal(sourceMessage('web'), 'source.web');
});
