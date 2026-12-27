import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { SearchExcerpt } from '../core/search';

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

  protected readonly parts = computed(() => {
    const { text, highlights } = this.value();
    const parts: { text: string; matched: boolean }[] = [];
    let end = 0;
    for (const highlight of highlights) {
      const start = Math.max(Number(highlight.start), end);
      const stop = Number(highlight.start) + Number(highlight.length);
      if (stop <= start) continue;
      if (start > end) parts.push({ text: text.slice(end, start), matched: false });
      parts.push({ text: text.slice(start, stop), matched: true });
      end = stop;
    }
    if (end < text.length) parts.push({ text: text.slice(end), matched: false });
    return parts;
  });
}
