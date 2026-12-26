import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from '../src/compare.ts';
import { parseMarkdown, recordLink, titleFrom, type Inline } from '../src/markdown.ts';

const ID = '01890000-0000-7000-8000-000000000001';

const inline = (body: string): Inline[] => {
  const [block] = parseMarkdown(body);
  assert.equal(block?.type, 'paragraph');
  return block.children;
};

test('pasted HTML stays text', () => {
  assert.deepEqual(inline('<img src=x onerror=alert(1)>'), [{ type: 'text', text: '<img src=x onerror=alert(1)>' }]);
  assert.equal(parseMarkdown('<script>\nalert(1)\n</script>')[0]?.type, 'paragraph');
});

test('only web and email addresses become links', () => {
  assert.deepEqual(inline('[a](javascript:alert(1))'), [{ type: 'text', text: 'a' }]);
  assert.deepEqual(inline('[a](data:text/html,x)'), [{ type: 'text', text: 'a' }]);
  assert.deepEqual(inline('[a](file:///etc/passwd)'), [{ type: 'text', text: 'a' }]);
  assert.equal(inline('[a](https://example.test)')[0]?.type, 'link');
  assert.equal(inline('[a](mailto:x@example.test)')[0]?.type, 'link');
});

test('images are never loaded', () => {
  assert.deepEqual(inline('![alt](https://example.test/a.png)'), [
    { type: 'image', href: 'https://example.test/a.png', alt: 'alt' },
  ]);
  assert.deepEqual(inline('![alt](data:image/png;base64,AA)'), [{ type: 'image', href: null, alt: 'alt' }]);
});

test('a picked link follows the title until its label is edited', () => {
  for (const title of ['Plain', 'A [bracketed] *title* with "quotes" & <b>', 'under_scores \\ slashes']) {
    assert.deepEqual(inline(recordLink(ID, title)), [{ type: 'record', id: ID, label: title, follows: true }]);
  }

  assert.deepEqual(inline(`[my words](omn:${ID} "Trip")`), [
    { type: 'record', id: ID, label: 'my words', follows: false },
  ]);
  assert.deepEqual(inline(`[typed](omn:${ID})`), [{ type: 'record', id: ID, label: 'typed', follows: false }]);
});

test('task lists, tables and code', () => {
  const [list, table, code] = parseMarkdown('- [x] done\n- [ ] not\n- plain\n\n|a|\n|-|\n|b|\n\n```\n<x>\n```');
  assert.equal(list?.type, 'list');
  assert.deepEqual(
    list.items.map((item) => item.checked),
    [true, false, undefined],
  );
  assert.equal(table?.type, 'table');
  assert.equal(table.rows.length, 1);
  assert.deepEqual(code, { type: 'code', text: '<x>' });
});

test('a title comes from the first line that says something', () => {
  assert.equal(titleFrom('\n\n# Heading\nmore', 'Untitled'), 'Heading');
  assert.equal(titleFrom('- [ ] first', 'Untitled'), 'first');
  assert.equal(titleFrom('   ', 'Untitled'), 'Untitled');
});

test('a comparison marks the lines and words that differ', () => {
  const rows = compare('one\ntwo words\nthree', 'one\ntwo other words\nthree\nfour');
  assert.deepEqual(
    rows.map((row) => row.changed),
    [false, true, false, true],
  );
  assert.equal(
    rows[1]!
      .right!.filter((part) => part.changed)
      .map((p) => p.text)
      .join('')
      .trim(),
    'other',
  );
  assert.equal(rows[3]!.left, undefined);
});
