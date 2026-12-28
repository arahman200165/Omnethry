import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { t } from '../i18n';
import { queue } from '../queue/queue';
import { Body, Button, Panel, styles } from '../ui';
import { reviewTrashLater, trashDue } from './notify';

/**
 * Asks, now and then, for what has sat in the trash for over 30 days to be looked over.
 * `read` is when Today was last read: days pass without anything changing, so it asks again with it.
 */
export function TrashCard({ read }: { read?: string }) {
  const { link, host } = useDevice();
  const router = useRouter();
  const [due, setDue] = useState(0);

  const load = useCallback(() => {
    if (!link || host !== 'ready') return;
    // Only a prompt, so a failure to read it says nothing.
    void trashDue(link).then(setDue, () => undefined);
  }, [link, host]);

  useFollow(['record'], load);
  useEffect(load, [load, read]);

  if (!due || host !== 'ready') return null;
  return (
    <Panel>
      <Body>{t('phone.trash.due', { count: due })}</Body>
      <View style={styles.actions}>
        <Button
          label={t('trash.review')}
          onPress={() => router.push({ pathname: '/library', params: { view: 'trashed' } })}
        />
        <Button
          label={t('trash.notNow')}
          onPress={() => {
            setDue(0);
            void reviewTrashLater();
          }}
        />
      </View>
    </Panel>
  );
}

/** Says once that something typed here went with a record that was deleted for good. */
export function RemovedNotice() {
  const [removed, setRemoved] = useState(false);

  useEffect(() => {
    const load = () => void queue.removed().then(setRemoved, () => undefined);
    load();
    return queue.subscribe(load);
  }, []);

  if (!removed) return null;
  return (
    <Panel>
      <Body>{t('purge.draftRemoved')}</Body>
      <Button label={t('common.close')} onPress={() => void queue.dismissRemoved()} />
    </Panel>
  );
}
