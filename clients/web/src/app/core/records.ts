import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { MessageKey } from '@omnethry/design';
import { API_CLIENT } from './api-client';
import { call } from './api';

export type RecordSummary = components['schemas']['RecordSummary'];
export type RecordDetail = components['schemas']['RecordDetail'];
export type RecordPage = components['schemas']['RecordPage'];
export type CaptureSource = components['schemas']['CaptureSource'];

export type ListName = 'inbox' | 'deferred' | 'active' | 'archived' | 'trash';

/** The longest text the host stores. */
export const textLimit = 50_000;

/** The most one bulk change may cover. */
export const bulkLimit = 100;

const paths = {
  inbox: '/api/v1/inbox',
  deferred: '/api/v1/inbox/deferred',
  active: '/api/v1/records',
  archived: '/api/v1/records/archived',
  trash: '/api/v1/records/trashed',
} as const satisfies Record<ListName, string>;

/** Reading records. Every change to one is a command. */
@Injectable({ providedIn: 'root' })
export class Records {
  private readonly client = inject(API_CLIENT);

  page(list: ListName, cursor?: string, limit?: number): Promise<RecordPage> {
    return call(this.client.GET(paths[list], { params: { query: { cursor, limit } } }));
  }

  get(id: string): Promise<RecordDetail> {
    return call(this.client.GET('/api/v1/records/{id}', { params: { path: { id } } }));
  }
}

const kinds: Partial<Record<string, MessageKey>> = {
  capture: 'record.kind.capture',
  note: 'record.kind.note',
  task: 'record.kind.task',
};

/** The host may know kinds that this client does not. */
export const kindKey = (kind: string): MessageKey => kinds[kind] ?? 'record.kind.other';

export const sourceKey = (source: CaptureSource): MessageKey => `source.${source}`;

/** The address a capture consists of, when it is nothing but a web address. */
export function webAddress(text: string): string | null {
  const trimmed = text.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    return new URL(trimmed).href;
  } catch {
    return null;
  }
}
