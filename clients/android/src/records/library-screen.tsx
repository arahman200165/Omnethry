import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { DraftsList } from '../notes/drafts-list';
import { NewNoteButton } from '../notes/new-note-button';
import { useTheme } from '../theme';
import { Body, Button, Panel, Screen, Segments, styles } from '../ui';
import { LastContact } from './inbox-screen';
import { LensSwitcher, useLens } from './lens';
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
  const { lens } = useLens();
  const [view, setView] = useState<keyof typeof views>('active');

  if (host !== 'ready' && host !== 'checking') {
    return (
      <Screen>
        <Panel>
          <Body>{t('phone.offline')}</Body>
          <LastContact />
          <Button label={t('common.retry')} onPress={retry} />
        </Panel>
        <Body muted>{t('note.offline.drafts')}</Body>
        <NewNoteButton />
        <DraftsList />
      </Screen>
    );
  }

  const name = lens ? t(`lens.${lens}`) : null;

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      <RecordList
        // A selection belongs to the view and lens it was made in.
        key={`${view}:${lens}`}
        list={view}
        lens={lens}
        empty={name ? t('lens.empty', { lens: name }) : t(views[view].empty)}
        actions={view === 'active' ? ['archive', 'tag', 'untag'] : []}
        header={
          <>
            <Segments
              label={t('library.views')}
              value={view}
              onChange={setView}
              options={(['active', 'archived', 'trashed'] as const).map((value) => ({
                value,
                label: t(views[value].label),
              }))}
            />
            <LensSwitcher />
            {name ? <Body muted>{t('lens.showing', { lens: name })}</Body> : null}
            <NewNoteButton />
            <DraftsList />
          </>
        }
      />
    </View>
  );
}
