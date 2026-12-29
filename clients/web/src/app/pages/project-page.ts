import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { hueOf } from '@omnethry/design';
import { ProjectInfo, ProjectMember } from '@omnethry/contracts/planning';
import { map } from 'rxjs';
import { ApiError, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { TranslatePipe } from '../core/i18n';
import { Planning } from '../core/planning';
import { PlanningChanges } from '../core/planning-changes';
import { kindKey, LookupItem, RecordDetail, Records } from '../core/records';
import { RecordMenu } from '../core/record-menu';
import { MenuButton } from '../shared/menu-button';
import { Icon } from '../shell/icon';
import { Selection } from '../core/selection';
import { Triage } from '../core/triage';
import { FormMessage } from '../shared/form-message';
import { LibraryTabs } from '../shared/library-tabs';
import { MarkdownView } from '../shared/markdown-view';
import { NewTaskDialog } from '../shared/new-task-dialog';
import { ProjectPanel } from '../shared/project-panel';
import { RecordPicker } from '../shared/record-picker';
import { TaskFacts } from '../shared/task-facts';

/** One project: what it is for, and what is in it, in the owner's order. */
@Component({
  selector: 'app-project-page',
  host: { class: 'page' },
  imports: [
    Icon,
    MenuButton,
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    FormMessage,
    LibraryTabs,
    MarkdownView,
    NewTaskDialog,
    ProjectPanel,
    RecordPicker,
    RouterLink,
    TaskFacts,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './project-page.html',
  styleUrl: './project-page.css',
})
export class ProjectPage {
  private readonly records = inject(Records);
  private readonly planning = inject(Planning);
  private readonly changes = inject(PlanningChanges);
  private readonly triage = inject(Triage);
  protected readonly hueOf = hueOf;
  protected readonly selection = inject(Selection);
  protected readonly recordMenu = inject(RecordMenu);
  protected readonly kind = kindKey;

  protected readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('id')!)), {
    requireSync: true,
  });
  protected readonly record = signal<RecordDetail | undefined>(undefined);
  protected readonly project = signal<ProjectInfo | undefined>(undefined);
  protected readonly members = signal<ProjectMember[] | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  protected readonly creating = signal(false);
  protected readonly adding = signal(false);
  private latest = 0;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => {
        this.record.set(undefined);
        this.project.set(undefined);
        this.members.set(undefined);
        void this.load();
      });
    });
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'resync') void this.load();
      });
  }

  protected async load(): Promise<void> {
    const attempt = ++this.latest;
    const id = this.id();
    try {
      const [record, planning, members] = await Promise.all([
        this.records.get(id),
        this.planning.record(id),
        this.planning.members(id),
      ]);
      if (attempt !== this.latest) return;
      this.record.set(record);
      this.project.set(planning.contents ?? undefined);
      this.members.set(members);
      this.failure.set(null);
    } catch (error) {
      if (attempt !== this.latest) return;
      const missing = error instanceof ApiError && error.status === 404;
      // Deleted or closed: what was shown goes with it.
      if (missing) {
        this.record.set(undefined);
        this.project.set(undefined);
        this.members.set(undefined);
      }
      this.failure.set(missing ? { key: 'record.missing' } : describe(error));
    }
  }

  /** Puts the member at `from` before the one now at `to`, or at the end. */
  protected move(from: number, to: number): void {
    const members = this.members()!;
    const item = members[from]!;
    const before = members[to];
    if (before === item) return;
    void this.act(() => this.order(item.id, before?.id ?? null));
  }

  protected dropped(event: CdkDragDrop<unknown>): void {
    const { previousIndex: from, currentIndex: to } = event;
    // Dropped further down, it goes before what follows the one it was dropped on.
    if (from !== to) this.move(from, to > from ? to + 1 : to);
  }

  protected remove(member: ProjectMember): void {
    void this.act(() => this.changes.assign(member.id, Number(member.revision), null, this.id()));
  }

  protected add(item: LookupItem): void {
    this.adding.set(false);
    void this.act(async () => {
      try {
        const [record, planning] = await Promise.all([this.records.get(item.id), this.planning.record(item.id)]);
        return await this.changes.assign(item.id, Number(record.revision), this.id(), planning.project?.id ?? null);
      } catch (error) {
        this.changes.failed(error);
        return false;
      }
    });
  }

  protected async trash(): Promise<void> {
    const record = this.record()!;
    await this.act(() => this.triage.trash({ id: record.id, revision: Number(record.revision) }));
  }

  private async order(itemId: string, beforeId: string | null): Promise<boolean> {
    // The order belongs to the project, so it is the project's revision that the change is against.
    const revision = Number(this.record()!.revision);
    return this.changes.order(this.id(), revision, itemId, beforeId);
  }

  private async act(change: () => Promise<boolean>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await change();
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }
}
