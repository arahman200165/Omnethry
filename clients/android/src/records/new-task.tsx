import { choosable, type ProjectSummary } from '@omnethry/contracts/planning';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { Body, Button, Field, Select, Sheet, styles } from '../ui';
import { fetchProjects } from './api';
import { day, isDate } from './dates';
import { tagsForNew, useLens } from './lens';
import { projectName } from './planning-text';
import { useChange } from './use-change';

/** A title, and for a task of its own, where it belongs and when it is due. */
export function NewTask({
  fromId,
  projectId,
  onCreated,
  onClose,
}: {
  /** Makes a second action linked to this record, which gives it its project and tags. */
  fromId?: string;
  projectId?: string;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const { link } = useDevice();
  const owner = useOwner();
  const { lens } = useLens();
  const { busy, error, run } = useChange();
  const [title, setTitle] = useState('');
  const [project, setProject] = useState(projectId ?? '');
  const [due, setDue] = useState('');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  // The same for every attempt, so that trying again cannot make a second task.
  const [ids] = useState(() => ({ id: native.randomUuid(), editorId: native.randomUuid() }));
  const date = due.trim();
  const badDate = date !== '' && !isDate(date);

  useEffect(() => {
    if (!link || fromId) return;
    void fetchProjects(link).then(
      (found) => setProjects(choosable(found)),
      () => undefined,
    );
  }, [link, fromId]);

  const create = () =>
    void run(async () => {
      await link!.command(
        'task.create',
        {
          title: title.trim(),
          editorId: ids.editorId,
          body: '',
          fromId,
          projectId: fromId ? undefined : project || undefined,
          due: date || undefined,
          tags: fromId ? undefined : await tagsForNew(link!, lens),
        },
        { subjectId: ids.id },
      );
      onCreated(ids.id);
    });

  return (
    <Sheet title={t(fromId ? 'task.linked' : 'task.new')} onClose={onClose}>
      <Field
        label={t('record.title')}
        value={title}
        onChangeText={setTitle}
        maxLength={500}
        autoFocus
        autoCapitalize="sentences"
        autoCorrect
      />
      {fromId ? (
        <Body muted>{t('task.linkedHint')}</Body>
      ) : (
        <>
          <Select
            label={t('project.field')}
            value={project}
            options={[
              { value: '', label: t('project.none') },
              ...projects.map((each) => ({ value: each.id, label: projectName(each) })),
            ]}
            onChange={setProject}
          />
          <Field
            label={t('capture.due')}
            value={due}
            onChangeText={setDue}
            placeholder={t('phone.task.datePlaceholder')}
            keyboardType="numbers-and-punctuation"
            maxLength={10}
          />
          {date.length === 10 && <Body muted>{badDate ? t('error.date') : day(date, owner?.region)}</Body>}
        </>
      )}
      {error ? <Body error>{error}</Body> : null}
      <View style={styles.actions}>
        <Button label={t('task.create')} primary disabled={busy || !title.trim() || badDate} onPress={create} />
        <Button label={t('common.cancel')} onPress={onClose} />
      </View>
    </Sheet>
  );
}
