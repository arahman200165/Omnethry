import { finished, type TaskState } from '@omnethry/contracts/planning';
import { commitmentLimit, type TodayTask, type TodayView } from '@omnethry/contracts/today';
import { spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFormat, useOwner } from '../format';
import { t } from '../i18n';
import { addDays, day, isDate, timeOf } from '../records/dates';
import { usePlanningChanges } from '../records/planning-changes';
import { estimateText, factsLine } from '../records/planning-text';
import { useRecordMenu } from '../records/record-menu';
import { UndoBar } from '../records/triage';
import { useTheme } from '../theme';
import { Body, Button, Field, Panel, Screen, styles } from '../ui';
import { DueList } from './due-list';
import { RemovedNotice, TrashCard } from './purge-notices';
import { useTodayChanges } from './today-changes';
import { useToday } from './use-today';

/** One day: what was committed to, what else is due, and how much room there is. */
export function TodayScreen() {
  const { colors } = useTheme();
  const [date, setDate] = useState<string | null>(null);
  const today = useToday(date);
  const { view, stale } = today;

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      <Screen>
        <Body muted>{t('today.noBackup')}</Body>
        <RemovedNotice />
        {date === null && <TrashCard read={view?.generatedAt} />}
        {view && <Days view={view} chosen={date !== null} show={setDate} />}
        {stale && view && (
          <Stale at={view.generatedAt} offline={today.offline} error={today.error} retry={today.reload} />
        )}
        {!view && (
          <Panel>
            {today.offline ? <Body>{t('phone.today.none')}</Body> : null}
            {today.error ? <Body error>{today.error}</Body> : <Body muted>{t('common.loading')}</Body>}
            {today.error && !today.offline ? <Button label={t('common.retry')} onPress={today.reload} /> : null}
            {date !== null && <Button label={t('nav.today')} onPress={() => setDate(null)} />}
          </Panel>
        )}
        {view && <Day view={view} disabled={stale} changed={today.reload} />}
      </Screen>
    </View>
  );
}

function Stale({ at, offline, error, retry }: { at: string; offline: boolean; error: string; retry: () => void }) {
  const format = useFormat();
  return (
    <Panel>
      {offline && <Body>{t('phone.today.offline')}</Body>}
      {!offline && error ? <Body error>{error}</Body> : null}
      <Body muted>{t('list.stale', { when: format(at) })}</Body>
      {/* Away from the computer, the header already offers to try again. */}
      {!offline && <Button label={t('common.retry')} onPress={retry} />}
    </Panel>
  );
}

/** Moving between days: a step at a time, or to a typed date. */
function Days({ view, chosen, show }: { view: TodayView; chosen: boolean; show: (date: string | null) => void }) {
  const owner = useOwner();
  const [typed, setTyped] = useState<string | null>(null);
  const go = (date: string) => {
    setTyped(null);
    show(date === view.today ? null : date);
  };

  return (
    <Panel title={day(view.date, owner?.region)}>
      <View style={styles.actions}>
        <Button label="‹" accessibilityLabel={t('today.previous')} onPress={() => go(addDays(view.date, -1))} />
        <Button label="›" accessibilityLabel={t('today.next')} onPress={() => go(addDays(view.date, 1))} />
        {chosen && <Button label={t('nav.today')} onPress={() => go(view.today)} />}
        {typed === null && <Button label={t('today.chooseDay')} onPress={() => setTyped('')} />}
      </View>
      {typed !== null && (
        <>
          <Field
            label={t('today.date')}
            value={typed}
            onChangeText={setTyped}
            keyboardType="numbers-and-punctuation"
            maxLength={10}
            placeholder={t('phone.task.datePlaceholder')}
          />
          <Button label={t('phone.today.showDay')} disabled={!isDate(typed.trim())} onPress={() => go(typed.trim())} />
        </>
      )}
    </Panel>
  );
}

