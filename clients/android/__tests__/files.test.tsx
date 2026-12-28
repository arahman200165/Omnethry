import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { AppState, PermissionsAndroid, ToastAndroid, type AppStateStatus } from 'react-native';
import { queue } from '../src/queue/queue';
import { uploads } from '../src/queue/uploads';
import { host, localAuthentication, native } from '../test-support/fakes';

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

const commands = () =>
  host.sent.filter((request) => request.path === '/api/v1/commands').map((request) => request.body);

const at = '2026-05-01T10:00:00Z';
const stored = {
  id: '0192f000-0000-7000-8000-0000000000f1',
  name: 'receipt.jpg',
  contentType: 'image/jpeg',
  bytes: 4096,
  digest: 'cd'.repeat(32),
  state: 'ready',
  hasPreview: true,
  addedAt: at,
};
const record = (files: object[]) => ({
  id: 'r1',
  kind: 'capture',
  title: 'Photo',
  sensitivity: 'ordinary',
  ownSensitivity: 'ordinary',
  revision: 2,
  createdAt: at,
  updatedAt: at,
  tags: [],
  links: { outgoing: [], incoming: [] },
  capture: { text: '', source: 'android', capturedAt: at, receivedAt: at },
  files,
});

let states: ((state: AppStateStatus) => void)[] = [];
const away = (state: AppStateStatus) => act(async () => states.forEach((listener) => listener(state)));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
  states = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    states.push(listener);
    return { remove: () => void (states = states.filter((other) => other !== listener)) };
  });
  host.paired();
  host.screenLock = false;
  host.routes['GET /api/v1/inbox'] = () => [200, { items: [] }];
  host.routes['POST /api/v1/commands'] = () => [200, {}];
  host.routes['POST /api/v1/device/status'] = () => [204];
  host.routes['POST /api/v1/uploads'] = () => [
    200,
    { state: 'pending', uploadId: 'u1', partBytes: 4194304, parts: [] },
  ];
  host.routes['POST /api/v1/uploads/u1/complete'] = () => [200, {}];
});

describe('capturing files', () => {
  it('saves a photo without any words, without its location, and sends it', async () => {
    host.photo = host.file('photo.jpg');
    await start();
    await see('Host ready');

    await press('New capture');
    await press('Take photo');
    await see('photo.jpg · 2 KB');
    expect(screen.getByRole('checkbox', { name: 'Remove location from pictures' })).toBeChecked();
    await press('Save');

    await waitFor(() => expect(host.sentFiles).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ type: 'capture.create', payload: { title: 'Photo' } });
    expect(host.cleaned).toHaveLength(1);
    await waitFor(() => expect(host.staged.size).toBe(0));
  });

  it('says why a file was left out, and discards what was chosen', async () => {
    host.picked = [host.file('large.jpg', 'image/jpeg', 30 * 1024 * 1024), host.file('doc.pdf', 'application/pdf')];
    await start();

    await press('New capture');
    await press('Add files');
    await see('A file larger than 25 MB was left out.');
    await see('doc.pdf · 2 KB');
    expect(screen.queryByRole('checkbox', { name: 'Remove location from pictures' })).toBeNull();

    await press('Discard');
    await waitFor(() => expect(host.staged.size).toBe(0));
    expect(await queue.count()).toBe(0);
  });

  it('copies shared files at once, even while locked, and saves them after unlocking', async () => {
    host.screenLock = true;
    host.unlocks = false;
    host.shared = { text: '', title: null, app: null, files: [host.file('shared.pdf', 'application/pdf')] };
    host.failure = 'unreachable';
    await start();

    await see('Locked');
    await waitFor(() => expect(host.staged.size).toBe(1));
    expect(screen.queryByText('Save to your Inbox')).toBeNull();

    host.unlocks = true;
    await press('Unlock');
    await see('shared.pdf · 2 KB');
    await press('Save');

    await gone('Save to your Inbox');
    expect(await uploads.list()).toHaveLength(1);
    expect((await queue.list())[0].payload).toMatchObject({ title: 'PDF', source: 'androidShare' });
  });

  it('needs no unlock on coming back from the camera, and does otherwise', async () => {
    host.screenLock = true;
    let taken: (uri: string | null) => void = () => undefined;
    native.takePhoto.mockImplementationOnce(() => new Promise((resolve) => (taken = resolve)));
    host.secrets.set('omnethry.lock', JSON.stringify({ enabled: true, afterSeconds: 0 }));
    await start();
    await see('Host ready');

    await press('New capture');
    await press('Take photo');
    localAuthentication.authenticateAsync.mockClear();
    await away('background');
    await away('active');
    await act(async () => taken(null));
    expect(localAuthentication.authenticateAsync).not.toHaveBeenCalled();

    await away('background');
    await away('active');
    await waitFor(() => expect(localAuthentication.authenticateAsync).toHaveBeenCalled());
    expect(native.clearViewed).toHaveBeenCalled();
  });
});

