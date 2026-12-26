import { DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { describe, Message } from './api';
import { Changes } from './changes';
import { Lens, ListName, Records, RecordSummary } from './records';

const pageSize = 50;
const largestPage = 100;

/**
 * One list of records, kept current. A reload reads as far as was already shown, so that the list
 * does not shrink under the reader. Create it in a component's field initialiser.
 */
export class RecordList {
  private readonly records = inject(Records);

  /** Undefined until something has been read. */
  readonly items = signal<RecordSummary[] | undefined>(undefined);
  readonly cursor = signal<string | null>(null);
  readonly failure = signal<Message | null>(null);
  readonly busy = signal(false);
  /** When what is shown was read. */
  readonly readAt = signal<string | null>(null);

  private name: ListName = 'inbox';
  private lens: Lens | null = null;
  private generation = 0;
  private reading = false;
  private again = false;

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'tags' || topic === 'resync') void this.reload();
      });
  }

  async show(name: ListName, lens: Lens | null = null): Promise<void> {
    this.name = name;
    this.lens = lens;
    this.generation++;
    this.items.set(undefined);
    this.cursor.set(null);
    this.failure.set(null);
    this.reading = false;
    await this.reload();
  }

  /** Notices arrive in bursts, so one read runs at a time and at most one more waits for it. */
  async reload(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return;
    }

    const generation = this.generation;
    this.reading = true;
    try {
      do {
        this.again = false;
        await this.read(generation);
      } while (this.again && generation === this.generation);
    } finally {
      if (generation === this.generation) this.reading = false;
    }
  }

  async more(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor || this.busy()) return;
    const generation = this.generation;
    this.busy.set(true);
    try {
      const page = await this.records.page(this.name, cursor, pageSize, this.lens);
      if (generation !== this.generation) return;
      const known = new Set(this.items()?.map((item) => item.id));
      this.items.update((items) => [...(items ?? []), ...page.items.filter((item) => !known.has(item.id))]);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
    } catch (error) {
      if (generation === this.generation) this.failure.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async read(generation: number): Promise<void> {
    const shown = Math.max(this.items()?.length ?? 0, pageSize);
    try {
      let page = await this.records.page(this.name, undefined, Math.min(shown, largestPage), this.lens);
      const items = [...page.items];
      while (page.nextCursor && items.length < shown) {
        const next = Math.min(shown - items.length, largestPage);
        page = await this.records.page(this.name, page.nextCursor, next, this.lens);
        items.push(...page.items);
      }
      if (generation !== this.generation) return;
      this.items.set(items);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
      this.readAt.set(new Date().toISOString());
    } catch (error) {
      // What was read before stays, marked as out of date.
      if (generation === this.generation) this.failure.set(describe(error));
    }
  }
}
