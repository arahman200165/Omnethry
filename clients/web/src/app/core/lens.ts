import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Changes } from './changes';
import { Lens, LensInfo, Records } from './records';
import { Session } from './session';

const key = 'omnethry.lens';

/** Which lens this browser looks through. What each lens shows is the same on every device. */
@Injectable({ providedIn: 'root' })
export class Lenses {
  private readonly records = inject(Records);
  private readonly session = inject(Session);
  private readonly current = signal<Lens | null>(read());
  private readonly configured = signal<LensInfo[]>([]);

  readonly selected = this.current.asReadonly();
  readonly all = this.configured.asReadonly();

  constructor() {
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'tags' || topic === 'resync') void this.load();
      });
    effect(() => {
      if (this.session.view() === 'shell') untracked(() => void this.load());
    });
  }

  select(lens: Lens | null): void {
    this.current.set(lens);
    try {
      if (lens) localStorage.setItem(key, lens);
      else localStorage.removeItem(key);
    } catch {
      // Blocked storage keeps the choice for this tab only.
    }
  }

  /** The tag a new note gets so that it shows under the lens it was made in. */
  newTags(): string[] {
    const tags = this.configured().find((lens) => lens.lens === this.current())?.tags;
    return tags?.length ? [tags[0]!] : [];
  }

  private async load(): Promise<void> {
    try {
      this.configured.set(await this.records.lenses());
    } catch {
      // The names stay as they were; lists say for themselves that the host is out of reach.
    }
  }
}

function read(): Lens | null {
  try {
    const stored = localStorage.getItem(key);
    return stored === 'work' || stored === 'personal' ? stored : null;
  } catch {
    return null;
  }
}
