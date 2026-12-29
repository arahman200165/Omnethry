import { emptyCriteria } from '@omnethry/contracts/search';
import { useLocalSearchParams } from 'expo-router';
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
import { ProjectList } from './project-list';
import { RecordList } from './record-list';
import { SearchView, type Searching } from './search-view';
import { taskChoice, TaskList } from './task-list';
import { UndoBar } from './triage';

const views = {
  active: { label: 'library.active', empty: 'library.empty' },
  archived: { label: 'library.archived', empty: 'library.archived.empty' },
  trashed: { label: 'library.trash', empty: 'library.trash.empty' },
} as const;

type ViewName = keyof typeof views | 'tasks' | 'projects' | 'search';

const viewNames = ['active', 'tasks', 'projects', 'search', 'archived', 'trashed'] as const;

const viewLabel = (view: ViewName) =>
  view === 'tasks'
    ? 'library.tasks'
    : view === 'projects'
      ? 'library.projects'
      : view === 'search'
        ? 'search.title'
        : views[view].label;

const fresh = (): Searching => ({ criteria: emptyCriteria(), includeRestricted: false, viewId: null });

export function LibraryScreen() {
  const { host, retry } = useDevice();
  const { colors } = useTheme();
  const { lens } = useLens();
  // A link may ask for one of the lists, as the prompt to review the trash does.
  const asked = useLocalSearchParams<{ view?: string }>().view;
  const [view, setView] = useState<ViewName>('active');
  const [followed, setFollowed] = useState<string | undefined>();
  if (asked !== followed) {
    setFollowed(asked);
    if (asked === 'trashed' || asked === 'tasks' || asked === 'search') setView(asked);
  }
  // Kept here, so that a look at another list does not lose it.
  const [searching, setSearching] = useState(fresh);
  const [tasks, setTasks] = useState(taskChoice);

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
      options={viewNames.map((value) => ({ value, label: t(viewLabel(value)) }))}
    />
  );

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      {view === 'search' ? (
        <SearchView searching={searching} setSearching={setSearching} fresh={fresh} header={tabs} />
      ) : view === 'tasks' ? (
        <TaskList choice={tasks} setChoice={setTasks} header={tabs} />
      ) : view === 'projects' ? (
        <ProjectList header={tabs} />
      ) : (
        <RecordList
          // A selection belongs to the view and lens it was made in.
          key={`${view}:${lens}`}
          list={view}
          lens={lens}
          empty={name ? t('lens.empty', { lens: name }) : t(views[view].empty)}
          actions={view === 'active' ? ['archive', 'tag', 'untag', 'project'] : view === 'trashed' ? ['purge'] : []}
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