function Day({ view, disabled, changed }: { view: TodayView; disabled: boolean; changed: () => void }) {
  const router = useRouter();
  const owner = useOwner();
  const past = view.date < view.today;
  const slots = Array.from({ length: commitmentLimit }, (_, index) => view.commitments[index] ?? null);
  const sections = [
    { title: t('today.pastDue'), section: view.pastDue },
    { title: t('today.remaining'), section: view.remaining },
    { title: t('today.plannedEarlier'), section: view.plannedEarlier },
    { title: t('today.completed'), section: view.completed },
  ].filter(({ section }) => Number(section.total) > 0);
  const empty =
    !past &&
    !view.commitments.length &&
    !view.offerAgain.length &&
    !view.due.length &&
    !view.timeline.length &&
    !sections.length;
  const row = (task: TodayTask, pinned: boolean) => (
    <TaskRow key={task.id} task={task} pinned={pinned} date={view.date} readOnly={disabled || past} changed={changed} />
  );
  const available = view.capacity.availableMinutes;
  const demand = Number(view.capacity.demandMinutes);
  const overloaded = available !== null && available !== undefined && demand > Number(available);
  const time = [
    available !== null && available !== undefined
      ? t('today.available', { time: estimateText(Number(available)) })
      : null,
    t('today.planned', { time: estimateText(demand) }),
    Number(view.capacity.unestimated)
      ? t('phone.today.unestimated', { count: Number(view.capacity.unestimated) })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      {view.due.length > 0 && (
        <Panel title={t('today.due')}>
          <DueList reminders={view.due} disabled={disabled} changed={changed} />
        </Panel>
      )}

      {!past && (
        <Panel title={t('today.time')}>
          <Body>{time}</Body>
          {overloaded && <Body error>{t('today.overloaded')}</Body>}
          {Number(view.capacity.overdueMinutes) || Number(view.capacity.overdueUnestimated) ? (
            <Body muted>
              {t('today.overdueWork', {
                time: estimateText(Number(view.capacity.overdueMinutes)),
                count: Number(view.capacity.overdueUnestimated),
              })}
            </Body>
          ) : null}
          {!view.capacity.configured && !disabled && (
            <Button
              label={t('today.setHours')}
              onPress={() => router.push('/more/preferences', { withAnchor: true })}
            />
          )}
        </Panel>
      )}

      <Panel title={t('today.commitments')}>
        {slots.map((task, index) =>
          task ? (
            row(task, true)
          ) : past ? null : (
            <Body key={index} muted>
              {t('today.slotFree')}
            </Body>
          ),
        )}
        {past && !view.commitments.length && <Body muted>{t('today.noCommitments')}</Body>}
      </Panel>

      {view.offerAgain.length > 0 && (
        <Panel title={t('today.offerAgain')}>{view.offerAgain.map((task) => row(task, false))}</Panel>
      )}

      {view.timeline.length > 0 && (
        <Panel title={t('today.timeline')}>
          {view.timeline.map((item) => (
            <Line
              key={`${item.recordId}.${item.kind}.${item.at}`}
              id={item.recordId}
              label={`${timeOf(item.at, owner?.timeZone, owner?.region)} · ${item.title}`}
            >
              <Body muted>{t(`today.timeline.${item.kind as 'deadline' | 'reminder'}`)}</Body>
            </Line>
          ))}
        </Panel>
      )}

      {sections.map(({ title, section }) => (
        <Panel key={title} title={`${title} (${Number(section.total)})`}>
          {section.items.map((task) => row(task, false))}
          {Number(section.total) > section.items.length && (
            <Body muted>{t('phone.today.more', { count: Number(section.total) - section.items.length })}</Body>
          )}
        </Panel>
      ))}

      {empty && (
        <Panel>
          <Body muted>{t('today.empty')}</Body>
        </Panel>
      )}

      <Button
        label={t('phone.today.inbox', { count: Number(view.inboxCount) })}
        onPress={() => router.push('/inbox')}
      />
    </>
  );
}

function Line({ id, label, children }: { id: string; label: string; children?: ReactNode }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/record/[id]', params: { id } })}
      style={own.line}
    >
      <Body>{label}</Body>
      {children}
    </Pressable>
  );
}

function TaskRow({
  task,
  pinned,
  date,
  readOnly,
  changed,
}: {
  task: TodayTask;
  pinned: boolean;
  date: string;
  readOnly: boolean;
  changed: () => void;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const owner = useOwner();
  const planning = usePlanningChanges();
  const changes = useTodayChanges();
  const menu = useRecordMenu();
  const status = task.status as TaskState;
  const done = finished(status);
  const facts = factsLine(
    { ...task, status: status === 'waiting' || status === 'doing' ? status : null, note: task.waitingReason },
    owner?.region,
    owner?.timeZone,
  );
  const busy = planning.busy || changes.busy;

  const pin = async () => {
    if ((await changes.pin(task.id, date)) === 'full') menu.open(task.id, 'swap', date);
    changed();
  };

  return (
    <View style={styles.field}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[task.title, facts].filter(Boolean).join('. ')}
        onPress={() => router.push({ pathname: '/record/[id]', params: { id: task.id } })}
        onLongPress={readOnly ? undefined : () => menu.open(task.id)}
        style={own.line}
      >
        <Text style={[styles.body, { color: colors.text }, done && own.done]}>{task.title}</Text>
        {facts ? <Body muted>{facts}</Body> : null}
      </Pressable>
      {!readOnly && (
        <View style={styles.actions}>
          {task.kind === 'task' && (
            <Button
              label={t(done ? 'task.reopen' : 'task.complete')}
              accessibilityLabel={t(done ? 'task.reopenNamed' : 'task.completeNamed', { title: task.title })}
              disabled={busy}
              onPress={() =>
                void planning
                  .status(
                    { id: task.id, revision: Number(task.revision), status, waitingReason: task.waitingReason },
                    done ? 'open' : 'done',
                  )
                  .then(changed)
              }
            />
          )}
          {pinned ? (
            <Button
              label={t('menu.unpin')}
              accessibilityLabel={t('today.unpinNamed', { title: task.title })}
              disabled={busy}
              onPress={() => void changes.unpin(task.id, date).then(changed)}
            />
          ) : task.kind === 'task' && !done ? (
            <Button
              label={t('today.pin')}
              accessibilityLabel={t('today.pinNamed', { title: task.title })}
              disabled={busy}
              onPress={() => void pin()}
            />
          ) : null}
          <Button
            label="⋯"
            accessibilityLabel={t('menu.open', { title: task.title })}
            onPress={() => menu.open(task.id)}
          />
        </View>
      )}
    </View>
  );
}

const own = StyleSheet.create({
  line: { minHeight: touchTarget, justifyContent: 'center', gap: spacing.xs },
  done: { textDecorationLine: 'line-through' },
});
