import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { ended, ProjectSummary } from '@omnethry/contracts/planning';
import { ApiError, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { Dates } from '../core/dates';
import { translate, TranslatePipe } from '../core/i18n';
import { Lenses } from '../core/lens';
import { Planning, projectStatusKey } from '../core/planning';
import { Session } from '../core/session';
import { FormMessage } from '../shared/form-message';
import { LibraryTabs } from '../shared/library-tabs';
import { Modal } from '../shared/modal';

/** The owner's projects, by title. */
@Component({
  selector: 'app-projects-page',
  imports: [FormMessage, LibraryTabs, Modal, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-library-tabs />
    <div class="toolbar">
      <button type="button" class="button primary" aria-haspopup="dialog" (click)="creating.set(true)">
        {{ 'project.new' | t }}
      </button>
      <label class="check">
        <input #all type="checkbox" [checked]="showEnded()" (change)="showEnded.set(all.checked)" />
        {{ 'project.showEnded' | t }}
      </label>
    </div>

    @if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
    }
    @if (projects(); as all) {
      @if (shown().length === 0) {
        <p>{{ (all.length ? 'project.emptyShown' : 'project.empty') | t }}</p>
      } @else {
        <ul>
          @for (project of shown(); track project.id) {
            <li>
              <a [routerLink]="['/library/projects', project.id]" [queryParams]="{ item: null }">
                <strong dir="auto">{{ project.title }}</strong>
                <span class="meta">
                  <span class="badge">{{ statusKey(project.status) | t }}</span>
                  @if (project.archived) {
                    <span class="badge">{{ 'record.archivedState' | t }}</span>
                  }
                  <span>{{
                    'project.countsShort' | t: { open: +project.openCount, waiting: +project.waitingCount }
                  }}</span>
                  @if (project.targetDate) {
                    <span>{{ 'project.targetOn' | t: { date: dates.day(project.targetDate) } }}</span>
                  }
                </span>
              </a>
            </li>
          }
        </ul>
      }
    } @else if (!failure()) {
      <p role="status">{{ 'common.loading' | t }}</p>
    }

    @if (creating()) {
      <app-modal [heading]="heading" (dismissed)="creating.set(false)">
        <form class="form" novalidate (submit)="create($event, title.value, outcome.value)">
          <div class="field">
            <label for="new-project-title">{{ 'record.title' | t }}</label>
            <div class="control">
              <input
                #title
                id="new-project-title"
                data-autofocus
                dir="auto"
                maxlength="500"
                autocomplete="off"
                [attr.aria-invalid]="missing()"
                (input)="missing.set(false)"
              />
            </div>
            @if (missing()) {
              <p class="error" role="alert">{{ 'error.required' | t }}</p>
            }
          </div>
          <div class="field">
            <label for="new-project-outcome">{{ 'project.outcome' | t }}</label>
            <div class="control">
              <textarea #outcome id="new-project-outcome" rows="3" dir="auto" maxlength="2000"></textarea>
            </div>
            <p class="hint">{{ 'project.outcomeHint' | t }}</p>
          </div>
          <app-form-message [message]="refused()" />
          <div class="actions">
            <button type="submit" class="button primary" [disabled]="busy()">{{ 'task.create' | t }}</button>
            <button type="button" class="button" (click)="creating.set(false)">{{ 'common.cancel' | t }}</button>
          </div>
        </form>
      </app-modal>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-m);
      max-inline-size: 48rem;
    }

    p {
      margin: 0;
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-m);
    }

    li {
      border-block-end: 1px solid var(--color-border);
    }

    li a {
      display: grid;
      gap: var(--space-xs);
      padding: var(--space-s);
      color: var(--color-text);
      text-decoration: none;
      overflow-wrap: anywhere;
    }

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-s);
      color: var(--color-text-muted);
      font-size: var(--font-small);
    }

    :host > .button {
      justify-self: start;
    }
  `,
})
export class ProjectsPage {
  private readonly planning = inject(Planning);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly lenses = inject(Lenses);
  protected readonly dates = inject(Dates);
  protected readonly statusKey = projectStatusKey;
  protected readonly heading = translate('project.new');

  protected readonly projects = signal<ProjectSummary[] | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly showEnded = signal(false);
  protected readonly creating = signal(false);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly refused = signal<Message | null>(null);
  protected readonly shown = computed(() =>
    (this.projects() ?? []).filter((project) => this.showEnded() || (!project.archived && !ended(project.status))),
  );
  /** The same until a project has been made, so that trying again cannot make two. */
  private next = { id: crypto.randomUUID(), editorId: crypto.randomUUID() };

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'resync') void this.load();
      });
    void this.load();
  }

  protected async load(): Promise<void> {
    try {
      this.projects.set(await this.planning.projects());
      this.failure.set(null);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected async create(event: Event, title: string, outcome: string): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    if (!title.trim()) return this.missing.set(true);
    this.busy.set(true);
    const { id, editorId } = this.next;
    try {
      await this.session.command(
        'project.create',
        { title: title.trim(), editorId, outcome, body: '', tags: this.lenses.newTags() },
        { subjectId: id },
      );
      this.next = { id: crypto.randomUUID(), editorId: crypto.randomUUID() };
      this.creating.set(false);
      void this.router.navigate(['/library/projects', id]);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'auth.cancelled')) this.refused.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }
}
