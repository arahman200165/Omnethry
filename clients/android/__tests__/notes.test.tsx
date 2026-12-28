import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ToastAndroid } from 'react-native';
import { ending } from '../src/device/ending';
import { store } from '../src/device/store';
import { drafts } from '../src/notes/drafts';
import { format, linkOpened } from '../src/notes/format';
import { noteSessions } from '../src/notes/sessions';
import { host, installationId, type Sent } from '../test-support/fakes';

configure({ asyncUtilTimeout: 8_000 });

const noteId = '0192f000-0000-7000-8000-0000000000aa';
const otherId = '0192f000-0000-7000-8000-0000000000bb';
const at = '2026-05-01T10:00:00Z';

const start = async (initialUrl = '/') => {
  await renderRouter('./src/app', { initialUrl });
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await waitFor(() => expect(button(name)).toBeEnabled());
  await fireEvent.press(button(name));
};
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const value = (label: string) => screen.getByLabelText(label).props.value as string;
const body = 'Note text, in Markdown';

const commands = (of?: string) =>
  host.sent
    .filter((request) => request.path === '/api/v1/commands')
    .map((request) => request.body as { type: string; payload: Record<string, unknown>; subjectId?: string })
    .filter((command) => !of || command.type === of);

/** The notes the fake computer has, and how it answers the commands that change them. */
let notes: Map<string, { title: string; body: string; version: number; tags: string[] }>;
let links: Record<string, unknown>[];

const detail = (id: string) => {
  const note = notes.get(id)!;
  return {
    id,
    kind: 'note',
    title: note.title,
    sensitivity: 'ordinary',
    ownSensitivity: 'ordinary',
    revision: note.version,
    createdAt: at,
    updatedAt: at,
    tags: note.tags,
    links: { outgoing: [], incoming: links },
    note: { body: note.body, version: note.version, editedAt: at },
  };
};

const serve = (id: string) => {
  host.routes[`GET /api/v1/records/${id}`] = () => (notes.has(id) ? [200, detail(id)] : [404, {}]);
};

const has = (id: string, title: string, text: string, version = 1) => {
  notes.set(id, { title, body: text, version, tags: [] });
  serve(id);
};

const command = (request: Sent): [number, unknown] => {
  const {
    type: name,
    subjectId,
    payload,
  } = request.body as unknown as {
    type: string;
    subjectId: string;
    payload: { title: string; body: string; baseVersion: number; tags?: string[] };
  };
  if (name === 'note.create') {
    notes.set(subjectId, { title: payload.title, body: payload.body, version: 1, tags: payload.tags ?? [] });
    return [200, { contentVersion: 1, revision: 1 }];
  }

  if (name === 'note.save' || name === 'note.save_version') {
    const note = notes.get(subjectId)!;
    if (payload.baseVersion !== note.version) return [409, { code: 'revision_conflict' }];
    notes.set(subjectId, { ...note, title: payload.title, body: payload.body, version: note.version + 1 });
    return [200, { contentVersion: note.version + 1, revision: note.version + 1 }];
  }

  return [200, {}];
};

const summary = (id: string, title: string) => ({
  id,
  kind: 'note',
  title,
  revision: 1,
  at,
  preview: title,
  tags: [],
  inbox: null,
});

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  await AsyncStorage.clear();
  notes = new Map();
  links = [];
  host.screenLock = false;
  host.paired();
  host.routes['GET /api/v1/records'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/tags'] = () => [200, { items: [{ id: 't1', path: 'work', count: 3 }] }];
  host.routes['GET /api/v1/lenses'] = () => [
    200,
    {
      items: [
        { lens: 'work', tags: ['work'] },
        { lens: 'personal', tags: ['personal'] },
      ],
    },
  ];
  host.routes['POST /api/v1/commands'] = command;
  host.routes['POST /api/v1/device/status'] = () => [204];
});

const openNote = async () => {
  await start(`/record/${noteId}`);
  await waitFor(() => expect(screen.getByLabelText(body)).toBeTruthy());
};

