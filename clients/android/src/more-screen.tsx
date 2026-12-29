import {
  fills,
  fontSize,
  hues,
  ink,
  radius,
  spacing,
  themePreferences,
  touchTarget,
  type MessageKey,
} from '@omnethry/design';
import { Link, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { useDevice } from './device/context';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { defaultFileSettings, fileSettings, type FileSettings } from './files/settings';
import { t } from './i18n';
import { useLock } from './lock';
import { useTheme } from './theme';
import { Checkbox } from './ui';

const links: { href: Href; label: MessageKey }[] = [
  { href: '/queue', label: 'phone.queue.title' },
  { href: '/more/tags', label: 'tags.manage' },
  { href: '/more/lenses', label: 'lens.settings' },
  { href: '/more/connection', label: 'phone.connection' },
  { href: '/more/security', label: 'phone.security' },
  { href: '/more/preferences', label: 'nav.preferences' },
  { href: '/more/activity', label: 'nav.activity' },
  { href: '/more/review', label: 'nav.review' },
  { href: '/more/system', label: 'nav.system' },
];

const themeLabels = { system: 'theme.system', dark: 'theme.dark', light: 'theme.light' } as const;

const delays: { seconds: number; label: MessageKey }[] = [
  { seconds: 0, label: 'phone.lock.now' },
  { seconds: 60, label: 'phone.lock.minute' },
  { seconds: 300, label: 'phone.lock.five' },
  { seconds: 900, label: 'phone.lock.fifteen' },
];

export function MoreScreen() {
  const { colors, preference, choose } = useTheme();
  const lock = useLock();
  const { restricted, showRestricted, hideRestricted } = useDevice();
  const [files, setFiles] = useState<FileSettings>(defaultFileSettings);
  useEffect(() => {
    void fileSettings.read().then(setFiles);
  }, []);
  const keep = (next: FileSettings) => {
    setFiles(next);
    void fileSettings.save(next);
  };
  const panel = [styles.panel, { backgroundColor: colors.surface }];

  const radio = (key: string, label: string, checked: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={styles.row}
    >
      <View style={[styles.radio, { borderColor: checked ? colors.focus : colors.borderStrong }]}>
        {checked && <View style={[styles.radioDot, { backgroundColor: colors.focus }]} />}
      </View>
      <Text style={[styles.text, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[styles.content, { paddingBottom: touchTarget * 2 }]}
    >
      <View style={styles.tiles}>
        {links.map(({ href, label }, index) => (
          <Link key={label} href={href} asChild>
            {/* One style object: a list of them does not reach through the link. */}
            <Pressable
              style={StyleSheet.flatten([styles.tile, { backgroundColor: fills[hues[index % hues.length]!] }])}
            >
              <Text style={[styles.tileText, { color: ink }]}>{t(label)}</Text>
            </Pressable>
          </Link>
        ))}
      </View>

      <View style={panel}>
        <Pressable
          accessibilityRole="button"
          onPress={() => void (restricted ? hideRestricted() : showRestricted())}
          style={styles.row}
        >
          <Text style={[styles.text, { color: colors.accentText }]}>
            {t(restricted ? 'protected.hide' : 'protected.show')}
          </Text>
        </Pressable>
        <Text style={[styles.heading, styles.note, { color: colors.textMuted }]}>{t('phone.protected.hint')}</Text>
      </View>

      <View style={panel} accessibilityRole="radiogroup" accessibilityLabel={t('theme.label')}>
        <Text style={[styles.heading, { color: colors.textMuted }]}>{t('theme.label')}</Text>
        {themePreferences.map((value) =>
          radio(value, t(themeLabels[value]), preference === value, () => choose(value)),
        )}
      </View>

      <View style={panel} accessibilityRole="radiogroup" accessibilityLabel={t('phone.file.camera')}>
        <Text style={[styles.heading, { color: colors.textMuted }]}>{t('phone.file.camera')}</Text>
        {(['app', 'system'] as const).map((camera) =>
          radio(camera, t(`phone.file.camera.${camera}`), files.camera === camera, () => keep({ ...files, camera })),
        )}
        <Checkbox
          label={t('file.removeLocation')}
          checked={files.removeLocation}
          onChange={(removeLocation) => keep({ ...files, removeLocation })}
        />
      </View>

      <View style={panel} accessibilityRole="radiogroup" accessibilityLabel={t('phone.lock')}>
        <Text style={[styles.heading, { color: colors.textMuted }]}>{t('phone.lock')}</Text>
        {!lock.available ? (
          <Text style={[styles.text, styles.note, { color: colors.text }]}>{t('phone.lock.unavailable')}</Text>
        ) : (
          <>
            {radio(
              'off',
              t('phone.lock.off'),
              !lock.settings.enabled,
              () => void lock.change({ ...lock.settings, enabled: false }),
            )}
            {delays.map(({ seconds, label }) =>
              radio(
                label,
                t(label),
                lock.settings.enabled && lock.settings.afterSeconds === seconds,
                () => void lock.change({ enabled: true, afterSeconds: seconds }),
              ),
            )}
            {lock.settings.enabled && (
              <Pressable accessibilityRole="button" onPress={lock.lockNow} style={styles.row}>
                <Text style={[styles.text, { color: colors.accentText }]}>{t('lock.now')}</Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.m, gap: spacing.m },
  panel: { paddingHorizontal: spacing.l, paddingVertical: spacing.s, borderRadius: radius.panel },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.s },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: touchTarget + spacing.l,
    justifyContent: 'center',
    paddingHorizontal: spacing.m,
    borderRadius: radius.card,
  },
  tileText: { fontSize: fontSize.body, fontWeight: '700' },
  heading: { fontSize: fontSize.small, paddingTop: spacing.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.m, minHeight: touchTarget },
  text: { fontSize: fontSize.body },
  note: { paddingVertical: spacing.s },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
});
