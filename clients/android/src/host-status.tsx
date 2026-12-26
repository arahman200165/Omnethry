import { fontSize, spacing, touchTarget, type MessageKey } from '@omnethry/design';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useDevice } from './device/context';
import type { HostLinkState } from './device/link';
import { t } from './i18n';
import { useTheme } from './theme';

const messages = {
  checking: 'host.checking',
  ready: 'host.ready',
  unavailable: 'host.unavailable',
  unreachable: 'host.unreachable',
  changed: 'phone.host.changed',
} as const satisfies Record<HostLinkState, MessageKey>;

/** Colour repeats what the words already say. */
export function HostIndicator() {
  const { host, retry } = useDevice();
  const { colors } = useTheme();

  const dot = {
    checking: colors.textMuted,
    ready: colors.success,
    unavailable: colors.warning,
    unreachable: colors.danger,
    changed: colors.danger,
  }[host];

  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text accessibilityLiveRegion="polite" style={[styles.label, { color: colors.textMuted }]}>
        {t(messages[host])}
      </Text>
      {host !== 'ready' && host !== 'checking' && (
        <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}>
          <Text style={[styles.label, { color: colors.accentText }]}>{t('host.retry')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.s, paddingEnd: spacing.l },
  dot: { width: 10, height: 10, borderRadius: 5 },
  label: { fontSize: fontSize.small },
  retry: { minWidth: touchTarget, minHeight: touchTarget, alignItems: 'center', justifyContent: 'center' },
});
