import { call, type PreferencesView } from '@omnethry/contracts';
import { useState } from 'react';
import { useDevice, useFollow } from './device/context';
import { store } from './device/store';

/** The owner's preferences: read from the computer, or the last ones seen. */
export function useOwner(): PreferencesView['values'] | undefined {
  const { link } = useDevice();
  const [values, setValues] = useState<PreferencesView['values']>();

  useFollow(['preferences'], () => {
    if (!link) return;
    void call(link.client.GET('/api/v1/preferences'))
      .then(async (view) => {
        await store.write('preferences', view);
        return view;
      })
      .catch(() => store.read<PreferencesView>('preferences'))
      .then((view) => setValues(view?.values))
      // Without either, the phone's own way of writing dates will do.
      .catch(() => undefined);
  });

  return values;
}

/** A date and time as the owner reads them: their time zone and region. */
export function useFormat() {
  const values = useOwner();

  return (instant: string) => {
    const format = (timeZone?: string, region?: string) =>
      new Intl.DateTimeFormat(region, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(instant));
    try {
      return format(values?.timeZone, values?.region);
    } catch {
      // The host may know a time zone this phone does not yet.
      return format();
    }
  };
}
