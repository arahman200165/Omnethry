import {
  checklistLimit,
  estimatePresets,
  finished,
  priorities,
  type ChecklistItem,
  type TaskInfo,
} from '@omnethry/contracts/planning';
import { taskFields, type RecordPlanning, type TaskFields } from '@omnethry/contracts/today';
import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { native } from '../device/native';
import { useFormat } from '../format';
import { t } from '../i18n';
import { Body, Button, Checkbox, Field, Panel, Select, styles } from '../ui';
import { DateField } from './date-field';
import { DueEditor } from './due-editor';
import { NewTask } from './new-task';
import { usePlanningChanges } from './planning-changes';
import { estimateText, priorityKey, statusKey } from './planning-text';

interface Shown {
  recordId: string;
  revision: number;
  task: TaskInfo;
  /** A trashed task changes in nothing, and nothing does while the computer is away. */
  disabled: boolean;
  /** Something was changed, or refused, so what is shown should be read again. */
  changed: () => void;
}

/** A task's state, what it is planned by and its checklist. */
export function TaskPanel({ planning, ...shown }: Shown & { planning: RecordPlanning }) {
  const { recordId, revision, task, changed } = shown;
  const router = useRouter();
  const format = useFormat();
  const changes = usePlanningChanges();
  const disabled = shown.disabled || changes.busy;
  const [linking, setLinking] = useState(false);
  const [minutes, setMinutes] = useState<string | null>(null);
  const done = finished(task.status);
  const before = taskFields(planning);

  const to = (status: TaskInfo['status']) =>
    void changes
      .status({ id: recordId, revision, status: task.status, waitingReason: task.waitingReason }, status)
      .then(changed);

  const set = async (patch: Partial<TaskFields>) => {
    const saved = await changes.update(recordId, revision, { ...before, ...patch }, before);
    changed();
    return saved;
  };

  const typed = minutes ?? String(before.estimateMinutes ?? '');
  const estimate = typed.trim() === '' ? null : Number(typed);
  const badEstimate = estimate !== null && !(Number.isInteger(estimate) && estimate >= 1 && estimate <= 100_000);

  return (
    <>
      <Panel title={t('task.details')}>
        <Body>{t(statusKey(task.status))}</Body>
        {task.waitingReason ? <Body>{t('task.waitingReason', { reason: task.waitingReason })}</Body> : null}
        {task.completedAt ? <Body muted>{t('task.completedAt', { when: format(task.completedAt) })}</Body> : null}
        {!shown.disabled && (
          <View style={styles.actions} accessibilityLabel={t('task.status')}>
            {done ? (
              <Button label={t('task.reopen')} disabled={disabled} onPress={() => to('open')} />
            ) : (
              <>
                <Button label={t('task.complete')} primary disabled={disabled} onPress={() => to('done')} />
                {task.status !== 'doing' && (
                  <Button label={t('task.start')} disabled={disabled} onPress={() => to('doing')} />
                )}
                {task.status !== 'open' && (
                  <Button label={t('task.stop')} disabled={disabled} onPress={() => to('open')} />
                )}
                <Button
                  label={t(task.status === 'waiting' ? 'task.waitingChange' : 'task.wait')}
                  disabled={disabled}
                  onPress={() => to('waiting')}
                />
                <Button label={t('task.cancel')} disabled={disabled} onPress={() => to('cancelled')} />
              </>
            )}
          </View>
        )}

        <Select
          label={t('task.priority')}
          value={String(before.priority ?? '')}
          options={[
            { value: '', label: t('priority.none') },
            ...priorities.map((level) => ({ value: String(level), label: t(priorityKey(level)) })),
          ]}
          onChange={(value) => {
            if (!disabled) void set({ priority: value ? Number(value) : null });
          }}
        />
        <DueEditor
          value={before}
          repeats={planning.dueTime?.repeats ?? false}
          disabled={disabled}
          onSave={(due) => set(due)}
        />
        <DateField
          label={t('task.planned')}
          value={before.planned ?? null}
          disabled={disabled}
          onSave={(date) => set({ planned: date })}
        />
        <Field
          label={t('task.estimate')}
          value={typed}
          onChangeText={setMinutes}
          editable={!disabled}
          keyboardType="number-pad"
          maxLength={6}
          error={badEstimate ? t('error.estimate') : undefined}
        />
        {!shown.disabled && (
          <View style={styles.actions} accessibilityLabel={t('task.estimateLabel')}>
            {minutes !== null && estimate !== before.estimateMinutes && (
              <Button
                label={t('capture.save')}
                accessibilityLabel={`${t('capture.save')}: ${t('task.estimateLabel')}`}
                disabled={disabled || badEstimate}
                onPress={() => void set({ estimateMinutes: estimate }).then((saved) => saved && setMinutes(null))}
              />
            )}
            {estimatePresets.map((preset) => (
              <Button
                key={preset}
                label={estimateText(preset)}
                primary={before.estimateMinutes === preset}
                disabled={disabled}
                onPress={() => {
                  setMinutes(null);
                  void set({ estimateMinutes: before.estimateMinutes === preset ? null : preset });
                }}
              />
            ))}
          </View>
        )}
        {!shown.disabled && <Button label={t('task.linked')} disabled={disabled} onPress={() => setLinking(true)} />}
      </Panel>

      <Checklist {...shown} />

      {linking && (
        <NewTask
          fromId={recordId}
          onClose={() => setLinking(false)}
          onCreated={(id) => {
            setLinking(false);
            router.push({ pathname: '/record/[id]', params: { id } });
          }}
        />
      )}
    </>
  );
}

