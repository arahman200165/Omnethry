import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { hueOf } from '@omnethry/design';
import { Capture } from '../../core/capture';
import { Changes } from '../../core/changes';
import { TranslatePipe } from '../../core/i18n';
import { recordIcon, Records, RecordSummary } from '../../core/records';
import { Icon } from '../../shell/icon';

const tiles = 7;

/** The newest things waiting in the Inbox, and a way to add one more. */
@Component({
  selector: 'app-inbox-tiles',
  imports: [Icon, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-title">
      <h2 id="inbox-heading">{{ 'nav.inbox' | t }}</h2>
      <a class="aside" routerLink="/inbox">{{ 'today.inbox' | t: { count: count() } }}</a>
    </div>
    <ul>
      @for (tile of shown(); track tile.id) {
        <li>
          <a [routerLink]="[]" [queryParams]="{ item: tile.id }" queryParamsHandling="merge" [title]="tile.title">
            <span class="picture" [attr.data-hue]="tile.hue">
              @if (tile.thumbnail) {
                <img [src]="'/api/v1/attachments/' + tile.thumbnail + '/preview'" alt="" loading="lazy" />
              } @else {
                <app-icon [name]="tile.icon" />
              }
            </span>
            <span class="name" dir="auto">{{ tile.title }}</span>
          </a>
        </li>
      }
      <li>
        <button type="button" class="picture new" aria-haspopup="dialog" (click)="capture.open.set(true)">
          <app-icon name="add" />
          <span class="visually-hidden">{{ 'capture.title' | t }}</span>
        </button>
      </li>
    </ul>
  `,
  styleUrl: './inbox-tiles.css',
})
export class InboxTiles {
  /** How many wait there, as the host counts them for Today. */
  readonly count = input.required<number>();

  private readonly records = inject(Records);
  protected readonly capture = inject(Capture);
  private readonly items = signal<RecordSummary[]>([]);
  private latest = 0;

  protected readonly shown = computed(() =>
    this.items()
      // Restricted records are never part of Today, shown elsewhere or not.
      .filter((item) => item.sensitivity !== 'restricted')
      .slice(0, tiles)
      .map((item) => ({
        id: item.id,
        title: item.title,
        thumbnail: item.thumbnail,
        hue: hueOf(item.id),
        icon: recordIcon(item),
      })),
  );

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'resync') this.load();
      });
    this.load();
  }

  private load(): void {
    const attempt = ++this.latest;
    this.records.page('inbox', undefined, tiles * 2).then(
      (page) => {
        if (attempt === this.latest) this.items.set(page.items);
      },
      // The count and the link still say what is there.
      () => undefined,
    );
  }
}
