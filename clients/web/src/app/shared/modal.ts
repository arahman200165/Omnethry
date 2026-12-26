import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';

let sequence = 0;

/**
 * A modal dialog, so that nothing behind it can be used and Escape leaves it. Focus returns to
 * whatever opened it.
 */
@Component({
  selector: 'app-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="panel modal" [attr.aria-labelledby]="id" (cancel)="dismiss($event)">
      <div class="stack">
        <h2 [id]="id">{{ heading() }}</h2>
        <ng-content />
      </div>
    </dialog>
  `,
})
export class Modal {
  readonly heading = input.required<string>();
  /** The owner pressed Escape. The parent removes the dialog. */
  readonly dismissed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly id = `modal-${++sequence}`;

  constructor() {
    const opener = document.activeElement as HTMLElement | null;
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.open = true;
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    });
    inject(DestroyRef).onDestroy(() => setTimeout(() => opener?.isConnected && opener.focus()));
  }

  protected dismiss(event: Event): void {
    event.preventDefault();
    this.dismissed.emit();
  }
}
