import { useEffect, useState } from 'react';
import { store } from '../device/store';

const key = 'recent-searches';
const most = 8;

/**
 * What was searched for lately, on this phone only and only if the owner turns it on. It is kept
 * encrypted with the rest of the phone's data and goes when the pairing does.
 */
export function useRecentSearches() {
  // Null while the owner has not turned it on.
  const [list, setList] = useState<string[] | null>(null);

  useEffect(() => {
    void store
      .read<{ list: string[] | null }>(key)
      .then((saved) => setList(saved?.list ?? null))
      .catch(() => undefined);
  }, []);

  const write = (next: string[] | null) => {
    setList(next);
    void store.write(key, { list: next }).catch(() => undefined);
  };

  return {
    list,
    enable: (on: boolean) => write(on ? (list ?? []) : null),
    add(query: string) {
      const text = query.trim();
      if (list && text) write([text, ...list.filter((other) => other !== text)].slice(0, most));
    },
  };
}
