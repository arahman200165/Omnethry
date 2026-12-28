import { configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { PermissionsAndroid } from 'react-native';
import { sendInBackground } from '../src/background';
import { setNotifying } from '../src/today/notify';
import { emptyDay, host, native } from '../test-support/fakes';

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
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

const commands = () =>
  host.sent.filter((request) => request.path === '/api/v1/commands').map((request) => request.body);

const task = (id: string, title: string, over: object = {}) => ({
  id,
  kind: 'task',
  title,
  revision: 3,
  status: 'open',
  checklistDone: 0,
  checklistTotal: 0,
  priority: null,
  estimateMinutes: null,
  due: null,
  dueTime: null,
  planned: null,
  waitingReason: null,
  projectId: null,
  projectTitle: null,
  ...over,
});

const reminder = {
  reminderId: 'r1',
  recordId: 't9',
  kind: 'task',
  title: 'Synthetic permit',
  revision: 2,
  firedAt: '2026-05-01T09:00:00Z',
  status: 'open',
};

const busyDay = () => ({
  ...emptyDay(),
  commitments: [task('t1', 'Synthetic valve'), task('t2', 'Synthetic filter'), task('t3', 'Synthetic pump')],
  remaining: { items: [task('t4', 'Synthetic seal', { planned: '2026-05-01' })], total: 1 },
  due: [reminder],
});

beforeEach(() => {
  host.screenLock = false;
  host.routes['GET /api/v1/inbox'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/projects'] = () => [200, { items: [] }];
  host.routes['POST /api/v1/device/status'] = () => [204];
  host.routes['POST /api/v1/commands'] = () => [200, { revision: 4, status: 'applied' }];
  host.routes['GET /api/v1/today'] = () => [200, busyDay()];
  host.paired();
});

describe('Today on the phone', () => {
  it('commits to a fourth task only once one makes way', async () => {
    host.routes['POST /api/v1/commands'] = ({ body }) =>
      (body.payload as { replaces?: string }).replaces ? [200, {}] : [409, { code: 'commitment.full' }];
    host.routes['GET /api/v1/records/t4'] = () => [
      200,
      {
        id: 't4',
        kind: 'task',
        title: 'Synthetic seal',
        revision: 3,
        sensitivity: 'ordinary',
        ownSensitivity: 'ordinary',
      },
    ];
    host.routes['GET /api/v1/records/t4/planning'] = () => [
      200,
      { task: task('t4', 'Synthetic seal'), contents: null, project: null, reminders: [], pinnedOn: [] },
    ];
    await start();

    await press('Pin Synthetic seal');
    await press('Replace Synthetic valve');

    await waitFor(() =>
      expect(commands().at(-1)).toMatchObject({
        type: 'commitment.pin',
        subjectId: 't4',
        payload: { date: '2026-05-01', replaces: 't1' },
      }),
    );
  });

  it('dismisses and snoozes a waiting reminder', async () => {
    await start();
    await see('Synthetic permit');

    await press('Dismiss');
    await press('Snooze');
    await press('For an hour');

    await waitFor(() =>
      expect(commands()).toMatchObject([
        { type: 'reminder.dismiss', subjectId: 't9', payload: { reminderId: 'r1', firedAt: reminder.firedAt } },
        { type: 'reminder.snooze', subjectId: 't9', payload: { until: 'hour' } },
      ]),
    );
  });

  it('keeps the last Today to read while the computer is away, and lets nothing change', async () => {
    await start();
    await see('Synthetic seal');
    await waitFor(() => expect(host.cache.size).toBeGreaterThan(0));

    host.failure = 'unreachable';
    await start();

    await see(/This is the last Today read from it/);
    expect(screen.getByText('Synthetic seal')).toBeTruthy();
    for (const name of ['Pin Synthetic seal', 'Complete Synthetic valve', 'Actions for Synthetic pump', 'Dismiss']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('adds a reminder for something new, as a task that has one', async () => {
    await start();
    await press('Add or plan');
    await press('Reminder');
    await type('Remind me to', 'Synthetic call back');
    await type('Date', '2026-05-03');
    await type('Time', '9:00');
    await press('Add reminder');

    await waitFor(() =>
      expect(commands()).toMatchObject([
        { type: 'task.create', payload: { title: 'Synthetic call back' } },
        { type: 'reminder.add', payload: { at: { date: '2026-05-03', time: '09:00' } } },
      ]),
    );
  });
});

describe('reminders on this phone', () => {
  const upcoming = { items: [{ reminderId: 'r2', at: '2026-05-02T08:00:00Z' }] };

  beforeEach(() => {
    jest.clearAllMocks();
    host.routes['GET /api/v1/reminders'] = () => [200, { items: [reminder], nextAt: null }];
    host.routes['GET /api/v1/reminders/upcoming'] = () => [200, upcoming];
  });

  it('sets no alarm unless asked, and sets only IDs and times once it is', async () => {
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
    await sendInBackground();
    expect(native.setReminders).not.toHaveBeenCalled();

    await setNotifying(true);
    await sendInBackground();

    expect(native.setReminders).toHaveBeenLastCalledWith(
      ['r2'],
      [Date.parse('2026-05-02T08:00:00Z')],
      ['r1'],
      'Reminder',
      'Reminders',
    );
    // Nothing that says what a reminder is about.
    expect(JSON.stringify(native.setReminders.mock.calls)).not.toContain('Synthetic');
  });

  it('cancels them when turned off', async () => {
    await setNotifying(true);
    await setNotifying(false);
    expect(native.clearReminders).toHaveBeenCalled();
  });
});