describe('a new note', () => {
  it('is created once typing stops, titled from its text and tagged for the lens', async () => {
    await start('/library');
    await see('Host ready');
    await fireEvent.press(screen.getByRole('tab', { name: 'Work' }));
    await see('Showing Work only');
    await press('New note');
    await waitFor(() => expect(screen.getByLabelText(body)).toBeTruthy());
    // The computer has it from here on, under whichever ID the phone chose.
    host.routes['POST /api/v1/commands'] = (request) => {
      serve(request.body.subjectId as string);
      return command(request);
    };

    await type('Version name (optional)', 'Kept while it is created');
    await type(body, '# Synthetic heading\n\nWords');

    await waitFor(() => expect(commands('note.create')).toHaveLength(1));
    expect(commands()[0]).toMatchObject({
      type: 'note.create',
      payload: { title: 'Synthetic heading', tags: ['work'] },
    });
    await see('Saved');
    await waitFor(async () => expect(await drafts.count()).toBe(0));
    // The record arrived around the editor, which was not drawn again from nothing.
    await see('Actions');
    expect(value('Version name (optional)')).toBe('Kept while it is created');
  });
});

describe('editing a note', () => {
  it('saves against the version it was written on', async () => {
    has(noteId, 'Plan', 'One', 3);
    await openNote();

    await type(body, 'One two');

    await see('Unsaved changes');
    await see('Saved');
    expect(commands()).toMatchObject([{ type: 'note.save', payload: { body: 'One two', baseVersion: 3 } }]);
  });

  it('takes a change from elsewhere when nothing was typed, without losing its place', async () => {
    has(noteId, 'Plan', 'One');
    await openNote();
    await type('Version name (optional)', 'Half typed');

    has(noteId, 'Plan', 'From the computer', 2);
    await act(async () => host.announce('record'));

    await waitFor(() => expect(value(body)).toBe('From the computer'));
    expect(value('Version name (optional)')).toBe('Half typed');
  });

  it('shows both texts when they collide, and keeps mine only when asked', async () => {
    has(noteId, 'Plan', 'Shared line');
    await openNote();

    await type(body, 'My line');
    has(noteId, 'Plan', 'Their line', 2);

    await see(/Your draft is still here/);
    await see('Saved version');
    await see('Your version');
    expect(commands()).toHaveLength(1);

    await press('Keep mine');

    await see('Saved');
    expect(commands()[1]).toMatchObject({ type: 'note.save', payload: { body: 'My line', baseVersion: 2 } });
    expect(notes.get(noteId)!.body).toBe('My line');
  });

  it('waits to be saved by hand after the computer could not be reached', async () => {
    has(noteId, 'Plan', 'One');
    await openNote();

    host.failure = 'unreachable';
    await type(body, 'Written while away');
    await see(/could not be reached\. Your text is still here/);
    expect(await drafts.list()).toMatchObject([{ noteId, body: 'Written while away', version: 1 }]);

    host.failure = null;
    await act(async () => void jest.advanceTimersByTime(60_000));
    expect(notes.get(noteId)!.body).toBe('One');

    await press('Save');
    await see('Saved');
    expect(notes.get(noteId)!.body).toBe('Written while away');
    await waitFor(async () => expect(await drafts.count()).toBe(0));
  });

  it('puts a link where [[ was typed', async () => {
    has(noteId, 'Plan', '');
    host.routes['POST /api/v1/records/lookup'] = () => [
      200,
      { items: [{ id: otherId, title: 'Budget', kind: 'note' }] },
    ];
    await openNote();

    await type(body, 'See [[');
    await press('Budget');

    expect(value(body)).toBe(`See [Budget](omn:${otherId} "Budget")`);
  });

  it('makes the note a link asks for', async () => {
    has(noteId, 'Plan', '');
    host.routes['POST /api/v1/records/lookup'] = () => [200, { items: [] }];
    await openNote();

    await type(body, '[[');
    // The picker's search is over the note's own title field.
    await fireEvent.changeText(screen.getAllByLabelText('Title').at(-1)!, 'Fresh idea');
    await press('Create note “Fresh idea”');

    await waitFor(() => expect(value(body)).toContain('[Fresh idea](omn:'));
    expect(commands('note.create')).toMatchObject([{ payload: { title: 'Fresh idea', body: '' } }]);
  });

  it('restores an earlier version after comparing it', async () => {
    has(noteId, 'Plan', 'Second thoughts', 2);
    const revision = { id: otherId, version: 1, at, title: 'Plan', pinned: false };
    host.routes[`GET /api/v1/records/${noteId}/revisions`] = () => [200, { items: [revision] }];
    host.routes[`GET /api/v1/records/${noteId}/revisions/${otherId}`] = () => [
      200,
      { ...revision, body: 'First thoughts' },
    ];
    host.routes['POST /api/v1/commands'] = () => {
      has(noteId, 'Plan', 'First thoughts', 3);
      return [200, { contentVersion: 3 }];
    };
    await openNote();

    await press('Show history');
    await press(/^Compare the version from/);
    await see('Earlier version');
    await press('Restore this version');

    await waitFor(() => expect(value(body)).toBe('First thoughts'));
    await see('Restored. The version it replaced is in the history.');
    expect(commands()).toMatchObject([{ type: 'note.restore', payload: { revisionId: otherId, baseVersion: 2 } }]);
  });

  it('says which way round a refused relation would go', async () => {
    has(noteId, 'Plan', 'One');
    has(otherId, 'Step', 'Two');
    host.routes['POST /api/v1/records/lookup'] = () => [200, { items: [{ id: otherId, title: 'Step', kind: 'note' }] }];
    host.routes['POST /api/v1/commands'] = () => [409, { code: 'relation.cycle', path: [noteId, otherId, noteId] }];
    await openNote();

    await press('Add link');
    await press('Step');

    await see('That would make a loop: Plan → Step → Plan.');
    expect(commands()).toMatchObject([
      { type: 'relation.add', subjectId: noteId, payload: { predicate: 'references', toId: otherId } },
    ]);
  });

  it('counts the links the lens hides', async () => {
    await AsyncStorage.setItem('omnethry.lens', 'work');
    links = [{ id: otherId, predicate: 'references', origin: 'manual', state: 'active', lenses: [], title: 'Holiday' }];
    has(noteId, 'Plan', 'One');
    await openNote();

    await see('Links hidden by this lens: 1.');
    expect(screen.queryByText('Holiday')).toBeNull();
    await press('Show all');
    await see('Holiday');
  });
});

