import type { MessageKey } from '@omnethry/design';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { dropPurged } from '../device/purge';
import { describe } from '../errors';
import { t } from '../i18n';
import { Body, Button, Sheet, styles } from '../ui';
import { fetchPurgePreview, type PurgePreview } from './api';
import { useTriage } from './triage';

/**
 * Says what deleting these for good would take with them, and asks. Nothing is deleted without the
 * computer, and the owner proves who they are each time.
 */
export function PurgeSheet({ ids, onClose, onPurged }: { ids: string[]; onClose: () => void; onPurged: () => void }) {
  const { link } = useDevice();
  const { perform, busy } = useTriage();
  const [preview, setPreview] = useState<PurgePreview | null>(null);
  const [error, setError] = useState('');
  const wanted = ids.join();

  const load = useCallback(() => {
    void fetchPurgePreview(link!, wanted.split(','))
      .then((found) => {
        setPreview(found);
        setError('');
      })
      .catch((failure: unknown) => setError(describe(failure)));
  }, [link, wanted]);

  useEffect(load, [load]);

  const items = preview?.items ?? [];
  const purge = async () => {
    const done = await perform(async (say) => {
      try {
        await link!.command('record.purge', {
          items: items.map(({ id, revision }) => ({ id, revision: Number(revision) })),
        });
      } catch (failure) {
        // The owner turned back when asked to approve, and the question stays.
        if ((failure as { code?: string }).code === 'auth.cancelled') return false;
        throw failure;
      }
      say({ text: t('phone.purge.done', { count: items.length }) });
    });
    if (!done) return;
    void dropPurged(link!);
    onPurged();
  };

  return (
    <Sheet title={t('phone.purge.heading', { count: preview ? items.length : ids.length })} onClose={onClose}>
      {!preview && !error && <Body muted>{t('common.loading')}</Body>}
      {error ? (
        <>
          <Body error>{error}</Body>
          <Button label={t('common.retry')} onPress={load} />
        </>
      ) : null}
      {preview && items.length === 0 && <Body>{t('purge.none')}</Body>}
      {items.map((item) => (
        <View key={item.id}>
          <Body>{item.title}</Body>
          {item.effects.map((effect) => (
            <Body key={effect.code} muted>
              {t(`phone.purge.effect.${effect.code}` as MessageKey, { count: Number(effect.count) })}
            </Body>
          ))}
        </View>
      ))}
      {preview && preview.unavailable.length > 0 && items.length > 0 && (
        <Body>{t('phone.purge.unavailable', { count: preview.unavailable.length })}</Body>
      )}
      {items.length > 0 && (
        <>
          <Body>{t('purge.intro')}</Body>
          <Body muted>{t('purge.kept')}</Body>
        </>
      )}
      <View style={styles.actions}>
        <Button label={t('common.cancel')} onPress={onClose} />
        {items.length > 0 && (
          <Button label={t('purge.confirm')} disabled={busy} destructive onPress={() => void purge()} />
        )}
      </View>
    </Sheet>
  );
}
