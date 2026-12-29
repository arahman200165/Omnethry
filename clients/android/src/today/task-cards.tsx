import { finished, type TaskState } from '@omnethry/contracts/planning';
import type { TodayTask } from '@omnethry/contracts/today';
import { cardHue, fills, fontSize, ink, radius, rowHue, spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { usePlanningChanges } from '../records/planning-changes';
import { dueShort, estimateText, factsLine, priorityKey, statusKey } from '../records/planning-text';
import { useRecordMenu } from '../records/record-menu';
import { Text } from '../text';
import { useTheme } from '../theme';
import { IconButton, Tick } from '../ui';
import { useTodayChanges } from './today-changes';

interface Props {
  task: TodayTask;
  /** The day being looked at, which pinning is for. */
  date: string;
  today: string;
  readOnly: boolean;
  changed: () => void;
}

/** What a card and a row share: what they say and what can be done. */
function useTask({ task, date, today, changed }: Props) {
  const router = useRouter();
  const owner = useOwner();
  const planning = usePlanningChanges();
  const changes = useTodayChanges();
  const menu = useRecordMenu();
  const status = task.status as TaskState;
  const done = finished(status);
  const large = useWindowDimensions().fontScale >= 1.3;
  const estimate = task.estimateMinutes ? estimateText(Number(task.estimateMinutes)) : '';
  const state = status === 'waiting' || status === 'doing' ? status : null;
  const region = owner?.region;

  return {
    done,
    busy: planning.busy || changes.busy,
    /** Everything there is to know, for reading aloud. */
    spoken: [task.title, factsLine({ ...task, status: state, note: task.waitingReason }, region, owner?.timeZone)]
      .filter(Boolean)
      .join('. '),
    large,
    /** The little there is room to show. The estimate is shown apart, unless the text is large. */
    meta: [
      large ? estimate : null,
      state ? t(statusKey(state)) : null,
      task.projectTitle,
      task.priority ? t(priorityKey(task.priority)) : null,
      task.due && !done ? dueShort(task.due, today, task.dueTime?.time, region) : null,
    ]
      .filter(Boolean)
      .join(' · '),
    estimate: large ? '' : estimate,
    open: () => router.push({ pathname: '/record/[id]', params: { id: task.id } }),
    menu: () => menu.open(task.id, undefined, date),
    complete: () =>
      void planning
        .status(
          { id: task.id, revision: Number(task.revision), status, waitingReason: task.waitingReason },
          done ? 'open' : 'done',
        )
        .then(changed),
    pin: () =>
      void changes.pin(task.id, date).then((result) => {
        if (result === 'full') menu.open(task.id, 'swap', date);
        changed();
      }),
  };
}

/** One of the three things committed to: a block of its project's colour. */
export function CommitmentCard(props: Props) {
  const { task, readOnly } = props;
  const it = useTask(props);

  return (
    <View style={[own.card, { backgroundColor: fills[cardHue(task)] }]}>
      {!readOnly && task.kind === 'task' ? (
        <Tick
          label={t(it.done ? 'task.reopenNamed' : 'task.completeNamed', { title: task.title })}
          done={it.done}
          onFill
          disabled={it.busy}
          onPress={it.complete}
        />
      ) : (
        <View style={own.space} />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={it.spoken}
        onPress={it.open}
        onLongPress={readOnly ? undefined : it.menu}
        style={own.words}
      >
        <Text numberOfLines={it.large ? undefined : 2} style={[own.name, { color: ink }, it.done && own.done]}>
          {task.title}
        </Text>
        {it.meta ? (
          <Text numberOfLines={it.large ? undefined : 1} style={[own.meta, { color: ink }]}>
            {it.meta}
          </Text>
        ) : null}
      </Pressable>
      {it.estimate ? <Text style={[own.estimate, { color: ink }]}>{it.estimate}</Text> : null}
      {!readOnly && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('menu.open', { title: task.title })}
          onPress={it.menu}
          style={own.more}
        >
          <Text style={[own.name, { color: ink }]}>⋯</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Anything else on the day: one line with a ring to finish it. */
export function TaskRow(props: Props) {
  const { task, readOnly } = props;
  const { colors } = useTheme();
  const it = useTask(props);
  const hue = rowHue(task);

  return (
    <View style={[own.row, { borderBottomColor: colors.border }]}>
      {!readOnly && task.kind === 'task' ? (
        <Tick
          label={t(it.done ? 'task.reopenNamed' : 'task.completeNamed', { title: task.title })}
          done={it.done}
          hue={hue}
          disabled={it.busy}
          onPress={it.complete}
        />
      ) : (
        <View style={own.space}>
          <View style={[own.dot, { backgroundColor: hue ? colors[hue] : colors.borderStrong }]} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={it.spoken}
        onPress={it.open}
        onLongPress={readOnly ? undefined : it.menu}
        style={own.words}
      >
        <Text
          numberOfLines={it.large ? undefined : 2}
          style={[own.title, { color: it.done ? colors.textMuted : colors.text }, it.done && own.done]}
        >
          {task.title}
        </Text>
        {it.meta ? (
          <Text numberOfLines={it.large ? undefined : 1} style={[own.meta, { color: colors.textMuted }]}>
            {it.meta}
          </Text>
        ) : null}
      </Pressable>
      {it.estimate ? <Text style={[own.meta, { color: colors.textMuted }]}>{it.estimate}</Text> : null}
      {!readOnly && task.kind === 'task' && !it.done && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('today.pinNamed', { title: task.title })}
          accessibilityState={{ disabled: it.busy }}
          disabled={it.busy}
          onPress={it.pin}
          style={own.more}
        >
          <Text style={[own.pin, { color: colors.accentText }]}>{t('today.pin')}</Text>
        </Pressable>
      )}
      {!readOnly && <IconButton icon="dots" quiet label={t('menu.open', { title: task.title })} onPress={it.menu} />}
    </View>
  );
}

const own = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: touchTarget + spacing.s,
    borderRadius: radius.card,
    paddingEnd: spacing.xs,
  },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1 },
  space: { width: touchTarget, alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  words: { flex: 1, minHeight: touchTarget, justifyContent: 'center', paddingVertical: spacing.xs },
  name: { fontSize: fontSize.body, fontWeight: '700' },
  title: { fontSize: fontSize.body },
  meta: { fontSize: fontSize.caption },
  estimate: { fontSize: fontSize.small, fontWeight: '700', paddingStart: spacing.s },
  more: { minWidth: touchTarget, minHeight: touchTarget, alignItems: 'center', justifyContent: 'center' },
  pin: { fontSize: fontSize.small, fontWeight: '600' },
  done: { textDecorationLine: 'line-through' },
});
