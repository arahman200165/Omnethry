import { useCallback, useRef, useState } from 'react';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { fetchPage, pageSize, type LensName, type ListName, type RecordSummary } from './api';

interface Loaded {
  items: RecordSummary[];
  next: string | null;
  /** When it was last read successfully. */
  at: string;
}

/**
 * A list from the computer, kept up to date while it is on screen. One list, through one lens, for
 * each mounted screen.
 */
export function useRecords(list: ListName, lens?: LensName | null) {
  const { link } = useDevice();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Only the latest request may answer.
  const request = useRef(0);
  const count = useRef(0);

  const reload = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    // As many as were on screen, so that a change elsewhere does not fold the list up.
    void fetchPage(link, list, Math.min(100, Math.max(pageSize, count.current)), undefined, lens)
      .then((page) => {
        if (mine !== request.current) return;
        count.current = page.items.length;
        setLoaded({ items: page.items, next: page.nextCursor ?? null, at: new Date().toISOString() });
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(describe(failure));
      });
  }, [link, list, lens]);

  useFollow(['record', 'tags'], reload);

  const more = () => {
    if (!link || !loaded?.next) return;
    const mine = ++request.current;
    setBusy(true);
    void fetchPage(link, list, pageSize, loaded.next, lens)
      .then((page) => {
        if (mine !== request.current) return;
        const items = [...loaded.items, ...page.items];
        count.current = items.length;
        setLoaded({ ...loaded, items, next: page.nextCursor ?? null });
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(describe(failure));
      })
      .finally(() => setBusy(false));
  };

  return {
    items: loaded?.items ?? null,
    updatedAt: loaded?.at ?? null,
    hasMore: !!loaded?.next,
    error,
    busy,
    reload,
    more,
  };
}
