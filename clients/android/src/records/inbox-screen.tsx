import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { useFormat } from '../format';
import { t } from '../i18n';
import { QueueList } from '../queue/queue-list';
import { useQueue } from '../queue/use-queue';
import { useTheme } from '../theme';
import { Body, Button, Panel, Screen, Segments, styles } from '../ui';
import { RecordList } from './record-list';
import { UndoBar } from './triage';

/** When the computer cannot be reached, so what is missing here is not mistaken for nothing. */
export function LastContact() {
  const { contact } = useDevice();
  const format = useFormat();
  return <Body muted>{contact ? t('phone.lastContact', { when: format(contact) }) : t('phone.lastContact.none')}</Body>;
}

export function InboxScreen() {
  const { host, retry } = useDevice();
  const { colors } = useTheme();
  const router = useRouter();
  const waiting = useQueue().items.length;
  const [view, setView] = useState<'inbox' | 'deferred'>('inbox');

  if (host !== 'ready' && host !== 'checking') {
    return (
      <Screen>
        <Panel>
          <Body>{t('phone.offline.inbox')}</Body>
          <LastContact />
          <Button label={t('common.retry')} onPress={retry} />
        </Panel>
        <QueueList />
      </Screen>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      <RecordList
        // A selection belongs to the view it was made in.
        key={view}
        list={view}
        empty={t(view === 'inbox' ? 'inbox.empty' : 'inbox.deferred.empty')}
        actions={['archive', 'defer', 'tag', 'untag']}
        header={
          <>
            <Segments
              label={t('inbox.views')}
              value={view}
              onChange={setView}
              options={[
                { value: 'inbox', label: t('inbox.current') },
                { value: 'deferred', label: t('inbox.deferred') },
              ]}
            />
            {waiting > 0 && (
              <Panel>
                <Body>{t('phone.queue.count', { count: waiting })}</Body>
                <Button label={t('phone.capture.viewQueue')} onPress={() => router.push('/queue')} />
              </Panel>
            )}
          </>
        }
      />
    </View>
  );
}
