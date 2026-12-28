import { inject, Injectable, Injector, signal } from '@angular/core';
import { components } from '@omnethry/contracts';
import { API_CLIENT } from './api-client';
import { ApiError, call } from './api';
import { RecentSearches } from './recent-searches';
import { Session } from './session';
import { Undo } from './undo';

export type PurgePreview = components['schemas']['PurgePreview'];
export type PurgeItem = components['schemas']['PurgePreviewItem'];

/** How many records one deletion can take. */
export const purgeLimit = 100;

const seenKey = 'omnethry.purgeSeen';
const reviewKey = 'omnethry.trashReviewLater';
const reviewLaterMs = 7 * 24 * 60 * 60 * 1000;

/**
 * Deleting records for good, and dropping what this browser still holds of any that were deleted,
 * here or elsewhere.
 */
@Injectable({ providedIn: 'root' })
export class Purging {
  private readonly client = inject(API_CLIENT);
  private readonly session = inject(Session);
  private readonly injector = inject(Injector);
  private readonly recent = inject(RecentSearches);
  private readonly undo = inject(Undo);

  private readonly chosen = signal<string[] | null>(null);
  /** The records being asked about, while the question is open. */
  readonly asking = this.chosen.asReadonly();
  private readonly lost = signal(false);
  /** Unsaved text went with a record that was deleted for good, which the owner is owed a word on. */
  readonly draftRemoved = this.lost.asReadonly();

  private sweeping: Promise<void> | null = null;
  private again = false;

  ask(ids: string[]): void {
    if (ids.length) this.chosen.set(ids);
  }

  close(): void {
    this.chosen.set(null);
  }

  acknowledge(): void {
    this.lost.set(false);
  }

  preview(ids: string[]): Promise<PurgePreview> {
    return call(this.client.POST('/api/v1/records/purge-preview', { body: { ids } }));
  }

  /** Says false where the owner did not confirm who they are. */
  async purge(items: readonly PurgeItem[]): Promise<boolean> {
    try {
      await this.session.command('record.purge', {
        items: items.map(({ id, revision }) => ({ id, revision: Number(revision) })),
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'auth.cancelled') return false;
      throw error;
    }

    this.undo.show({ key: 'purge.done', values: { count: items.length } });
    void this.sweep();
    return true;
  }

  /** Asks the host what of the things held here is gone. One at a time, and again if asked meanwhile. */
  sweep(): Promise<void> {
    if (this.sweeping) {
      this.again = true;
      return this.sweeping;
    }

    this.sweeping = (async () => {
      do {
        this.again = false;
        await this.drop();
      } while (this.again);
    })()
      // Unreachable or locked; it is asked again on the next notice.
      .catch(() => undefined)
      .finally(() => (this.sweeping = null));
    return this.sweeping;
  }

  /** How many items have sat in the trash long enough to be looked over, unless put off. */
  async trashDue(): Promise<number> {
    const later = Number(read(reviewKey));
    if (later > Date.now()) return 0;
    const review = await call(this.client.GET('/api/v1/records/trash-review'));
    return Number(review.due);
  }

  reviewLater(): void {
    write(reviewKey, String(Date.now() + reviewLaterMs));
  }

  /** Loaded when first needed, so that what reads Markdown stays out of the first bundle. */
  private async editors() {
    const { NoteEditors } = await import('./note-editors');
    return this.injector.get(NoteEditors);
  }

  private async drop(): Promise<void> {
    const editors = await this.editors();
    const ids = (await editors.heldIds()).slice(0, 1000);
    if (!ids.length && !this.recent.list()?.length) return;

    const check = await call(this.client.POST('/api/v1/records/purge-check', { body: { ids } }));
    if (check.purged.length && (await editors.purge(new Set(check.purged)))) this.lost.set(true);

    // What was searched for may have been typed to find what is now gone.
    if (check.latest && check.latest !== read(seenKey)) {
      this.recent.clear();
      write(seenKey, check.latest);
    }
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage asks again next time.
  }
}
