import { call, type components } from '@omnethry/contracts';
import type { HostLink } from '../device/link';

export type RecordSummary = components['schemas']['RecordSummary'];
export type RecordDetail = components['schemas']['RecordDetail'];
export type RecordPage = components['schemas']['RecordPage'];

export type ListName = 'inbox' | 'deferred' | 'active' | 'archived' | 'trashed';

const paths = {
  inbox: '/api/v1/inbox',
  deferred: '/api/v1/inbox/deferred',
  active: '/api/v1/records',
  archived: '/api/v1/records/archived',
  trashed: '/api/v1/records/trashed',
} as const;

export const pageSize = 50;

export const fetchPage = (link: HostLink, list: ListName, limit = pageSize, cursor?: string): Promise<RecordPage> =>
  call(link.client.GET(paths[list], { params: { query: { limit, cursor } } }));

export const fetchRecord = (link: HostLink, id: string): Promise<RecordDetail> =>
  call(link.client.GET('/api/v1/records/{id}', { params: { path: { id } } }));
