import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { excerptParts, SearchExcerpt } from '@omnethry/contracts/search';

/** Text with the parts that matched marked. It is all text: nothing in it is read as markup. */
@Component({
  selector: 'app-excerpt',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Both cases are elements with nothing around the text, or a space would appear inside a word.
  template: `
    @for (part of parts(); track $index) {
      @if (part.matched) {
        <mark>{{ part.text }}</mark>
      } @else {
        <span>{{ part.text }}</span>
      }
    }
  `,
})
export class Excerpt {
  readonly value = input.required<SearchExcerpt>();

  protected readonly parts = computed(() => excerptParts(this.value()));
}