describe('the files of a record', () => {
  beforeEach(() => {
    host.routes['GET /api/v1/records/r1'] = () => [200, record([stored])];
  });

  it('fetches no copy again while locked', async () => {
    host.screenLock = true;
    host.secrets.set('omnethry.lock', JSON.stringify({ enabled: true, afterSeconds: 0 }));
    await start('/record/r1');
    await see('receipt.jpg');
    await waitFor(() => expect(host.downloads).toHaveLength(1));

    host.unlocks = false;
    await away('background');
    await away('active');
    await see('Locked');
    expect(native.clearViewed).toHaveBeenCalled();
    expect(host.downloads).toHaveLength(1);

    host.unlocks = true;
    await press('Unlock');
    await waitFor(() => expect(host.downloads).toHaveLength(2));
  });

  it('shows each with its picture, and removes one', async () => {
    await start('/record/r1');
    await see('receipt.jpg');
    expect(screen.queryByText('Copy')).toBeNull();
    await waitFor(() => expect(host.downloads).toEqual([expect.stringContaining(`${stored.id}/preview`)]));

    await press('Remove receipt.jpg');

    await waitFor(() =>
      expect(commands()).toContainEqual(
        expect.objectContaining({ type: 'attachment.remove', subjectId: 'r1', payload: { attachmentId: stored.id } }),
      ),
    );
  });

  it('adds one, and keeps it chosen when the computer refuses', async () => {
    host.picked = [host.file('more.png', 'image/png')];
    host.routes['POST /api/v1/commands'] = () => [507, { code: 'files.quota_exceeded' }];
    await start('/record/r1');
    await see('receipt.jpg');

    await press('Add files');
    await press('Attach');
    await see(/space limit/);
    await see('more.png · 2 KB');
    expect(await uploads.list()).toEqual([]);

    host.routes['POST /api/v1/commands'] = () => [200, {}];
    await press('Attach');

    await waitFor(() => expect(host.sentFiles).toHaveLength(1));
    await gone('more.png · 2 KB');
    expect(commands().at(-1)).toMatchObject({ type: 'attachment.add', subjectId: 'r1' });
  });

  it('warns before a file leaves the app', async () => {
    await start('/record/r1');
    await press('Open: receipt.jpg');

    await press('Open with another app');
    await see(/may keep a copy/);
    expect(native.openWith).not.toHaveBeenCalled();
    await press('Open with another app');

    await waitFor(() => expect(native.openWith).toHaveBeenCalledWith(expect.any(String), 'image/jpeg'));
  });

  it('shows a held-back file only to be saved or deleted', async () => {
    host.routes['GET /api/v1/records/r1'] = () => [
      200,
      record([{ ...stored, state: 'quarantined', problem: 'damaged', hasPreview: false }]),
    ];
    await start('/record/r1');
    await see(/did not pass the checks/);
    await press('Open: receipt.jpg');

    await see('It appears to be damaged.');
    expect(screen.queryByRole('button', { name: 'Open with another app' })).toBeNull();
    await press('Delete for good');
    await press('Delete for good');

    await waitFor(() => expect(commands().at(-1)).toMatchObject({ type: 'attachment.discard' }));
  });
});

describe('a list', () => {
  it('says how many files an item has', async () => {
    host.routes['GET /api/v1/inbox'] = () => [
      200,
      { items: [{ id: 'r1', kind: 'capture', title: 'Photo', revision: 1, at, fileCount: 2, thumbnail: stored.id }] },
    ];
    await start('/inbox');

    await see(/Files: 2/);
    await waitFor(() => expect(host.downloads).toHaveLength(1));
  });
});
