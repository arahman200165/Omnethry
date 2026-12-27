import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DueReminder } from '@omnethry/contracts/today';
import { Changes } from './changes';
import { Session } from './session';
import { Today } from './today';

/** A timer cannot be set further off than this, and the queue is read again then. */
const longestWaitMs = 6 * 60 * 60 * 1000;

/**
 * The reminders that are waiting, wherever in the app the owner is. It is read again when something
 * changes and when the next one is due, so it needs no permission to notify.
 */
@Injectable({ providedIn: 'root' })
export class DueQueue {
  private readonly today = inject(Today);
  private readonly session = inject(Session);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest = 0;

  private readonly waiting = signal<DueReminder[]>([]);
  readonly items = this.waiting.asReadonly();
  private readonly active = computed(() => this.session.report()?.status === 'active');

  constructor() {
    effect(() => {
      // Nothing is kept from before a lock or sign-out.
      const active = this.active();
      untracked(() => (active ? void this.read() : this.forget()));
    });
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (['record', 'planning', 'preferences', 'resync'].includes(topic) && this.active()) void this.read();
      });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  async read(): Promise<void> {
    const attempt = ++this.latest;
    try {
      const queue = await this.today.due();
      if (attempt !== this.latest) return;
      this.waiting.set(queue.items);
      clearTimeout(this.timer);
      if (queue.nextAt) {
        const wait = new Date(queue.nextAt).getTime() - Date.now();
        // A second late rather than a moment early, when the host would not have it yet.
        this.timer = setTimeout(() => void this.read(), Math.min(Math.max(wait, 0) + 1000, longestWaitMs));
      }
    } catch {
      // What is shown stays; the next change or reconnection reads again.
    }
  }

  private forget(): void {
    this.latest++;
    clearTimeout(this.timer);
    this.waiting.set([]);
  }
}