function Checklist({ recordId, revision, task, changed, ...shown }: Shown) {
  const changes = usePlanningChanges();
  const disabled = shown.disabled || changes.busy;
  const [editing, setEditing] = useState(false);
  const [fresh, setFresh] = useState('');
  const items = task.checklist;

  const send = async (type: Parameters<typeof changes.item>[0], payload: object) => {
    const done = await changes.item(type, payload, recordId, revision);
    changed();
    return done;
  };

  const add = () => {
    const text = fresh.trim();
    // Kept until it is stored.
    if (text && !disabled) {
      void send('task.add_item', { itemId: native.randomUuid(), text }).then((added) => added && setFresh(''));
    }
  };

  /** Puts the item at `from` before the one now at `to`, or at the end. */
  const move = (from: number, to: number) =>
    void send('task.move_item', { itemId: items[from]!.id, beforeId: items[to]?.id ?? null });

  return (
    <Panel title={t('task.checklist')}>
      {items.length > 0 && (
        <Body muted>
          {t('task.checklistCount', { done: items.filter((item) => item.done).length, total: items.length })}
        </Body>
      )}
      {items.map((item, index) =>
        editing ? (
          <ItemEditor
            key={item.id}
            item={item}
            disabled={disabled}
            first={index === 0}
            last={index === items.length - 1}
            retext={(text) => send('task.change_item', { itemId: item.id, text })}
            up={() => move(index, index - 1)}
            down={() => move(index, index + 2)}
            remove={() => void send('task.remove_item', { itemId: item.id })}
          />
        ) : (
          <Checkbox
            key={item.id}
            label={item.text}
            checked={item.done}
            onChange={(done) => {
              if (!disabled) void send('task.change_item', { itemId: item.id, done });
            }}
          />
        ),
      )}
      {!shown.disabled && items.length > 0 && (
        <Button
          label={t(editing ? 'phone.task.checklistDone' : 'phone.task.checklistEdit')}
          onPress={() => setEditing(!editing)}
        />
      )}
      {!shown.disabled && items.length < checklistLimit && (
        <>
          <Field
            label={t('task.itemAdd')}
            value={fresh}
            onChangeText={setFresh}
            onSubmitEditing={add}
            maxLength={500}
            autoCapitalize="sentences"
            autoCorrect
          />
          <Button label={t('task.itemAddShort')} disabled={disabled || !fresh.trim()} onPress={add} />
        </>
      )}
    </Panel>
  );
}

function ItemEditor({
  item,
  disabled,
  first,
  last,
  retext,
  up,
  down,
  remove,
}: {
  item: ChecklistItem;
  disabled: boolean;
  first: boolean;
  last: boolean;
  retext: (text: string) => Promise<boolean>;
  up: () => void;
  down: () => void;
  remove: () => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const text = (typed ?? item.text).trim();

  return (
    <View style={styles.field}>
      <Field
        label={t('task.item')}
        value={typed ?? item.text}
        onChangeText={setTyped}
        maxLength={500}
        autoCorrect
        autoCapitalize="sentences"
      />
      <View style={styles.actions}>
        {typed !== null && text !== item.text && (
          <Button
            label={t('capture.save')}
            disabled={disabled || !text}
            onPress={() => void retext(text).then((done) => done && setTyped(null))}
          />
        )}
        <Button
          label="↑"
          accessibilityLabel={t('task.itemUp', { text: item.text })}
          disabled={disabled || first}
          onPress={up}
        />
        <Button
          label="↓"
          accessibilityLabel={t('task.itemDown', { text: item.text })}
          disabled={disabled || last}
          onPress={down}
        />
        <Button
          label="×"
          accessibilityLabel={t('task.itemRemove', { text: item.text })}
          disabled={disabled}
          onPress={remove}
        />
      </View>
    </View>
  );
}
