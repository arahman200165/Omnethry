import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ToastAndroid } from 'react-native';
import { queue } from '../src/queue/queue';
import { host, native } from '../test-support/fakes';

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

const at = '2026-05-01T10:00:00Z';

const detail = (id: string, kind: string, title: string, over: object = {}) => ({
  id,
  kind,
  title,
  revision: 1,
  at,
  createdAt: at,
  updatedAt: at,
  preview: title,
  sensitivity: 'ordinary',
  ownSensitivity: 'ordinary',
  links: { outgoing: [], incoming: [] },
  ...over,
});

const task = (status: string, over: object = {}) => ({
  status,
  waitingReason: null,
  priority: null,
  estimateMinutes: null,
  planned: null,
  completedAt: null,
  checklist: [],
  ...over,
});

/** A task record on the computer, and what planning says about it. */
function hasTask(info: object) {
  host.routes['GET /api/v1/records/t1'] = () => [200, detail('t1', 'task', 'Synthetic task')];
  host.routes['GET /api/v1/records/t1/planning'] = () => [
    200,
    { task: info, contents: null, project: null, reminders: [], pinnedOn: [] },
  ];
}

/** Every command is applied, each leaving the next revision. */
function accepting() {
  let revision = 1;
  host.routes['POST /api/v1/commands'] = () => [200, { revision: ++revision, status: 'applied' }];
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
  host.screenLock = false;
  host.routes['GET /api/v1/inbox'] = () => [200, { items: [] }];
  host.routes['GET /api/v1/projects'] = () => [200, { items: [] }];
  host.routes['POST /api/v1/device/status'] = () => [204];
  accepting();
  host.paired();
});

describe('a task', () => {
  it('is completed, and put back as it was', async () => {
    hasTask(task('doing'));
    await start('/record/t1');

    await press('Complete');
    await see('Now Done');
    await press('Undo');
    await see('Undone');

    expect(commands()).toMatchObject([
      { type: 'task.complete', subjectId: 't1', expectedRevision: 1 },
      { type: 'task.bulk', payload: { action: 'status', undo: true, items: [{ id: 't1', status: 'doing' }] } },
    ]);
  });

  it('asks before completing with unchecked items, and leaves it if the owner declines', async () => {
    hasTask(task('open', { checklist: [{ id: 'i1', text: 'Synthetic step', done: false }] }));
    host.routes['POST /api/v1/commands'] = ({ body }) =>
      (body.payload as { confirmUnfinished?: boolean }).confirmUnfinished
        ? [200, { revision: 2 }]
        : [409, { code: 'task.items_unfinished' }];
    await start('/record/t1');

    await press('Complete');
    await see('Complete with unchecked items?');
    await press('Cancel');
    await gone('Complete with unchecked items?');
    expect(commands()).toHaveLength(1);

    await press('Complete');
    await press('Complete anyway');
    await see('Now Done');

    expect(commands().at(-1)).toMatchObject({ type: 'task.complete', payload: { confirmUnfinished: true } });
  });

  it('waits only with a reason', async () => {
    hasTask(task('open'));
    await start('/record/t1');

    await press('Waiting for something');
    await waitFor(() => expect(button('Save')).toBeDisabled());
    await type('What are you waiting for?', 'A synthetic reply');
    await press('Save');
    await see('Now Waiting');

    expect(commands()).toMatchObject([
      { type: 'task.set_status', payload: { status: 'waiting', waitingReason: 'A synthetic reply' } },
    ]);
  });

  it('is reopened before it can change once it is done', async () => {
    hasTask(task('cancelled'));
    await start('/record/t1');

    await see('Cancelled');
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
    await press('Reopen');

    await waitFor(() => expect(commands()).toMatchObject([{ type: 'task.reopen', expectedRevision: 1 }]));
  });

  it('takes a priority, a date and checklist items', async () => {
    hasTask(task('open'));
    await start('/record/t1');
    await see('Checklist');

    await type('Due date', '2027-03-04');
    await see('Thursday, March 4, 2027');
    await press('Save: Due date');
    await waitFor(() => expect(commands()).toHaveLength(1));
    await type('Add an item', 'Synthetic step');
    await press('Add');

    await waitFor(() =>
      expect(commands()).toMatchObject([
        { type: 'task.update', payload: { due: '2027-03-04', priority: null } },
        { type: 'task.add_item', payload: { text: 'Synthetic step' } },
      ]),
    );
  });

  it('says so when it changed elsewhere', async () => {
    hasTask(task('open'));
    host.routes['POST /api/v1/commands'] = () => [409, { code: 'revision_conflict' }];
    await start('/record/t1');

    await press('Start');

    await see('This changed elsewhere. It has been reloaded.');
  });

  it('cannot be changed while the computer is away', async () => {
    hasTask(task('open'));
    await start('/record/t1');
    await see('Checklist');
    host.failure = 'unreachable';

    await act(async () => {
      host.announce('record');
    });
    await press('Complete');

    expect(commands()).toHaveLength(0);
  });
});

