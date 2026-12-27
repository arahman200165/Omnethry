import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { SearchIndexStatus } from '@omnethry/contracts/search';
import { Search } from '../core/search';
import { Session } from '../core/session';
import { FormMessage } from '../shared/form-message';

/** How old the search index is, and building it again. Search keeps working while it is built. */
@Component({
  selector: 'app-system-page',
  imports: [FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel stack" aria-labelledby="index-title">
      <h2 id="index-title">{{ 'index.title' | t }}</h2>
      @if (status(); as status) {
        <p role="status">
          @if (status.building) {
            {{ 'index.building' | t }}
          } @else if (status.failed) {
            {{ 'index.failed' | t }}
          } @else if (status.builtAt) {
            {{ 'index.built' | t: { when: format(status.builtAt), count: +status.records } }}
          } @else {
            {{ 'index.never' | t }}
          }
        </p>
        <p class="hint">{{ 'index.explain' | t }}</p>
        <button type="button" class="button" [disabled]="status.building || busy()" (click)="rebuild()">
          {{ 'index.rebuild' | t }}
        </button>
      }
      <app-form-message [message]="failure()" />
    </section>
  `,
  styles: `
    h2,
    p {
      margin: 0;
    }

    h2 {
      font-size: var(--font-title);
    }

    button {
      justify-self: start;
    }
  `,
})
export class SystemPage {
  private readonly search = inject(Search);
  private readonly session = inject(Session);
  private readonly preferences = inject(Preferences);
  protected readonly status = signal<SearchIndexStatus | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'search' || topic === 'resync') void this.read();
      });
    void this.read();
  }

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }

  protected async rebuild(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.command('search.rebuild', {});
      await this.read();
    } catch (error) {
      this.failure.set(describe(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async read(): Promise<void> {
    try {
      this.status.set(await this.search.index());
      this.failure.set(null);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }
}
