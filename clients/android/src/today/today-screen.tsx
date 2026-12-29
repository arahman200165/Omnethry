import { commitmentLimit, type TodayTask, type TodayView } from '@omnethry/contracts/today';
import { fontSize, radius, rowHue, spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFormat } from '../format';
import { t } from '../i18n';
import { addDays, isDate } from '../records/dates';
import { estimateText } from '../records/planning-text';
import { UndoBar } from '../records/triage';
import { Text, type } from '../text';
import { useTheme } from '../theme';
import { Body, Button, Field, IconButton, Panel, Screen, styles } from '../ui';
import { ComingUp } from './coming-up';
import { DayTrack } from './day-track';
import { DueList } from './due-list';
import { RemovedNotice, TrashCard } from './purge-notices';
import { CommitmentCard, TaskRow } from './task-cards';
import { TodayHeader } from './today-header';
import { useToday } from './use-today';

/** One day: what was committed to, what else is due, and how much room there is. */
export function TodayScreen() {
  const { colors } = useTheme();
  const [date, setDate] = useState<string | null>(null);
  const today = useToday(date);
  const { view, stale } = today;

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <TodayHeader date={view?.date} today={view?.today}>
        {view && <Days view={view} chosen={date !== null} show={setDate} />}
      </TodayHeader>
      <UndoBar />
      <Screen>
        <RemovedNotice />
        {date === null && <TrashCard read={view?.generatedAt} />}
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
        <Body muted>{t('today.noBackup')}</Body>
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
  const [typed, setTyped] = useState<string | null>(null);
  const go = (date: string) => {
    setTyped(null);
    show(date === view.today ? null : date);
  };

  return (
    <>
      <View style={own.steps}>
        {chosen && <Button label={t('nav.today')} onPress={() => go(view.today)} />}
        {typed === null && <Button label={t('today.chooseDay')} onPress={() => setTyped('')} />}
        <IconButton icon="left" label={t('today.previous')} onPress={() => go(addDays(view.date, -1))} />
        <IconButton icon="right" label={t('today.next')} onPress={() => go(addDays(view.date, 1))} />
      </View>
      {typed !== null && (
        <View style={own.days}>
          <Field
            label={t('today.date')}
            value={typed}
            onChangeText={setTyped}
            keyboardType="numbers-and-punctuation"
            maxLength={10}
            placeholder={t('phone.task.datePlaceholder')}
          />
          <Button label={t('phone.today.showDay')} disabled={!isDate(typed.trim())} onPress={() => go(typed.trim())} />
        </View>
      )}
    </>
  );
}

function Day({ view, disabled, changed }: { view: TodayView; disabled: boolean; changed: () => void }) {
  const router = useRouter();
  const { colors } = useTheme();
  const past = view.date < view.today;
  const slots = Array.from({ length: commitmentLimit }, (_, index) => view.commitments[index] ?? null);
  const planned = [
    { title: t('today.pastDue'), section: view.pastDue },
    { title: t('today.remaining'), section: view.remaining },
    { title: t('today.plannedEarlier'), section: view.plannedEarlier },
  ].filter(({ section }) => Number(section.total) > 0);
  const empty =
    !past &&
    !view.commitments.length &&
    !view.offerAgain.length &&
    !view.due.length &&
    !view.timeline.length &&
    !planned.length &&
    !Number(view.completed.total);
  const card = { date: view.date, today: view.today, readOnly: disabled || past, changed };
  const row = (task: TodayTask) => <TaskRow key={task.id} task={task} {...card} />;

  const section = (title: string, { items, total }: TodayView['remaining']) => (
    <View key={title}>
      <Text accessibilityRole="header" style={[own.group, { color: colors.textMuted }]}>
        {`${title} (${Number(total)})`}
      </Text>
      {items.map(row)}
      {Number(total) > items.length && (
        <Body muted>{t('phone.today.more', { count: Number(total) - items.length })}</Body>
      )}
    </View>
  );

  return (
    <>
      {view.due.length > 0 && (
        <Panel title={t('today.due')}>
          <DueList reminders={view.due} disabled={disabled} changed={changed} />
        </Panel>
      )}

      <DayTrack view={view} />

      <View style={own.cards}>
        {slots.map((task, index) =>
          task ? (
            <CommitmentCard key={task.id} task={task} {...card} />
          ) : past ? null : (
            <View key={index} style={[own.free, { borderColor: colors.borderStrong }]}>
              <Text style={[own.group, { color: colors.textMuted }]}>{t('today.slotFree')}</Text>
            </View>
          ),
        )}
        {past && !view.commitments.length && <Body muted>{t('today.noCommitments')}</Body>}
      </View>

      {view.offerAgain.length > 0 && (
        <View>
          <Text accessibilityRole="header" style={[type.heading, own.title, { color: colors.text }]}>
            {t('today.offerAgain')}
          </Text>
          {view.offerAgain.map(row)}
        </View>
      )}

      {(!past || planned.length > 0) && (
        <View style={own.planned}>
          {!past && <Capacity view={view} disabled={disabled} />}
          {planned.map(({ title, section: tasks }) => section(title, tasks))}
        </View>
      )}

      {Number(view.completed.total) > 0 && section(t('today.completed'), view.completed)}

      {empty && <Body muted>{t('today.empty')}</Body>}

      {view.date === view.today && !disabled && <ComingUp today={view.today} overdue={Number(view.pastDue.total)} />}

      {!view.capacity.configured && !disabled && !past && (
        <Button label={t('today.setHours')} onPress={() => router.push('/more/preferences', { withAnchor: true })} />
      )}
    </>
  );
}

