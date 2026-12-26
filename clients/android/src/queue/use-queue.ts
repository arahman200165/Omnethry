import { useEffect, useState } from 'react';
import { queue, type QueuedCapture } from './queue';

/** The captures still on this phone, as they change. */
export function useQueue() {
  const [state, setState] = useState<{ items: QueuedCapture[]; sending: string | null; failed: boolean }>({
    items: [],
    sending: null,
    failed: false,
  });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => {
      void queue
        .list()
        .then((items) => {
          if (!live) return;
          setState({ items, sending: queue.sending(), failed: false });
          setLoaded(true);
        })
        .catch(() => live && setState((previous) => ({ ...previous, failed: true })));
    };
    load();
    const unsubscribe = queue.subscribe(load);
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  return { ...state, loaded };
}
