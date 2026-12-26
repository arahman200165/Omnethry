import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { NoteSync, type NoteCommand, type NoteSyncOptions, type SavedNote } from '../src/note-sync.ts';

/** A host that keeps one note, with the same rules as the real one. */
class FakeHost {
  note: SavedNote | null = { title: 'Title', body: 'start', version: 1 };
  sent: NoteCommand[] = [];
  applied = new Map<string, number>();
  /** Whether the next requests fail, and whether they are applied before failing. */
  down: false | 'before' | 'after' = false;

  send = async (command: NoteCommand) => {
    this.sent.push(command);
    if (this.down === 'before') throw { status: 0, code: 'host.unreachable' };
    const done = this.applied.get(command.commandId);
    if (done !== undefined) return { contentVersion: done };

    const { title, body, baseVersion } = command.payload as {
      title: string;
      body: string;
      baseVersion?: number;
    };
    const note = this.note;
    const same = note && note.title === title && note.body === body;
    if (note && !same && baseVersion !== note.version) {
      throw { status: 409, code: 'revision_conflict' };
    }

    if (!same) this.note = { title, body, version: (note?.version ?? 0) + 1 };
    this.applied.set(command.commandId, this.note!.version);
    if (this.down === 'after') throw { status: 0, code: 'host.unreachable' };
    return { contentVersion: this.note!.version };
  };

  read = async () => this.note;

  elsewhere(body: string): SavedNote {
    this.note = { title: 'Title', body, version: this.note!.version + 1 };
    return this.note;
  }
}

let host: FakeHost;
let ids = 0;

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  host = new FakeHost();
});

function editor(options: Partial<NoteSyncOptions> = {}): NoteSync {
  return new NoteSync({
    noteId: 'note',
    editorId: 'editor',
    transport: host,
    saved: host.note && { ...host.note },
    newId: () => `command-${++ids}`,
    titleFor: (body) => body.split('\n')[0] || 'Untitled',
    ...options,
  });
}

const type = (sync: NoteSync, body: string) => sync.edit({ title: sync.current.title, body });

