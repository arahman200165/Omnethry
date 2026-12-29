import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { carried } from '../core/files';
import { TranslatePipe } from '../core/i18n';

let sequence = 0;

/** Picking files by a button, or by dropping them on it. */
@Component({
  selector: 'app-file-chooser',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="zone"
      [class.over]="over()"
      (dragover)="hover($event)"
      (dragleave)="over.set(false)"
      (drop)="drop($event)"
    >
      <label class="button" [for]="id">{{ 'file.add' | t }}</label>
      <input
        #box
        class="visually-hidden"
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
        [id]="id"
        [attr.aria-describedby]="id + '-hint'"
        [disabled]="disabled()"
        (change)="pick(box)"
      />
      <p class="hint" [id]="id + '-hint'">{{ 'file.drop' | t }} {{ 'file.types' | t }}</p>
    </div>
  `,
  styles: `
    .zone {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-m);
      padding: var(--space-m);
      border: 1.5px dashed var(--color-border-strong);
      border-radius: var(--radius-control);
    }

    .over {
      border-style: solid;
      background: var(--color-surface-raised);
    }

    /* The box itself is out of sight, so its button shows where the keys are. */
    .zone:has(input:focus-visible) label {
      outline: 2px solid var(--color-focus);
      outline-offset: 2px;
    }

    p {
      flex: 1 1 12rem;
      margin: 0;
      color: var(--color-text-muted);
      font-size: var(--font-small);
    }
  `,
})
export class FileChooser {
  readonly disabled = input(false);
  readonly picked = output<File[]>();

  protected readonly id = `files-${++sequence}`;
  protected readonly over = signal(false);

  protected pick(box: HTMLInputElement): void {
    const files = [...(box.files ?? [])];
    // So that the same file can be picked again.
    box.value = '';
    if (files.length) this.picked.emit(files);
  }

  protected hover(event: DragEvent): void {
    if (this.disabled() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.over.set(true);
  }

  protected drop(event: DragEvent): void {
    this.over.set(false);
    const files = carried(event.dataTransfer);
    if (this.disabled() || !files.length) return;
    event.preventDefault();
    this.picked.emit(files);
  }
}
