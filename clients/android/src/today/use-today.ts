import type { TodayView } from '@omnethry/contracts/today';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { store } from '../device/store';
import { describe } from '../errors';
import { fetchToday } from '../records/api';

/** Where the last Today read is kept, encrypted, for looking at while the computer is away. */
const key = 'today';

/** Time passes without anything changing, and what is left of the day with it. */
const refreshMs = 60_000;

/**
 * One day from the computer. No date means today, whose last reading is kept and shown, out of date,
 * until the computer answers.
 */
export function useToday(date: string | null) {
  const { link, host } = useDevice();
  const [loaded, setLoaded] = useState<{ date: string | null; view: TodayView; fresh: boolean } | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);

  const reload = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    if (date === null) {
      void store
        .read<TodayView>(key)
        .then((kept) => {
          if (kept) setLoaded((shown) => (shown?.date === null ? shown : { date: null, view: kept, fresh: false }));
        })
        .catch(() => undefined);
    }
    void fetchToday(link, date ?? undefined)
      .then(async (view) => {
        if (mine !== request.current) return;
        setLoaded({ date, view, fresh: true });
        setError('');
        if (date === null) await store.write(key, view);
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(describe(failure));
      });
  }, [link, date]);

  useFollow(['record', 'planning', 'preferences'], reload);
  useEffect(() => {
    reload();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background') reload();
    }, refreshMs);
    return () => clearInterval(timer);
  }, [reload]);

  const offline = host !== 'ready' && host !== 'checking';
  const shown = loaded?.date === date ? loaded : null;

  return {
    view: shown?.view ?? null,
    /** Read earlier, so it says when and nothing in it can be changed. */
    stale: !!shown && (offline || !shown.fresh),
    offline,
    error,
    reload,
  };
}
