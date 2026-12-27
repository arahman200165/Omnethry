import type { SearchItem, SearchRequest } from '@omnethry/contracts/search';
import { useCallback, useRef, useState } from 'react';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { searchRecords } from './api';

const pageSize = 50;
const largestPage = 100;

interface Loaded {
  /** The request these answer. */
  asked: string;
  items: SearchItem[];
  next: string | null;
}

/** Tasks as the search returns them, kept up to date while on screen. */
export function useTaskSearch(request: SearchRequest) {
  const { link } = useDevice();
  const asked = JSON.stringify(request);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const shown = useRef(0);

  const reload = useCallback(() => {
    if (!link) return;
    const mine = ++latest.current;
    const query = JSON.parse(asked) as SearchRequest;
    // As many as were on screen, so that a change elsewhere does not fold the list up.
    const wanted = Math.max(shown.current, pageSize);
    void (async () => {
      try {
        let page = await searchRecords(link, { ...query, limit: Math.min(wanted, largestPage) });
        const items = [...page.items];
        while (page.nextCursor && items.length < wanted) {
          const limit = Math.min(wanted - items.length, largestPage);
          page = await searchRecords(link, { ...query, limit, cursor: page.nextCursor });
          items.push(...page.items);
        }
        if (mine !== latest.current) return;
        shown.current = items.length;
        setLoaded({ asked, items, next: page.nextCursor ?? null });
        setError('');
      } catch (failure) {
        // What was read before stays, with a way to try again.
        if (mine === latest.current) setError(describe(failure));
      }
    })();
  }, [link, asked]);

  useFollow(['record', 'search'], reload);

  // What answered another request is not shown for this one.
  const current = loaded?.asked === asked ? loaded : null;

  const more = () => {
    if (!link || !current?.next || busy) return;
    const mine = ++latest.current;
    setBusy(true);
    void searchRecords(link, { ...request, limit: pageSize, cursor: current.next })
      .then((page) => {
        if (mine !== latest.current) return;
        const known = new Set(current.items.map((item) => item.id));
        const items = [...current.items, ...page.items.filter((item) => !known.has(item.id))];
        shown.current = items.length;
        setLoaded({ asked, items, next: page.nextCursor ?? null });
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine === latest.current) setError(describe(failure));
      })
      .finally(() => setBusy(false));
  };

  return { items: current?.items ?? null, hasMore: !!current?.next, error, busy, reload, more };
}
