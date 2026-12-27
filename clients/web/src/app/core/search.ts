import { inject, Injectable } from '@angular/core';
import type { SavedView, SearchIndexStatus, SearchPage, SearchRequest } from '@omnethry/contracts/search';
import { call } from './api';
import { API_CLIENT } from './api-client';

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
