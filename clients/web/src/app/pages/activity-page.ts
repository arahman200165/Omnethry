import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MessageKey } from '@omnethry/design';
import { describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { History, HistoryDevice, HistoryEntry, HistoryFilter } from '../core/history';
import { translate, TranslatePipe } from '../core/i18n';
import { FormMessage } from '../shared/form-message';
import { HistoryList } from '../shared/history-list';

/** The actions, grouped as an owner would look for them. */
const groups: Record<string, { label: MessageKey; actions: string[] }> = {
  created: { label: 'activity.created', actions: ['capture.create', 'note.create'] },
  edited: {
    label: 'activity.edited',
    actions: ['note.save', 'note.save_version', 'note.restore', 'record.rename', 'record.convert'],
  },
  inbox: { label: 'activity.inbox', actions: ['inbox.file', 'inbox.reopen', 'inbox.defer', 'inbox.undefer'] },
  organised: {
    label: 'activity.organised',
    actions: [
      'record.tag',
      'record.untag',
      'record.retag',
      'relation.add',
      'relation.remove',
      'record.set_sensitivity',
    ],
  },
  removed: {
    label: 'activity.removed',
    actions: ['record.archive', 'record.unarchive', 'record.trash', 'record.restore'],
  },
};

/** Everything that happened to any record, with filters by day, kind, action and device. */
@Component({
  selector: 'app-activity-page',
  imports: [FormMessage, HistoryList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="panel filters" (submit)="$event.preventDefault()">
      <div class="field">
        <label for="activity-from">{{ 'activity.from' | t }}</label>
        <div class="control">
          <input #from id="activity-from" type="date" (change)="set({ from: from.value })" />
        </div>
      </div>
      <div class="field">
        <label for="activity-to">{{ 'activity.to' | t }}</label>
        <div class="control">
          <input #to id="activity-to" type="date" (change)="set({ to: to.value })" />
        </div>
      </div>
      <div class="field">
        <label for="activity-kind">{{ 'activity.kind' | t }}</label>
        <div class="control">
          <select #kind id="activity-kind" (change)="set({ kind: kind.value ? [kind.value] : undefined })">
            <option value="">{{ 'activity.any' | t }}</option>
            <option value="capture">{{ 'record.kind.capture' | t }}</option>
            <option value="note">{{ 'record.kind.note' | t }}</option>
            <option value="task">{{ 'record.kind.task' | t }}</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label for="activity-action">{{ 'activity.action' | t }}</label>
        <div class="control">
          <select #action id="activity-action" (change)="act(action.value)">
            <option value="">{{ 'activity.any' | t }}</option>
            @for (group of actionGroups; track group[0]) {
              <option [value]="group[0]">{{ group[1].label | t }}</option>
            }
          </select>
        </div>
      </div>
      <div class="field">
        <label for="activity-device">{{ 'activity.device' | t }}</label>
        <div class="control">
          <select #device id="activity-device" (change)="set({ device: device.value || undefined })">
            <option value="">{{ 'activity.any' | t }}</option>
            @for (item of devices(); track item.id) {
              <option [value]="item.id">{{ name(item) }}</option>
            }
          </select>
        </div>
      </div>
    </form>

    @if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button" (click)="read()">{{ 'common.retry' | t }}</button>
    }
    @if (entries(); as entries) {
      @if (entries.length === 0) {
        <p>{{ 'activity.empty' | t }}</p>
      } @else {
        <app-history-list [entries]="entries" />
        @if (cursor()) {
          <button type="button" class="button" [disabled]="busy()" (click)="more()">{{ 'list.loadMore' | t }}</button>
        }
      }
    } @else if (!failure()) {
      <p role="status">{{ 'common.loading' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-l);
    }

    .filters {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
      gap: var(--space-m);
    }
  `,
})
export class ActivityPage {
  private readonly history = inject(History);
  protected readonly actionGroups = Object.entries(groups);
  protected readonly entries = signal<HistoryEntry[] | undefined>(undefined);
  protected readonly devices = signal<HistoryDevice[]>([]);
  protected readonly cursor = signal<string | null>(null);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  private filter: HistoryFilter = {};
  private latest = 0;

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'resync') void this.read();
      });
    void this.read();
    this.history.devices().then(
      (devices) => this.devices.set(devices),
      () => undefined,
    );
  }

  protected name(device: HistoryDevice): string {
    if (device.type === 'browser') return translate('history.device.browser');
    return device.name ?? translate('history.device.phone');
  }

  protected act(group: string): void {
    this.set({ action: groups[group]?.actions });
  }

  protected set(patch: HistoryFilter): void {
    this.filter = { ...this.filter, ...patch };
    // An emptied date asks for nothing.
    if (!this.filter.from) delete this.filter.from;
    if (!this.filter.to) delete this.filter.to;
    this.entries.set(undefined);
    void this.read();
  }

  protected async read(): Promise<void> {
    const attempt = ++this.latest;
    try {
      const page = await this.history.all(this.filter);
      if (attempt !== this.latest) return;
      this.entries.set(page.items);
      this.cursor.set(page.nextCursor ?? null);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }

  protected async more(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor || this.busy()) return;
    const attempt = ++this.latest;
    this.busy.set(true);
    try {
      const page = await this.history.all(this.filter, cursor);
      if (attempt !== this.latest) return;
      this.entries.update((entries) => [...(entries ?? []), ...page.items]);
      this.cursor.set(page.nextCursor ?? null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }
}
