import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Session } from './session';

export interface OpenTasksChoice {
  openTasks: 'detach' | 'move' | 'close';
  moveTo?: string;
}

/** What happens to a project that is being ended or put away, which decides what closing means. */
export type Ending = 'complete' | 'cancel' | 'archive' | 'trash';

export type Question =
  | { kind: 'reason'; current: string; answer(value: string | null): void }
  | { kind: 'unfinished'; answer(value: boolean): void }
  | { kind: 'openTasks'; projectId: string; ending: Ending; answer(value: OpenTasksChoice | null): void };

/** Asks what the host will not guess. One question is on screen at a time. */
@Injectable({ providedIn: 'root' })
export class PlanningPrompts {
  private readonly current = signal<Question | null>(null);
  readonly question = this.current.asReadonly();

  constructor() {
    const session = inject(Session);
    effect(() => {
      // Nothing asked before a lock or sign-out is answered after it.
      if (session.view() !== 'shell') untracked(() => this.dismiss());
    });
  }

  /** What a task is waiting for, or null if the owner gave up. */
  reason(current = ''): Promise<string | null> {
    return this.ask((resolve) => ({ kind: 'reason', current, answer: resolve }), null);
  }

  confirmUnfinished(): Promise<boolean> {
    return this.ask((resolve) => ({ kind: 'unfinished', answer: resolve }), false);
  }

  openTasks(projectId: string, ending: Ending): Promise<OpenTasksChoice | null> {
    return this.ask((resolve) => ({ kind: 'openTasks', projectId, ending, answer: resolve }), null);
  }

  dismiss(): void {
    const question = this.current();
    if (!question) return;
    if (question.kind === 'unfinished') question.answer(false);
    else question.answer(null);
  }

  private ask<T>(question: (resolve: (value: T) => void) => Question, otherwise: T): Promise<T> {
    this.dismiss();
    return new Promise<T>((resolve) => {
      this.current.set(
        question((value) => {
          this.current.set(null);
          resolve(value ?? otherwise);
        }),
      );
    });
  }
}