/** How much is planned against the time there is, drawn as one bar of the planned tasks. */
function Capacity({ view, disabled }: { view: TodayView; disabled: boolean }) {
  const { colors } = useTheme();
  const { capacity } = view;
  const available = capacity.availableMinutes;
  const demand = Number(capacity.demandMinutes);
  const known = available !== null && available !== undefined;
  const free = known ? Math.max(0, Number(available) - demand) : 0;
  const parts = [...view.commitments, ...view.remaining.items].filter(
    (task) => task.status !== 'done' && task.status !== 'cancelled' && Number(task.estimateMinutes),
  );
  const notes = [
    Number(capacity.unestimated) ? t('phone.today.unestimated', { count: Number(capacity.unestimated) }) : null,
    Number(capacity.overdueMinutes) || Number(capacity.overdueUnestimated)
      ? t('today.overdueWork', {
          time: estimateText(Number(capacity.overdueMinutes)),
          count: Number(capacity.overdueUnestimated),
        })
      : null,
  ].filter(Boolean);

  return (
    <View style={own.capacity}>
      <View style={own.head}>
        <Text accessibilityRole="header" style={[type.heading, own.title, { color: colors.text }]}>
          {t('today.plannedTitle')}
        </Text>
        <Text style={[own.group, { color: colors.textMuted }]}>
          {known
            ? t('today.capacityBar', { planned: estimateText(demand), available: estimateText(Number(available)) })
            : t('today.planned', { time: estimateText(demand) })}
        </Text>
      </View>
      {(parts.length > 0 || free > 0) && (
        // The words above and below say the same.
        <View importantForAccessibility="no-hide-descendants" style={own.bar}>
          {parts.map((task) => {
            const hue = rowHue(task);
            return (
              <View
                key={task.id}
                style={[
                  own.part,
                  { flexGrow: Number(task.estimateMinutes), backgroundColor: hue ? colors[hue] : colors.borderStrong },
                ]}
              />
            );
          })}
          {free > 0 && <View style={[own.part, own.spare, { flexGrow: free, borderColor: colors.borderStrong }]} />}
        </View>
      )}
      {known && demand > Number(available) && !disabled && <Body error>{t('today.overloaded')}</Body>}
      {notes.length > 0 && <Text style={[own.group, { color: colors.textMuted }]}>{notes.join(' · ')}</Text>}
    </View>
  );
}

const own = StyleSheet.create({
  days: { width: '100%', gap: spacing.s },
  steps: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' },
  cards: { gap: spacing.s },
  free: {
    minHeight: touchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.l,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radius.card,
  },
  planned: { gap: spacing.s },
  capacity: { gap: spacing.s },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between' },
  title: { fontSize: fontSize.title },
  group: { fontSize: fontSize.small },
  bar: { flexDirection: 'row', height: 16, gap: 3 },
  part: { flexBasis: 0, borderRadius: 4 },
  spare: { borderWidth: 1, borderStyle: 'dashed' },
});
