import { DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { SearchItem, SearchRequest } from '@omnethry/contracts/search';
import { describe, Message } from './api';
import { Changes } from './changes';
import { Search } from './search';

const pageSize = 50;
const largestPage = 100;

/**
 * Tasks as the search returns them, kept current. A reload reads as far as was already shown, so
 * that the list does not shrink under the reader. Create it in a component's field initialiser.
 */
export class TaskSearch {
  private readonly search = inject(Search);

  /** Undefined until something has been read. */
  readonly items = signal<SearchItem[] | undefined>(undefined);
  readonly cursor = signal<string | null>(null);
  readonly failure = signal<Message | null>(null);
  readonly busy = signal(false);

  private request: SearchRequest | null = null;
  private latest = 0;

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'search' || topic === 'resync') void this.reload();
      });
  }

  show(request: SearchRequest): Promise<void> {
    this.request = request;
    this.items.set(undefined);
    this.cursor.set(null);
    this.failure.set(null);
    return this.reload();
  }

  async reload(): Promise<void> {
    const request = this.request;
    if (!request) return;
    const attempt = ++this.latest;
    const shown = Math.max(this.items()?.length ?? 0, pageSize);
    try {
      let page = await this.search.search({ ...request, limit: Math.min(shown, largestPage) });
      const items = [...page.items];
      while (page.nextCursor && items.length < shown) {
        const limit = Math.min(shown - items.length, largestPage);
        page = await this.search.search({ ...request, limit, cursor: page.nextCursor });
        items.push(...page.items);
      }
      if (attempt !== this.latest) return;
      this.items.set(items);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
    } catch (error) {
      // What was read before stays, with a way to try again.
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }

  async more(): Promise<void> {
    const cursor = this.cursor();
    const request = this.request;
    if (!cursor || !request || this.busy()) return;
    const attempt = ++this.latest;
    this.busy.set(true);
    try {
      const page = await this.search.search({ ...request, limit: pageSize, cursor });
      if (attempt !== this.latest) return;
      const known = new Set(this.items()?.map((item) => item.id));
      this.items.update((items) => [...(items ?? []), ...page.items.filter((item) => !known.has(item.id))]);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }
}
