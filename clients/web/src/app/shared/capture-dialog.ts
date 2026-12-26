import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Capture } from '../core/capture';
import { translate, TranslatePipe } from '../core/i18n';
import { FormMessage } from './form-message';
import { Modal } from './modal';

/** A line, several lines or a link, with nothing else to fill in. */
@Component({
  selector: 'app-capture-dialog',
  imports: [FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="title" (dismissed)="close()">
      <form class="form" novalidate (submit)="save($event)">
        <div class="field">
          <label for="capture-text">{{ 'capture.label' | t }}</label>
          <textarea
            id="capture-text"
            rows="6"
            data-autofocus
            dir="auto"
            aria-describedby="capture-hint"
            [value]="capture.text()"
            (input)="capture.text.set(area.value)"
            (keydown.control.enter)="save($event)"
            (keydown.meta.enter)="save($event)"
            #area
          ></textarea>
          <p class="hint" id="capture-hint">{{ 'capture.hint' | t }}</p>
        </div>
        <app-form-message [message]="capture.failure()" />
        <p role="status" [class.visually-hidden]="!capture.saving()">
          {{ capture.saving() ? ('capture.saving' | t) : '' }}
        </p>
        @if (capture.text()) {
          <p class="hint">{{ 'capture.kept' | t }}</p>
        }
        <div class="actions">
          <button type="submit" class="button primary" [disabled]="capture.saving() || !capture.text().trim()">
            {{ 'capture.save' | t }}
          </button>
          <button type="button" class="button" (click)="close()">{{ 'capture.close' | t }}</button>
          @if (capture.text()) {
            <button type="button" class="button" (click)="capture.discard()">{{ 'capture.discard' | t }}</button>
          }
        </div>
      </form>
    </app-modal>
  `,
})
export class CaptureDialog {
  protected readonly capture = inject(Capture);
  protected readonly title = translate('capture.title');

  protected save(event: Event): void {
    event.preventDefault();
    void this.capture.save();
  }

  /** The text is kept, so leaving loses nothing. */
  protected close(): void {
    this.capture.open.set(false);
  }
}
