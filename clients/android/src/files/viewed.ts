/**
 * Copies of the computer's files, fetched to be looked at. They are temporary: deleted when the app
 * locks, when it starts and when the pairing ends. While it is locked none is fetched, although the
 * screen that showed one is still there under the cover.
 */
import { ApiError } from '@omnethry/contracts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useDevice } from '../device/context';
import type { HostLink } from '../device/link';
import { native } from '../device/native';

export interface Wanted {
  id: string;
  /** The small picture of it, or the file itself. */
  variant: 'preview' | 'content';
  name: string;
  contentType: string;
}

const copies = new Map<string, Promise<string>>();
const listeners = new Set<() => void>();
// Goes up each time the copies are deleted, so that what showed one fetches it again.
let generation = 0;
let sealed = false;

function changed() {
  generation++;
  for (const listener of listeners) listener();
}

export async function forgetViewed(): Promise<void> {
  copies.clear();
  changed();
  await native.clearViewed().catch(() => undefined);
}

/** Locked: deletes the copies and fetches no more. */
export function sealViewed(): Promise<void> {
  sealed = true;
  return forgetViewed();
}

export function unsealViewed(): void {
  if (!sealed) return;
  sealed = false;
  changed();
}

async function download(link: HostLink, { id, variant, name, contentType }: Wanted): Promise<string> {
  const type = variant === 'preview' ? 'image/jpeg' : contentType;
  const attempt = async () => {
    const target = await link.target(`/api/v1/attachments/${id}/${variant}`);
    return native.download(target.url, target.headers, target.pin, name, type);
  };
  let reply = await attempt();
  if (reply.status === 401) {
    link.stale();
    reply = await attempt();
  }
  if (!reply.uri) throw new ApiError(reply.status, 'server.error');
  return reply.uri;
}

/** The address of a copy on this phone, fetched once. */
export function fetchCopy(link: HostLink, wanted: Wanted): Promise<string> {
  const key = `${wanted.variant} ${wanted.id}`;
  let copy = copies.get(key);
  if (!copy) {
    copy = download(link, wanted).then(async (uri) => {
      if (!sealed) return uri;
      // It was on its way when the app locked.
      await native.clearViewed();
      throw new ApiError(423, 'session.locked');
    });
    copies.set(key, copy);
    // One that failed is tried again when next asked for.
    void copy.catch(() => copies.delete(key));
  }
  return copy;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A copy to show: nothing until it has arrived. */
export function useCopy(wanted: Wanted | null): { uri: string | null; error: unknown } {
  const { link } = useDevice();
  const current = useSyncExternalStore(subscribe, () => generation);
  const key = wanted ? `${wanted.variant} ${wanted.id} ${current}` : null;
  const [state, setState] = useState<{ key: string; uri: string | null; error: unknown } | null>(null);

  useEffect(() => {
    if (sealed || !link || !wanted || !key) return;
    let live = true;
    fetchCopy(link, wanted).then(
      (uri) => live && setState({ key, uri, error: null }),
      (error: unknown) => live && setState({ key, uri: null, error }),
    );
    return () => {
      live = false;
    };
    // The key says which copy, so a new object for the same one does not fetch again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, key]);

  return state?.key === key ? state : { uri: null, error: null };
}
