import type { ProjectSummary } from '@omnethry/contracts/planning';
import { useCallback, useState } from 'react';
import { useDevice, useFollow } from '../device/context';
import { store } from '../device/store';
import { describe } from '../errors';
import { fetchProjects } from './api';

/** Where the list last read is kept, encrypted, for capturing while the computer is away. */
const key = 'projects';

/**
 * The owner's projects, kept up to date while on screen. Each reading is kept, and what was kept is
 * what there is until the computer answers.
 */
export function useProjects() {
  const { link, restricted } = useDevice();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(() => {
    if (!link) return;
    // What was kept shows at once: a computer that is away can take long to fail.
    void store
      .read<ProjectSummary[]>(key)
      .then((kept) => setProjects((shown) => shown ?? kept))
      .catch(() => undefined);
    void fetchProjects(link)
      .then(async (found) => {
        setProjects(found);
        setError('');
        // What is restricted is never kept on the phone.
        await store.write(
          key,
          found.filter((project) => project.sensitivity !== 'restricted'),
        );
      })
      .catch((failure: unknown) => setError(describe(failure)));
  }, [link]);

  useFollow(['record'], reload);

  return {
    projects: restricted ? projects : (projects?.filter((project) => project.sensitivity !== 'restricted') ?? null),
    error,
    reload,
  };
}