/** Lets promises that are ready run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

const wait = async (ms: number) => {
  mock.timers.tick(ms);
  await settle();
};

test('saves once typing stops, and now and then while it does not', async () => {
  const sync = editor();
  type(sync, 'a');
  await wait(1999);
  assert.equal(host.sent.length, 0);
  await wait(1);
  assert.equal(host.note!.body, 'a');
  assert.equal(sync.state, 'saved');
  assert.equal(sync.version, 2);

  for (let i = 0; i < 40; i++) {
    type(sync, `b${i}`);
    await wait(1000);
  }

  assert.ok(host.sent.length >= 2);
});

test('text typed while saving is sent after, against the new version', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const slow = { ...host, read: host.read, send: async (c: NoteCommand) => (await held, host.send(c)) };
  const sync = editor({ transport: slow });
  type(sync, 'first');
  await wait(2000);
  type(sync, 'second');
  assert.equal(sync.state, 'saving');
  release();
  await settle();
  await wait(2000);
  assert.equal(host.note!.body, 'second');
  assert.deepEqual(
    host.sent.map((c) => c.payload['baseVersion']),
    [1, 2],
  );
});

test('after a failure nothing is sent until asked, and the same command is repeated', async () => {
  for (const down of ['before', 'after'] as const) {
    host = new FakeHost();
    const sync = editor();
    host.down = down;
    type(sync, 'offline words');
    await wait(2000);
    assert.equal(sync.state, 'paused');

    host.down = false;
    type(sync, 'offline words and more');
    await wait(60_000);
    assert.equal(host.sent.length, 1, 'changes are never sent by themselves after a failure');

    await sync.save();
    await settle();
    await wait(2000);
    assert.equal(host.sent[1]!.commandId, host.sent[0]!.commandId);
    assert.equal(host.note!.body, 'offline words and more');
    assert.equal(sync.state, 'saved');
  }
});

test('a change elsewhere stops saving until the owner chooses, and nothing is lost', async () => {
  for (const choice of ['mine', 'theirs'] as const) {
    host = new FakeHost();
    const sync = editor();
    host.elsewhere('their words');
    type(sync, 'my words');
    await wait(2000);
    assert.equal(sync.state, 'conflict');
    assert.equal(sync.theirs!.body, 'their words');
    assert.equal(sync.current.body, 'my words');

    await wait(60_000);
    await sync.save();
    assert.equal(host.note!.body, 'their words', 'saving does not settle a conflict');

    await sync.resolve(choice);
    await settle();
    const expected = choice === 'mine' ? 'my words' : 'their words';
    assert.equal(host.note!.body, expected);
    assert.equal(sync.current.body, expected);
    assert.equal(sync.state, 'saved');
  }
});

test('a merged text is saved over the other version', async () => {
  const sync = editor();
  host.elsewhere('their words');
  type(sync, 'my words');
  await wait(2000);
  await sync.resolve({ title: 'Title', body: 'their words, my words' });
  assert.equal(host.note!.body, 'their words, my words');
  assert.equal(sync.replaced, 1);
});

test('a notice of a change is followed only when nothing would be lost', async () => {
  const clean = editor();
  clean.remote(host.elsewhere('newer'));
  assert.equal(clean.current.body, 'newer');
  assert.equal(clean.replaced, 1);

  const busy = editor();
  type(busy, 'unsaved');
  busy.remote(host.elsewhere('newest'));
  assert.equal(busy.state, 'conflict');
  assert.equal(busy.current.body, 'unsaved');
  await wait(60_000);
  assert.equal(host.sent.length, 0);
});

test('a draft waits to be saved by hand, and collides if the note moved on', async () => {
  const sync = editor({ draft: { noteId: 'note', version: 1, title: 'Title', body: 'kept draft' } });
  assert.equal(sync.state, 'paused');
  type(sync, 'kept draft, continued');
  await wait(60_000);
  assert.equal(host.sent.length, 0);

  host.elsewhere('moved on');
  await sync.save();
  await settle();
  assert.equal(sync.state, 'conflict');
  assert.equal(sync.current.body, 'kept draft, continued');
});

test('a draft behind the saved note opens in the collision view', () => {
  host.elsewhere('moved on');
  const sync = editor({ draft: { noteId: 'note', version: 1, title: 'Title', body: 'kept draft' } });
  assert.equal(sync.state, 'conflict');
  assert.equal(sync.theirs!.body, 'moved on');
  assert.equal(sync.current.body, 'kept draft');
});

test('a new note is created by its first words and named after them', async () => {
  host.note = null;
  const sync = editor({ tags: ['work'] });
  sync.edit({ title: '', body: '' });
  await wait(5000);
  assert.equal(host.sent.length, 0);

  sync.edit({ title: '', body: 'First line\nsecond' });
  await wait(2000);
  assert.equal(host.sent[0]!.type, 'note.create');
  assert.deepEqual(host.sent[0]!.payload['tags'], ['work']);
  assert.equal(host.note!.title, 'First line');
  assert.equal(sync.dirty, false);

  type(sync, 'First line\nsecond, edited');
  await wait(2000);
  assert.equal(host.sent[1]!.type, 'note.save');
});

test('saving a version sends one even without changes, with its name', async () => {
  const sync = editor();
  await sync.saveVersion('before the trip');
  assert.equal(host.sent[0]!.type, 'note.save_version');
  assert.equal(host.sent[0]!.payload['name'], 'before the trip');
});

test('discarding goes back to what is saved', async () => {
  const sync = editor();
  host.down = 'before';
  type(sync, 'thrown away');
  await wait(2000);
  sync.discard();
  assert.equal(sync.current.body, 'start');
  assert.equal(sync.draft, null);
});

test('a draft opened without the host copy is never mistaken for an empty note', async () => {
  const draft = { noteId: 'note', title: 'Title', body: 'mine', version: 1 };
  const sync = editor({ saved: null, draft });
  assert.equal(sync.unseen, true);

  // Erasing everything is still a change to send, and discarding cannot go back to nothing.
  sync.edit({ title: '', body: '' });
  assert.equal(sync.dirty, true);
  type(sync, 'mine');
  sync.discard();
  assert.equal(sync.current.body, 'mine');

  // Once read, at the version the draft was written against, there is something to go back to.
  sync.remote({ ...host.note! });
  assert.equal(sync.unseen, false);
  assert.equal(sync.state, 'paused');
  sync.discard();
  assert.equal(sync.current.body, 'start');
});

test('its own change with a lost reply is not a collision', async () => {
  const sync = editor();
  host.down = 'after';
  type(sync, 'sent');
  await wait(2000);
  type(sync, 'sent, and typed since');

  sync.remote({ ...host.note! });
  assert.equal(sync.state, 'paused');
  assert.equal(sync.theirs, null);
  assert.equal(sync.version, 2);

  host.down = false;
  await sync.save();
  assert.equal(host.note!.body, 'sent, and typed since');
  assert.equal(sync.state, 'saved');
});

test('a version asked for while the host is away is still made', async () => {
  const sync = editor();
  host.down = 'before';
  type(sync, 'kept');
  await wait(2000);
  await sync.saveVersion('named');

  host.down = false;
  await sync.save();
  const version = host.sent.find((command) => command.type === 'note.save_version' && command.payload['name']);
  assert.equal(version?.payload['name'], 'named');
  assert.equal(sync.state, 'saved');
});

test('keeps a merge typed during a collision', () => {
  const sync = editor();
  type(sync, 'mine');
  sync.remote(host.elsewhere('theirs'));
  type(sync, 'mine and theirs');
  assert.equal(sync.state, 'conflict');
  assert.equal(sync.draft?.body, 'mine and theirs');
});