describe('drafts', () => {
  const leaveOne = async () => {
    has(noteId, 'Plan', 'One');
    await openNote();
    host.failure = 'unreachable';
    await type(body, 'Not yet saved');
    await see(/could not be reached\. Your text is still here/);
    await waitFor(async () => expect(await drafts.count()).toBe(1));
    await screen.unmount();
    // As after the app was closed.
    noteSessions.clear();
  };

  it('are all that is readable offline, and are not sent when the computer returns', async () => {
    await leaveOne();
    await start('/library');
    await see('Your computer cannot be reached. Only notes with unsaved changes can be opened.');
    expect(button('New note')).toBeDisabled();
    await press('Open note: Plan');
    await waitFor(() => expect(value(body)).toBe('Not yet saved'));

    host.failure = null;
    await press('Retry');
    await see('These changes were not saved. Save them, or discard them.');
    await act(async () => void jest.advanceTimersByTime(60_000));
    expect(commands()).toEqual([]);
  });

  it('are compared with the note after the computer was restored', async () => {
    await leaveOne();
    host.failure = null;
    const restored = '0192f000-0000-7000-8000-00000000000c';
    host.routes['GET /api/v1/capabilities'] = () => [
      200,
      { installationId, epoch: restored, contractVersion: 1, minimumContractVersion: 1, addresses: [] },
    ];
    await start(`/record/${noteId}`);
    // The new history is learnt on contact, and the note is read again when the stream opens.
    await waitFor(() => expect(host.stream).not.toBe(''));
    await act(async () => host.announce('record'));

    await see(/Your draft is still here/);
    expect(commands()).toEqual([]);
    expect(await drafts.count()).toBe(1);
  });

  it('are kept when the computer stops knowing the phone, until discarded', async () => {
    await leaveOne();
    host.failure = null;
    host.routes['POST /api/v1/device/token'] = () => [401, { code: 'device.unpaired' }];
    await start();

    await see(/Notes with unsaved changes are kept here/);
    await see('Not yet saved');
    await press('Discard: Plan');
    await press('Discard changes');

    await waitFor(() => expect(host.secrets.has('omnethry.storeKey')).toBe(false));
  });

  it('are deleted when the phone is revoked from the computer', async () => {
    await leaveOne();
    await store.check();

    await ending.end('revoked');

    await store.check();
    expect(await drafts.count()).toBe(0);
  });
});

