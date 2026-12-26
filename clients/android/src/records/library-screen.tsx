import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, Screen, Segments, styles } from '../ui';
import { LastContact } from './inbox-screen';
import { RecordList } from './record-list';
import { UndoBar } from './triage';

const views = {
  active: { label: 'library.active', empty: 'library.empty' },
  archived: { label: 'library.archived', empty: 'library.archived.empty' },
  trashed: { label: 'library.trash', empty: 'library.trash.empty' },
} as const;

export function LibraryScreen() {
  const { host, retry } = useDevice();
  const { colors } = useTheme();
  const [view, setView] = useState<keyof typeof views>('active');

  if (host !== 'ready' && host !== 'checking') {
    return (
      <Screen>
        <Panel>
          <Body>{t('phone.offline')}</Body>
          <LastContact />
          <Button label={t('common.retry')} onPress={retry} />
        </Panel>
      </Screen>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      <RecordList
        key={view}
        list={view}
        empty={views[view].empty}
        actions={view === 'active' ? ['archive'] : []}
        header={
          <Segments
            label={t('library.views')}
            value={view}
            onChange={setView}
            options={(['active', 'archived', 'trashed'] as const).map((value) => ({
              value,
              label: t(views[value].label),
            }))}
          />
        }
      />
    </View>
  );
}
