import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { AttachmentInfo, maximumFiles } from '@omnethry/contracts/files';
import { ApiError, describe, Message } from '../core/api';
import { prepare } from '../core/file-bytes';
import { choose, Chosen, Files, Prepared, sizeText, Upload, Uploads } from '../core/files';
import { TranslatePipe } from '../core/i18n';
import { Session } from '../core/session';
import { Undo } from '../core/undo';
import { FileChooser } from './file-chooser';
import { FormMessage } from './form-message';

/** A record's files: what each is, whether its bytes have arrived, and what can be done with it. */
@Component({
  selector: 'app-record-files',
  imports: [FileChooser, FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>{{ 'file.section' | t }}</h3>
    @for (message of messages(); track $index) {
      <app-form-message [message]="message" />
    }
    <ul [attr.aria-label]="'file.section' | t">
      @for (file of present(); track file.id) {
        <li>
          @if (file.hasPreview && file.state === 'ready') {
            <img [src]="address(file) + '/preview'" alt="" loading="lazy" />
          }
          <div class="what">
            <p class="name" dir="auto">{{ file.name }}</p>
            <p class="hint">{{ size(file.bytes) }}</p>
            @if (upload(file); as upload) {
              @if (upload.state === 'failed') {
                <app-form-message [message]="upload.failure!" />
              } @else if (upload.state === 'uploading') {
                <p class="hint">{{ 'file.state.uploading' | t: { percent: percent(upload) } }}</p>
                <progress
                  [max]="upload.prepared.blob.size"
                  [value]="upload.sent"
                  [attr.aria-label]="file.name"
                ></progress>
              } @else {
                <p class="hint">
                  {{ (upload.state === 'checking' ? 'file.state.checking' : 'file.state.queued') | t }}
                </p>
              }
            } @else if (file.state === 'pending') {
              <p class="hint">{{ 'file.state.pending' | t }}</p>
            } @else if (file.state === 'missing') {
              <p class="hint">{{ 'file.state.missing' | t }}</p>
            } @else if (file.state === 'quarantined') {
              <p class="hint">
                {{ 'file.state.quarantined' | t }}
                @if (file.problem) {
                  {{ problemKey(file) | t }}
                }
              </p>
            }
          </div>
          <div class="actions" role="group" [attr.aria-label]="file.name">
            @if (file.state === 'ready') {
              <a class="button small" [href]="address(file) + '/content'" target="_blank" rel="noopener">{{
                'file.open' | t
              }}</a>
              <a class="button small" [href]="address(file) + '/content?download=true'">{{ 'file.download' | t }}</a>
            } @else if (file.state === 'quarantined') {
              <a class="button small" [href]="address(file) + '/content?download=true'">{{ 'file.download' | t }}</a>
              @if (!readOnly()) {
                <button type="button" class="button small" [disabled]="busy()" (click)="confirming.set(file.id)">
                  {{ 'file.discard' | t }}
                </button>
              }
            } @else if (upload(file)?.state === 'failed') {
              <button type="button" class="button small" (click)="uploads.retry(file.id)">
                {{ 'file.retry' | t }}
              </button>
            } @else if (file.state === 'pending' && !upload(file) && !readOnly()) {
              <label class="button small">
                {{ 'file.choose' | t }}
                <input #again class="visually-hidden" type="file" (change)="resume(file, again)" />
              </label>
            }
            @if (!readOnly()) {
              <button type="button" class="button small" [disabled]="busy()" (click)="remove(file)">
                {{ 'file.remove' | t }}
              </button>
            }
          </div>
          @if (confirming() === file.id) {
            <div class="confirm" role="alert">
              <p>{{ 'file.discardConfirm' | t: { name: file.name } }}</p>
              <button type="button" class="button small primary" [disabled]="busy()" (click)="discard(file)">
                {{ 'file.discard' | t }}
              </button>
              <button type="button" class="button small" (click)="confirming.set(null)">
                {{ 'common.cancel' | t }}
              </button>
            </div>
          }
        </li>
      }
    </ul>

    @if (removed().length) {
      <details>
        <summary>{{ 'file.removedList' | t: { count: removed().length } }}</summary>
        <ul>
          @for (file of removed(); track file.id) {
            <li>
              <div class="what">
                <p class="name" dir="auto">{{ file.name }}</p>
                <p class="hint">{{ size(file.bytes) }}</p>
              </div>
              @if (!readOnly()) {
                <button type="button" class="button small" [disabled]="busy()" (click)="restore(file)">
                  {{ 'file.restore' | t }}
                </button>
              }
            </li>
          }
        </ul>
      </details>
    }

    @if (!readOnly() && present().length < most) {
      <app-file-chooser [disabled]="busy()" (picked)="add($event)" />
      <label class="check">
        <input #locate type="checkbox" [checked]="removeLocation()" (change)="chosenLocation.set(locate.checked)" />
        {{ 'file.removeLocation' | t }}
      </label>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-s);
    }

    h3,
    p {
      margin: 0;
    }

    h3 {
      font-size: var(--font-body);
    }

    ul {
      display: grid;
      gap: var(--space-s);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li,
    .confirm {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-s);
    }

    img {
      inline-size: 3.5rem;
      block-size: 3.5rem;

      /* The whole of it, so that a page of a document is not cropped to its blank middle. */
      object-fit: contain;
      border-radius: var(--radius-control);
      background: var(--color-canvas);
    }

    .what {
      flex: 1 1 8rem;
      overflow-wrap: anywhere;
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }

    progress {
      inline-size: 100%;
    }
  `,
})
export class RecordFiles {
  readonly recordId = input.required<string>();
  readonly files = input.required<AttachmentInfo[]>();
  readonly readOnly = input(false);
  readonly changed = output<void>();

  protected readonly uploads = inject(Uploads);
  private readonly store = inject(Files);
  private readonly session = inject(Session);
  private readonly undo = inject(Undo);

  protected readonly most = maximumFiles;
  protected readonly size = sizeText;
  protected readonly busy = signal(false);
  protected readonly messages = signal<Message[]>([]);
  protected readonly confirming = signal<string | null>(null);
  /** The owner's default until they choose here. */
  private readonly preferred = signal(true);
  protected readonly chosenLocation = signal<boolean | null>(null);
  protected readonly removeLocation = computed(() => this.chosenLocation() ?? this.preferred());
  protected readonly present = computed(() => this.files().filter((file) => !file.removedAt));
  protected readonly removed = computed(() => this.files().filter((file) => file.removedAt));

  constructor() {
    this.store
      .overview()
      .then((overview) => this.preferred.set(overview.removeLocation))
      .catch(() => undefined);
  }

  protected address(file: AttachmentInfo): string {
    return `/api/v1/attachments/${file.id}`;
  }

  /** What this page is sending for a file. */
  protected upload(file: AttachmentInfo): Upload | undefined {
    return file.state === 'pending' ? this.uploads.all().get(file.id) : undefined;
  }

  protected percent(upload: Upload): number {
    return Math.floor((upload.sent * 100) / upload.prepared.blob.size);
  }

  protected problemKey(file: AttachmentInfo) {
    return `file.problem.${file.problem!.toLowerCase() as 'damaged'}` as const;
  }

  protected add(picked: File[]): Promise<void> {
    const { chosen, refused } = choose(picked, this.present().length);
    this.messages.set(refused);
    if (!chosen.length) return Promise.resolve();

    return this.act(async () => {
      const prepared: Prepared[] = [];
      for (const file of chosen) {
        const read = await this.read(file, this.removeLocation());
        if (read) prepared.push(read);
      }
      if (!prepared.length) return;
      await this.store.add(this.recordId(), prepared);
      this.uploads.send(this.recordId(), prepared);
    });
  }

  /** The same file again, for an upload this page no longer holds. */
  protected async resume(file: AttachmentInfo, box: HTMLInputElement): Promise<void> {
    const picked = box.files?.[0];
    box.value = '';
    if (!picked) return;
    this.messages.set([]);

    const [chosen] = choose([picked], 0).chosen;
    // The declared bytes may be the file as it is or with its location taken out.
    for (const removeLocation of [true, false]) {
      const prepared = chosen && (await this.read({ ...chosen, id: file.id, name: file.name }, removeLocation));
      if (prepared?.declaration.digest === file.digest) {
        this.uploads.send(this.recordId(), [prepared]);
        return;
      }
    }

    this.messages.set([{ key: 'file.notSame' }]);
  }

  protected remove(file: AttachmentInfo): Promise<void> {
    return this.act(async () => {
      await this.command('attachment.remove', file);
      this.uploads.forget(file.id);
      this.undo.show({ key: 'file.removed' }, async () => {
        await this.command('attachment.restore', file);
        this.changed.emit();
      });
    });
  }

  protected restore(file: AttachmentInfo): Promise<void> {
    return this.act(() => this.command('attachment.restore', file));
  }

  protected discard(file: AttachmentInfo): Promise<void> {
    return this.act(async () => {
      await this.command('attachment.discard', file);
      this.confirming.set(null);
      this.undo.show({ key: 'file.discarded' });
    });
  }

  private async command(type: string, file: AttachmentInfo): Promise<void> {
    await this.session.command(type, { attachmentId: file.id }, { subjectId: this.recordId() });
  }

  private async read(file: Chosen, removeLocation: boolean): Promise<Prepared | null> {
    try {
      return await prepare(file, removeLocation);
    } catch {
      this.messages.update((messages) => [
        ...messages,
        { key: 'file.refused.unreadable', values: { name: file.name } },
      ]);
      return null;
    }
  }

  private async act(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await work();
      this.changed.emit();
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'auth.cancelled')) this.messages.set([describe(error)]);
    } finally {
      this.busy.set(false);
    }
  }
}
