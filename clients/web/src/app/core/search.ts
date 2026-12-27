import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { call } from './api';
import { API_CLIENT } from './api-client';

export type FilterNode = components['schemas']['FilterNode'];
export type SearchRequest = components['schemas']['SearchRequest'];
export type SearchPage = components['schemas']['SearchPage'];
export type SearchItem = components['schemas']['SearchItem'];
export type SearchExcerpt = components['schemas']['SearchExcerpt'];
export type SearchSort = components['schemas']['SearchSort'];
export type SearchGroup = components['schemas']['SearchGroup'];
export type SearchIndexStatus = components['schemas']['SearchIndexStatus'];
export type SavedView = components['schemas']['SavedView'];
export type ViewDefinition = components['schemas']['ViewDefinition'];
export type ViewColumn = components['schemas']['ViewColumn'];

/** Searching and reading saved views. Every change to a view is a command. */
@Injectable({ providedIn: 'root' })
export class Search {
  private readonly client = inject(API_CLIENT);

  search(request: SearchRequest): Promise<SearchPage> {
    // In the body, so that what the owner types never appears in an address.
    return call(this.client.POST('/api/v1/search', { body: request }));
  }

  views(): Promise<SavedView[]> {
    return call(this.client.GET('/api/v1/views')).then((list) => list.items);
  }

  index(): Promise<SearchIndexStatus> {
    return call(this.client.GET('/api/v1/search/index'));
  }
}
