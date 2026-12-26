import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { parseMarkdown } from '@omnethry/contracts/markdown';
import { TranslatePipe } from '../core/i18n';
import { LinkInfo } from '../core/records';

/**
 * A note's Markdown, drawn element by element. No HTML is ever built from the text, so nothing
 * pasted into a note can run or load anything.
 */
@Component({
  selector: 'app-markdown',
  imports: [NgTemplateOutlet, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './markdown-view.html',
  styleUrl: './markdown-view.css',
})
export class MarkdownView {
  readonly body = input.required<string>();
  /** What is known of the records the text links to. */
  readonly links = input<readonly LinkInfo[]>([]);

  protected readonly blocks = computed(() => parseMarkdown(this.body()));
  private readonly known = computed(() => new Map(this.links().map((link) => [link.id, link])));

  protected target(id: string): LinkInfo | undefined {
    return this.known().get(id);
  }

  // What is not yet known about goes to the note screen, which sends anything else on to the Library.
  protected path(id: string, link: LinkInfo | undefined): string[] {
    return link?.kind && link.kind !== 'note' ? ['/library'] : ['/notes', id];
  }

  protected query(id: string, link: LinkInfo | undefined): Record<string, string> {
    return link?.kind && link.kind !== 'note' ? { item: id } : {};
  }
}
