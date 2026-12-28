import { call, type components } from '@omnethry/contracts';
import type { HistoryFilter } from '@omnethry/contracts/history';
import type { SearchRequest } from '@omnethry/contracts/search';
import type { SavedNote } from '@omnethry/contracts/note-sync';
import type { HostLink } from '../device/link';

export type RecordSummary = components['schemas']['RecordSummary'];
export type RecordDetail = components['schemas']['RecordDetail'];
export type RecordPage = components['schemas']['RecordPage'];
export type LinkInfo = components['schemas']['LinkInfo'];
export type TagInfo = components['schemas']['TagInfo'];
export type LensName = 'work' | 'personal';

export type ListName = 'inbox' | 'deferred' | 'active' | 'archived' | 'trashed';

const paths = {
  inbox: '/api/v1/inbox',
  deferred: '/api/v1/inbox/deferred',
  active: '/api/v1/records',
  archived: '/api/v1/records/archived',
  trashed: '/api/v1/records/trashed',
} as const;

export const pageSize = 50;

/** A lens filters the Library's lists. The Inbox always shows everything. */
export const fetchPage = (
  link: HostLink,
  list: ListName,
  limit = pageSize,
  cursor?: string,
  lens?: LensName | null,
): Promise<RecordPage> => {
  const filtered = lens && list !== 'inbox' && list !== 'deferred' ? lens : undefined;
  return call(link.client.GET(paths[list], { params: { query: { limit, cursor, lens: filtered } } }));
};

export const fetchRecord = (link: HostLink, id: string): Promise<RecordDetail> =>
  call(link.client.GET('/api/v1/records/{id}', { params: { path: { id } } }));

/** The text of a record that is a note, as the editor compares against it. */
export const savedNote = (record: RecordDetail): SavedNote | null =>
  record.note ? { title: record.title, body: record.note.body, version: Number(record.note.version) } : null;

export const lookupRecords = (link: HostLink, query: string, exclude?: string, lens?: LensName | null) =>
  call(link.client.POST('/api/v1/records/lookup', { body: { query, exclude, lens: lens ?? undefined } }));

export type PurgePreview = components['schemas']['PurgePreview'];

export const fetchPurgePreview = (link: HostLink, ids: string[]): Promise<PurgePreview> =>
  call(link.client.POST('/api/v1/records/purge-preview', { body: { ids } }));

export const fetchTrashReview = (link: HostLink) => call(link.client.GET('/api/v1/records/trash-review'));

export const fetchRevisions = (link: HostLink, id: string, cursor?: string) =>
  call(link.client.GET('/api/v1/records/{id}/revisions', { params: { path: { id }, query: { cursor } } }));

export const fetchRevision = (link: HostLink, id: string, revisionId: string) =>
  call(link.client.GET('/api/v1/records/{id}/revisions/{revisionId}', { params: { path: { id, revisionId } } }));

export const fetchPlanning = (link: HostLink, id: string) =>
  call(link.client.GET('/api/v1/records/{id}/planning', { params: { path: { id } } }));

export const fetchToday = (link: HostLink, date?: string) =>
  call(link.client.GET('/api/v1/today', { params: { query: date ? { date } : {} } }));

export const fetchDue = (link: HostLink) => call(link.client.GET('/api/v1/reminders'));

export const fetchUpcoming = (link: HostLink) => call(link.client.GET('/api/v1/reminders/upcoming'));

export const fetchHours = (link: HostLink) => call(link.client.GET('/api/v1/planning/hours'));

export const fetchProjects = (link: HostLink) => call(link.client.GET('/api/v1/projects')).then((list) => list.items);

export const fetchMembers = (link: HostLink, id: string) =>
  call(link.client.GET('/api/v1/projects/{id}/items', { params: { path: { id } } })).then((list) => list.items);

export const fetchTags = (link: HostLink) => call(link.client.GET('/api/v1/tags'));

export const fetchLenses = (link: HostLink) => call(link.client.GET('/api/v1/lenses'));

// In the body, so that what the owner types never appears in an address.
export const searchRecords = (link: HostLink, request: SearchRequest) =>
  call(link.client.POST('/api/v1/search', { body: request }));

export const fetchViews = (link: HostLink) => call(link.client.GET('/api/v1/views')).then((list) => list.items);

export const fetchHistory = (link: HostLink, filter: HistoryFilter, cursor?: string) =>
  call(link.client.GET('/api/v1/history', { params: { query: { ...filter, cursor } } }));

export const fetchRecordHistory = (link: HostLink, id: string, cursor?: string) =>
  call(link.client.GET('/api/v1/records/{id}/history', { params: { path: { id }, query: { cursor } } }));

export const fetchHistoryDevices = (link: HostLink) =>
  call(link.client.GET('/api/v1/history/devices')).then((list) => list.items);
