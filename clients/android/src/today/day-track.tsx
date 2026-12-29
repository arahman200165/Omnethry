import type { TimelineItem, TodayView, WorkingHours } from '@omnethry/contracts/today';
import { zoned } from '@omnethry/contracts/time';
import {
  dayPosition,
  dayRange,
  dayTicks,
  fontSize,
  hueOf,
  minutesOf,
  radius,
  spacing,
  touchTarget,
} from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { useOwner } from '../format';
import { t } from '../i18n';
import { fetchHours } from '../records/api';
import { clockText, timeOf } from '../records/dates';
import { estimateText } from '../records/planning-text';
import { Text } from '../text';
import { useTheme } from '../theme';

/** The working hours, which the track runs between. Without them it runs over an ordinary day. */
function useHours(): WorkingHours | null {
  const { link } = useDevice();
  const [hours, setHours] = useState<WorkingHours | null>(null);
  const read = useCallback(() => {
    if (!link) return;
    void fetchHours(link)
      .then(setHours)
      .catch(() => undefined);
  }, [link]);
  useFollow(['planning', 'preferences'], read);
  return hours;
}

function clock(instant: string, zone: string): number {
  try {
    return minutesOf(zoned(instant, zone).time);
  } catch {
    // The host may know a time zone this phone does not yet.
    return minutesOf(zoned(instant).time);
  }
}

/** Half the width of a mark, which is centred on its time. */
const half = 12;

