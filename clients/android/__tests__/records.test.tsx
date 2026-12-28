import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ToastAndroid } from 'react-native';
import { store } from '../src/device/store';
import { vault } from '../src/device/vault';
import { queue } from '../src/queue/queue';
import { epoch, host, installationId, native, phoneId, pin } from '../test-support/fakes';

configure({ asyncUtilTimeout: 5_000 });

const start = async (initialUrl = '/') => {
  await renderRouter('./src/app', { initialUrl });
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await waitFor(() => expect(button(name)).toBeEnabled());
  await fireEvent.press(button(name));
};
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());
const gone = (text: string | RegExp) => waitFor(() => expect(screen.queryByText(text)).toBeNull());
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

const commands = () =>
  host.sent.filter((request) => request.path === '/api/v1/commands').map((request) => request.body);
const notReceived = 'Saved on this phone. Your computer has not received it yet.';

const summary = (id: string, title: string, over: object = {}) => ({
  id,
  kind: 'capture',
  title,
  revision: 1,
  at: '2026-05-01T10:00:00Z',
  preview: title,
  source: 'web',
  inbox: { state: 'open', until: null },
  ...over,
});

/** A phone with a capture kept from a pairing that has ended. */
const keptFromBefore = async (text: string) => {
  await store.check();
  await queue.add(
    { text, source: 'android' },
    { deviceId: phoneId, refreshToken: 'x', pin, addresses: [], installationId, epoch },
  );
  await queue.hold();
};

beforeEach(() => {
  jest.clearAllMocks();
  // Android only, and the tests run as the preset's default platform.
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  host.screenLock = false;
  host.routes['GET /api/v1/inbox'] = () => [200, { items: [] }];
  host.routes['POST /api/v1/commands'] = () => [200, {}];
  host.routes['POST /api/v1/device/status'] = () => [204];
});

describe('capturing', () => {
  it('says a capture is only on this phone until the computer has it', async () => {
    host.paired();
    host.failure = 'unreachable';
    await start();
    await see('Host unreachable');

    await press('New capture');
    await type('Text or link', 'Synthetic idea');
    await press('Save');

    await see(notReceived);
    expect(await queue.list()).toMatchObject([{ payload: { text: 'Synthetic idea', source: 'android' } }]);

    host.failure = null;
    await press('Retry upload');
    await see('Saved to your computer.');
    expect(commands()).toMatchObject([{ type: 'capture.create', payload: { text: 'Synthetic idea' } }]);
    expect(await queue.count()).toBe(0);
  });

  it('keeps what was typed when the editor is closed, until it is discarded', async () => {
    host.paired();
    await start();
    await see('Host ready');

    await press('New capture');
    await type('Text or link', 'Half a thought');
    await press('Close');
    await press('New capture');
    expect(screen.getByLabelText('Text or link').props.value).toBe('Half a thought');

    await press('Discard');
    await press('New capture');
    expect(screen.getByLabelText('Text or link').props.value).toBe('');
    expect(button('Save')).toBeDisabled();
  });

  it('shows only what is waiting, and the last contact, while offline', async () => {
    host.paired();
    host.cache.set('contact', JSON.stringify('2026-05-01T10:00:00Z'));
    host.failure = 'unreachable';
    await start('/inbox');

    await see(/Only captures waiting on this phone are shown/);
    await see(/Last contact with your computer/);
    await see('Nothing is waiting on this phone.');
    expect(screen.queryByRole('tab', { name: 'Deferred' })).toBeNull();
  });
});

describe('text shared from another app', () => {
  it('is reviewed, saved and then left for where the owner was', async () => {
    host.paired();
    host.shared = { text: 'https://example.com/article', title: 'An article', app: 'com.example.reader' };
    await start();

    await see('Save to your Inbox');
    await see('From com.example.reader');
    await press('Save');

    await gone('Save to your Inbox');
    expect(native.leave).toHaveBeenCalled();
    await waitFor(() =>
      expect(commands()).toMatchObject([
        {
          type: 'capture.create',
          payload: {
            text: 'https://example.com/article',
            source: 'androidShare',
            sourceTitle: 'An article',
            sourceApp: 'com.example.reader',
          },
        },
      ]),
    );
  });

  it('arrives while the app is running, and can be given up', async () => {
    host.paired();
    await start();
    await see('Host ready');

    await act(async () => host.share('Another synthetic text'));
    await see('Save to your Inbox');
    await press('Cancel');

    await gone('Save to your Inbox');
    expect(native.leave).toHaveBeenCalled();
    expect(await queue.count()).toBe(0);
  });

  it('waits behind the app lock', async () => {
    host.paired();
    host.screenLock = true;
    host.unlocks = false;
    host.shared = { text: 'Private until unlocked', title: null, app: null };
    await start();

    await see('Locked');
    expect(screen.queryByText('Save to your Inbox')).toBeNull();

    host.unlocks = true;
    await press('Unlock');
    await see('Save to your Inbox');
  });

  it('is not saved on a phone that is not paired', async () => {
    host.shared = { text: 'Nowhere to go', title: null, app: null };
    await start();

    await see(/Pair this phone first/);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(host.secrets.size).toBe(0);
  });
});

