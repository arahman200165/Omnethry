import { fontSize, radius, spacing, touchTarget, type MessageKey } from '@omnethry/design';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Thumbnail } from '../files/record-files';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Button } from '../ui';
import type { RecordSummary } from './api';
import { day } from './dates';
import { useRecordMenu } from './record-menu';

export const kindLabel = (kind: string): MessageKey =>
  kind === 'capture' || kind === 'note' || kind === 'task' || kind === 'project'
    ? `record.kind.${kind}`
    : 'record.kind.other';

/** One record in a list. While selecting, it is a checkbox; otherwise a long press starts selecting. */
export function RecordRow({
  record,
  when,
  region,
  selected,
  onPress,
  onLongPress,
}: {
  record: RecordSummary;
  when: string;
  region?: string;
  /** Undefined when not selecting. */
  selected?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const menu = useRecordMenu();
  const selecting = selected !== undefined;
  const until = record.inbox?.state === 'deferred' ? record.inbox.until : null;
  const meta = [
    t(kindLabel(record.kind)),
    // A deferred item is placed by the day it returns, which is said below.
    until ? null : when,
    record.source ? t(`source.${record.source}`) : null,
    record.sensitivity && record.sensitivity !== 'ordinary' ? t(`sensitivity.${record.sensitivity}`) : null,
    record.fileCount ? t('phone.file.count', { count: Number(record.fileCount) }) : null,
    until ? t('record.deferredUntil', { date: day(until, region) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={[own.row, { backgroundColor: colors.surface, borderColor: selected ? colors.focus : colors.border }]}>
      <Pressable
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityLabel={`${record.title}. ${meta}`}
        onPress={onPress}
        onLongPress={onLongPress}
        style={own.open}
      >
        {selecting && (
          <View style={[own.box, { borderColor: selected ? colors.focus : colors.borderStrong }]}>
            {selected && <View style={[own.tick, { backgroundColor: colors.focus }]} />}
          </View>
        )}
        {record.thumbnail ? <Thumbnail id={record.thumbnail} /> : null}
        <View style={own.words}>
          <Text numberOfLines={2} style={[own.title, { color: colors.text }]}>
            {record.title}
          </Text>
          {record.preview && record.preview !== record.title ? (
            <Text numberOfLines={2} style={[own.meta, { color: colors.textMuted }]}>
              {record.preview}
            </Text>
          ) : null}
          <Text style={[own.meta, { color: colors.textMuted }]}>{meta}</Text>
          {record.tags?.length ? (
            <Text style={[own.meta, { color: colors.textMuted }]}>{record.tags.join(', ')}</Text>
          ) : null}
        </View>
      </Pressable>
      {!selecting && (
        <Button
          label="⋯"
          accessibilityLabel={t('menu.open', { title: record.title })}
          onPress={() => menu.open(record.id)}
        />
      )}
    </View>
  );
}

const own = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.m,
    minHeight: touchTarget,
    padding: spacing.m,
    borderWidth: 1,
    borderRadius: radius.panel,
  },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.m },
  words: { flex: 1, gap: spacing.xs },
  title: { fontSize: fontSize.body },
  meta: { fontSize: fontSize.small },
  box: { width: 20, height: 20, borderWidth: 2, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  tick: { width: 10, height: 10, borderRadius: 2 },
});
