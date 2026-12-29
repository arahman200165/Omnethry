import { useCallback, useState } from 'react';
import { useDevice, useFollow } from '../device/context';
import { fetchPage } from './api';

/** As many as are counted before the number is only "more than this". */
const counted = 99;

/** How much is in the inbox, for the tab's badge. */
export function useInboxCount(): string | undefined {
  const { link } = useDevice();
  const [count, setCount] = useState<string>();

  const read = useCallback(() => {
    if (!link) return;
    void fetchPage(link, 'inbox', counted)
      .then((page) => setCount(page.items.length ? `${page.items.length}${page.nextCursor ? '+' : ''}` : undefined))
      // A help, not the content: what is shown stays.
      .catch(() => undefined);
  }, [link]);

  useFollow(['record'], read);

  return count;
}
