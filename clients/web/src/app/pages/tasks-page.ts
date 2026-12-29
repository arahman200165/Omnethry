import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { hueOf } from '@omnethry/design';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { finished, priorities, ProjectSummary, taskFilter, TaskState, taskStates } from '@omnethry/contracts/planning';
import type { SearchItem, SearchRequest } from '@omnethry/contracts/search';
import { Changes } from '../core/changes';
import { translate, TranslatePipe } from '../core/i18n';
import { choosable, Planning, priorityKey, projectName, statusKey } from '../core/planning';
import { BulkAction, BulkRecord, BulkValues, PlanningChanges } from '../core/planning-changes';
import { bulkLimit } from '../core/records';
import { RecordMenu } from '../core/record-menu';
import { MenuButton } from '../shared/menu-button';
import { Selection } from '../core/selection';
import { TaskSearch } from '../core/task-search';
import { TaskGroup, TasksView } from '../core/tasks-view';
import { FormMessage } from '../shared/form-message';
import { LibraryTabs } from '../shared/library-tabs';
import { Modal } from '../shared/modal';
import { NewTaskDialog } from '../shared/new-task-dialog';
import { TaskBoard } from '../shared/task-board';
import { TaskFacts } from '../shared/task-facts';

/** What a bulk change is about to do, to the tasks as they were when the owner asked to see it. */
interface Preview {
  action: BulkAction;
  items: SearchItem[];
}

const previewKeys = {
  project: 'bulk.previewProject',
  status: 'bulk.previewStatus',
  priority: 'bulk.previewPriority',
  planned: 'bulk.previewPlanned',
} as const;

/** The owner's tasks, as a list or as a board. */
@Component({
  selector: 'app-tasks-page',
  host: { class: 'page' },
  imports: [
    FormMessage,
    LibraryTabs,
    MenuButton,
    Modal,
    NewTaskDialog,
    RouterLink,
    TaskBoard,
    TaskFacts,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tasks-page.html',
  styleUrl: './tasks-page.css',
})
export class TasksPage {
  private readonly planning = inject(Planning);
  private readonly changes = inject(PlanningChanges);
  protected readonly view = inject(TasksView);
  protected readonly selection = inject(Selection);
  protected readonly recordMenu = inject(RecordMenu);
  protected readonly list = new TaskSearch();

  protected readonly projects = signal<ProjectSummary[]>([]);
  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly preview = signal<Preview | null>(null);
  protected readonly applying = signal(false);
  protected readonly creating = signal(false);

  protected readonly limit = bulkLimit;
  protected readonly priorities = priorities;
  protected readonly states = taskStates;
  protected readonly statusKey = statusKey;
  protected readonly priorityKey = priorityKey;
  protected readonly projectName = projectName;
  protected readonly groupings: TaskGroup[] = ['status', 'priority', 'project', 'none'];

  /** Those that can be given a task. */
  protected readonly open = computed(() => choosable(this.projects()));
  protected readonly selected = computed(() => (this.list.items() ?? []).filter((item) => this.checked().has(item.id)));
  protected readonly allChecked = computed(() => {
    const items = this.list.items() ?? [];
    return items.length > 0 && this.selected().length === Math.min(items.length, bulkLimit);
  });
  protected readonly groups = computed(() => {
    const groups: { name: string | null; items: SearchItem[] }[] = [];
    for (const item of this.list.items() ?? []) {
      const name = this.view.group() === 'none' ? null : this.heading(item.group ?? '');
      const last = groups[groups.length - 1];
      if (last && last.name === name) last.items.push(item);
      else groups.push({ name, items: [item] });
    }
    return groups;
  });

  constructor() {
    effect(() => {
      if (this.view.layout() !== 'list') return;
      const request = this.request();
      untracked(() => {
        this.checked.set(new Set());
        void this.list.show(request);
      });
    });
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'resync') void this.readProjects();
      });
    void this.readProjects();
  }

  private request(): SearchRequest {
    return {
      filter: taskFilter({
        finished: this.view.finished(),
        onHold: this.view.onHold(),
        project: this.view.project() || undefined,
      }),
      sort: 'priority',
      group: this.view.group(),
      literal: false,
      includeRestricted: true,
    };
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

  protected hue(item: SearchItem): string | null {
    return item.plan?.projectId ? hueOf(item.plan.projectId) : null;
  }

  protected done(item: SearchItem): boolean {
    return finished((item.plan?.status ?? 'open') as TaskState);
  }

  protected async finish(item: SearchItem): Promise<void> {
    await this.changes.status(
      {
        id: item.id,
        revision: Number(item.revision),
        status: (item.plan?.status ?? 'open') as TaskState,
        waitingReason: item.plan?.note,
      },
      this.done(item) ? 'open' : 'done',
    );
    await this.list.reload();
  }

  protected heading(preview: Preview): string;
  protected heading(group: string): string;
  protected heading(value: Preview | string): string {
    if (typeof value !== 'string') return translate(previewKeys[value.action], { count: value.items.length });
    if (this.view.group() === 'status') return translate(statusKey(value as TaskState));
    if (this.view.group() === 'priority') {
      return value === 'none' || !value ? translate('search.noPriority') : translate(priorityKey(+value.slice(1)));
    }
    return value || translate('search.noProject');
  }

  protected showPreview(action: BulkAction): void {
    this.preview.set({ action, items: this.selected() });
  }

  protected async apply(event: Event): Promise<void> {
    event.preventDefault();
    const value = (new FormData(event.target as HTMLFormElement).get('value') as string | null) ?? '';
    const preview = this.preview();
    if (!preview || this.applying()) return;
    const values: BulkValues = {
      project: { projectId: value || null },
      status: { status: value as TaskState },
      priority: { priority: value ? +value : null },
      planned: { planned: value || null },
    }[preview.action];
    const records: BulkRecord[] = preview.items.map((item) => ({
      id: item.id,
      revision: Number(item.revision),
      status: item.plan?.status as TaskState | undefined,
      waitingReason: item.plan?.note,
      priority: item.plan?.priority === null ? null : Number(item.plan?.priority) || null,
      planned: item.plan?.planned,
    }));
    this.applying.set(true);
    // Closed first, since a status may ask a question of its own.
    this.preview.set(null);
    const done = await this.changes.bulk(preview.action, records, values);
    this.applying.set(false);
    if (done) this.checked.set(new Set());
    await this.list.reload();
  }

  private async readProjects(): Promise<void> {
    try {
      this.projects.set(await this.planning.projects());
    } catch {
      // The project filter shows what it had; the list says when the host is out of reach.
    }
  }
}
