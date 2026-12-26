/** The lens this phone is looking through: a filter on the Library, links and new notes. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { HostLink } from '../device/link';
import { t } from '../i18n';
import { Segments } from '../ui';
import { fetchLenses, type LensName } from './api';

const storageKey = 'omnethry.lens';

export const lensNames: LensName[] = ['work', 'personal'];

interface Lens {
  lens: LensName | null;
  choose: (lens: LensName | null) => void;
}

const LensContext = createContext<Lens | null>(null);

export function LensProvider({ children }: { children: ReactNode }) {
  const [lens, setLens] = useState<LensName | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(storageKey)
      .then((stored) => {
        const known = lensNames.find((name) => name === stored);
        if (known) setLens(known);
      })
      // Without storage nothing is filtered.
      .catch(() => undefined);
  }, []);

  const value = useMemo<Lens>(
    () => ({
      lens,
      choose(next) {
        setLens(next);
        (next ? AsyncStorage.setItem(storageKey, next) : AsyncStorage.removeItem(storageKey)).catch(() => undefined);
      },
    }),
    [lens],
  );

  return <LensContext value={value}>{children}</LensContext>;
}

export function useLens(): Lens {
  const lens = use(LensContext);
  if (!lens) throw new Error('LensProvider is missing.');
  return lens;
}

export function LensSwitcher() {
  const { lens, choose } = useLens();
  return (
    <Segments<LensName | 'all'>
      label={t('lens.label')}
      value={lens ?? 'all'}
      onChange={(next) => choose(next === 'all' ? null : next)}
      options={(['all', ...lensNames] as const).map((value) => ({ value, label: t(`lens.${value}`) }))}
    />
  );
}

/** What a note made under a lens is tagged with, so that the lens still shows it. */
export async function tagsForNew(link: HostLink, lens: LensName | null): Promise<string[]> {
  if (!lens) return [];
  const { items } = await fetchLenses(link);
  return items.find((item) => item.lens === lens)?.tags.slice(0, 1) ?? [];
}
