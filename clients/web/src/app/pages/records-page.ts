import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { breakpoints, hueOf, MessageKey } from '@omnethry/design';
import { NoteDraft } from '@omnethry/contracts/note-sync';
import { map } from 'rxjs';
import { Dates } from '../core/dates';
import { TranslatePipe, translate } from '../core/i18n';
import { Lenses } from '../core/lens';
import { NoteEditors } from '../core/note-editors';
import { Preferences } from '../core/preferences';
import { RecordList } from '../core/record-list';
import {
  bulkLimit,
  kindKey,
  ListName,
  recordIcon,
  Records,
  RecordSummary,
  sensitivityKey,
  sourceKey,
  TagInfo,
} from '../core/records';
import { choosable, Planning, projectName } from '../core/planning';
import { Purging } from '../core/purge';
import { PlanningChanges } from '../core/planning-changes';
import { ProjectSummary } from '@omnethry/contracts/planning';
import { RecordMenu } from '../core/record-menu';
import { MenuButton } from '../shared/menu-button';
import { Selection } from '../core/selection';
import { BulkTarget, Triage } from '../core/triage';
import { DeferChoice } from '../shared/defer-choice';
import { LibraryTabs } from '../shared/library-tabs';
import { FormMessage } from '../shared/form-message';
import { Modal } from '../shared/modal';
import { Icon } from '../shell/icon';

interface Tab {
  path: string;
  label: MessageKey;
  /** Which list it shows. Search is not one. */
  name?: ListName;
}

const inboxTabs: Tab[] = [
  { path: '/inbox', label: 'inbox.current', name: 'inbox' },
  { path: '/inbox/deferred', label: 'inbox.deferred', name: 'deferred' },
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
  action: 'archive' | 'defer' | 'tag' | 'untag';
  items: RecordSummary[];
  tag?: string;
}

const previewKeys = {
  archive: 'bulk.previewArchive',
  defer: 'bulk.previewDefer',
  tag: 'bulk.previewTag',
  untag: 'bulk.previewUntag',
} as const;

/** One list of records: the Inbox and what it deferred, or the Library and what left it. */
@Component({
  selector: 'app-records-page',
  imports: [
    DeferChoice,
    FormMessage,
    Icon,
    LibraryTabs,
    MenuButton,
    Modal,
    RouterLink,
    RouterLinkActive,
    TranslatePipe,
  ],
  host: { class: 'page' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './records-page.html',
  styleUrl: './records-page.css',
})
export class RecordsPage {
  private readonly preferences = inject(Preferences);
  private readonly triage = inject(Triage);
  private readonly planning = inject(Planning);
  private readonly planningChanges = inject(PlanningChanges);
  /** Choosing a project to move the selection to, with what was selected then. */
  protected readonly moving = signal<{ items: RecordSummary[]; projects: ProjectSummary[] } | null>(null);
  protected readonly projectName = projectName;
  protected readonly selection = inject(Selection);
  protected readonly dates = inject(Dates);
  protected readonly lenses = inject(Lenses);
  private readonly editors = inject(NoteEditors);
  private readonly records = inject(Records);
  private readonly router = inject(Router);
  protected readonly recordMenu = inject(RecordMenu);

  protected readonly name = inject(ActivatedRoute).snapshot.data['list'] as ListName;
  protected readonly inbox = this.name === 'inbox' || this.name === 'deferred';
  protected readonly tabs = inboxTabs;
  protected readonly hueOf = hueOf;
  protected readonly icon = recordIcon;
  private readonly purging = inject(Purging);
  /** In the trash the one thing done to several is deleting them for good. */
  protected readonly trash = this.name === 'trash';
  /** How many have sat in the trash long enough to be looked over. */
  protected readonly due = signal(0);
  protected readonly drafts = signal<NoteDraft[]>([]);
  /** Asking which tag to add or remove, before showing what would change. */
  protected readonly choosing = signal<'tag' | 'untag' | null>(null);
  protected readonly knownTags = signal<TagInfo[]>([]);
  protected readonly emptyKey = emptyKeys[this.name];
  protected readonly list = new RecordList();

  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly preview = signal<Preview | null>(null);
  protected readonly applying = signal(false);
  protected readonly kind = kindKey;
  protected readonly mark = sensitivityKey;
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
    effect(() => {
      // Only the Library looks through a lens.
      const lens = this.inbox ? null : this.lenses.selected();
      untracked(() => {
        this.checked.set(new Set());
        void this.list.show(this.name, lens);
      });
    });
    effect(() => {
      this.editors.changes();
      if (this.name === 'active') untracked(() => void this.readDrafts());
    });
    effect(() => {
      const items = this.list.items();
      if (items) untracked(() => this.followSelection(items.map((item) => item.id)));
      if (items && this.trash) untracked(() => void this.countDue());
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

  protected purge(): void {
    this.purging.ask(this.selected().map((item) => item.id));
  }

  private async countDue(): Promise<void> {
    // Only a hint, so a failure to read it says nothing.
    this.due.set(await this.purging.trashDue().catch(() => 0));
  }

  protected emptyText(): string {
    const lens = this.inbox ? null : this.lenses.selected();
    return lens ? translate('lens.empty', { lens: translate(`lens.${lens}`) }) : translate(this.emptyKey);
  }

  protected lensName(): string {
    const lens = this.lenses.selected();
    return lens ? translate(`lens.${lens}`) : '';
  }

  protected newNote(): void {
    void this.router.navigateByUrl('/notes/new');
  }

  protected chooseTag(action: 'tag' | 'untag'): void {
    this.choosing.set(action);
    this.records.tags().then(
      (tags) => this.knownTags.set(tags),
      () => undefined,
    );
  }

  protected tagHeading(): string {
    return translate('bulk.chooseTag', { count: this.selected().length });
  }

  protected previewTag(event: Event, tag: string): void {
    event.preventDefault();
    const action = this.choosing();
    if (!action || !tag.trim()) return;
    this.choosing.set(null);
    this.preview.set({ action, tag: tag.trim(), items: this.selected() });
  }

  protected async chooseProject(): Promise<void> {
    const items = this.selected();
    try {
      this.moving.set({ items, projects: choosable(await this.planning.projects()) });
    } catch (error) {
      this.planningChanges.failed(error);
    }
  }

  protected movingHeading(): string {
    return translate('bulk.previewProject', { count: this.moving()!.items.length });
  }

  protected async move(event: Event, projectId: string): Promise<void> {
    event.preventDefault();
    const moving = this.moving();
    if (!moving || this.applying()) return;
    this.applying.set(true);
    const targets = moving.items.map(({ id, revision }) => ({ id, revision }));
    const done = await this.planningChanges.bulk('project', targets, { projectId: projectId || null });
    this.applying.set(false);
    this.moving.set(null);
    if (done) this.checked.set(new Set());
    await this.list.reload();
  }

  protected showPreview(action: 'archive' | 'defer'): void {
    this.preview.set({ action, items: this.selected() });
  }

  protected heading(preview: Preview): string {
    return translate(previewKeys[preview.action], { count: preview.items.length, tag: preview.tag ?? '' });
  }

  protected async apply(preview: Preview, until?: string): Promise<void> {
    if (this.applying()) return;
    this.applying.set(true);
    // The revisions seen in the preview, so that later changes are left alone.
    const targets: BulkTarget[] = preview.items.map(({ id, revision }) => ({ id, revision, until }));
    const done = await this.triage.bulk(preview.action, targets, preview.tag);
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

  private async readDrafts(): Promise<void> {
    this.drafts.set(await this.editors.unsavedDrafts());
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
