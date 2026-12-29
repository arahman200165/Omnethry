import { ended, projectStates, type ProjectInfo, type ProjectMember } from '@omnethry/contracts/planning';
import { fontSize, spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Field, Panel, Select, styles } from '../ui';
import { fetchMembers, fetchPlanning, fetchRecord } from './api';
import { useRecordMenu } from './record-menu';
import { DateField } from './date-field';
import { NewTask } from './new-task';
import { usePlanningChanges, type ProjectFields } from './planning-changes';
import { factsLine, projectStatusKey } from './planning-text';
import { RecordPicker } from './record-picker';
import { kindLabel } from './record-row';
import { useTriage } from './triage';

interface Shown {
  recordId: string;
  revision: number;
  project: ProjectInfo;
  disabled: boolean;
  changed: () => void;
}

/** A project's state and what it is for, then what is in it, in the owner's order. */
export function ProjectPanel({ archived, ...shown }: Shown & { archived: boolean }) {
  const { recordId, revision, project, changed } = shown;
  const changes = usePlanningChanges();
  const disabled = shown.disabled || changes.busy;
  const [outcome, setOutcome] = useState<string | null>(null);
  const before: ProjectFields = { outcome: project.outcome, targetDate: project.targetDate ?? null };

  const save = async (patch: Partial<ProjectFields>) => {
    const saved = await changes.updateProject(recordId, revision, { ...before, ...patch }, before);
    changed();
    return saved;
  };

  return (
    <>
      <Panel title={t('record.kind.project')}>
        <Select
          label={t('task.status')}
          value={project.status}
          options={projectStates.map((state) => ({ value: state, label: t(projectStatusKey(state)) }))}
          onChange={(value) => {
            if (disabled || value === project.status) return;
            void changes
              .projectStatus(recordId, revision, value as ProjectInfo['status'], project.status)
              .then(changed);
          }}
        />
        <Body>
          {t('project.counts', {
            open: Number(project.counts.open),
            waiting: Number(project.counts.waiting),
            done: Number(project.counts.done),
          })}
        </Body>
        <Field
          label={t('project.outcome')}
          value={outcome ?? project.outcome}
          onChangeText={setOutcome}
          editable={!shown.disabled}
          multiline
          maxLength={2000}
          autoCorrect
          autoCapitalize="sentences"
        />
        <Body muted>{t('project.outcomeHint')}</Body>
        {outcome !== null && outcome !== project.outcome && (
          <Button
            label={t('project.outcomeSave')}
            disabled={disabled}
            onPress={() => void save({ outcome }).then((saved) => saved && setOutcome(null))}
          />
        )}
        <DateField
          label={t('project.target')}
          value={before.targetDate}
          disabled={disabled}
          onSave={(targetDate) => save({ targetDate })}
        />
      </Panel>

      <Members {...shown} open={!archived && !ended(project.status)} />
    </>
  );
}

function Members({ recordId, revision, changed, open, ...shown }: Shown & { open: boolean }) {
  const { link } = useDevice();
  const { colors } = useTheme();
  const router = useRouter();
  const menu = useRecordMenu();
  const owner = useOwner();
  const changes = usePlanningChanges();
  const { perform } = useTriage();
  const disabled = shown.disabled || changes.busy;
  const [members, setMembers] = useState<ProjectMember[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);
  const request = useRef(0);

  const reload = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    void fetchMembers(link, recordId)
      .then((found) => {
        if (mine !== request.current) return;
        setMembers(found);
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(describe(failure));
      });
  }, [link, recordId]);
  useFollow(['record'], reload);

  const after = () => {
    reload();
    changed();
  };

  /** Puts the member at `from` before the one now at `to`, or at the end. */
  const move = (from: number, to: number) =>
    void changes.order(recordId, revision, members![from]!.id, members![to]?.id ?? null).then(after);

  const add = (id: string) => {
    setAdding(false);
    void (async () => {
      let found: { revision: number; project: string | null } | null = null;
      // Read first: the change is made to what the record is now.
      const read = await perform(async () => {
        const [record, planning] = await Promise.all([fetchRecord(link!, id), fetchPlanning(link!, id)]);
        found = { revision: Number(record.revision), project: planning.project?.id ?? null };
      });
      if (read && found) {
        const { revision: at, project } = found;
        await changes.assign(id, at, recordId, project);
      }
      after();
    })();
  };

  return (
    <Panel title={t('project.items')}>
      {open && !shown.disabled && (
        <View style={styles.actions}>
          <Button label={t('task.new')} primary disabled={disabled} onPress={() => setCreating(true)} />
          <Button label={t('project.addExisting')} disabled={disabled} onPress={() => setAdding(true)} />
        </View>
      )}
      {error ? (
        <>
          <Body error>{error}</Body>
          <Button label={t('common.retry')} onPress={reload} />
        </>
      ) : null}
      {members === null && !error && <Body muted>{t('common.loading')}</Body>}
      {members?.length === 0 && <Body muted>{t('project.itemsEmpty')}</Body>}
      {members?.map((member, index) => (
        <View key={member.id} style={[own.member, { borderColor: colors.border }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/record/[id]', params: { id: member.id } })}
            style={own.words}
          >
            <Text style={[own.title, { color: colors.text }]}>{member.title}</Text>
            <Text style={[own.meta, { color: colors.textMuted }]}>
              {[
                member.kind === 'task' ? null : t(kindLabel(member.kind)),
                member.archived ? t('record.archivedState') : null,
                factsLine(member, owner?.region, owner?.timeZone),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </Pressable>
          <Button
            label="⋯"
            accessibilityLabel={t('menu.open', { title: member.title })}
            onPress={() => menu.open(member.id)}
          />
          {!shown.disabled && (
            <View style={styles.actions}>
              <Button
                label="↑"
                accessibilityLabel={t('project.moveUp', { title: member.title })}
                disabled={disabled || index === 0}
                onPress={() => move(index, index - 1)}
              />
              <Button
                label="↓"
                accessibilityLabel={t('project.moveDown', { title: member.title })}
                disabled={disabled || index === members.length - 1}
                onPress={() => move(index, index + 2)}
              />
              <Button
                label="×"
                accessibilityLabel={t('project.removeNamed', { title: member.title })}
                disabled={disabled}
                onPress={() => void changes.assign(member.id, Number(member.revision), null, recordId).then(after)}
              />
            </View>
          )}
        </View>
      ))}
      {creating && (
        <NewTask
          projectId={recordId}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            after();
          }}
        />
      )}
      {adding && <RecordPicker exclude={recordId} onPick={add} onClose={() => setAdding(false)} />}
    </Panel>
  );
}

const own = StyleSheet.create({
  member: { gap: spacing.s, borderTopWidth: 1, paddingTop: spacing.s },
  words: { minHeight: touchTarget, justifyContent: 'center', gap: spacing.xs },
  title: { fontSize: fontSize.body },
  meta: { fontSize: fontSize.small },
});
