import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ProjectSummary } from '@omnethry/contracts/planning';
import { hueOf, IconName, MessageKey } from '@omnethry/design';
import { Changes } from '../core/changes';
import { DueQueue } from '../core/due-queue';
import { TranslatePipe } from '../core/i18n';
import { choosable, Planning } from '../core/planning';
import { Records } from '../core/records';
import { Icon } from './icon';

/** How many projects the sidebar lists before it points to the rest. */
const listed = 8;
const counted = 100;

/** The destinations, how much waits in two of them, and the projects in progress. */
@Component({
  selector: 'app-sidebar',
  imports: [Icon, RouterLink, RouterLinkActive, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
})
export class Sidebar {
  private readonly records = inject(Records);
  private readonly planning = inject(Planning);
  protected readonly due = inject(DueQueue);

  protected readonly items: readonly { path: string; label: MessageKey; icon: IconName }[] = [
    { path: '/today', label: 'nav.today', icon: 'today' },
    { path: '/inbox', label: 'nav.inbox', icon: 'inbox' },
    { path: '/library', label: 'nav.library', icon: 'library' },
    { path: '/more', label: 'nav.more', icon: 'more' },
  ];

  /** Zero until the host has said. Capped, with a plus, past what one page holds. */
  protected readonly inbox = signal({ count: 0, more: false });
  private readonly all = signal<ProjectSummary[]>([]);
  protected readonly projects = computed(() =>
    choosable(this.all())
      .slice(0, listed)
      .map((project) => ({ ...project, hue: hueOf(project.id) })),
  );
  protected readonly others = computed(() => choosable(this.all()).length - this.projects().length);
  private latest = 0;

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'planning' || topic === 'resync') this.load();
      });
    this.load();
  }

  /** Both are a help, not the content, so a failure to read them leaves what was there. */
  private load(): void {
    const attempt = ++this.latest;
    this.records.page('inbox', undefined, counted).then(
      (page) => {
        if (attempt === this.latest) this.inbox.set({ count: page.items.length, more: !!page.nextCursor });
      },
      () => undefined,
    );
    this.planning.projects().then(
      (projects) => {
        if (attempt === this.latest) this.all.set(projects);
      },
      () => undefined,
    );
  }
}
