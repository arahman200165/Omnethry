import { ended, type ProjectSummary } from '@omnethry/contracts/planning';
import { fills, fontSize, hueOf, ink, radius, spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text, type } from '../text';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Checkbox, Field, Sheet, styles } from '../ui';
import { day } from './dates';
import { tagsForNew, useLens } from './lens';
import { projectStatusKey } from './planning-text';
import { useChange } from './use-change';
import { useProjects } from './use-projects';

/** The owner's projects, by title. */
export function ProjectList({ header }: { header: ReactNode }) {
  const router = useRouter();
  const { colors } = useTheme();
  const owner = useOwner();
  const { projects, error, reload } = useProjects();
  const [showEnded, setShowEnded] = useState(false);
  const [creating, setCreating] = useState(false);
  const shown = (projects ?? []).filter((project) => showEnded || (!project.archived && !ended(project.status)));
  const open = (id: string) => router.push({ pathname: '/record/[id]', params: { id } });

  const meta = (project: ProjectSummary) =>
    [
      t(projectStatusKey(project.status)),
      project.archived ? t('record.archivedState') : null,
      t('project.countsShort', { open: Number(project.openCount), waiting: Number(project.waitingCount) }),
      project.targetDate ? t('project.targetOn', { date: day(project.targetDate, owner?.region) }) : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <>
      <FlatList
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[own.content, styles.clear]}
        data={shown}
        keyExtractor={(project) => project.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={own.header}>
            {header}
            <Button label={t('project.new')} primary onPress={() => setCreating(true)} />
            <Checkbox label={t('project.showEnded')} checked={showEnded} onChange={setShowEnded} />
            {error ? (
              <>
                <Body error>{error}</Body>
                <Button label={t('common.retry')} onPress={reload} />
              </>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          projects ? (
            <Body muted>{t(projects.length ? 'project.emptyShown' : 'project.empty')}</Body>
          ) : error ? undefined : (
            <Body muted>{t('common.loading')}</Body>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.title}. ${meta(item)}`}
            onPress={() => open(item.id)}
            style={[own.row, { backgroundColor: fills[hueOf(item.id)] }]}
          >
            <Text style={[type.heading, own.title, { color: ink }]}>{item.title}</Text>
            <Text style={[own.meta, { color: ink }]}>{meta(item)}</Text>
          </Pressable>
        )}
      />
      {creating && (
        <NewProject
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            reload();
            open(id);
          }}
        />
      )}
    </>
  );
}

function NewProject({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const { link } = useDevice();
  const { lens } = useLens();
  const { busy, error, run } = useChange();
  const [title, setTitle] = useState('');
  const [outcome, setOutcome] = useState('');
  // The same for every attempt, so that trying again cannot make two.
  const [ids] = useState(() => ({ id: native.randomUuid(), editorId: native.randomUuid() }));

  const create = () =>
    void run(async () => {
      await link!.command(
        'project.create',
        {
          title: title.trim(),
          editorId: ids.editorId,
          body: '',
          outcome,
          tags: await tagsForNew(link!, lens),
        },
        { subjectId: ids.id },
      );
      onCreated(ids.id);
    });

  return (
    <Sheet title={t('project.new')} onClose={onClose}>
      <Field
        label={t('record.title')}
        value={title}
        onChangeText={setTitle}
        maxLength={500}
        autoFocus
        autoCapitalize="sentences"
        autoCorrect
      />
      <Field
        label={t('project.outcome')}
        value={outcome}
        onChangeText={setOutcome}
        multiline
        maxLength={2000}
        autoCapitalize="sentences"
        autoCorrect
      />
      <Body muted>{t('project.outcomeHint')}</Body>
      {error ? <Body error>{error}</Body> : null}
      <View style={styles.actions}>
        <Button label={t('task.create')} primary disabled={busy || !title.trim()} onPress={create} />
        <Button label={t('common.cancel')} onPress={onClose} />
      </View>
    </Sheet>
  );
}

const own = StyleSheet.create({
  content: { padding: spacing.m, gap: spacing.s },
  header: { gap: spacing.s, alignItems: 'flex-start' },
  row: {
    minHeight: touchTarget,
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.m,
    paddingHorizontal: spacing.l,
    borderRadius: radius.card,
  },
  title: { fontSize: fontSize.title },
  meta: { fontSize: fontSize.small },
});
