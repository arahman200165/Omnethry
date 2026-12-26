import { useState } from 'react';
import { explain } from './triage';

/** One change asked for at a time, and what to say if it is refused. */
export function useChange() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      await work();
      return true;
    } catch (failure) {
      setError(explain(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, run, clear: () => setError('') };
}
