import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Action, action, Actions } from '../core/actions';
import { ApiError, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { Dates } from '../core/dates';
import { TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { kindKey, sensitivityKey, RecordDetail, Records, sourceKey, webAddress } from '../core/records';
import { copyRecordLink } from '../core/record-link';
import { Purging } from '../core/purge';
import { RecordMenu } from '../core/record-menu';
import { Selection } from '../core/selection';
import { Triage } from '../core/triage';
import { Undo } from '../core/undo';
import { DeferChoice } from './defer-choice';
import { FormMessage } from './form-message';
import { MarkdownView } from './markdown-view';
import { RecordFiles } from './record-files';
import { RecordHistory } from './record-history';
import { RecordLinksPanel } from './record-links';
import { RecordPlanningPanel } from './record-planning';
import { NewTaskDialog } from './new-task-dialog';
import { RecordTags } from './record-tags';

/** One record: what it is, what was captured, and what can be done with it. */
@Component({
  selector: 'app-record-detail',
  imports: [
    DeferChoice,
    FormMessage,
    MarkdownView,
    NewTaskDialog,
    RecordFiles,
    RecordPlanningPanel,
    RecordHistory,
    RecordLinksPanel,
    RecordTags,
    RouterLink,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (record(); as record) {
      @if (failure(); as failure) {
        <app-form-message [message]="failure" />
        <button type="button" class="button small" (click)="load()">{{ 'common.retry' | t }}</button>
      }
      <p class="tags">
        <span class="badge">{{ kind(record.kind) | t }}</span>
        @if (mark(record.sensitivity); as mark) {
          <span class="badge">{{ mark | t }}</span>
        }
        @if (record.trashedAt) {
          <span class="badge">{{ 'record.trashedState' | t }}</span>
        } @else if (record.archivedAt) {
          <span class="badge">{{ 'record.archivedState' | t }}</span>
        }
        @if (record.inbox?.state === 'filed') {
          <span class="badge">{{ 'record.filed' | t }}</span>
        }
        @if (record.inbox?.state === 'deferred') {
          <span class="badge">{{ 'record.deferredUntil' | t: { date: dates.day(record.inbox!.until!) } }}</span>
        }
      </p>

      @if (record.sensitivity === 'restricted' && record.ownSensitivity !== 'restricted') {
        <p class="hint">{{ 'sensitivity.inherited' | t }}</p>
      }

      @if (record.kind !== 'capture' && !record.trashedAt) {
        <form class="form" novalidate (submit)="rename($event)">
          <div class="field">
            <label for="record-title">{{ 'record.title' | t }}</label>
            <div class="control">
              <input
                #title
                id="record-title"
                name="title"
                dir="auto"
                maxlength="500"
                [value]="edit()?.value ?? record.title"
                (input)="type(title.value)"
              />
              <button type="submit" class="button small" [disabled]="busy()">{{ 'record.rename' | t }}</button>
            </div>
          </div>
        </form>
      } @else {
        <h3 dir="auto">{{ record.title }}</h3>
      }

      @if (record.note) {
        <a class="button small" [routerLink]="['/notes', record.id]">
          {{ (record.kind === 'note' ? 'note.open' : 'task.descriptionEdit') | t }}
        </a>
        @if (record.note.body) {
          <app-markdown class="written" [body]="record.note.body" [links]="record.links.outgoing" />
        }
      }

      <app-record-planning
        [recordId]="record.id"
        [revision]="+record.revision"
        [kind]="record.kind"
        [linkProject]="!router.url.startsWith('/library/projects/' + record.id)"
        [readOnly]="!!record.trashedAt"
        [restricted]="record.sensitivity === 'restricted'"
        (changed)="load()"
      />

      @if (record.capture; as capture) {
        <p class="hint">
          {{ 'record.captured' | t: { when: format(capture.capturedAt), source: (source(capture.source) | t) } }}
          @if (capture.sourceApp) {
            · {{ 'record.fromApp' | t: { app: capture.sourceApp } }}
          }
        </p>
        @if (capture.text) {
          <h3 class="original-heading">{{ 'record.original' | t }}</h3>
          <p class="written original" dir="auto">{{ capture.text }}</p>
        }
        @if (address(); as address) {
          <a class="button small" [href]="address" target="_blank" rel="noopener noreferrer">{{
            'records.openLink' | t
          }}</a>
        }
      }

      <div class="actions" role="group" [attr.aria-label]="'record.actions' | t">
        <button type="button" class="button small" aria-haspopup="dialog" (click)="recordMenu.open(record.id)">
          {{ 'menu.all' | t }}
        </button>
        @if (record.trashedAt) {
          <button type="button" class="button small primary" [disabled]="busy()" (click)="restore()">
            {{ 'triage.restore' | t }}
          </button>
          <button
            type="button"
            class="button small destructive"
            aria-haspopup="dialog"
            (click)="purging.ask([record.id])"
          >
            {{ 'purge.action' | t }}
          </button>
        } @else {
          @if (inInbox()) {
            <button type="button" class="button small primary" [disabled]="busy()" (click)="file()">
              {{ 'triage.file' | t }}
            </button>
            <button
              type="button"
              class="button small"
              [attr.aria-expanded]="deferring()"
              (click)="deferring.set(!deferring())"
            >
              {{ 'triage.defer' | t }}
            </button>
          } @else if (record.inbox && !record.archivedAt) {
            <button type="button" class="button small" [disabled]="busy()" (click)="reopen()">
              {{ 'triage.reopen' | t }}
            </button>
          }
          @if (record.inbox?.state === 'deferred' && !record.archivedAt) {
            <button type="button" class="button small" [disabled]="busy()" (click)="defer(null)">
              {{ 'triage.undefer' | t }}
            </button>
          }
          @if (record.kind === 'capture' || record.kind === 'note') {
            <button type="button" class="button small" aria-haspopup="dialog" (click)="linking.set(true)">
              {{ 'task.linked' | t }}
            </button>
          }
          @if (record.capture && record.kind === 'capture') {
            <button type="button" class="button small" [disabled]="busy()" (click)="convert('task')">
              {{ 'triage.toTask' | t }}
            </button>
            <button type="button" class="button small" [disabled]="busy()" (click)="convert('note')">
              {{ 'triage.toNote' | t }}
            </button>
          } @else if (record.capture) {
            <button type="button" class="button small" [disabled]="busy()" (click)="convert('capture')">
              {{ 'triage.toCapture' | t }}
            </button>
          }
          @if (record.archivedAt) {
            <button type="button" class="button small" [disabled]="busy()" (click)="unarchive()">
              {{ 'triage.unarchive' | t }}
            </button>
          } @else {
            <button type="button" class="button small" [disabled]="busy()" (click)="archive()">
              {{ 'triage.archive' | t }}
            </button>
          }
          <button type="button" class="button small" [disabled]="busy()" (click)="trash()">
            {{ 'triage.trash' | t }}
          </button>
        }
      </div>
      @if (deferring() && inInbox()) {
        <app-defer-choice [busy]="busy()" (chosen)="defer($event)" />
      }
      @if (linking()) {
        <app-new-task-dialog [fromId]="record.id" (closed)="linking.set(false)" />
      }

      <app-record-files
        [recordId]="record.id"
        [files]="record.files ?? []"
        [readOnly]="!!record.trashedAt"
        (changed)="load()"
      />
      <app-record-tags [recordId]="record.id" [tags]="record.tags" [readOnly]="!!record.trashedAt" (changed)="load()" />
      <app-record-links
        [recordId]="record.id"
        [outgoing]="record.links.outgoing"
        [incoming]="record.links.incoming"
        [readOnly]="!!record.trashedAt"
        (changed)="load()"
      />
      <app-record-history [recordId]="record.id" [revision]="record.revision" />
    } @else if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button small" (click)="load()">{{ 'common.retry' | t }}</button>
    } @else {
      <p role="status">{{ 'common.loading' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-m);
      overflow-wrap: anywhere;
    }

    h3,
    p {
      margin: 0;
    }

    h3 {
      font-size: var(--font-title);
    }

    .original-heading {
      color: var(--color-text-muted);
      font-family: var(--family-body);
      font-size: var(--font-small);
    }

    .tags {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }

    .original {
      white-space: pre-wrap;
    }

    a.button {
      justify-self: start;
    }

    app-record-files,
    app-record-tags,
    app-record-links,
    app-record-history {
      padding-block-start: var(--space-m);
      border-block-start: 1px solid var(--color-border);
    }
  `,
})
export class RecordDetailView {
  readonly id = input.required<string>();

  private readonly records = inject(Records);
  private readonly triage = inject(Triage);
  private readonly preferences = inject(Preferences);
  protected readonly dates = inject(Dates);
  private readonly selection = inject(Selection);
  private readonly actions = inject(Actions);
  protected readonly recordMenu = inject(RecordMenu);
  protected readonly purging = inject(Purging);
  protected readonly router = inject(Router);
  private readonly undo = inject(Undo);

  protected readonly record = signal<RecordDetail | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  protected readonly deferring = signal(false);
  protected readonly linking = signal(false);
  /** A title being typed, and what it was typed over. A reload must not take it away. */
  protected readonly edit = signal<{ base: string; value: string } | null>(null);
  protected readonly kind = kindKey;
  protected readonly mark = sensitivityKey;
  protected readonly source = sourceKey;
  protected readonly inInbox = computed(() => {
    const record = this.record();
    return !!record && !record.archivedAt && (record.inbox?.state === 'open' || record.inbox?.state === 'deferred');
  });
  protected readonly address = computed(() => {
    const text = this.record()?.capture?.text;
    return text ? webAddress(text) : null;
  });
  private latest = 0;

  constructor() {
    // What can be done with the record on screen can also be done from the palette and the keys.
    effect((onCleanup) => {
      const record = this.record();
      if (record) onCleanup(untracked(() => this.actions.offer(this.offered(record))));
    });
    effect(() => {
      this.id();
      untracked(() => {
        this.record.set(undefined);
        this.deferring.set(false);
        this.linking.set(false);
        this.edit.set(null);
        void this.load();
      });
    });
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic, id }) => {
        if (topic === 'resync' || (topic === 'record' && (!id || id === this.id()))) void this.load();
      });
  }

  protected async load(): Promise<void> {
    const attempt = ++this.latest;
    try {
      const record = await this.records.get(this.id());
      if (attempt !== this.latest) return;
      this.record.set(record);
      this.failure.set(null);
    } catch (error) {
      if (attempt !== this.latest) return;
      if (error instanceof ApiError && error.status === 404) {
        this.record.set(undefined);
        this.failure.set({ key: 'record.missing' });
      } else {
        this.failure.set(describe(error));
      }
    }
  }

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }

  protected file(): Promise<void> {
    return this.act((target) => this.triage.file(target));
  }

  protected reopen(): Promise<void> {
    return this.act((target) => this.triage.reopen(target));
  }

  protected defer(until: string | null): Promise<void> {
    return this.act((target, record) => this.triage.defer(target, until, record.inbox?.until ?? null));
  }

  protected convert(to: string): Promise<void> {
    // The title is often the next thing to change, so the record stays on screen.
    this.selection.keep(this.id());
    return this.act((target, record) => this.triage.convert(target, to, record.kind));
  }

  protected archive(): Promise<void> {
    return this.act((target) => this.triage.archive(target));
  }

  protected unarchive(): Promise<void> {
    return this.act((target) => this.triage.unarchive(target));
  }

  protected trash(): Promise<void> {
    return this.act((target) => this.triage.trash(target));
  }

  protected restore(): Promise<void> {
    return this.act((target) => this.triage.restore(target));
  }

  protected type(value: string): void {
    this.edit.update((edit) => ({ base: edit?.base ?? this.record()!.title, value }));
  }

  protected rename(event: Event): Promise<void> {
    event.preventDefault();
    const title = new FormData(event.target as HTMLFormElement).get('title') as string;
    if (!title.trim()) return Promise.resolve();
    const edit = this.edit();
    const current = this.record()?.title;
    // Renamed elsewhere while this was typed: say so, and replace it only if asked again.
    if (edit && current !== undefined && current !== edit.base && current !== title) {
      this.edit.set({ base: current, value: title });
      this.failure.set({ key: 'error.changedElsewhere' });
      return Promise.resolve();
    }

    return this.act(async (target) => {
      const done = await this.triage.rename(target, title);
      if (done) this.edit.set(null);
      return done;
    });
  }

  private offered(record: RecordDetail): Action[] {
    const offered = [
      action('record.menu', () => this.recordMenu.open(record.id)),
      action('record.copyLink', () => void copyRecordLink(record.id, this.undo)),
    ];
    if (record.trashedAt) return [...offered, action('record.restore', () => void this.restore())];
    if (record.note) {
      offered.push(action('record.openNote', () => void this.router.navigate(['/notes', record.id])));
    }

    if (this.inInbox()) offered.push(action('record.file', () => void this.file()));
    if (record.capture && record.kind === 'capture') {
      offered.push(
        action('record.toTask', () => void this.convert('task')),
        action('record.toNote', () => void this.convert('note')),
      );
    }

    offered.push(
      record.archivedAt
        ? action('record.unarchive', () => void this.unarchive())
        : action('record.archive', () => void this.archive()),
      action('record.trash', () => void this.trash()),
    );
    return offered;
  }

  /** Acts on the revision the owner is looking at, then reads what it became. */
  private async act(
    action: (target: { id: string; revision: number }, record: RecordDetail) => Promise<boolean>,
  ): Promise<void> {
    const record = this.record();
    if (!record || this.busy()) return;
    this.busy.set(true);
    try {
      await action({ id: record.id, revision: record.revision }, record);
      this.deferring.set(false);
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }
}
