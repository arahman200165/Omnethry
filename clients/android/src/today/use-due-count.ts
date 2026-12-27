import { useCallback, useEffect, useRef, useState } from 'react';
import { useDevice, useFollow } from '../device/context';
import { fetchDue } from '../records/api';

/** A timer cannot be set further off than this, and the queue is read again then. */
const longestWaitMs = 6 * 60 * 60 * 1000;

/** How many reminders are waiting, read on every change and when the next one is due. */
export function useDueCount(): number {
  const { link } = useDevice();
  const [count, setCount] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The read that the timer asks for is the latest one there is.
  const again = useRef(() => {});

  const read = useCallback(() => {
    if (!link) return;
    void fetchDue(link)
      .then((queue) => {
        setCount(queue.items.length);
        clearTimeout(timer.current);
        if (!queue.nextAt) return;
        const wait = new Date(queue.nextAt).getTime() - Date.now();
        // A second late rather than a moment early, when the computer would not have it yet.
        timer.current = setTimeout(() => again.current(), Math.min(Math.max(wait, 0) + 1000, longestWaitMs));
      })
      // What is shown stays; the next change reads again.
      .catch(() => undefined);
  }, [link]);

  useEffect(() => {
    again.current = read;
  }, [read]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useFollow(['record', 'planning', 'preferences'], read);

  return count;
}
