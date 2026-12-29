import { DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { PageTitle } from '../core/page-title';
import { Selection } from '../core/selection';
import { RecordDetailView } from '../shared/record-detail';
import { UndoBar } from '../shared/undo-bar';

/** A pane beside the work area on wide screens, a drawer dialog below that. */
@Component({
  selector: 'app-inspector',
  imports: [RecordDetailView, TranslatePipe, UndoBar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <h2 id="inspector-title">{{ 'inspector.title' | t }}</h2>
      @if (drawer) {
        <button type="button" class="button small" (click)="drawer.close()">{{ 'inspector.close' | t }}</button>
      } @else if (page().paneOnDemand) {
        <button type="button" class="button small" (click)="selection.select(null)">
          {{ 'inspector.close' | t }}
        </button>
      }
    </header>
    @if (selection.id(); as id) {
      @defer (on immediate) {
        <app-record-detail [id]="id" />
      } @placeholder {
        <p role="status">{{ 'common.loading' | t }}</p>
      }
    } @else {
      <p>{{ 'inspector.empty' | t }}</p>
    }
    <!-- A drawer covers the page, so what was just done is shown in it too. -->
    @if (drawer) {
      <app-undo-bar />
    }
  `,
  styleUrl: './inspector.css',
})
export class Inspector {
  protected readonly drawer = inject(DialogRef, { optional: true });
  protected readonly selection = inject(Selection);
  protected readonly page = inject(PageTitle).page;
}
