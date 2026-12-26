import { DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '../core/i18n';

/** A pane beside the work area on wide screens, a drawer dialog below that. */
@Component({
  selector: 'app-inspector',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <h2 id="inspector-title">{{ 'inspector.title' | t }}</h2>
      @if (drawer) {
        <button type="button" class="button" (click)="drawer.close()">{{ 'inspector.close' | t }}</button>
      }
    </header>
    <p>{{ 'inspector.empty' | t }}</p>
  `,
  styleUrl: './inspector.css',
})
export class Inspector {
  protected readonly drawer = inject(DialogRef, { optional: true });
}
