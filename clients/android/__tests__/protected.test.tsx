import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router, type Href } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AppState, ToastAndroid, type AppStateStatus } from 'react-native';
import { doneChoosing } from '../src/device/activity';
import { store } from '../src/device/store';
import { drafts } from '../src/notes/drafts';
import { epoch, host, installationId, native, phoneId } from '../test-support/fakes';

configure({ asyncUtilTimeout: 5_000 });

const start = async (initialUrl: string) => {
  await renderRouter('./src/app', { initialUrl });
  await waitFor(() => expect(screen.queryByText('Host ready') ?? screen.queryByText('Hide restricted')).toBeTruthy());
};
const go = (href: Href) => act(async () => router.navigate(href));
const press = async (name: string | RegExp) => {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name }));
};
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

const sent = (path: string) => host.sent.filter((request) => request.path.split('?')[0] === path);
const bodies = (path: string) => sent(path).map((request) => request.body);
const opened = () => bodies('/api/v1/auth/protected/open');

const projects = [
  { id: 'p1', title: 'Synthetic open project', sensitivity: 'ordinary', status: 'active', ending: null },
  { id: 'p2', title: 'Synthetic sealed project', sensitivity: 'restricted', status: 'active', ending: null },
];

let states: ((state: AppStateStatus) => void)[] = [];
const app = (state: AppStateStatus) => act(async () => states.forEach((listener) => listener(state)));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  states = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    states.push(listener);
    return { remove: () => void (states = states.filter((other) => other !== listener)) };
  });
  host.screenLock = false;
  // A fingerprint prompt a moment ago must not excuse the next test's leaving.
  doneChoosing();
  host.paired();
  host.routes['POST /api/v1/device/status'] = () => [204];
  host.routes['POST /api/v1/auth/protected/open'] = () => [200, { until: '2026-01-01T00:05:00Z' }];
  host.routes['GET /api/v1/records'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/projects'] = () => [200, { items: projects }];
});

async function showByPassword() {
  await press('Show restricted');
  await type('Password', 'synthetic passphrase');
  await press('Continue');
  await waitFor(() => expect(screen.getAllByText('Hide restricted').length).toBeGreaterThan(0));
}

describe('restricted records on the phone', () => {
  it('are closed on the computer before anything is read, and shown only after the password', async () => {
    await start('/more');
    await waitFor(() => expect(sent('/api/v1/auth/protected/close')).toHaveLength(1));

    await showByPassword();
    expect(opened()).toEqual([{ password: 'synthetic passphrase' }]);

    await fireEvent.press(screen.getAllByRole('button', { name: 'Hide restricted' })[0]);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Hide restricted' })).toBeNull());
    expect(sent('/api/v1/auth/protected/close')).toHaveLength(2);
  });

  it('are shown after a fingerprint where one is set up', async () => {
    native.hasFingerprintKey.mockReturnValue(true);
    native.canUseFingerprint.mockReturnValue(true);
    host.routes['POST /api/v1/auth/fingerprint/challenge'] = () => [200, { challenge: 'synthetic-challenge' }];
    await start('/more');

    await press('Show restricted');

    await waitFor(() => expect(opened()).toEqual([{ signature: 'synthetic-fingerprint-signature' }]));
    expect(native.signWithFingerprint.mock.calls[0][0]).toBe(`omnethry-open-v1\n${phoneId}\nsynthetic-challenge`);
    await waitFor(() => expect(screen.queryByText('Use fingerprint')).toBeNull());
    native.hasFingerprintKey.mockReturnValue(false);
    native.canUseFingerprint.mockReturnValue(false);
  });

  it('leave no project name in what the phone keeps', async () => {
    const write = jest.spyOn(store, 'write');
    await start('/more');
    await showByPassword();
    await go('/library');

    await waitFor(() => expect(write).toHaveBeenCalledWith('projects', [expect.objectContaining({ id: 'p1' })]));
    expect(JSON.stringify(write.mock.calls)).not.toContain('Synthetic sealed project');
  });

  it('show an unsaved draft of theirs only while they are shown', async () => {
    await store.check();
    await drafts.put({
      noteId: 'n1',
      installationId,
      epoch,
      version: 1,
      title: 'Synthetic sealed draft',
      body: 'Unsaved words.',
      tags: [],
      restricted: true,
    });

    await start('/more');
    await showByPassword();
    await go('/library');
    await see('Synthetic sealed draft');

    await fireEvent.press(screen.getAllByRole('button', { name: 'Hide restricted' })[0]);

    await waitFor(() => expect(screen.getAllByText('Your library is empty.').length).toBeGreaterThan(0));
    expect(screen.queryByText('Synthetic sealed draft')).toBeNull();
  });

  it('are marked when captured, and unreadable in the queue until shown', async () => {
    await start('/more');
    host.failure = 'unreachable';
    await press('New capture');
    await type('Text or link', 'Synthetic sealed thought');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Restricted' }));
    await press('Save');
    await see(/Saved on this phone/);

    await press('View queue');

    await see('Restricted');
    expect(screen.queryByText('Synthetic sealed thought')).toBeNull();
    expect(screen.queryByRole('button', { name: /Synthetic sealed thought/ })).toBeNull();
  });

  it('are hidden again when the app is left', async () => {
    await start('/more');
    await showByPassword();

    await app('background');
    await app('active');

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Hide restricted' })).toBeNull());
    expect(sent('/api/v1/auth/protected/close')).toHaveLength(2);
  });

  it('are lowered only once the change is approved', async () => {
    const sealed = {
      id: 'r1',
      kind: 'capture',
      title: 'Synthetic sealed thought',
      at: '2026-05-01T10:00:00Z',
      sensitivity: 'restricted',
      ownSensitivity: 'restricted',
      revision: 2,
      createdAt: '2026-05-01T10:00:00Z',
      updatedAt: '2026-05-01T10:00:00Z',
      tags: [],
    };
    host.routes['GET /api/v1/inbox'] = () => [200, { items: [sealed] }];
    host.routes['GET /api/v1/records/r1'] = () => [200, sealed];
    host.routes['GET /api/v1/records/r1/planning'] = () => [
      200,
      { task: null, contents: null, project: null, reminders: [], pinnedOn: [] },
    ];
    let approved = false;
    host.routes['POST /api/v1/auth/approve'] = () => {
      approved = true;
      return [200, { until: '2026-05-01T10:02:00Z' }];
    };
    host.routes['POST /api/v1/commands'] = () =>
      approved ? [200, { revision: 3, status: 'applied' }] : [403, { code: 'auth.approval_required' }];
    await start('/inbox');

    await press('Actions for Synthetic sealed thought');
    await press('Sensitivity');
    await fireEvent.press(screen.getByRole('radio', { name: 'Ordinary' }));
    await press('Save');
    await type('Password', 'synthetic passphrase');
    await press('Continue');

    await waitFor(() => expect(bodies('/api/v1/commands')).toHaveLength(2));
    const [refused, accepted] = bodies('/api/v1/commands');
    expect(accepted).toMatchObject({
      type: 'record.set_sensitivity',
      commandId: refused.commandId,
      payload: { sensitivity: 'ordinary' },
    });
    expect(bodies('/api/v1/auth/approve')).toEqual([{ password: 'synthetic passphrase' }]);
  });
});
