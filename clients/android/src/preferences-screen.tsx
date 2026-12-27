import { ApiError, call, type components, type PreferencesView } from '@omnethry/contracts';
import { themePreferences, weekDays, regionChoices } from '@omnethry/design';
import { useEffect, useRef, useState } from 'react';
import { useDevice, useFollow } from './device/context';
import { native } from './device/native';
import { store } from './device/store';
import { describe } from './errors';
import { useFormat } from './format';
import { t } from './i18n';
import { NotifyPanel } from './today/notify-panel';
import { WorkingHoursPanel } from './today/working-hours';
import { Body, Button, Panel, Screen, Select } from './ui';

type Values = PreferencesView['values'];
type Options = components['schemas']['PreferenceOptions'];

interface Loaded {
  view: PreferencesView;
  options: Options;
  savedAt: string;
}

const themeLabels = { system: 'theme.system', dark: 'theme.dark', light: 'theme.light' } as const;

const same = (a: Values, b: Values) => (Object.keys(a) as (keyof Values)[]).every((key) => a[key] === b[key]);

export function PreferencesScreen() {
  const { link } = useDevice();
  const format = useFormat();
  const [loaded, setLoaded] = useState<Loaded>();
  const [draft, setDraft] = useState<Values>();
  const [offline, setOffline] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // One ID for one change, so that pressing Save again after a lost reply cannot apply it twice.
  const pending = useRef<{ id: string; at: string; content: string } | null>(null);
  const current = useRef<{ loaded?: Loaded; draft?: Values; busy: boolean }>({ busy: false });
  useEffect(() => {
    current.current = { loaded, draft, busy };
  });

  const load = async (discard = false) => {
    if (!link) return;
    try {
      const [view, options] = await Promise.all([
        call(link.client.GET('/api/v1/preferences')),
        call(link.client.GET('/api/v1/preferences/options')),
      ]);
      const next = { view, options, savedAt: new Date().toISOString() };
      await store.write('preferences', view);
      await store.write('preferences.screen', next);
      setOffline(false);
      setError('');

      const now = current.current;
      // A save in progress settles what is on screen itself.
      if (now.busy) return;
      const edited = now.loaded && now.draft && !same(now.draft, now.loaded.view.values);
      if (!discard && edited && view.revision > now.loaded!.view.revision && !same(now.draft!, view.values)) {
        // A change made elsewhere must not throw away an unsaved edit.
        setConflict(true);
        return;
      }
      if (discard || !edited) setDraft(view.values);
      setLoaded(next);
      setConflict(false);
    } catch (failure) {
      // What was last seen is better than nothing, and is marked as old.
      const kept = current.current.loaded ?? (await store.read<Loaded>('preferences.screen'));
      if (kept) {
        setLoaded(kept);
        setDraft((value) => value ?? kept.view.values);
        setOffline(true);
      } else {
        setError(describe(failure));
      }
    }
  };
  useFollow(['preferences'], () => void load());

  const save = async () => {
    if (!link || !loaded || !draft) return;
    const content = JSON.stringify([draft, loaded.view.revision]);
    if (pending.current?.content !== content) {
      pending.current = { id: native.randomUuid(), at: new Date().toISOString(), content };
    }
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      await link.command('preferences.update', draft, {
        expectedRevision: loaded.view.revision,
        commandId: pending.current.id,
        occurredAt: pending.current.at,
      });
      pending.current = null;
      const view = await call(link.client.GET('/api/v1/preferences'));
      await store.write('preferences', view);
      setLoaded({ ...loaded, view });
      setDraft(view.values);
      setSaved(true);
      setConflict(false);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'revision_conflict') setConflict(true);
      else setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  if (!loaded || !draft) {
    return (
      <Screen>
        {error ? (
          <Panel>
            <Body error>{error}</Body>
            <Button label={t('common.retry')} onPress={() => void load()} />
          </Panel>
        ) : (
          <Body muted>{t('common.loading')}</Body>
        )}
      </Screen>
    );
  }

  const { options } = loaded;
  const set = (name: keyof Values) => (value: string) => {
    setDraft({ ...draft, [name]: value } as Values);
    setSaved(false);
  };
  const plain = (values: string[]) => values.map((value) => ({ value, label: value }));
  const weekday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' });

  return (
    <Screen>
      {offline && (
        <Panel>
          <Body>{t('phone.preferences.stale', { when: format(loaded.savedAt) })}</Body>
          <Button label={t('common.retry')} onPress={() => void load()} />
        </Panel>
      )}
      <Panel>
        <Select
          label={t('field.language')}
          value={draft.language}
          options={options.languages.map((value) => ({ value, label: t('language.en') }))}
          onChange={set('language')}
        />
        <Select
          label={t('field.region')}
          value={draft.region}
          options={regionChoices(draft.region)}
          onChange={set('region')}
        />
        <Select
          label={t('field.timeZone')}
          value={draft.timeZone}
          options={plain(options.timeZones)}
          onChange={set('timeZone')}
        />
        <Select
          label={t('field.weekStart')}
          value={draft.weekStart}
          // 1 January 2024 was a Monday.
          options={weekDays.map((value, day) => ({ value, label: weekday.format(Date.UTC(2024, 0, day + 1)) }))}
          onChange={set('weekStart')}
        />
        <Select
          label={t('field.currency')}
          value={draft.currency}
          options={plain(options.currencies)}
          onChange={set('currency')}
        />
        <Select
          label={t('field.theme')}
          value={draft.theme}
          options={themePreferences.map((value) => ({ value, label: t(themeLabels[value]) }))}
          onChange={set('theme')}
        />
        <Body muted>{t('phone.preferences.theme')}</Body>

        {conflict && (
          <>
            <Body error>{t('phone.preferences.conflict')}</Body>
            <Button label={t('preferences.reload')} onPress={() => void load(true)} />
          </>
        )}
        {error ? <Body error>{error}</Body> : null}
        <Button
          label={t('preferences.save')}
          primary
          disabled={busy || offline || conflict}
          onPress={() => void save()}
        />
        {saved && <Body muted>{t('preferences.saved')}</Body>}
      </Panel>
      <WorkingHoursPanel />
      <NotifyPanel />
    </Screen>
  );
}