describe('tags', () => {
  it('are added to a selection after a preview, and taken off again by undo', async () => {
    host.routes['GET /api/v1/records'] = () => [200, { items: [summary(noteId, 'Synthetic note')] }];
    host.routes['POST /api/v1/commands'] = () => [200, { items: [{ id: noteId, outcome: 'changed', revision: 2 }] }];
    await start('/library');
    await see('Synthetic note');

    await press('Select');
    await press('Select all shown');
    await press('Add tag');
    await type('Tag', 'work/client');
    await press('Preview');
    await see('Add “work/client” to these? Selected: 1');
    expect(commands()).toEqual([]);
    await press('Apply');
    await see('Changed: 1.');
    await press('Undo');

    await waitFor(() => expect(commands()).toHaveLength(2));
    expect(commands()).toMatchObject([
      { type: 'record.bulk', payload: { action: 'tag', tag: 'work/client', items: [{ id: noteId, revision: 1 }] } },
      { type: 'record.bulk', payload: { action: 'untag', tag: 'work/client', items: [{ id: noteId, revision: 2 }] } },
    ]);
  });

  it('are merged only after saying how many records move', async () => {
    host.routes['POST /api/v1/commands'] = (request) =>
      (request.body.payload as { merge?: boolean }).merge ? [200, {}] : [409, { code: 'tag.exists' }];
    await start('/more/tags');
    await see('Records: 3');

    await press('Rename or move work');
    await type('New name', 'job');
    await press('Rename');
    await see('A tag with that name exists. Merge them? Records that move to it: 3.');
    await press('Merge');

    await waitFor(() => expect(commands()).toHaveLength(2));
    expect(commands()[1]).toMatchObject({ type: 'tag.rename', subjectId: 't1', payload: { path: 'job', merge: true } });
  });
});

describe('lenses', () => {
  it('saves only the one that was changed', async () => {
    await start('/more/lenses');
    await waitFor(() => expect(value('Tags for Work, separated by commas')).toBe('work'));

    await type('Tags for Work, separated by commas', 'work, job/client, ');
    await press('Save lenses');

    await see('Lenses saved');
    expect(commands()).toMatchObject([{ type: 'lens.set', payload: { lens: 'work', tags: ['work', 'job/client'] } }]);
    expect(commands()).toHaveLength(1);
  });
});

describe('formatting', () => {
  it('wraps the selection and marks each line of it', () => {
    expect(format('a b', { start: 2, end: 3 }, 'bold')).toEqual({ body: 'a **b**', selection: { start: 4, end: 5 } });
    expect(format('x\none\ntwo', { start: 3, end: 9 }, 'task').body).toBe('x\n- [ ] one\n- [ ] two');
    expect(format('', { start: 0, end: 0 }, 'heading').body).toBe('## ');
  });

  it('notices [[ only as it is completed', () => {
    expect(linkOpened('a[', 'a[[')).toBe(3);
    expect(linkOpened('a[b', 'a[[b')).toBe(3);
    expect(linkOpened('a[[', 'a[[x')).toBeNull();
    expect(linkOpened('a[[x', 'a[[')).toBeNull();
  });
});
