import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { IconName, MessageKey } from '@omnethry/design';
import { API_CLIENT } from './api-client';
import { call } from './api';

export type RecordSummary = components['schemas']['RecordSummary'];
export type RecordDetail = components['schemas']['RecordDetail'];
export type RecordPage = components['schemas']['RecordPage'];
export type CaptureSource = components['schemas']['CaptureSource'];
export type Lens = components['schemas']['Lens'];
export type LinkInfo = components['schemas']['LinkInfo'];
export type TagInfo = components['schemas']['TagInfo'];
export type LensInfo = components['schemas']['LensInfo'];
export type LookupItem = components['schemas']['LookupItem'];
export type NoteRevisionSummary = components['schemas']['NoteRevisionSummary'];
export type NoteRevisionDetail = components['schemas']['NoteRevisionDetail'];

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

  page(list: ListName, cursor?: string, limit?: number, lens?: Lens | null): Promise<RecordPage> {
    // Only the Library's lists take a lens; the Inbox always shows everything.
    const query =
      list === 'inbox' || list === 'deferred' ? { cursor, limit } : { cursor, limit, lens: lens ?? undefined };
    return call(this.client.GET(paths[list], { params: { query } }));
  }

  lookup(query: string, exclude?: string, lens?: Lens | null): Promise<LookupItem[]> {
    const body = { query, exclude: exclude ?? null, lens: lens ?? null };
    return call(this.client.POST('/api/v1/records/lookup', { body })).then((found) => found.items);
  }

  revisions(id: string, cursor?: string): Promise<components['schemas']['NoteRevisionPage']> {
    return call(this.client.GET('/api/v1/records/{id}/revisions', { params: { path: { id }, query: { cursor } } }));
  }

  revision(id: string, revisionId: string): Promise<NoteRevisionDetail> {
    return call(
      this.client.GET('/api/v1/records/{id}/revisions/{revisionId}', { params: { path: { id, revisionId } } }),
    );
  }

  tags(): Promise<TagInfo[]> {
    return call(this.client.GET('/api/v1/tags')).then((list) => list.items);
  }

  lenses(): Promise<LensInfo[]> {
    return call(this.client.GET('/api/v1/lenses')).then((list) => list.items);
  }

  get(id: string): Promise<RecordDetail> {
    return call(this.client.GET('/api/v1/records/{id}', { params: { path: { id } } }));
  }
}

const kinds: Partial<Record<string, MessageKey>> = {
  capture: 'record.kind.capture',
  note: 'record.kind.note',
  task: 'record.kind.task',
  project: 'record.kind.project',
};

/** The host may know kinds that this client does not. */
export const kindKey = (kind: string): MessageKey => kinds[kind] ?? 'record.kind.other';

/** The mark a record carries, or none for an ordinary one. */
export const sensitivityKey = (sensitivity: string | null | undefined): MessageKey | null =>
  sensitivity === 'private' ? 'sensitivity.private' : sensitivity === 'restricted' ? 'sensitivity.restricted' : null;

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

/** The picture of what a record is, where it has none of its own. */
export function recordIcon(item: { kind: string; preview?: string | null; fileCount?: number | string }): IconName {
  if (Number(item.fileCount)) return 'file';
  if (item.preview && webAddress(item.preview)) return 'link';
  return item.kind === 'note' ? 'note' : item.kind === 'task' ? 'check' : item.kind === 'project' ? 'project' : 'line';
}
