import { fontSize, spacing, touchTarget, type MessageKey } from '@omnethry/design';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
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

/** Offered wherever restricted records are shown, so that putting them away is one tap. */
export function HideRestricted() {
  const { restricted, hideRestricted } = useDevice();
  const { colors } = useTheme();
  if (!restricted) return null;

  return (
    <Pressable accessibilityRole="button" onPress={() => void hideRestricted()} style={styles.retry}>
      <Text style={[styles.label, { color: colors.accentText }]}>{t('protected.hide')}</Text>
    </Pressable>
  );
}

/** Colour repeats what the words already say. */
export function HostIndicator() {
  const { host, retry, restricted } = useDevice();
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
      {/* While restricted records are shown, their button takes the room of a host that is well. */}
      {restricted && host === 'ready' ? (
        <View accessibilityLabel={t(messages[host])} style={[styles.dot, { backgroundColor: dot }]} />
      ) : (
        <>
          <View style={[styles.dot, { backgroundColor: dot }]} />
          <Text accessibilityLiveRegion="polite" style={[styles.label, { color: colors.textMuted }]}>
            {t(messages[host])}
          </Text>
        </>
      )}
      {host !== 'ready' && host !== 'checking' && (
        <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}>
          <Text style={[styles.label, { color: colors.accentText }]}>{t('host.retry')}</Text>
        </Pressable>
      )}
      <HideRestricted />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.s },
  dot: { width: 10, height: 10, borderRadius: 5 },
  label: { fontSize: fontSize.small },
  retry: { minWidth: touchTarget, minHeight: touchTarget, alignItems: 'center', justifyContent: 'center' },
});