/**
 * Every move an owner can make from each state, with the button that makes it. A finished task
 * offers only to be reopened.
 */
const reason = 'A synthetic reply';
const moves = {
  open: [
    ['Complete', 'Done', { type: 'task.complete' }],
    ['Start', 'Doing', { type: 'task.set_status', payload: { status: 'doing' } }],
    ['Waiting for something', 'Waiting', { type: 'task.set_status', payload: { status: 'waiting' } }],
    ['Cancel task', 'Cancelled', { type: 'task.cancel' }],
  ],
  doing: [
    ['Complete', 'Done', { type: 'task.complete' }],
    ['Back to open', 'Open', { type: 'task.set_status', payload: { status: 'open' } }],
    ['Waiting for something', 'Waiting', { type: 'task.set_status', payload: { status: 'waiting' } }],
    ['Cancel task', 'Cancelled', { type: 'task.cancel' }],
  ],
  waiting: [
    ['Complete', 'Done', { type: 'task.complete' }],
    ['Start', 'Doing', { type: 'task.set_status', payload: { status: 'doing' } }],
    ['Back to open', 'Open', { type: 'task.set_status', payload: { status: 'open' } }],
    ['Change reason', 'Waiting', { type: 'task.set_status', payload: { status: 'waiting' } }],
    ['Cancel task', 'Cancelled', { type: 'task.cancel' }],
  ],
  done: [['Reopen', 'Open', { type: 'task.reopen' }]],
  cancelled: [['Reopen', 'Open', { type: 'task.reopen' }]],
} as const;

const buttons = [...new Set(Object.values(moves).flatMap((from) => from.map(([name]) => name)))];
const reasonFor = (status: string) => (status === 'waiting' ? 'An earlier reply' : null);

describe('every move between states', () => {
  it.each(Object.entries(moves))('from %s offers exactly these', async (from, offered) => {
    hasTask(task(from, { waitingReason: reasonFor(from) }));
    await start('/record/t1');
    await see('Checklist');

    const names = offered.map(([name]) => name as string);
    expect(buttons.filter((name) => screen.queryByRole('button', { name }))).toEqual(
      buttons.filter((name) => names.includes(name)),
    );
  });

  const every = Object.entries(moves).flatMap(([from, offered]) =>
    offered.map(([name, to, command]) => ({ from, name, to, command })),
  );

  it.each(every)('$from, $name: is made, and can be taken back', async ({ from, name, to, command }) => {
    hasTask(task(from, { waitingReason: reasonFor(from) }));
    await start('/record/t1');

    await press(name);
    if (to === 'Waiting') {
      await type('What are you waiting for?', reason);
      await press('Save');
    }
    await see(`Now ${to}`);
    await press('Undo');
    await see('Undone');

    expect(commands()).toMatchObject([
      to === 'Waiting'
        ? { ...command, payload: { status: 'waiting', waitingReason: reason }, expectedRevision: 1 }
        : { ...command, expectedRevision: 1 },
      {
        type: 'task.bulk',
        payload: {
          action: 'status',
          undo: true,
          items: [{ id: 't1', revision: 2, status: from, waitingReason: reasonFor(from) }],
        },
      },
    ]);
  });
});

