import { taskFilter } from '@omnethry/contracts/planning';
import type { SearchRequest } from '@omnethry/contracts/search';
import { addDays } from '@omnethry/contracts/time';
import { fills, fontSize, hueOf, ink, radius, spacing, touchTarget, type Hue } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { shortDay } from '../records/dates';
import { useTaskSearch } from '../records/use-task-search';
import { Text, type } from '../text';
import { useTheme } from '../theme';

/** As many as sit in a row on a phone. */
const places = 4;
/** How far ahead a due date is worth mentioning. */
const ahead = 60;

/** Restricted records are never part of Today. */
const request = (filter: SearchRequest['filter'], sort: SearchRequest['sort']): SearchRequest => ({
  filter,
  sort,
  group: 'none',
  literal: false,
  includeRestricted: false,
});

interface Tile {
  key: string;
  number: number;
  label: string;
  spoken: string;
  hue: Hue;
  open: () => void;
}

/** What is late, what falls due next, and what is waiting on someone else, as coloured blocks. */
export function ComingUp({ today, overdue }: { today: string; overdue: number }) {
  const { colors } = useTheme();
  const router = useRouter();
  const region = useOwner()?.region;
  const due = useMemo(() => {
    const open = taskFilter();
    const range = { field: 'due' as const, values: [addDays(today, 1), addDays(today, ahead)] };
    return request({ all: [...open.all!, range] }, 'due');
  }, [today]);
  const waiting = useMemo(() => request(taskFilter({ status: 'waiting' }), 'updated'), []);
  const next = useTaskSearch(due);
  const held = useTaskSearch(waiting).items?.length ?? 0;
  const tasks = () => router.push({ pathname: '/library', params: { view: 'tasks' } });

  const late: Tile[] = overdue
    ? [
        {
          key: 'overdue',
          number: overdue,
          label: t('today.pastDue'),
          spoken: `${overdue}, ${t('today.pastDue')}`,
          hue: 'coral',
          open: tasks,
        },
      ]
    : [];
  const waited: Tile[] = held
    ? [
        {
          key: 'waiting',
          number: held,
          label: t('task.status.waiting'),
          spoken: `${held}, ${t('today.waitingOn')}`,
          hue: 'violet',
          open: tasks,
        },
      ]
    : [];
  const dated: Tile[] = (next.items ?? []).slice(0, places - late.length - waited.length).map((item) => {
    const date = item.plan!.due!;
    return {
      key: item.id,
      number: Number(date.slice(8)),
      label: item.title.text,
      spoken: `${item.title.text}, ${shortDay(date, today, region)}`,
      hue: hueOf(item.plan?.projectId ?? item.id),
      open: () => router.push({ pathname: '/record/[id]', params: { id: item.id } }),
    };
  });
  const tiles = [...late, ...dated, ...waited];
  if (!tiles.length) return null;

  return (
    <View style={own.section}>
      <Text accessibilityRole="header" style={[type.heading, own.title, { color: colors.text }]}>
        {t('today.comingUp')}
      </Text>
      <View style={own.tiles}>
        {tiles.map((tile) => (
          <Pressable
            key={tile.key}
            accessibilityRole="button"
            accessibilityLabel={tile.spoken}
            onPress={tile.open}
            style={[own.tile, { backgroundColor: fills[tile.hue] }]}
          >
            <Text style={[type.heading, own.number, { color: ink }]}>{tile.number}</Text>
            <Text numberOfLines={1} style={[own.label, { color: ink }]}>
              {tile.label}
            </Text>
          </Pressable>
        ))}
        {/* The places not taken stay empty, so that the blocks keep their size. */}
        {Array.from({ length: places - tiles.length }, (_, index) => (
          <View key={index} style={own.empty} />
        ))}
      </View>
    </View>
  );
}

const own = StyleSheet.create({
  section: { gap: spacing.s },
  title: { fontSize: fontSize.title },
  tiles: { flexDirection: 'row', gap: spacing.s },
  tile: {
    flex: 1,
    minHeight: touchTarget + spacing.l,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xs,
    borderRadius: radius.control,
  },
  empty: { flex: 1 },
  number: { fontSize: fontSize.title },
  label: { fontSize: fontSize.caption, fontWeight: '600' },
});
