import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { emptyForm, FilterForm, fromNode, toNode } from './filters';
import { FilterNode, SearchGroup, SearchRequest, SearchSort, ViewColumn, ViewDefinition } from './search';
import { Session } from './session';

export const defaultColumns: ViewColumn[] = ['kind', 'tags', 'updated'];

/** Everything that decides what a search shows. */
export interface Criteria {
  query: string;
  literal: boolean;
  filters: FilterForm;
  /** A filter the builder cannot show, kept as the view holds it. */
  custom: FilterNode | null;
  sort: SearchSort;
  group: SearchGroup;
  columns: ViewColumn[];
  pinned: string[];
}

export const emptyCriteria = (): Criteria => ({
  query: '',
  literal: false,
  filters: emptyForm(),
  custom: null,
  sort: 'relevance',
  group: 'none',
  columns: [...defaultColumns],
  pinned: [],
});

export function definitionOf(criteria: Criteria): ViewDefinition {
  return {
    query: criteria.query.trim() || null,
    literal: criteria.literal,
    filter: criteria.custom ?? toNode(criteria.filters),
    sort: criteria.sort,
    group: criteria.group,
    columns: criteria.columns,
    pinned: criteria.pinned,
  };
}

export function criteriaOf(definition: ViewDefinition): Criteria {
  const filters = fromNode(definition.filter);
  return {
    query: definition.query ?? '',
    literal: definition.literal,
    filters: filters ?? emptyForm(),
    custom: filters ? null : (definition.filter ?? null),
    sort: definition.sort ?? 'relevance',
    group: definition.group ?? 'none',
    columns: definition.columns ?? [...defaultColumns],
    pinned: definition.pinned ?? [],
  };
}

export function requestOf(criteria: Criteria, includeRestricted: boolean, cursor?: string): SearchRequest {
  const definition = definitionOf(criteria);
  return {
    query: definition.query,
    literal: criteria.literal,
    filter: definition.filter,
    sort: criteria.sort,
    group: criteria.group,
    includeRestricted,
    pinned: criteria.pinned.length ? criteria.pinned : null,
    cursor: cursor ?? null,
  };
}

/**
 * The search in progress. It lives here rather than in the address, so that opening a record and
 * coming back finds it, and so that no address ever holds what was typed.
 */
@Injectable({ providedIn: 'root' })
export class SearchState {
  readonly criteria = signal<Criteria>(emptyCriteria());
  /** Asked for each time: it is never saved in a view. */
  readonly includeRestricted = signal(false);
  /** The saved view the criteria came from. */
  readonly viewId = signal<string | null>(null);

  constructor() {
    const session = inject(Session);
    effect(() => {
      // Nothing typed before a lock or sign-out is still on screen after it.
      if (session.view() !== 'shell') untracked(() => this.clear());
    });
  }

  change(patch: Partial<Criteria>): void {
    this.criteria.update((criteria) => ({ ...criteria, ...patch }));
  }

  clear(): void {
    this.criteria.set(emptyCriteria());
    this.includeRestricted.set(false);
    this.viewId.set(null);
  }
}
