import { Injectable, signal } from '@angular/core';

/** What a view shows as its heading in place of its name, such as the day Today is showing. */
export interface Heading {
  lead: string;
  rest: string;
}

@Injectable({ providedIn: 'root' })
export class PageHeading {
  readonly heading = signal<Heading | null>(null);
}
