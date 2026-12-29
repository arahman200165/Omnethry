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
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { hueOf, isMessageKey, MessageKey } from '@omnethry/design';
import {
  columnNames,
  Criteria,
  criteriaOf,
  definitionOf,
  groupings,
  requestOf,
  SavedView,
  SearchItem,
  SearchPage,
  sorts,
  sourceMessage,
  ViewColumn,
} from '@omnethry/contracts/search';
import { map } from 'rxjs';
import { ApiError, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { translate, TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { PasswordPrompt } from '../core/password-prompt';
import { RecentSearches } from '../core/recent-searches';
import { kindKey, recordIcon, Records, TagInfo } from '../core/records';
import { Planning, priorityKey, projectStatusKey, statusKey } from '../core/planning';
import { ProjectState, ProjectSummary, TaskState } from '@omnethry/contracts/planning';
import { Search } from '../core/search';
import { SearchState } from '../core/search-state';
import { RecordMenu } from '../core/record-menu';
import { MenuButton } from '../shared/menu-button';
import { Icon } from '../shell/icon';
import { Selection } from '../core/selection';
import { Session } from '../core/session';
import { Excerpt } from '../shared/excerpt';
import { FilterBuilder } from '../shared/filter-builder';
import { FormMessage } from '../shared/form-message';
import { LibraryTabs } from '../shared/library-tabs';
import { Facts, TaskFacts } from '../shared/task-facts';
import { Modal } from '../shared/modal';

interface Group {
  name: string | null;
  items: SearchItem[];
}

/** Finding records, and keeping a search as a view to come back to. */
@Component({
  selector: 'app-search-page',
  host: { class: 'page' },
  imports: [
    Icon,
    MenuButton,
    Excerpt,
    FilterBuilder,
    FormMessage,
    LibraryTabs,
    Modal,
    RouterLink,
    RouterLinkActive,
    TaskFacts,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './search-page.html',
  styleUrl: './search-page.css',
})
export class SearchView {
  private readonly search = inject(Search);
  private readonly records = inject(Records);
  private readonly planning = inject(Planning);
  private readonly router = inject(Router);
  private readonly preferences = inject(Preferences);
  protected readonly state = inject(SearchState);
  private readonly prompt = inject(PasswordPrompt);
  private readonly session = inject(Session);
  protected readonly recent = inject(RecentSearches);
  protected readonly selection = inject(Selection);
  protected readonly recordMenu = inject(RecordMenu);

  /** The saved view in the address, if there is one. Addresses hold its ID and nothing else. */
  protected readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('id'))), {
    initialValue: null,
  });

  protected readonly sorts = sorts;
  protected readonly groupings = groupings;
  protected readonly columnNames = columnNames;
  protected readonly kind = kindKey;

  protected readonly page = signal<SearchPage | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  protected readonly views = signal<SavedView[]>([]);
  protected readonly viewsRead = signal(false);
  protected readonly tags = signal<TagInfo[]>([]);
  protected readonly projects = signal<ProjectSummary[]>([]);
  /** Asking for the name of a view to save as, or to rename. */
  protected readonly naming = signal<'new' | 'rename' | null>(null);
  protected readonly deleting = signal(false);

  protected readonly view = computed(() => this.views().find((view) => view.id === this.id()) ?? null);
  protected readonly changedView = computed(() => {
    const definition = this.view()?.definition;
    return (
      !!definition &&
      JSON.stringify(definitionOf(this.state.criteria())) !== JSON.stringify(definitionOf(criteriaOf(definition)))
    );
  });
  /** What is shown, under its headings, with what the view pins on top. */
  protected readonly groups = computed<Group[]>(() => {
    const page = this.page();
    const items = page?.items ?? [];
    const pinned = page?.pinned?.length ? [{ name: translate('search.pinned'), items: page.pinned }] : [];
    if (this.state.criteria().group === 'none') return [...pinned, { name: null, items }];
    const groups: Group[] = [];
    for (const item of items) {
      const name = this.heading(item.group ?? '');
      const last = groups[groups.length - 1];
      if (last?.name === name) last.items.push(item);
      else groups.push({ name, items: [item] });
    }
    return [...pinned, ...groups];
  });

  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest = 0;
  private loaded: string | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'views' || topic === 'resync') void this.readViews();
        if (topic === 'tags' || topic === 'resync') void this.readTags();
        if (topic === 'record' || topic === 'resync') void this.readProjects();
        if (topic === 'record' || topic === 'tags' || topic === 'search' || topic === 'resync') this.later(400);
      });
    void this.readViews();
    void this.readTags();
    void this.readProjects();

    // Opening a view puts what it holds in place, once; after that the owner may change it.
    effect(() => {
      const view = this.view();
      const id = this.id();
      untracked(() => this.open(id, view));
    });
    effect(() => {
      this.state.criteria();
      this.state.includeRestricted();
      untracked(() => this.later(250));
    });
  }

  protected change(patch: Partial<Criteria>): void {
    this.state.change(patch);
  }

  /** Restricted records are shown first, if they are not already. */
  protected async includeRestricted(box: HTMLInputElement): Promise<void> {
    if (box.checked && !this.session.report()?.protectedUntil && !(await this.prompt.ask('open'))) {
      box.checked = false;
    }

    this.state.includeRestricted.set(box.checked);
  }

  /** What was typed while looking for restricted records is not kept. */
  private remember(query: string): void {
    if (!this.state.includeRestricted()) this.recent.add(query);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    this.remember(this.state.criteria().query);
    void this.run();
  }

  protected column(name: ViewColumn, on: boolean): void {
    const columns = this.state.criteria().columns;
    this.change({ columns: columnNames.filter((other) => (other === name ? on : columns.includes(other))) });
  }

  protected shows(name: ViewColumn): boolean {
    return this.state.criteria().columns.includes(name);
  }

  protected readonly hueOf = hueOf;

  protected readonly icon = recordIcon;

  protected pinned(id: string): boolean {
    return this.state.criteria().pinned.includes(id);
  }

  protected pin(id: string): void {
    const pinned = this.state.criteria().pinned;
    this.change({ pinned: this.pinned(id) ? pinned.filter((other) => other !== id) : [...pinned, id] });
  }

  protected chooseRecent(query: string): void {
    this.change({ query });
    this.remember(query);
  }

  protected reset(): void {
    this.state.clear();
    this.loaded = null;
    void this.router.navigate(['/library/search']);
  }

  protected async more(): Promise<void> {
    const page = this.page();
    if (!page?.nextCursor || this.busy()) return;
    const attempt = ++this.latest;
    this.busy.set(true);
    try {
      const next = await this.search.search(
        requestOf(this.state.criteria(), this.state.includeRestricted(), page.nextCursor),
      );
      if (attempt !== this.latest) return;
      const known = new Set(page.items.map((item) => item.id));
      this.page.set({
        ...next,
        pinned: page.pinned,
        items: [...page.items, ...next.items.filter((i) => !known.has(i.id))],
      });
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describeSearch(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async saveNamed(event: Event, name: string): Promise<void> {
    event.preventDefault();
    const naming = this.naming();
    if (!naming || !name.trim()) return;
    const view = this.view();
    this.naming.set(null);
    if (naming === 'rename' && view?.definition) {
      // A new name only: what the view holds stays as saved.
      await this.command('view.save', { name, definition: view.definition }, view.id, view.revision);
      return;
    }

    const id = crypto.randomUUID();
    const definition = definitionOf(this.state.criteria());
    if (await this.command('view.create', { name, definition }, id)) {
      this.loaded = id;
      this.state.viewId.set(id);
      void this.router.navigate(['/library/views', id]);
    }
  }

  protected async save(): Promise<void> {
    const view = this.view();
    if (!view) return;
    const definition = definitionOf(this.state.criteria());
    await this.command('view.save', { name: view.name, definition }, view.id, view.revision);
  }

  protected async remove(): Promise<void> {
    const view = this.view();
    this.deleting.set(false);
    if (view && (await this.command('view.delete', {}, view.id, view.revision))) {
      void this.router.navigate(['/library/search']);
    }
  }

  protected heading(group: string): string {
    switch (this.state.criteria().group) {
      case 'kind':
        return translate(kindKey(group));
      case 'state':
        return translate(`filter.value.state.${group}` as MessageKey);
      case 'tag':
        return group || translate('search.untagged');
      case 'status':
        return group ? this.statusLabel(group) : translate('record.kind.other');
      case 'priority':
        return group === 'none' || !group ? translate('search.noPriority') : translate(priorityKey(+group.slice(1)));
      case 'project':
        return group || translate('search.noProject');
      case 'month': {
        const region = this.preferences.view()?.values.region;
        return new Intl.DateTimeFormat(region, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
          new Date(`${group}-01T00:00:00Z`),
        );
      }
      default:
        return group;
    }
  }

  protected matched(item: SearchItem): string {
    const key = `search.match.${item.match}`;
    return isMessageKey(key) ? translate(key) : '';
  }

  protected stateName(item: SearchItem): string {
    return translate(`filter.value.state.${item.state}` as MessageKey);
  }

  /** What the chosen columns show of a task or project, if the record has any of it. */
  protected planFacts(item: SearchItem): Facts | null {
    const plan = item.plan;
    if (!plan) return null;
    const facts: Facts = {
      priority: this.shows('priority') && plan.priority ? Number(plan.priority) : null,
      estimateMinutes: this.shows('estimate') && plan.estimateMinutes ? Number(plan.estimateMinutes) : null,
      due: this.shows('due') ? plan.due : null,
      planned: this.shows('planned') ? plan.planned : null,
      projectTitle: this.shows('project') ? plan.projectTitle : null,
    };
    return Object.values(facts).some(Boolean) ? facts : null;
  }

  protected statusName(item: SearchItem): string {
    const status = item.plan?.status;
    return this.shows('status') && status ? this.statusLabel(status) : '';
  }

  protected sourceName(source: string): string {
    const key = sourceMessage(source);
    return isMessageKey(key) ? translate(key) : source;
  }

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }

  private open(id: string | null, view: SavedView | null): void {
    if (!id) {
      this.loaded = null;
      this.state.viewId.set(null);
      return;
    }

    if (!view?.definition || this.loaded === id) return;
    this.loaded = id;
    // Coming back to a view that was being changed keeps the changes.
    if (this.state.viewId() === id) return;
    this.state.viewId.set(id);
    this.state.includeRestricted.set(false);
    this.state.criteria.set(criteriaOf(view.definition));
  }

  private later(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  private async run(): Promise<void> {
    clearTimeout(this.timer);
    // A view that cannot be read shows nothing rather than everything.
    if (this.id() && !this.view()?.definition) {
      this.page.set(undefined);
      return;
    }

    const attempt = ++this.latest;
    const shown = this.page()?.items.length ?? 0;
    try {
      const request = requestOf(this.state.criteria(), this.state.includeRestricted());
      const page = await this.search.search(shown > 50 ? { ...request, limit: Math.min(shown, 100) } : request);
      if (attempt !== this.latest) return;
      this.page.set(page);
      this.failure.set(null);
    } catch (error) {
      if (attempt !== this.latest) return;
      this.page.set(undefined);
      this.failure.set(describeSearch(error));
    }
  }

  private async command(
    type: string,
    payload: object,
    subjectId: string,
    revision?: number | string,
  ): Promise<boolean> {
    try {
      await this.session.command(type, payload, {
        subjectId,
        expectedRevision: revision === undefined ? undefined : Number(revision),
      });
      await this.readViews();
      return true;
    } catch (error) {
      this.failure.set(describeSearch(error));
      await this.readViews();
      return false;
    }
  }

  private async readViews(): Promise<void> {
    try {
      this.views.set(await this.search.views());
      this.viewsRead.set(true);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  private statusLabel(status: string): string {
    // A project has states of its own; where the names meet, they read the same.
    return status === 'active' || status === 'onHold' || status === 'completed'
      ? translate(projectStatusKey(status as ProjectState))
      : translate(statusKey(status as TaskState));
  }

  private async readProjects(): Promise<void> {
    try {
      this.projects.set(await this.planning.projects());
    } catch {
      // The project filter offers none; the search itself says when the host is out of reach.
    }
  }

  private async readTags(): Promise<void> {
    try {
      this.tags.set(await this.records.tags());
    } catch {
      // The tag filter shows none; the search itself says when the host is out of reach.
    }
  }
}

/** A refused search says what was wrong with what was asked. */
function describeSearch(error: unknown): Message {
  if (error instanceof ApiError) {
    const code = error.fields['query']?.[0] ?? error.fields['filter']?.[0] ?? error.code;
    const key = `search.error.${code}`;
    if (isMessageKey(key)) return { key };
  }
  return describe(error);
}