describe('after a pairing has ended', () => {
  it('shows what was kept, to copy or discard, and then keeps nothing', async () => {
    await keptFromBefore('Kept synthetic capture');
    await start();

    await see('Captures kept on this phone');
    await see('Kept synthetic capture');
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    await press('Copy: Kept synthetic capture');
    await waitFor(() => expect(host.clipboard).toBe('Kept synthetic capture'));

    await press('Discard: Kept synthetic capture');
    expect(await queue.count()).toBe(1);
    await press('Discard');

    await gone('Captures kept on this phone');
    await waitFor(() => expect(host.secrets.has('omnethry.storeKey')).toBe(false));
  });

  it('keeps it behind the app lock', async () => {
    await keptFromBefore('Kept synthetic capture');
    host.screenLock = true;
    host.unlocks = false;
    await start();

    await see('Locked');
  });

  it('keeps unsent captures when the computer simply stops knowing the phone', async () => {
    host.paired();
    await store.check();
    await queue.add({ text: 'Unsent', source: 'android' }, (await vault.pairing())!);
    host.routes['POST /api/v1/device/token'] = () => [401, { code: 'device.unpaired' }];
    await start();

    await see(/Captures that were not sent are kept here/);
    await see('Unsent');
  });

  it('sends them to the same computer only when asked', async () => {
    await keptFromBefore('Waiting to be asked');
    host.paired();
    await start('/queue');

    await see('Kept from an earlier pairing.');
    await see('Waiting to be asked');
    expect(commands()).toEqual([]);

    await press('Send: Waiting to be asked');
    await see('Nothing is waiting on this phone.');
    expect(commands()).toMatchObject([{ type: 'capture.create', epoch }]);
  });
});

describe('unpairing with captures waiting', () => {
  const waiting = async () => {
    host.paired();
    await store.check();
    await queue.add({ text: 'Not yet sent', source: 'android' }, (await vault.pairing())!);
    host.routes['POST /api/v1/commands'] = (request) => (request.body.type === 'device.revoke' ? [200, {}] : [500, {}]);
    await start('/more/connection');
    await see('Host ready');
    await press('Unpair this phone');
    await see(/Captures not yet sent from this phone: 1/);
  };

  it('keeps them when asked to', async () => {
    await waiting();

    await press('Unpair and keep them');

    await see('Captures kept on this phone');
    expect(await queue.list()).toMatchObject([{ state: 'held' }]);
  });

  it('deletes them when asked to', async () => {
    await waiting();

    await press('Unpair and delete them');

    await see('Pair with your computer');
    expect(screen.queryByText('Captures kept on this phone')).toBeNull();
    expect(host.secrets.size).toBe(0);
  });
});

