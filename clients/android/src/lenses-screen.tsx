/** Which tags each lens looks for. Shared with every client; the lens in use is this phone's own. */
import { useState } from 'react';
import { useDevice, useFollow } from './device/context';
import { describe } from './errors';
import { t } from './i18n';
import { fetchLenses, type LensName } from './records/api';
import { lensNames } from './records/lens';
import { useChange } from './records/use-change';
import { Body, Button, Field, Panel, Screen } from './ui';

type Tags = Partial<Record<LensName, string>>;

const list = (text: string) =>
  text
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);

export function LensesScreen() {
  const { link, host, retry } = useDevice();
  const { busy, error, run } = useChange();
  const [stored, setStored] = useState<Tags | null>(null);
  // Only what has been typed, so that a change elsewhere shows in the rest.
  const [typed, setTyped] = useState<Tags>({});
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState('');
  const offline = host !== 'ready' && host !== 'checking';

  const reload = () => {
    if (!link) return;
    void fetchLenses(link)
      .then((found) => {
        setStored(Object.fromEntries(found.items.map((item) => [item.lens, item.tags.join(', ')])));
        setFailed('');
      })
      .catch((failure: unknown) => setFailed(describe(failure)));
  };
  useFollow(['tags'], reload);

  const changed = lensNames.filter((name) => typed[name] !== undefined && typed[name] !== stored?.[name]);

  const save = async () => {
    const done = await run(async () => {
      for (const lens of changed) await link!.command('lens.set', { lens, tags: list(typed[lens]!) });
    });
    if (!done) return;
    setStored({ ...stored, ...typed });
    setTyped({});
    setSaved(true);
    reload();
  };

  return (
    <Screen>
      {offline && (
        <Panel>
          <Body>{t('phone.offline')}</Body>
          <Button label={t('common.retry')} onPress={retry} />
        </Panel>
      )}
      <Panel>
        <Body>{t('lens.intro')}</Body>
        {failed && !offline ? <Body error>{failed}</Body> : null}
        {!stored && !failed && !offline && <Body muted>{t('common.loading')}</Body>}
        {stored &&
          lensNames.map((name) => (
            <Field
              key={name}
              label={t('lens.tags', { lens: t(`lens.${name}`) })}
              value={typed[name] ?? stored[name] ?? ''}
              onChangeText={(text) => {
                setSaved(false);
                setTyped({ ...typed, [name]: text });
              }}
            />
          ))}
        <Button
          label={t('lens.save')}
          primary
          disabled={offline || busy || changed.length === 0}
          onPress={() => void save()}
        />
        {saved && <Body>{t('lens.saved')}</Body>}
        {error ? <Body error>{error}</Body> : null}
      </Panel>
    </Screen>
  );
}
