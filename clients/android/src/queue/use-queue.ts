import { useEffect, useState } from 'react';
import { queue, type QueuedCapture } from './queue';
import { uploads, type QueuedUpload } from './uploads';

interface State {
  items: QueuedCapture[];
  /** Files the computer does not have the bytes of. */
  files: QueuedUpload[];
  sending: string | null;
  failed: boolean;
}

/** What is still on this phone, as it changes. */
export function useQueue() {
  const [state, setState] = useState<State>({ items: [], files: [], sending: null, failed: false });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => {
      void Promise.all([queue.list(), uploads.list()])
        .then(([items, files]) => {
          if (!live) return;
          setState({ items, files, sending: queue.sending(), failed: false });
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

  const captured = new Set(state.items.map((item) => item.id));
  /** Records the computer has that still wait for files. */
  const incomplete = [...new Set(state.files.map((file) => file.recordId))].filter((id) => !captured.has(id));

  return { ...state, loaded, incomplete, waiting: state.items.length + incomplete.length };
}
