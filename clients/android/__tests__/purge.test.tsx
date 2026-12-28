import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router, type Href } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { ToastAndroid } from 'react-native';
import { HostLink } from '../src/device/link';
import { native as link } from '../src/device/native';
import { dropPurged } from '../src/device/purge';
import { store } from '../src/device/store';
import { vault, type Pairing } from '../src/device/vault';
import { drafts } from '../src/notes/drafts';
import { queue } from '../src/queue/queue';
import { checkTrash, setNotifyingTrash } from '../src/today/notify';
import { epoch, host, installationId, native, phoneId, pin } from '../test-support/fakes';

configure({ asyncUtilTimeout: 5_000 });

const pairing: Pairing = {
  deviceId: phoneId,
  refreshToken: 'refresh-0',
  pin,
  addresses: ['192.168.0.10:5443'],
  installationId,
  epoch,
};
const linked = () =>
  new HostLink(link, pairing, {
    load: vault.pairing,
    save: vault.savePairing,
    unpaired: jest.fn(),
    revoked: jest.fn(),
    askPassword: async () => false,
  });

const gone = '0192f000-0000-7000-8000-000000000001';
const sealed = '0192f000-0000-7000-8000-000000000002';

const go = (href: Href) => act(async () => router.navigate(href));
const press = async (name: string | RegExp) => {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name }));
};
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());
const bodies = (path: string) => host.sent.filter((request) => request.path.split('?')[0] === path).map((r) => r.body);

/** The computer's answer to what has been deleted or made restricted. */
const answers = (purged: string[], restricted: string[] = [], latest: string | null = null) => {
  host.routes['POST /api/v1/records/purge-check'] = () => [200, { purged, restricted, latest }];
};

const draft = (noteId: string) => ({
  noteId,
  installationId,
  epoch,
  version: 1,
  title: 'Synthetic draft',
  body: 'Unsaved synthetic words.',
  tags: [],
});

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  host.screenLock = false;
  host.paired();
  host.routes['POST /api/v1/device/status'] = () => [204];
  host.routes['GET /api/v1/records'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/projects'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/records/trash-review'] = () => [200, { due: 0 }];
  answers([]);
  await store.check();
});
afterEach(() => jest.restoreAllMocks());

describe('what was deleted for good', () => {
  it('takes its drafts, waiting captures and kept lists with it, and says so', async () => {
    await drafts.put(draft(gone));
    await drafts.put(draft(sealed));
    const capture = await queue.add({ text: 'Synthetic waiting words', source: 'android' }, pairing);
    await store.write('today', { commitments: [{ id: gone, title: 'Synthetic commitment' }] });
    await store.write('recent-searches', { list: ['synthetic search'] });
    answers([gone, capture], [sealed], '2026-06-01T12:00:00Z');

    await dropPurged(linked());

    expect(bodies('/api/v1/records/purge-check')).toEqual([{ ids: expect.arrayContaining([gone, sealed, capture]) }]);
    expect(await drafts.list()).toEqual([expect.objectContaining({ noteId: sealed, restricted: true })]);
    expect(await queue.count()).toBe(0);
    expect(await store.read('today')).toBeNull();
    // Keeping them stays turned on, with nothing in it.
    expect(await store.read('recent-searches')).toEqual({ list: [] });
    expect(native.clearViewed).toHaveBeenCalled();
    expect(native.clearReminders).toHaveBeenCalled();
    expect(await queue.removed()).toBe(true);
  });

  it('is not sent again by a capture that had already arrived', async () => {
    await queue.add({ text: 'Synthetic arrived words', source: 'android' }, pairing);
    host.routes['POST /api/v1/commands'] = () => [409, { code: 'record.purged' }];

    await queue.drain(linked());

    expect(await queue.count()).toBe(0);
    expect(await queue.removed()).toBe(true);
  });
});

const trashed = {
  id: 'r1',
  kind: 'capture',
  title: 'Synthetic old thought',
  at: '2026-05-01T10:00:00Z',
  sensitivity: 'ordinary',
  revision: 3,
  createdAt: '2026-05-01T10:00:00Z',
  updatedAt: '2026-05-01T10:00:00Z',
  trashedAt: '2026-05-02T10:00:00Z',
  tags: [],
};

describe('the trash on the phone', () => {
  it('says what goes, and deletes only once the change is approved', async () => {
    host.routes['GET /api/v1/records/trashed'] = () => [200, { items: [trashed] }];
    host.routes['POST /api/v1/records/purge-preview'] = () => [
      200,
      {
        items: [
          { id: 'r1', kind: 'capture', title: trashed.title, revision: 3, effects: [{ code: 'files', count: 2 }] },
        ],
        unavailable: [],
      },
    ];
    let approved = false;
    host.routes['POST /api/v1/auth/approve'] = () => {
      approved = true;
      return [200, { until: '2026-05-01T10:02:00Z' }];
    };
    host.routes['POST /api/v1/commands'] = () =>
      approved ? [200, { status: 'applied' }] : [403, { code: 'auth.approval_required' }];
    await renderRouter('./src/app', { initialUrl: '/more' });
    await see('Host ready');
    await go({ pathname: '/library', params: { view: 'trashed' } });

    await press('Select');
    await fireEvent.press(screen.getByRole('checkbox', { name: /Synthetic old thought/ }));
    await press('Delete permanently');
    await see('2 files');
    await press('Delete permanently');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'synthetic passphrase');
    await press('Continue');

    await waitFor(() => expect(bodies('/api/v1/commands')).toHaveLength(2));
    expect(bodies('/api/v1/commands')[1]).toMatchObject({
      type: 'record.purge',
      payload: { items: [{ id: 'r1', revision: 3 }] },
    });
    await see(/Permanently deleted 1 item/);
  });

  it('is raised on Today once something has sat in it for a month, until put off', async () => {
    host.routes['GET /api/v1/records/trash-review'] = () => [200, { due: 2 }];
    await renderRouter('./src/app', { initialUrl: '/' });
    await see('2 items have been in the trash for over 30 days.');

    await press('Not now');

    await waitFor(() => expect(screen.queryByText(/over 30 days/)).toBeNull());
  });

  it('is notified once a week at most, in words that name nothing', async () => {
    host.routes['GET /api/v1/records/trash-review'] = () => [200, { due: 1 }];
    await setNotifyingTrash(true);

    await checkTrash(linked());
    await checkTrash(linked());

    expect(native.showNotice).toHaveBeenCalledTimes(1);
    expect(native.showNotice).toHaveBeenCalledWith('Items in the trash are waiting to be reviewed', 'Trash');
    await setNotifyingTrash(false);
  });
});