describe('a project', () => {
  it('asks what becomes of its open tasks before it is archived', async () => {
    host.routes['GET /api/v1/records/p1'] = () => [200, detail('p1', 'project', 'Synthetic project')];
    host.routes['GET /api/v1/records/p1/planning'] = () => [
      200,
      {
        task: null,
        project: null,
        reminders: [],
        pinnedOn: [],
        contents: { status: 'active', outcome: '', targetDate: null, counts: { open: 1, waiting: 0, done: 0 } },
      },
    ];
    host.routes['GET /api/v1/projects/p1/items'] = () => [200, { items: [] }];
    host.routes['POST /api/v1/commands'] = ({ body }) =>
      body.type === 'record.archive' ? [409, { code: 'project.has_open_tasks' }] : [200, { revision: 2 }];
    await start('/record/p1');

    await press('Archive');
    await see('What should happen to its open tasks?');
    await press('Continue');
    await see('Archived');

    expect(commands()).toMatchObject([
      { type: 'record.archive', subjectId: 'p1' },
      { type: 'project.put_away', subjectId: 'p1', payload: { how: 'archive', openTasks: 'detach' } },
    ]);
  });
});

describe('the task list', () => {
  const found = (id: string, title: string) => ({
    id,
    kind: 'task',
    title: { text: title, matches: [] },
    revision: 3,
    state: 'active',
    sensitivity: 'ordinary',
    ownSensitivity: 'ordinary',
    createdAt: at,
    updatedAt: at,
    match: 'listed',
    tags: [],
    group: 'open',
    plan: { status: 'open', priority: null },
  });

  beforeEach(() => {
    host.routes['GET /api/v1/records'] = () => [200, { items: [] }];
    host.routes['POST /api/v1/search'] = () => [
      200,
      { items: [found('t1', 'Synthetic one'), found('t2', 'Synthetic two')], pinned: [], index: {} },
    ];
  });

  it('changes several after saying what it will do', async () => {
    host.routes['POST /api/v1/commands'] = () => [
      200,
      {
        items: [
          { id: 't1', outcome: 'changed', revision: 4 },
          { id: 't2', outcome: 'conflict', revision: 7 },
        ],
      },
    ];
    await start('/library');
    await fireEvent.press(await screen.findByRole('tab', { name: 'Tasks' }));
    await see('Synthetic one');

    await press('Select');
    await press('Select all shown');
    await press('Priority');
    await fireEvent.press(button(/^Priority: /));
    await fireEvent.press(screen.getByRole('radio', { name: 'P2' }));
    await see('Change their priority? Selected: 2');
    await press('Apply');
    await see('Changed: 1. Changed elsewhere and left alone: 1.');
    await press('Undo');

    await waitFor(() =>
      expect(commands()).toMatchObject([
        {
          type: 'task.bulk',
          payload: {
            action: 'priority',
            priority: 2,
            items: [
              { id: 't1', revision: 3 },
              { id: 't2', revision: 3 },
            ],
          },
        },
        { type: 'task.bulk', payload: { undo: true, items: [{ id: 't1', revision: 4, priority: null }] } },
      ]),
    );
  });
});

describe('capturing with a project and a date', () => {
  const project = { id: 'p1', title: 'Synthetic project', status: 'active', archived: false, revision: 1 };

  it('offers the projects last read while the computer is away, and says if one had closed', async () => {
    host.routes['GET /api/v1/projects'] = () => [200, { items: [project] }];
    await start();
    await see('Host ready');
    await waitFor(() => expect(host.sent.some((request) => request.path === '/api/v1/projects')).toBe(true));

    host.failure = 'unreachable';
    await press('New capture');
    await type('Text or link', 'Synthetic idea');
    await fireEvent.press(await screen.findByRole('button', { name: 'Project (optional): No project' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Synthetic project' }));
    await type('Due date (optional)', '2027-03-04');
    await press('Save');
    await see('Saved on this phone. Your computer has not received it yet.');
    expect(await queue.list()).toMatchObject([{ payload: { projectId: 'p1', due: '2027-03-04' } }]);

    host.failure = null;
    host.routes['POST /api/v1/commands'] = () => [200, { revision: 1, warnings: ['capture.project_unavailable'] }];
    await press('Retry upload');

    await see('Saved to your Inbox. The project is no longer open, so it was saved without it.');
    expect(commands().at(-1)).toMatchObject({ type: 'capture.create', payload: { projectId: 'p1' } });
    await press('Dismiss');
    await gone('Saved to your Inbox. The project is no longer open, so it was saved without it.');
  });

  it('will not save a date that is not one', async () => {
    await start();
    await see('Host ready');

    await press('New capture');
    await type('Text or link', 'Synthetic idea');
    await type('Due date (optional)', '2027-02-30');

    await see('Use a real date.');
    expect(button('Save')).toBeDisabled();
    expect(native.leave).not.toHaveBeenCalled();
  });
});
