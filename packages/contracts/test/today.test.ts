import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addDays, parseTime, zoned } from '../src/time.ts';
import { menuActions, taskFields, type MenuSubject, type RecordPlanning } from '../src/today.ts';

const examples = JSON.parse(readFileSync(new URL('../fixtures/times.json', import.meta.url), 'utf8')) as {
  resolved: { name: string; zone: string; date: string; time: string; at: string }[];
};

test('every instant the host resolves is shown as the time it was typed as', () => {
  for (const example of examples.resolved) {
    assert.deepEqual(zoned(example.at, example.zone), { date: example.date, time: example.time }, example.name);
  }
});

test('typed times and dates', () => {
  assert.equal(parseTime(' 9:05 '), '09:05');
  assert.equal(parseTime('24:00'), null);
  assert.equal(parseTime('9'), null);
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
});

test('an update keeps every field it does not change', () => {
  const planning = {
    due: '2028-03-01',
    dueTime: { time: '09:00', zone: 'Asia/Kolkata', later: false },
    task: { priority: '2', estimateMinutes: 30, planned: '2028-02-29' },
  } as unknown as RecordPlanning;
  assert.deepEqual(taskFields(planning), {
    priority: 2,
    estimateMinutes: 30,
    due: '2028-03-01',
    dueTime: '09:00',
    dueZone: 'Asia/Kolkata',
    dueLater: false,
    planned: '2028-02-29',
  });
});

const subject: MenuSubject = {
  kind: 'task',
  trashed: false,
  archived: false,
  restricted: false,
  inInbox: false,
  captured: false,
  status: 'open',
  pinnedToday: false,
  planned: null,
  today: '2028-01-10',
  tomorrow: '2028-01-11',
};

test('the menu offers what applies to the record', () => {
  assert.deepEqual(menuActions(subject), [
    'open',
    'complete',
    'start',
    'pin',
    'planToday',
    'planTomorrow',
    'due',
    'remind',
    'project',
    'sensitivity',
    'copyLink',
    'archive',
    'trash',
  ]);
  assert.deepEqual(menuActions({ ...subject, trashed: true }), ['open', 'restore', 'copyLink', 'purge']);
  assert.ok(menuActions({ ...subject, status: 'done' }).includes('reopen'));
  assert.ok(!menuActions({ ...subject, status: 'done' }).includes('pin'));
  assert.ok(menuActions({ ...subject, pinnedToday: true }).includes('unpin'));
  assert.ok(!menuActions({ ...subject, restricted: true }).includes('remind'));
  const capture = menuActions({ ...subject, kind: 'capture', status: null, captured: true, inInbox: true });
  assert.ok(['due', 'remind', 'file', 'toTask', 'toNote'].every((action) => capture.includes(action as never)));
  assert.ok(!menuActions({ ...subject, kind: 'project', status: null }).includes('project'));
});