/** The day as a track, with what happens at a set time marked on it and listed under it. */
export function DayTrack({ view }: { view: TodayView }) {
  const { colors } = useTheme();
  const router = useRouter();
  const owner = useOwner();
  const hours = useHours();
  const region = owner?.region;

  const now = view.date === view.today ? clock(view.generatedAt, view.zone) : null;
  const timed = view.timeline.map((item) => ({ item, minute: clock(item.at, view.zone) }));
  const minutes = timed.map((each) => each.minute);
  const range = dayRange(view.date, hours, now === null ? minutes : [...minutes, now]);
  const at = (minute: number) => dayPosition(range, minute);
  const nowAt = now === null ? null : at(now);
  const hourText = (time: string) => clockText(time, region);

  const projects = new Map(
    [...view.commitments, ...view.remaining.items, ...view.pastDue.items].map((task) => [task.id, task.projectId]),
  );
  const hueOfItem = (item: TimelineItem) => colors[hueOf(projects.get(item.recordId) ?? item.recordId)];
  const next = now === null ? undefined : timed.find((each) => each.minute >= now);
  const available = view.capacity.availableMinutes;
  const open = (id: string) => router.push({ pathname: '/record/[id]', params: { id } });
  // A task with its own card or row below says when it is due there, so it is not listed twice.
  const below = new Set(
    [
      ...view.commitments,
      ...view.offerAgain,
      ...view.remaining.items,
      ...view.pastDue.items,
      ...view.plannedEarlier.items,
    ].map((task) => task.id),
  );
  const listed = view.timeline.filter((item) => item.kind !== 'deadline' || !below.has(item.recordId));

  return (
    <View style={own.strip}>
      <View style={own.head}>
        <Text numberOfLines={1} style={[own.next, { color: colors.text }]}>
          {next
            ? t('today.nextAt', { title: next.item.title, time: timeOf(next.item.at, owner?.timeZone, region) })
            : view.timeline.length
              ? t('today.yourDay')
              : t('today.nothingTimed')}
        </Text>
        {view.date >= view.today && available !== null && available !== undefined && (
          <Text style={[own.small, { color: colors.textMuted }]}>
            {t('today.available', { time: estimateText(Number(available)) })}
          </Text>
        )}
      </View>

      {/* The list under the track says the same in words. */}
      <View importantForAccessibility="no-hide-descendants">
        <View style={own.track}>
          <View style={[own.line, { backgroundColor: colors.track }]} />
          {timed.map(({ item, minute }) => (
            <View
              key={`${item.recordId}.${item.kind}.${item.at}`}
              style={[own.mark, { start: `${at(minute)}%`, backgroundColor: hueOfItem(item) }]}
            />
          ))}
          {nowAt !== null && <View style={[own.now, { start: `${nowAt}%`, backgroundColor: colors.text }]} />}
        </View>
        <TimeLabels
          ticks={dayTicks(range).map(({ minute, time }) => ({ at: at(minute), text: hourText(time) }))}
          now={
            now === null || nowAt === null
              ? null
              : {
                  at: nowAt,
                  text: hourText(
                    `${String(Math.floor(now / 60)).padStart(2, '0')}:${String(now % 60).padStart(2, '0')}`,
                  ),
                }
          }
        />
      </View>

      {listed.map((item) => (
        <Pressable
          key={`${item.recordId}.${item.kind}.${item.at}`}
          accessibilityRole="button"
          onPress={() => open(item.recordId)}
          style={own.item}
        >
          <View style={[own.dot, { backgroundColor: hueOfItem(item) }]} />
          <Text numberOfLines={1} style={[own.title, { color: colors.text }]}>
            {`${timeOf(item.at, owner?.timeZone, region)} · ${item.title}`}
          </Text>
          <Text style={[own.small, { color: colors.textMuted }]}>
            {t(`today.timeline.${item.kind as 'deadline' | 'reminder'}`)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** The room a time takes at the ordinary text size. */
const labelWidth = 56;

interface Label {
  /** How far along the track, in percent. */
  at: number;
  text: string;
}

/**
 * The times under the track. Each is centred on its place and kept inside the screen, and one that
 * would run into the one before it, or into the current time, is left out: how many fit depends on
 * the text size.
 */
function TimeLabels({ ticks, now }: { ticks: Label[]; now: Label | null }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const size = labelWidth * fontScale;
  // The track is inset by half a mark, and a time at either end may use that room.
  const start = (at: number) => Math.min(Math.max((at / 100) * width - size / 2, -half), width + half - size);
  const nowStart = now ? start(now.at) : null;
  let taken = -Infinity;
  const shown = ticks.filter(({ at }) => {
    const from = start(at);
    if (from < taken || (nowStart !== null && Math.abs(from - nowStart) < size)) return false;
    taken = from + size;
    return true;
  });

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[own.ticks, { height: (fontSize.caption + spacing.s) * fontScale }]}
    >
      {width > 0 &&
        shown.map(({ at, text }) => (
          <View key={at} style={[own.tick, { start: start(at), width: size }]}>
            <Text numberOfLines={1} style={[own.caption, { color: colors.textMuted }]}>
              {text}
            </Text>
          </View>
        ))}
      {width > 0 && now && nowStart !== null && (
        <View style={[own.tick, { start: nowStart, width: size }]}>
          <Text numberOfLines={1} style={[own.pill, { backgroundColor: colors.text, color: colors.canvas }]}>
            {now.text}
          </Text>
        </View>
      )}
    </View>
  );
}

const own = StyleSheet.create({
  strip: { gap: spacing.xs },
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.s },
  next: { flexShrink: 1, fontSize: fontSize.body, fontWeight: '600' },
  small: { fontSize: fontSize.small },
  caption: { fontSize: fontSize.caption },
  // The marks overhang the ends by half their width.
  track: { height: 24, justifyContent: 'center', marginHorizontal: half },
  line: { height: 10, borderRadius: radius.pill },
  mark: { position: 'absolute', width: half * 2, height: 16, marginStart: -half, borderRadius: radius.pill },
  now: { position: 'absolute', width: 3, height: 24, marginStart: -1.5, borderRadius: radius.pill },
  ticks: { marginHorizontal: half },
  tick: { position: 'absolute', top: 0, alignItems: 'center' },
  pill: {
    fontSize: fontSize.caption,
    fontWeight: '700',
    paddingHorizontal: spacing.xs,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.s, minHeight: touchTarget },
  dot: { width: 10, height: 10, borderRadius: 5 },
  title: { flex: 1, fontSize: fontSize.body },
});
