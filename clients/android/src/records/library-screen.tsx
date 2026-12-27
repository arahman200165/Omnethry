import { emptyCriteria } from '@omnethry/contracts/search';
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
import { SearchView, type Searching } from './search-view';
import { UndoBar } from './triage';

const views = {
  active: { label: 'library.active', empty: 'library.empty' },
  archived: { label: 'library.archived', empty: 'library.archived.empty' },
  trashed: { label: 'library.trash', empty: 'library.trash.empty' },
} as const;

type ViewName = keyof typeof views | 'search';

const fresh = (): Searching => ({ criteria: emptyCriteria(), includeRestricted: false, viewId: null });

export function LibraryScreen() {
  const { host, retry } = useDevice();
  const { colors } = useTheme();
  const { lens } = useLens();
  const [view, setView] = useState<ViewName>('active');
  // Kept here, so that a look at another list does not lose it.
  const [searching, setSearching] = useState(fresh);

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
  const tabs = (
    <Segments<ViewName>
      label={t('library.views')}
      value={view}
      onChange={setView}
      options={(['active', 'search', 'archived', 'trashed'] as const).map((value) => ({
        value,
        label: t(value === 'search' ? 'search.title' : views[value].label),
      }))}
    />
  );

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      {view === 'search' ? (
        <SearchView searching={searching} setSearching={setSearching} fresh={fresh} header={tabs} />
      ) : (
        <RecordList
          // A selection belongs to the view and lens it was made in.
          key={`${view}:${lens}`}
          list={view}
          lens={lens}
          empty={name ? t('lens.empty', { lens: name }) : t(views[view].empty)}
          actions={view === 'active' ? ['archive', 'tag', 'untag'] : []}
          header={
            <>
              {tabs}
              <LensSwitcher />
              {name ? <Body muted>{t('lens.showing', { lens: name })}</Body> : null}
              <NewNoteButton />
              <DraftsList />
            </>
          }
        />
      )}
    </View>
  );
}
