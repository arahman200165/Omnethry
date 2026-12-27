import { inject, Injectable } from '@angular/core';
import type { HistoryDevice, HistoryFilter, HistoryPage } from '@omnethry/contracts/history';
import { call } from './api';
import { API_CLIENT } from './api-client';

/** What happened to records. It names actions and records, never earlier values. */
@Injectable({ providedIn: 'root' })
export class History {
  private readonly client = inject(API_CLIENT);

  /** Only days, kinds, actions and identifiers go into the address. */
  all(filter: HistoryFilter, cursor?: string): Promise<HistoryPage> {
    return call(this.client.GET('/api/v1/history', { params: { query: { ...filter, cursor } } }));
  }

  record(id: string, cursor?: string): Promise<HistoryPage> {
    return call(this.client.GET('/api/v1/records/{id}/history', { params: { path: { id }, query: { cursor } } }));
  }

  devices(): Promise<HistoryDevice[]> {
    return call(this.client.GET('/api/v1/history/devices')).then((list) => list.items);
  }
}