describe('the Inbox', () => {
  const first = summary('r1', 'First synthetic');
  const second = summary('r2', 'Second synthetic', { revision: 4 });
  beforeEach(() => {
    host.paired();
    host.routes['GET /api/v1/inbox'] = () => [200, { items: [first, second] }];
    host.routes['GET /api/v1/inbox/deferred'] = () => [200, { items: [] }];
  });

  it('lists open and deferred items', async () => {
    await start('/inbox');
    await see('First synthetic');

    await fireEvent.press(screen.getByRole('tab', { name: 'Deferred' }));

    await see('Nothing is deferred.');
  });

  it('files an item from its page, and puts it back', async () => {
    host.routes['GET /api/v1/records/r1'] = () => [
      200,
      {
        ...first,
        sensitivity: 'ordinary',
        ownSensitivity: 'ordinary',
        createdAt: first.at,
        updatedAt: first.at,
        capture: { text: 'Full synthetic text', source: 'web', capturedAt: first.at, receivedAt: first.at },
      },
    ];
    let revision = 1;
    host.routes['POST /api/v1/commands'] = () => [200, { revision: ++revision, status: 'applied' }];
    await start('/record/r1');
    await see('Full synthetic text');

    await press('File');
    await see('Filed');
    await press('Undo');
    await see('Undone');

    expect(commands()).toMatchObject([
      { type: 'inbox.file', subjectId: 'r1', expectedRevision: 1 },
      { type: 'inbox.reopen', subjectId: 'r1', expectedRevision: 2 },
    ]);
  });

  it('defers to a typed date, showing which day it is first', async () => {
    host.routes['GET /api/v1/records/r1'] = () => [
      200,
      { ...first, sensitivity: 'ordinary', ownSensitivity: 'ordinary', createdAt: first.at },
    ];
    await start('/record/r1');
    await see('First synthetic');

    await press('Defer');
    await type('Return on (year-month-day)', '2020-01-01');
    await see('Choose a date after today.');
    expect(button('Defer to this date')).toBeDisabled();
    await type('Return on (year-month-day)', '2099-02-03');
    await see(/Returns .*2099/);
    await press('Defer to this date');

    await waitFor(() => expect(commands()).toMatchObject([{ type: 'inbox.defer', payload: { until: '2099-02-03' } }]));
  });

  it('says when something changed elsewhere, and overwrites nothing', async () => {
    host.routes['GET /api/v1/records/r1'] = () => [
      200,
      { ...first, sensitivity: 'ordinary', ownSensitivity: 'ordinary', createdAt: first.at },
    ];
    host.routes['POST /api/v1/commands'] = () => [409, { code: 'revision_conflict' }];
    await start('/record/r1');
    await see('First synthetic');

    await press('File');

    await see('This changed elsewhere. It has been reloaded.');
    expect(commands()).toHaveLength(1);
  });

  it('archives a selection after saying how many, and undoes what it changed', async () => {
    host.routes['POST /api/v1/commands'] = () => [
      200,
      {
        items: [
          { id: 'r1', outcome: 'changed', revision: 2 },
          { id: 'r2', outcome: 'conflict' },
        ],
      },
    ];
    await start('/inbox');
    await see('First synthetic');

    await fireEvent(screen.getByRole('button', { name: /^First synthetic/ }), 'longPress');
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Second synthetic/ }));
    await see('2 selected');
    await press('Archive');
    await see('Archive these? Selected: 2');
    expect(commands()).toEqual([]);
    await press('Apply');

    await see('Changed: 1. Changed elsewhere and left alone: 1.');
    await press('Undo');
    await waitFor(() => expect(commands()).toHaveLength(2));
    expect(commands()).toMatchObject([
      {
        type: 'record.bulk',
        payload: {
          action: 'archive',
          items: [
            { id: 'r1', revision: 1 },
            { id: 'r2', revision: 4 },
          ],
        },
      },
      { type: 'record.bulk', payload: { action: 'unarchive', items: [{ id: 'r1', revision: 2 }] } },
    ]);
  });

  it('starts choosing from a button too, and previews a deferral', async () => {
    await start('/inbox');
    await see('First synthetic');

    await press('Select');
    await press('Select all shown');
    await press('Defer');
    await press('Tomorrow');
    await see(/Defer these until .*\? Selected: 2/);
    await press('Apply');

    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ type: 'record.bulk', payload: { action: 'defer' } });
  });

  it('is not read again just because the computer was checked', async () => {
    await start('/inbox');
    await see('First synthetic');
    await see('Host ready');
    const count = (path: string) => host.sent.filter((request) => request.path.startsWith(path)).length;
    const [reads, checks] = [count('/api/v1/inbox'), count('/api/v1/capabilities')];

    // A later time, which is kept as the last contact.
    await act(async () => {
      jest.advanceTimersByTime(1_000);
      host.announce('network');
    });

    await waitFor(() => expect(count('/api/v1/capabilities')).toBeGreaterThan(checks));
    expect(count('/api/v1/inbox')).toBe(reads);
  });

  it('keeps what it showed, marked as old, when it cannot be read again', async () => {
    await start('/inbox');
    await see('First synthetic');

    host.routes['GET /api/v1/inbox'] = () => [500, {}];
    await act(async () => host.announce('record'));

    await see(/Out of date/);
    await see('First synthetic');
  });
});

describe('the Library', () => {
  it('shows active, archived and trashed records', async () => {
    host.paired();
    host.routes['GET /api/v1/records'] = () => [
      200,
      { items: [summary('r1', 'Active synthetic', { kind: 'note', inbox: null })] },
    ];
    host.routes['GET /api/v1/records/archived'] = () => [200, { items: [] }];
    host.routes['GET /api/v1/records/trashed'] = () => [200, { items: [] }];
    await start('/library');
    await see('Active synthetic');

    await fireEvent.press(screen.getByRole('tab', { name: 'Archived' }));
    await see('Nothing is archived.');
    await fireEvent.press(screen.getByRole('tab', { name: 'Trash' }));
    await see('The trash is empty.');
  });
});
