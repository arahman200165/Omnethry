import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { breakpoints, MessageKey } from '@omnethry/design';
import { map } from 'rxjs';
import { Dates } from '../core/dates';
import { TranslatePipe, translate } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { RecordList } from '../core/record-list';
import { bulkLimit, kindKey, ListName, RecordSummary, sourceKey } from '../core/records';
import { Selection } from '../core/selection';
import { BulkTarget, Triage } from '../core/triage';
import { DeferChoice } from '../shared/defer-choice';
import { FormMessage } from '../shared/form-message';
import { Modal } from '../shared/modal';

interface Tab {
  path: string;
  label: MessageKey;
  name: ListName;
}

const inboxTabs: Tab[] = [
  { path: '/inbox', label: 'inbox.current', name: 'inbox' },
  { path: '/inbox/deferred', label: 'inbox.deferred', name: 'deferred' },
];

const libraryTabs: Tab[] = [
  { path: '/library', label: 'library.active', name: 'active' },
  { path: '/library/archived', label: 'library.archived', name: 'archived' },
  { path: '/library/trash', label: 'library.trash', name: 'trash' },
];

const emptyKeys: Record<ListName, MessageKey> = {
  inbox: 'inbox.empty',
  deferred: 'inbox.deferred.empty',
  active: 'library.empty',
  archived: 'library.archived.empty',
  trash: 'library.trash.empty',
};

/** What a bulk change is about to do, fixed at the moment the owner asked to see it. */
interface Preview {
  action: 'archive' | 'defer';
  items: RecordSummary[];
}

/** One list of records: the Inbox and what it deferred, or the Library and what left it. */
@Component({
  selector: 'app-records-page',
  imports: [DeferChoice, FormMessage, Modal, RouterLink, RouterLinkActive, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './records-page.html',
  styleUrl: './records-page.css',
})
export class RecordsPage {
  private readonly preferences = inject(Preferences);
  private readonly triage = inject(Triage);
  protected readonly selection = inject(Selection);
  protected readonly dates = inject(Dates);

  protected readonly name = inject(ActivatedRoute).snapshot.data['list'] as ListName;
  protected readonly inbox = this.name === 'inbox' || this.name === 'deferred';
  protected readonly tabs = this.inbox ? inboxTabs : libraryTabs;
  protected readonly tabsLabel: MessageKey = this.inbox ? 'inbox.views' : 'library.views';
  protected readonly emptyKey = emptyKeys[this.name];
  protected readonly list = new RecordList();

  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly preview = signal<Preview | null>(null);
  protected readonly applying = signal(false);
  protected readonly kind = kindKey;
  protected readonly source = sourceKey;
  protected readonly limit = bulkLimit;

  private readonly wide = toSignal(
    inject(BreakpointObserver)
      .observe(`(min-width: ${breakpoints.wide}px)`)
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );

  /** Only what is still shown stays checked. */
  protected readonly selected = computed(() => (this.list.items() ?? []).filter((item) => this.checked().has(item.id)));
  protected readonly allChecked = computed(() => {
    const items = this.list.items() ?? [];
    return items.length > 0 && this.selected().length === Math.min(items.length, bulkLimit);
  });

  private previous: string[] = [];

  constructor() {
    void this.list.show(this.name);
    effect(() => {
      const items = this.list.items();
      if (items) untracked(() => this.followSelection(items.map((item) => item.id)));
    });
  }

  protected toggle(id: string, on: boolean): void {
    this.checked.update((checked) => {
      const next = new Set(checked);
      if (on && this.selected().length < bulkLimit) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected toggleAll(on: boolean): void {
    this.checked.set(new Set(on ? (this.list.items() ?? []).slice(0, bulkLimit).map((item) => item.id) : []));
  }

  protected showPreview(action: 'archive' | 'defer'): void {
    this.preview.set({ action, items: this.selected() });
  }

  protected heading(preview: Preview): string {
    const key = preview.action === 'archive' ? 'bulk.previewArchive' : 'bulk.previewDefer';
    return translate(key, { count: preview.items.length });
  }

  protected async apply(preview: Preview, until?: string): Promise<void> {
    if (this.applying()) return;
    this.applying.set(true);
    // The revisions seen in the preview, so that later changes are left alone.
    const targets: BulkTarget[] = preview.items.map(({ id, revision }) => ({ id, revision, until }));
    const done = await this.triage.bulk(preview.action, targets);
    this.applying.set(false);
    this.preview.set(null);
    if (done) this.checked.set(new Set());
    await this.list.reload();
  }

  protected when(item: RecordSummary): string {
    if (this.name === 'deferred' && item.inbox?.until) {
      return translate('record.deferredUntil', { date: this.dates.day(item.inbox.until) });
    }
    return this.dates.age(item.at);
  }

  protected exact(instant: string): string {
    return this.preferences.format(instant);
  }

  /** The text under the title, where it says more than the title does. */
  protected excerpt(item: RecordSummary): string {
    const text = item.preview?.replace(/\s+/g, ' ').trim() ?? '';
    return text === item.title ? '' : text;
  }

  /**
   * When the shown record leaves the list, a wide screen moves to the one that took its place, so
   * that triage carries on; a narrow one goes back to the list.
   */
  private followSelection(ids: string[]): void {
    const id = this.selection.id();
    const at = id ? this.previous.indexOf(id) : -1;
    this.previous = ids;
    if (!id || at < 0 || ids.includes(id) || this.selection.isKept(id)) return;
    const next = this.wide() ? (ids[Math.min(at, ids.length - 1)] ?? null) : null;
    void this.selection.select(next, true);
  }
}
