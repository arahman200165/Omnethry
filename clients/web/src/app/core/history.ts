import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { call } from './api';
import { API_CLIENT } from './api-client';

export type HistoryEntry = components['schemas']['HistoryEntry'];
export type HistoryPage = components['schemas']['HistoryPage'];
export type HistoryDevice = components['schemas']['HistoryDevice'];

export interface HistoryFilter {
  from?: string;
  to?: string;
  kind?: string[];
  action?: string[];
  device?: string;
}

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
