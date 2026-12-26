import { inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';

/**
 * The record shown beside the list. It is kept in the address as an ID, never a title, so a link
 * restores it and Back leaves it.
 */
@Injectable({ providedIn: 'root' })
export class Selection {
  private readonly router = inject(Router);

  readonly id = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.read()),
    ),
    { initialValue: this.read() },
  );

  private kept: string | null = null;

  /** Keeps showing a record that is about to leave its list, so that work on it can go on. */
  keep(id: string): void {
    this.kept = id;
  }

  isKept(id: string): boolean {
    return this.kept === id;
  }

  select(id: string | null, replace = false): Promise<boolean> {
    if (id !== this.kept) this.kept = null;
    const url = this.router.parseUrl(this.router.url);
    url.queryParams = Object.fromEntries(Object.entries(url.queryParams).filter(([name]) => name !== 'item'));
    if (id) url.queryParams['item'] = id;
    return this.router.navigateByUrl(url, { replaceUrl: replace });
  }

  private read(): string | null {
    return (this.router.parseUrl(this.router.url).queryParams['item'] as string | undefined) ?? null;
  }
}
