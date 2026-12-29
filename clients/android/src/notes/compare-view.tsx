/** Two versions of a note, one above the other, with what differs marked. */
import { compare, type Part } from '@omnethry/contracts/compare';
import { fontSize, spacing } from '@omnethry/design';
import type { NoteText } from '@omnethry/contracts/note-sync';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body } from '../ui';

export interface Version extends NoteText {
  label: string;
}

export function Comparison({ before, after }: { before: Version; after: Version }) {
  const { colors } = useTheme();
  const rows = useMemo(() => compare(before.body, after.body), [before.body, after.body]);
  const titles = before.title !== after.title;

  if (!titles && !rows.some((row) => row.changed)) return <Body muted>{t('compare.same')}</Body>;

  // Struck out and underlined, so that colour is not the only sign.
  const marks = {
    removed: [own.removed, { backgroundColor: colors.surfaceRaised, color: colors.danger }],
    added: [own.added, { backgroundColor: colors.surfaceRaised, color: colors.accentText }],
  };

  const side = (version: Version, mark: 'removed' | 'added', lines: { parts: Part[]; changed: boolean }[]) => (
    <View style={own.side}>
      <Text accessibilityRole="header" style={[own.label, { color: colors.textMuted }]}>
        {version.label}
      </Text>
      {titles && <Body>{t('compare.title', { title: version.title })}</Body>}
      {lines.map(({ parts, changed }, index) => (
        <Text
          key={index}
          selectable
          accessibilityLabel={
            changed ? `${t(`compare.${mark}`)}: ${parts.map((part) => part.text).join('')}` : undefined
          }
          style={[own.line, { color: colors.text }]}
        >
          {parts.map((part, at) =>
            part.changed ? (
              <Text key={at} style={marks[mark]}>
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
        </Text>
      ))}
    </View>
  );

  return (
    <View style={own.all}>
      <Text style={[own.label, { color: colors.textMuted }]}>
        <Text style={marks.removed}>{t('compare.removed')}</Text>
        {'  '}
        <Text style={marks.added}>{t('compare.added')}</Text>
      </Text>
      {side(
        before,
        'removed',
        rows.flatMap((row) => (row.left ? [{ parts: row.left, changed: row.changed }] : [])),
      )}
      {side(
        after,
        'added',
        rows.flatMap((row) => (row.right ? [{ parts: row.right, changed: row.changed }] : [])),
      )}
    </View>
  );
}

const own = StyleSheet.create({
  all: { gap: spacing.m },
  side: { gap: spacing.xs },
  label: { fontSize: fontSize.small },
  line: { fontSize: fontSize.body },
  removed: { textDecorationLine: 'line-through' },
  added: { textDecorationLine: 'underline' },
});
