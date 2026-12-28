import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ProjectSummary } from '@omnethry/contracts/planning';
import { Capture } from '../core/capture';
import { carried, sizeText } from '../core/files';
import { translate, TranslatePipe } from '../core/i18n';
import { choosable, Planning, projectName } from '../core/planning';
import { FileChooser } from './file-chooser';
import { FormMessage } from './form-message';
import { Modal } from './modal';

/** A line, several lines, a link or some files, with nothing else to fill in. */
@Component({
  selector: 'app-capture-dialog',
  imports: [FileChooser, FormMessage, Modal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [heading]="title" (dismissed)="close()">
      <form class="form" novalidate (submit)="save($event)" (paste)="paste($event)">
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
        <div class="extras">
          <div class="field">
            <label for="capture-project">{{ 'capture.project' | t }}</label>
            <div class="control">
              <select #project id="capture-project" (change)="capture.project.set(project.value)">
                <option value="">{{ 'project.none' | t }}</option>
                @for (option of projects(); track option.id) {
                  <option [value]="option.id" [selected]="capture.project() === option.id">{{ name(option) }}</option>
                }
              </select>
            </div>
          </div>
          <div class="field">
            <label for="capture-due">{{ 'capture.due' | t }}</label>
            <div class="control">
              <input #due id="capture-due" type="date" [value]="capture.due()" (change)="capture.due.set(due.value)" />
            </div>
          </div>
        </div>
        <label class="check">
          <input
            #restricted
            type="checkbox"
            [checked]="capture.restricted()"
            (change)="capture.restricted.set(restricted.checked)"
          />
          {{ 'capture.restricted' | t }}
        </label>
        <app-file-chooser [disabled]="capture.saving()" (picked)="capture.add($event)" />
        @for (refusal of capture.refused(); track $index) {
          <app-form-message [message]="refusal" />
        }
        @if (capture.files().length) {
          <ul class="chosen" [attr.aria-label]="'file.chosen' | t">
            @for (file of capture.files(); track file.id) {
              <li>
                <span dir="auto">{{ file.name }}</span>
                <span class="hint">{{ size(file.file.size) }}</span>
                <button
                  type="button"
                  class="button"
                  [disabled]="capture.saving()"
                  [attr.aria-label]="'file.unchoose' | t: { name: file.name }"
                  (click)="capture.remove(file.id)"
                >
                  {{ 'file.remove' | t }}
                </button>
              </li>
            }
          </ul>
          <label class="check">
            <input
              #locate
              type="checkbox"
              [checked]="capture.removeLocation()"
              (change)="capture.locate(locate.checked)"
            />
            {{ 'file.removeLocation' | t }}
          </label>
        }
        <app-form-message [message]="capture.failure()" />
        <p role="status" [class.visually-hidden]="!capture.saving()">
          {{ capture.saving() ? ('capture.saving' | t) : '' }}
        </p>
        @if (capture.text() || capture.files().length) {
          <p class="hint">{{ 'capture.kept' | t }}</p>
        }
        <div class="actions">
          <button
            type="submit"
            class="button primary"
            [disabled]="capture.saving() || (!capture.text().trim() && !capture.files().length)"
          >
            {{ 'capture.save' | t }}
          </button>
          <button type="button" class="button" (click)="close()">{{ 'capture.close' | t }}</button>
          @if (capture.text() || capture.files().length) {
            <button type="button" class="button" (click)="capture.discard()">{{ 'capture.discard' | t }}</button>
          }
        </div>
      </form>
    </app-modal>
  `,
  styles: `
    .extras {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(12rem, 100%), 1fr));
      gap: var(--space-m);
    }

    .chosen {
      display: grid;
      gap: var(--space-xs);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .chosen li {
      display: flex;
      align-items: center;
      gap: var(--space-s);
      overflow-wrap: anywhere;
    }

    .chosen span[dir] {
      flex: 1;
    }
  `,
})
export class CaptureDialog {
  protected readonly capture = inject(Capture);
  protected readonly projects = signal<ProjectSummary[]>([]);
  protected readonly name = projectName;
  protected readonly title = translate('capture.title');
  protected readonly size = sizeText;

  constructor() {
    // Without the host there is nothing to choose from, and a capture can still be written.
    void inject(Planning)
      .projects()
      .then((projects) => this.projects.set(choosable(projects)))
      .catch(() => undefined);
  }

  /** A picture or file pasted anywhere in the form is attached. Pasted text goes into the text. */
  protected paste(event: ClipboardEvent): void {
    const files = carried(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    this.capture.add(files);
  }

  protected save(event: Event): void {
    event.preventDefault();
    void this.capture.save();
  }

  /** The text is kept, so leaving loses nothing. */
  protected close(): void {
    this.capture.open.set(false);
  }
}
