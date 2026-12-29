import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { PageTitle } from '../core/page-title';

/** The empty state of a view whose features arrive in later milestones. */
@Component({
  selector: 'app-placeholder-page',
  host: { class: 'page narrow' },
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (page().noticeKey; as noticeKey) {
      <p class="notice">{{ noticeKey | t }}</p>
    }
    @if (page().messageKey; as messageKey) {
      <p class="panel">{{ messageKey | t }}</p>
    }
  `,
  styleUrl: './placeholder-page.css',
})
export class PlaceholderPage {
  protected readonly page = inject(PageTitle).page;
}
