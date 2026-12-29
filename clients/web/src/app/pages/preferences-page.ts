import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ApiError, describe, Message } from '../core/api';
import { FormState } from '../core/form-state';
import { TranslatePipe } from '../core/i18n';
import { PreferenceOptions, Preferences, PreferencesValues, PreferencesView } from '../core/preferences';
import { Session } from '../core/session';
import { FormMessage } from '../shared/form-message';
import { PreferencesForm } from '../shared/preferences-form';
import { WorkingHoursSettings } from '../shared/working-hours';

@Component({
  selector: 'app-preferences-page',
  host: { class: 'page narrow' },
  imports: [FormMessage, PreferencesForm, TranslatePipe, WorkingHoursSettings],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loaded(); as loaded) {
      <div class="panel stack">
        <app-preferences-form
          [initial]="loaded.view.values"
          [options]="loaded.options"
          submitLabel="preferences.save"
          [busy]="state.busy()"
          [message]="conflict() ? { key: 'preferences.conflict' } : state.message()"
          [errors]="state.fields()"
          (save)="save($event, loaded.view.revision)"
        />
        @if (conflict()) {
          <button type="button" class="button" (click)="load()">{{ 'preferences.reload' | t }}</button>
        }
        <p role="status">
          @if (saved()) {
            {{ 'preferences.saved' | t }}
          }
        </p>
      </div>
    } @else if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
    } @else {
      <p role="status">{{ 'common.loading' | t }}</p>
    }
    <app-working-hours id="hours" />
  `,
  styleUrl: './settings-page.css',
})
export class PreferencesPage {
  private readonly session = inject(Session);
  private readonly preferences = inject(Preferences);
  private readonly form = viewChild(PreferencesForm);
  // One ID for one change, so that pressing Save again after a lost reply cannot apply it twice.
  private pending: { id: string; at: string; content: string } | undefined;

  protected readonly state = new FormState();
  protected readonly loaded = signal<{ view: PreferencesView; options: PreferenceOptions } | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly conflict = signal(false);
  protected readonly saved = signal(false);

  constructor() {
    void this.load();
    effect(() => {
      const latest = this.preferences.view();
      // A save in progress settles what is on screen itself.
      if (!this.state.busy()) untracked(() => this.follow(latest));
    });
  }

  protected async load(): Promise<void> {
    this.failure.set(null);
    this.loaded.set(undefined);
    this.conflict.set(false);
    try {
      const [view, options] = await Promise.all([this.preferences.load(), this.preferences.options()]);
      this.loaded.set({ view, options });
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected async save(values: PreferencesValues, revision: number): Promise<void> {
    const content = JSON.stringify([values, revision]);
    if (this.pending?.content !== content) {
      this.pending = { id: crypto.randomUUID(), at: new Date().toISOString(), content };
    }
    const { id: commandId, at: occurredAt } = this.pending;

    this.saved.set(false);
    await this.state.run(async () => {
      try {
        await this.session.command('preferences.update', values, {
          expectedRevision: revision,
          commandId,
          occurredAt,
        });
      } catch (error) {
        if (error instanceof ApiError && error.code === 'revision_conflict') this.conflict.set(true);
        throw error;
      }

      const view = await this.preferences.load();
      this.loaded.update((loaded) => loaded && { ...loaded, view });
      this.pending = undefined;
      this.conflict.set(false);
      this.saved.set(true);
    });
  }

  /** Takes up a change made elsewhere, unless that would throw away an unsaved edit. */
  private follow(latest: PreferencesView | undefined): void {
    const loaded = this.loaded();
    if (!latest || !loaded || latest.revision <= loaded.view.revision) return;

    const draft = this.form()?.draft();
    if (draft && !same(draft, loaded.view.values) && !same(draft, latest.values)) {
      this.conflict.set(true);
      return;
    }

    this.loaded.set({ ...loaded, view: latest });
    this.conflict.set(false);
    this.saved.set(false);
  }
}

function same(a: PreferencesValues, b: PreferencesValues): boolean {
  return (Object.keys(a) as (keyof PreferencesValues)[]).every((key) => a[key] === b[key]);
}
