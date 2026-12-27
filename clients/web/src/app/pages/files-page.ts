import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { FileOverview, QuarantinedFile } from '@omnethry/contracts/files';
import { ApiError, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { Files, sizeText } from '../core/files';
import { TranslatePipe } from '../core/i18n';
import { Session } from '../core/session';
import { Undo } from '../core/undo';
import { FormMessage } from '../shared/form-message';

const gib = 1024 ** 3;

/** How much room files take, what is removed from pictures, and what has been held back. */
@Component({
  selector: 'app-files-page',
  imports: [FormMessage, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
    }
    @if (overview(); as overview) {
      <section class="panel stack" aria-labelledby="usage">
        <h2 id="usage">{{ 'files.title' | t }}</h2>
        <p>{{ 'files.used' | t: { used: size(overview.usedBytes), cap: size(overview.capBytes) } }}</p>
        <meter min="0" [max]="overview.capBytes" [value]="overview.usedBytes" aria-labelledby="usage"></meter>
        @if (overview.state !== 'ok') {
          <p role="alert">
            {{ (overview.state === 'critical' ? 'files.state.critical' : 'files.state.full') | t }}
          </p>
        }
        <form class="form" novalidate (submit)="saveCap($event, cap.value)">
          <div class="field">
            <label for="files-cap">{{ 'files.cap' | t }}</label>
            <div class="control">
              <input #cap id="files-cap" type="number" min="1" max="100000" step="1" [value]="whole(overview)" />
              <button type="submit" class="button" [disabled]="busy()">{{ 'files.capSave' | t }}</button>
            </div>
          </div>
        </form>
        <label class="check">
          <input
            #locate
            type="checkbox"
            [checked]="overview.removeLocation"
            [disabled]="busy()"
            (change)="save(overview.capBytes, locate.checked)"
          />
          {{ 'file.removeLocation' | t }}
        </label>
        <p class="hint">{{ 'files.removeLocationHint' | t }}</p>
      </section>
    } @else if (!failure()) {
      <p role="status">{{ 'common.loading' | t }}</p>
    }

    @if (quarantine(); as held) {
      <section class="panel stack" aria-labelledby="quarantine">
        <h2 id="quarantine">{{ 'files.quarantine' | t }}</h2>
        @if (held.length) {
          <p class="hint">{{ 'files.quarantineHint' | t }}</p>
          <ul>
            @for (item of held; track item.file.id) {
              <li>
                <p dir="auto">{{ item.file.name }}</p>
                <p class="hint">
                  {{ size(item.file.bytes) }}
                  @if (item.file.problem) {
                    · {{ problemKey(item) | t }}
                  }
                </p>
                <a [routerLink]="[]" [queryParams]="{ item: item.recordId }" queryParamsHandling="merge" dir="auto">{{
                  item.recordTitle || ('history.restrictedRecord' | t)
                }}</a>
                <div class="actions">
                  <a class="button" [href]="'/api/v1/attachments/' + item.file.id + '/content?download=true'">{{
                    'file.download' | t
                  }}</a>
                  @if (confirming() === item.file.id) {
                    <span role="alert">{{ 'file.discardConfirm' | t: { name: item.file.name } }}</span>
                    <button type="button" class="button primary" [disabled]="busy()" (click)="discard(item)">
                      {{ 'file.discard' | t }}
                    </button>
                    <button type="button" class="button" (click)="confirming.set(null)">
                      {{ 'common.cancel' | t }}
                    </button>
                  } @else {
                    <button type="button" class="button" (click)="confirming.set(item.file.id)">
                      {{ 'file.discard' | t }}
                    </button>
                  }
                </div>
              </li>
            }
          </ul>
        } @else {
          <p>{{ 'files.quarantineEmpty' | t }}</p>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-m);
    }

    h2,
    p {
      margin: 0;
    }

    meter {
      inline-size: 100%;
    }

    ul {
      display: grid;
      gap: var(--space-m);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: grid;
      gap: var(--space-xs);
      overflow-wrap: anywhere;
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-s);
    }

    a.button {
      text-decoration: none;
    }
  `,
})
export class FilesPage {
  private readonly files = inject(Files);
  private readonly session = inject(Session);
  private readonly undo = inject(Undo);

  protected readonly overview = signal<FileOverview | undefined>(undefined);
  protected readonly quarantine = signal<QuarantinedFile[] | undefined>(undefined);
  protected readonly failure = signal<Message | null>(null);
  protected readonly busy = signal(false);
  protected readonly confirming = signal<string | null>(null);
  protected readonly size = sizeText;
  private latest = 0;

  constructor() {
    void this.load();
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'files' || topic === 'record' || topic === 'resync') void this.load();
      });
  }

  protected async load(): Promise<void> {
    const attempt = ++this.latest;
    try {
      const [overview, held] = await Promise.all([this.files.overview(), this.files.quarantine()]);
      if (attempt !== this.latest) return;
      this.overview.set(overview);
      this.quarantine.set(held);
      this.failure.set(null);
    } catch (error) {
      if (attempt === this.latest) this.failure.set(describe(error));
    }
  }

  protected whole(overview: FileOverview): number {
    return Math.round(overview.capBytes / gib);
  }

  protected problemKey(item: QuarantinedFile) {
    return `file.problem.${item.file.problem!.toLowerCase() as 'damaged'}` as const;
  }

  protected saveCap(event: Event, value: string): Promise<void> {
    event.preventDefault();
    const gigabytes = Number(value);
    if (!Number.isInteger(gigabytes) || gigabytes < 1 || gigabytes > 100_000) {
      this.failure.set({ key: 'files.capInvalid' });
      return Promise.resolve();
    }

    return this.save(gigabytes * gib, this.overview()!.removeLocation);
  }

  protected save(capBytes: number, removeLocation: boolean): Promise<void> {
    const revision = this.overview()!.revision;
    return this.act(async () => {
      await this.session.command('files.set_settings', { capBytes, removeLocation }, { expectedRevision: revision });
      this.undo.show({ key: 'files.saved' });
    });
  }

  protected discard({ file, recordId }: QuarantinedFile): Promise<void> {
    return this.act(async () => {
      await this.session.command('attachment.discard', { attachmentId: file.id }, { subjectId: recordId });
      this.confirming.set(null);
      this.undo.show({ key: 'file.discarded' });
    });
  }

  private async act(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    let failed: Message | null = null;
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'auth.cancelled')) failed = describe(error);
    } finally {
      await this.load();
      if (failed) this.failure.set(failed);
      this.busy.set(false);
    }
  }
}
