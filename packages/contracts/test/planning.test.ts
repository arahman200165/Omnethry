import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bulkOutcome,
  choosable,
  decideProject,
  statusSteps,
  takeSteps,
  taskFilter,
  type Ending,
  type PlanningQuestions,
  type ProjectSummary,
  type Step,
} from '../src/planning.ts';

const refuse = (code: string) => Object.assign(new Error(code), { code });

/** Answers every question the same way, and notes that it was asked. */
function answering(confirm: boolean, choice: { openTasks: 'detach' } | null = { openTasks: 'detach' }) {
  const asked: string[] = [];
  const ask: PlanningQuestions = {
    async confirmUnfinished() {
      asked.push('unfinished');
      return confirm;
    },
    async openTasks(_project: string, ending: Ending) {
      asked.push(`openTasks:${ending}`);
      return choice;
    },
  };
  return { asked, ask };
}

test('a task changes state by the command that says so', () => {
  assert.deepEqual(statusSteps('open', 'doing'), [{ type: 'task.set_status', payload: { status: 'doing' } }]);
  assert.deepEqual(statusSteps('doing', 'open'), [{ type: 'task.set_status', payload: { status: 'open' } }]);
  assert.deepEqual(statusSteps('open', 'waiting', 'a reply'), [
    { type: 'task.set_status', payload: { status: 'waiting', waitingReason: 'a reply' } },
  ]);
  assert.deepEqual(statusSteps('doing', 'done'), [{ type: 'task.complete', payload: {} }]);
  assert.deepEqual(statusSteps('waiting', 'cancelled'), [{ type: 'task.cancel', payload: {} }]);
  assert.deepEqual(statusSteps('open', 'open'), []);
  // Another reason is still a change.
  assert.equal(statusSteps('waiting', 'waiting', 'another reply').length, 1);
});

test('a finished task is reopened before anything else is done with it', () => {
  const types = (steps: Step[]) => steps.map((step) => step.type);
  assert.deepEqual(types(statusSteps('done', 'open')), ['task.reopen']);
  assert.deepEqual(types(statusSteps('cancelled', 'open')), ['task.reopen']);
  assert.deepEqual(types(statusSteps('done', 'doing')), ['task.reopen', 'task.set_status']);
  assert.deepEqual(types(statusSteps('done', 'cancelled')), ['task.reopen', 'task.cancel']);
  assert.deepEqual(types(statusSteps('cancelled', 'done')), ['task.reopen', 'task.complete']);
  assert.deepEqual(statusSteps('done', 'done'), []);
});

test('each step is made against the revision the last one left', async () => {
  const seen: number[] = [];
  const reached = await takeSteps(
    statusSteps('done', 'doing'),
    4,
    async (_step, revision) => {
      seen.push(revision);
      return { revision: revision + 1 };
    },
    answering(true).ask,
  );

  assert.deepEqual(seen, [4, 5]);
  assert.equal(reached, 6);
});

test('completing with unchecked items goes ahead only once the owner confirms', async () => {
  const sent: Step[] = [];
  const send = async (step: Step) => {
    sent.push(step);
    if (!step.payload.confirmUnfinished) throw refuse('task.items_unfinished');
    return { revision: 3 };
  };

  const declined = answering(false);
  assert.equal(await takeSteps(statusSteps('open', 'done'), 2, send, declined.ask), null);
  assert.equal(sent.length, 1);

  const agreed = answering(true);
  assert.equal(await takeSteps(statusSteps('open', 'done'), 2, send, agreed.ask), 3);
  assert.equal(sent.at(-1)!.payload.confirmUnfinished, true);
  assert.deepEqual(agreed.asked, ['unfinished']);
});

test('any other refusal is passed on', async () => {
  const send = async () => {
    throw refuse('revision_conflict');
  };
  await assert.rejects(takeSteps(statusSteps('open', 'done'), 2, send, answering(true).ask), /revision_conflict/);
});

test('ending a project asks what the host will not guess, then sends it once more', async () => {
  const sent: Record<string, unknown>[] = [];
  const send = async (body: Record<string, unknown>) => {
    sent.push(body);
    if (!('openTasks' in body)) throw refuse('project.has_open_tasks');
    if (!body['confirmUnfinished']) throw refuse('task.items_unfinished');
    return { revision: 9 };
  };
  const { asked, ask } = answering(true);

  const done = await decideProject('p1', 'complete', { status: 'completed' }, send, ask);

  assert.deepEqual(asked, ['openTasks:complete', 'unfinished']);
  assert.equal(done!.receipt.revision, 9);
  assert.deepEqual(sent.at(-1), { status: 'completed', openTasks: 'detach', confirmUnfinished: true });
});

test('turning back from a question leaves the project as it is', async () => {
  const sent: unknown[] = [];
  const send = async (body: unknown) => {
    sent.push(body);
    throw refuse('project.has_open_tasks');
  };

  assert.equal(await decideProject('p1', 'cancel', {}, send, answering(true, null).ask), null);
  assert.equal(sent.length, 1);
});

test('a bulk change undoes only what it changed, with what each had', () => {
  const outcome = bulkOutcome(
    [
      { id: 'a', revision: 1, priority: 2, planned: '2027-01-01', status: 'open' },
      { id: 'b', revision: 1 },
      { id: 'c', revision: 1 },
    ],
    [
      { id: 'a', outcome: 'changed', revision: 2, previousContainerId: 'p1' },
      { id: 'b', outcome: 'refused', revision: 1 },
      { id: 'c', outcome: 'conflict', revision: 4 },
    ],
  );

  assert.equal(outcome.changed, 1);
  assert.equal(outcome.refused, 1);
  assert.equal(outcome.skipped, 1);
  assert.deepEqual(outcome.back, [
    {
      id: 'a',
      revision: 2,
      projectId: 'p1',
      status: 'open',
      waitingReason: undefined,
      priority: 2,
      planned: '2027-01-01',
    },
  ]);
});

test('only projects still under way can be chosen, and the one already chosen', () => {
  const project = (id: string, status: ProjectSummary['status'], archived = false) =>
    ({ id, status, archived }) as ProjectSummary;
  const all = [
    project('active', 'active'),
    project('hold', 'onHold'),
    project('done', 'completed'),
    project('dropped', 'cancelled'),
    project('put-away', 'active', true),
  ];

  assert.deepEqual(
    choosable(all).map((each) => each.id),
    ['active', 'hold'],
  );
  assert.deepEqual(
    choosable(all, 'done').map((each) => each.id),
    ['active', 'hold', 'done'],
  );
});

test('the task list leaves out finished tasks and projects on hold until asked', () => {
  assert.deepEqual(taskFilter(), {
    all: [
      { field: 'kind', values: ['task'] },
      { field: 'status', values: ['open', 'doing', 'waiting'] },
      { field: 'onHold', values: ['no'] },
    ],
  });
  assert.deepEqual(taskFilter({ finished: true, onHold: true, project: 'none' }), {
    all: [
      { field: 'kind', values: ['task'] },
      { field: 'status', values: ['open', 'doing', 'waiting', 'done', 'cancelled'] },
      { field: 'project', values: ['none'] },
    ],
  });
});
