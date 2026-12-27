import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Session } from './session';

export type TaskGroup = 'status' | 'priority' | 'project' | 'none';

/** How the owner is looking at their tasks, so that coming back finds it as it was left. */
@Injectable({ providedIn: 'root' })
export class TasksView {
  readonly layout = signal<'list' | 'board'>('list');
  readonly group = signal<TaskGroup>('status');
  /** A project's ID, `none` for tasks in no project, or empty for all. */
  readonly project = signal('');
  readonly finished = signal(false);
  readonly onHold = signal(false);

  constructor() {
    const session = inject(Session);
    effect(() => {
      // A chosen project is gone after a sign-out, when another owner could be looking.
      if (session.signOuts() > 0) untracked(() => this.project.set(''));
    });
  }
}
