import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { t } from '../i18n';
import { NewNoteButton } from '../notes/new-note-button';
import { tagsForNew, useLens } from '../records/lens';
import { NewTask } from '../records/new-task';
import { UndoBar } from '../records/triage';
import { useChange } from '../records/use-change';
import { Body, Button, Choice, Field, Sheet, styles } from '../ui';
import { useWhen } from './reminder-form';
import { useTodayChanges } from './today-changes';

/** One place to add anything: a capture, a task, a note or a reminder. */
export function AddSheet({ onCapture, onClose }: { onCapture: () => void; onClose: () => void }) {
  const { host } = useDevice();
  const router = useRouter();
  const [step, setStep] = useState<'choose' | 'task' | 'reminder'>('choose');
  const offline = host !== 'ready' && host !== 'checking';
  const open = (id: string) => {
    onClose();
    router.push({ pathname: '/record/[id]', params: { id } });
  };

  if (step === 'task') return <NewTask onClose={onClose} onCreated={open} />;
  if (step === 'reminder') return <NewReminder onClose={onClose} onCreated={open} />;
  return (
    <Sheet title={t('add.open')} onClose={onClose}>
      {/* Only a capture can be made while the computer is away. */}
      <View style={styles.choices}>
        <Choice label={t('capture.open')} hue="cyan" onPress={onCapture} />
        <Choice label={t('task.new')} hue="teal" disabled={offline} onPress={() => setStep('task')} />
        <NewNoteButton asChoice onStarted={onClose} />
        <Choice label={t('add.reminder')} hue="violet" disabled={offline} onPress={() => setStep('reminder')} />
      </View>
      <Button label={t('common.cancel')} onPress={onClose} />
    </Sheet>
  );
}

/** A reminder needs something to be about, so this makes the task it reminds of. */
function NewReminder({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const { link } = useDevice();
  const { lens } = useLens();
  const changes = useTodayChanges();
  const { busy, error, run } = useChange();
  const [title, setTitle] = useState('');
  const when = useWhen();
  // The same for every attempt, so that trying again cannot make a second task.
  const [ids] = useState(() => ({
    id: native.randomUuid(),
    editorId: native.randomUuid(),
    reminderId: native.randomUuid(),
  }));
  const [made, setMade] = useState<number | null>(null);

  const add = () =>
    void run(async () => {
      let revision = made;
      if (revision === null) {
        const receipt = await link!.command(
          'task.create',
          { title: title.trim(), editorId: ids.editorId, body: '', tags: await tagsForNew(link!, lens) },
          { subjectId: ids.id },
        );
        revision = Number(receipt.revision);
        setMade(revision);
      }

      // Refused, say for a time that has passed: the task stays and the time can be corrected.
      if (await changes.addReminder(ids.id, revision, { at: when.at! }, ids.reminderId)) onCreated(ids.id);
    });

  return (
    <Sheet title={t('add.reminder')} onClose={onClose}>
      <UndoBar />
      <Field
        label={t('add.reminderTitle')}
        value={title}
        onChangeText={setTitle}
        maxLength={500}
        autoFocus
        autoCapitalize="sentences"
        autoCorrect
      />
      {when.fields(busy)}
      <Body muted>{t('add.reminderHint')}</Body>
      {error ? <Body error>{error}</Body> : null}
      <Button label={t('reminder.add')} primary disabled={busy || !title.trim() || !when.at} onPress={add} />
      <Button label={t('common.cancel')} onPress={onClose} />
    </Sheet>
  );
}
