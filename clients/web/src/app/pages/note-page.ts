import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  OnDestroy,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MessageKey } from '@omnethry/design';
import { recordLink } from '@omnethry/contracts/markdown';
import { NoteSync, NoteText, SaveState } from '@omnethry/contracts/note-sync';
import { action, Actions } from '../core/actions';
import { ApiError, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { DraftStore } from '../core/draft-store';
import { TranslatePipe, translate } from '../core/i18n';
import { Lenses } from '../core/lens';
import { NoteEditors } from '../core/note-editors';
import { PageTitle } from '../core/page-title';
import { copyRecordLink } from '../core/record-link';
import { RecordMenu } from '../core/record-menu';
import { kindKey, LookupItem, RecordDetail, Records, sensitivityKey } from '../core/records';
import { Session } from '../core/session';
import { Triage } from '../core/triage';
import { Undo } from '../core/undo';
import { CompareView } from '../shared/compare-view';
import { FormMessage } from '../shared/form-message';
import { MarkdownView } from '../shared/markdown-view';
import { MenuButton } from '../shared/menu-button';
import { Modal } from '../shared/modal';
import { NoteHistory } from '../shared/note-history';
import { RecordHistory } from '../shared/record-history';
import { RecordLinksPanel } from '../shared/record-links';
import { RecordPlanningPanel } from '../shared/record-planning';
import { RecordPicker } from '../shared/record-picker';
import { RecordFiles } from '../shared/record-files';
import { RecordTags } from '../shared/record-tags';

const bodyLimit = 100_000;

/** What the screen shows of the editor, copied out whenever it changes. */
interface View {
  state: SaveState;
  text: NoteText;
  theirs: NoteText | null;
  version: number;
  error: string | null;
  dirty: boolean;
}

/** Where the text of a link will go: what it replaces and the words to show for it. */
interface Spot {
  start: number;
  end: number;
  label: string;
  /** How often the text had been replaced from outside, to tell whether the place still holds. */
  replaced: number;
}

/** One note, written and read. It saves as the owner types and never drops what they typed. */
@Component({
  selector: 'app-note-page',
  host: { class: 'page' },
  imports: [
    CompareView,
    FormMessage,
    MarkdownView,
    MenuButton,
    Modal,
    NoteHistory,
    RecordHistory,
    RecordLinksPanel,
    RecordPicker,
    RecordFiles,
    RecordPlanningPanel,
    RecordTags,
    RouterLink,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './note-page.html',
  styleUrl: './note-page.css',
})
export class NotePage implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly records = inject(Records);
  private readonly session = inject(Session);
  private readonly triage = inject(Triage);
  private readonly lenses = inject(Lenses);
  private readonly editors = inject(NoteEditors);
  private readonly actions = inject(Actions);
  private readonly undo = inject(Undo);
  private readonly recordMenu = inject(RecordMenu);

  protected readonly id = signal('');
  protected readonly record = signal<RecordDetail | null>(null);
  protected readonly view = signal<View | null>(null);
  protected readonly loading = signal(true);
  protected readonly failure = signal<Message | null>(null);
  protected readonly previewing = signal(false);
  protected readonly picking = signal<Spot | null>(null);
  protected readonly merging = signal(false);
  protected readonly discarding = signal(false);
  protected readonly copied = signal(false);
  protected readonly limit = bodyLimit;
  protected readonly drafts = inject(DraftStore);
  /** The text as it was before a merge was begun, to go back to if it is given up. */
  private beforeMerge: NoteText | null = null;

  private sync: NoteSync | null = null;
  private unsubscribe: (() => void) | undefined;
  private replaced = 0;
  private attempt = 0;
  private readonly titleBox = viewChild<ElementRef<HTMLInputElement>>('title');
  private readonly bodyBox = viewChild<ElementRef<HTMLTextAreaElement>>('body');
  private readonly versionName = viewChild<ElementRef<HTMLInputElement>>('versionName');

  private readonly pageTitle = inject(PageTitle);
  /** A task's or a project's description is written here too. */
  protected readonly kind = computed(() => this.record()?.kind ?? 'note');
  protected readonly describing = computed(() => this.kind() === 'task' || this.kind() === 'project');
  protected readonly back = computed(() => {
    if (this.kind() === 'task') return ['/library/tasks'];
    return this.kind() === 'project' ? ['/library/projects', this.id()] : ['/library'];
  });
  protected readonly links = computed(() => this.record()?.links.outgoing ?? []);
  protected readonly trashed = computed(() => !!this.record()?.trashedAt);
  protected readonly mark = computed(() => sensitivityKey(this.record()?.sensitivity));
  protected readonly whole = computed(() => {
    const text = this.view()?.text;
    return text ? `${text.title}\n\n${text.body}` : '';
  });
  protected readonly discardTitle = translate('note.discard');

  constructor() {
    effect(() => {
      if (!this.describing()) return;
      const key = kindKey(this.kind());
      untracked(() => this.pageTitle.name(key));
    });
    // The boxes come and go with the preview, a collision and the trash, and start empty each time.
    effect(() => {
      this.titleBox();
      this.bodyBox();
      untracked(() => this.fill());
    });
    effect((onCleanup) => {
      const id = this.record()?.id;
      if (!id) return;
      const offered = [
        action('record.menu', () => this.recordMenu.open(id)),
        action('record.copyLink', () => void copyRecordLink(id, this.undo)),
      ];
      onCleanup(untracked(() => this.actions.offer(offered)));
    });
    // Deleted for good from elsewhere: nothing of it stays on the screen.
    effect(() => {
      if (!this.editors.purged().has(this.id())) return;
      untracked(() => {
        this.attempt++;
        // Its editor is already gone, so there is nothing to leave or to save.
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.sync = null;
        this.record.set(null);
        this.view.set(null);
        this.picking.set(null);
        this.merging.set(false);
        this.discarding.set(false);
        this.loading.set(false);
        this.failure.set({ key: 'record.missing' });
      });
    });
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => void this.show(params.get('id')));
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        // A linked record's new title matters here as much as this note's own changes.
        if (topic === 'record' || topic === 'resync' || topic === 'tags') void this.refresh();
      });
  }

  ngOnDestroy(): void {
    this.close();
  }

  protected stateKey(state: SaveState): MessageKey {
    return `note.state.${state}`;
  }

  /** Why saving stopped, in words. */
  protected reason(view: View): MessageKey {
    if (view.text.body.length > bodyLimit) return 'note.blocked.tooLong';
    if (view.state === 'blocked') {
      if (view.error === 'record.trashed') return 'note.blocked.trashed';
      return view.error === 'record.not_note' ? 'note.blocked.notNote' : 'note.blocked.other';
    }

    if (view.error === 'host.unreachable') return 'note.paused.unreachable';
    return view.error ? 'note.paused.other' : 'note.paused.draft';
  }

  protected edit(): void {
    const title = this.titleBox()?.nativeElement.value;
    const body = this.bodyBox()?.nativeElement.value;
    const current = this.sync?.current;
    if (!current) return;
    this.copied.set(false);
    this.sync!.edit({ title: title ?? current.title, body: body ?? current.body });
  }

  protected typed(event: Event): void {
    this.edit();
    const box = event.target as HTMLTextAreaElement;
    const at = box.selectionStart;
    // Two brackets, just typed, ask for a record to link.
    if ((event as InputEvent).data?.endsWith('[') && box.value.slice(at - 2, at) === '[[') {
      this.picking.set({ start: at - 2, end: at, label: '', replaced: this.sync!.replaced });
    }
  }

  protected save(): void {
    void this.sync?.save();
  }

  protected saveVersion(event?: Event): void {
    event?.preventDefault();
    const box = this.versionName()?.nativeElement;
    const name = box?.value.trim() || undefined;
    const sync = this.sync;
    // The name stays in its box until a version has been made with it.
    void sync?.saveVersion(name).then(() => {
      if (box && sync.state === 'saved') box.value = '';
    });
  }

  protected shortcut(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) this.saveVersion(event);
  }

  protected write(preview: boolean): void {
    this.previewing.set(preview);
  }

  /** Puts marks round the selected text. */
  protected surround(before: string, after = before): void {
    const box = this.bodyBox()?.nativeElement;
    if (!box) return;
    const { selectionStart: start, selectionEnd: end } = box;
    box.setRangeText(before + box.value.slice(start, end) + after, start, end, 'end');
    box.setSelectionRange(start + before.length, end + before.length);
    box.focus();
    this.edit();
  }

  /** Starts each selected line with a mark. */
  protected prefix(mark: string): void {
    const box = this.bodyBox()?.nativeElement;
    if (!box) return;
    const start = box.value.lastIndexOf('\n', box.selectionStart - 1) + 1;
    const lines = box.value.slice(start, box.selectionEnd).split('\n');
    box.setRangeText(lines.map((line) => mark + line).join('\n'), start, box.selectionEnd, 'end');
    box.focus();
    this.edit();
  }

  protected chooseLink(): void {
    const box = this.bodyBox()?.nativeElement;
    if (!box) return;
    const { selectionStart: start, selectionEnd: end } = box;
    this.picking.set({ start, end, label: box.value.slice(start, end), replaced: this.sync!.replaced });
  }

  protected insert(item: LookupItem | { id: string; title: string }): void {
    const spot = this.picking();
    this.picking.set(null);
    const box = this.bodyBox()?.nativeElement;
    if (!spot || !box) return;
    // Words the owner selected stay as written; otherwise the label follows the title.
    const link = spot.label
      ? `[${spot.label.replace(/[[\]\\]/g, '\\$&')}](omn:${item.id})`
      : recordLink(item.id, item.title);
    const moved = spot.replaced !== this.sync!.replaced;
    const end = box.value.length;
    box.setRangeText(link, moved ? end : spot.start, moved ? end : spot.end, 'end');
    this.edit();
    setTimeout(() => box.focus());
  }

  protected async create(title: string): Promise<void> {
    const id = crypto.randomUUID();
    const payload = { title, body: '', editorId: crypto.randomUUID(), tags: this.lenses.newTags() };
    try {
      await this.session.command('note.create', payload, { subjectId: id });
      this.insert({ id, title });
      this.failure.set(null);
    } catch (error) {
      this.picking.set(null);
      this.failure.set(describe(error));
    }
  }

  protected resolve(choice: 'mine' | 'theirs'): void {
    this.merging.set(false);
    void this.sync?.resolve(choice);
  }

  protected merge(): void {
    this.beforeMerge = this.sync!.current;
    this.merging.set(true);
  }

  /** A merge is written straight into this editor's text, so that it is kept like any typing. */
  protected merged(title: HTMLInputElement, body: HTMLTextAreaElement): void {
    this.sync?.edit({ title: title.value, body: body.value });
  }

  protected abandonMerge(): void {
    if (this.beforeMerge) this.sync?.edit(this.beforeMerge);
    this.merging.set(false);
  }

  protected async discard(): Promise<void> {
    this.discarding.set(false);
    const sync = this.sync;
    if (!sync) return;
    const created = sync.version > 0;
    if (await this.editors.discard(sync)) return;
    if (created) await this.show(this.id());
    else await this.router.navigateByUrl('/library');
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.whole());
    this.copied.set(true);
  }

  protected async restore(): Promise<void> {
    const record = this.record();
    if (!record) return;
    await this.triage.restore({ id: record.id, revision: record.revision });
    await this.refresh();
  }

  protected async retry(): Promise<void> {
    await this.show(this.id());
  }

  protected retryRecord(): void {
    void this.refresh();
  }

  /** The editor, for the history panel. It exists whenever the record is shown. */
  protected editor(): NoteSync {
    return this.sync!;
  }

  private async show(id: string | null): Promise<void> {
    const attempt = ++this.attempt;
    this.close();
    this.record.set(null);
    this.view.set(null);
    this.failure.set(null);
    this.loading.set(true);
    this.previewing.set(false);
    this.picking.set(null);
    this.merging.set(false);
    this.discarding.set(false);
    this.copied.set(false);

    // A new note exists only here until its first words are saved.
    if (id === null) {
      const fresh = crypto.randomUUID();
      this.editors.create(fresh, null, undefined, this.lenses.newTags());
      await this.router.navigate(['/notes', fresh], { replaceUrl: true });
      return;
    }

    this.id.set(id);
    try {
      let read: RecordDetail | null = null;
      const sync = await this.editors.load(id, async () => (read = await this.fetch(id)));
      if (attempt !== this.attempt) return;
      if (sync) {
        this.attach(sync);
        if (sync.version > 0 && !read) await this.refresh();
        else this.record.set(read);
      } else {
        const record = read ?? (await this.fetch(id));
        if (attempt !== this.attempt) return;
        // Something that is not a note is shown where its kind is.
        if (record) await this.router.navigate(['/library'], { queryParams: { item: id }, replaceUrl: true });
        else this.failure.set({ key: 'record.missing' });
      }
    } catch (error) {
      if (attempt === this.attempt) this.failure.set(describe(error));
    } finally {
      if (attempt === this.attempt) this.loading.set(false);
    }
  }

  private async fetch(id: string): Promise<RecordDetail | null> {
    try {
      return await this.records.get(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  private async refresh(): Promise<void> {
    const id = this.id();
    const sync = this.sync;
    if (!id || !sync || sync.version === 0) return;
    try {
      const record = await this.records.get(id);
      if (id === this.id()) this.record.set(record);
    } catch {
      // What is shown stays; saving says so if the host is out of reach.
    }
  }

  private attach(sync: NoteSync): void {
    this.sync = sync;
    this.editors.hold(sync);
    this.replaced = sync.replaced;
    let version = sync.version;
    this.unsubscribe = sync.subscribe(() => {
      this.publish();
      if (sync.replaced !== this.replaced) {
        this.replaced = sync.replaced;
        setTimeout(() => this.fill());
      }
      // The first save made the note; a later one may have changed its links.
      if (sync.version !== version) {
        version = sync.version;
        void this.refresh();
      }
    });
    this.publish();
    // Boxes that stayed on screen still hold what they held before.
    this.fill();
  }

  private publish(): void {
    const sync = this.sync!;
    this.view.set({
      state: sync.state,
      text: sync.current,
      theirs: sync.theirs,
      version: sync.version,
      error: sync.error,
      dirty: sync.dirty,
    });
  }

  /** The boxes are filled only from outside, so that typing never moves the cursor. */
  private fill(): void {
    const text = this.sync?.current;
    const title = this.titleBox()?.nativeElement;
    const body = this.bodyBox()?.nativeElement;
    if (!text) return;
    if (title && title.value !== text.title) title.value = text.title;
    if (body && body.value !== text.body) body.value = text.body;
  }

  private close(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.sync) void this.editors.leave(this.sync);
    this.sync = null;
  }
}
