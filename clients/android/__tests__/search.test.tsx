import { configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ToastAndroid } from 'react-native';
import { host } from '../test-support/fakes';

configure({ asyncUtilTimeout: 5_000 });

// A missing message throws, so rendering a choice also checks that it has words.

const start = async (initialUrl: string) => {
  await renderRouter('./src/app', { initialUrl });
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await waitFor(() => expect(button(name)).toBeEnabled());
  await fireEvent.press(button(name));
};
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const tick = (name: string) => fireEvent.press(screen.getByRole('checkbox', { name }));
const choose = async (select: RegExp, option: string) => {
  await press(select);
  await fireEvent.press(screen.getByRole('radio', { name: option }));
};

const sent = (path: string) => host.sent.filter((request) => request.path.split('?')[0] === path);
const commands = () => sent('/api/v1/commands').map((request) => request.body);
const lastSearch = () => sent('/api/v1/search').at(-1)?.body;

const at = '2026-05-01T10:00:00Z';
const found = {
  id: 'r1',
  kind: 'note',
  title: { text: 'Synthetic ledger', highlights: [{ start: 10, length: 6 }] },
  snippet: null,
  state: 'active',
  sensitivity: 'ordinary',
  ownSensitivity: 'ordinary',
  source: 'androidshare',
  tags: [],
  createdAt: at,
  updatedAt: at,
  match: 'title',
  group: null,
};
const entry = {
  id: 'h1',
  recordId: 'r1',
  title: 'Synthetic ledger',
  kind: 'note',
  state: 'active',
  action: 'note.create',
  change: 'created',
  count: 1,
  references: [],
  device: { type: 'browser', id: null, name: null },
  at,
  recordedAt: at,
};

beforeEach(() => {
  jest.clearAllMocks();
  // Android only, and the tests run as the preset's default platform.
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  host.screenLock = false;
  host.paired();
  host.routes['POST /api/v1/device/status'] = () => [204];
  host.routes['POST /api/v1/commands'] = () => [200, { revision: 1, status: 'applied' }];
  host.routes['GET /api/v1/records'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/tags'] = () => [200, { items: [{ id: 't1', path: 'home', name: 'home' }] }];
  host.routes['GET /api/v1/views'] = () => [200, { items: [] }];
  host.routes['POST /api/v1/search'] = () => [
    200,
    { items: [found], pinned: [], nextCursor: null, index: { building: false, failed: false } },
  ];
});

describe('searching', () => {
  const open = async () => {
    await start('/library');
    await see('Host ready');
    await fireEvent.press(screen.getByRole('tab', { name: 'Search' }));
    await see('ledger');
  };

  it('offers every filter and layout, and asks the computer for what was chosen', async () => {
    await open();
    await press('Filters and layout');

    for (const field of ['Kind', 'State', 'Inbox', 'Tag', 'Lens', 'Source', 'Created', 'Changed']) {
      await choose(/^Add a filter:/, field);
    }
    await tick('Note');
    await tick('home');
    await choose(/^Sort by:/, 'Title');
    await choose(/^Group by:/, 'Kind');
    await press('Close');

    await waitFor(() =>
      expect(lastSearch()).toMatchObject({
        sort: 'title',
        group: 'kind',
        filter: {
          all: [
            { field: 'kind', values: ['note'] },
            { field: 'tag', values: ['t1'] },
          ],
        },
      }),
    );
  });

  it('keeps a search as a view, which never holds the choice to include restricted records', async () => {
    await open();
    await type('Search your records', 'ledger');
    host.routes['POST /api/v1/auth/protected/open'] = () => [200, { until: '2026-01-01T00:05:00Z' }];
    await tick('Include restricted');
    // Including them shows them, which the password is asked for.
    await type('Password', 'synthetic passphrase');
    await press('Continue');
    await waitFor(() => expect(lastSearch()).toMatchObject({ query: 'ledger', includeRestricted: true }));

    await press('Save as view');
    await type('Name', 'Synthetic view');
    await press('Save');

    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ type: 'view.create', payload: { name: 'Synthetic view' } });
    expect(JSON.stringify(commands()[0])).not.toContain('includeRestricted');
  });
});

describe('activity', () => {
  beforeEach(() => {
    host.routes['GET /api/v1/history'] = () => [200, { items: [entry], nextCursor: null }];
    host.routes['GET /api/v1/history/devices'] = () => [200, { items: [{ type: 'browser', id: 'd1', name: null }] }];
  });

  it('names what happened, and filters by each group of actions', async () => {
    await start('/more/activity');
    await see('Created a note');

    await press('Filters');
    for (const label of [/^Kind:/, /^Device:/]) {
      await press(label);
      await press('Cancel');
    }
    await press(/^What happened:/);
    const groups = screen.getAllByRole('radio');
    expect(groups).toHaveLength(7);
    await fireEvent.press(groups[1]!);

    await waitFor(() => expect(sent('/api/v1/history').at(-1)?.path).toContain('action=capture.create'));
  });
});
