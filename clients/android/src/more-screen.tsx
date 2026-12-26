import { fontSize, radius, spacing, themePreferences, touchTarget, type MessageKey } from '@omnethry/design';
import { Link, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { t } from './i18n';
import { useTheme } from './theme';

const links: { href: Href; label: MessageKey }[] = [
  { href: '/more/review', label: 'nav.review' },
  { href: '/more/system', label: 'nav.system' },
];

const themeLabels = { system: 'theme.system', dark: 'theme.dark', light: 'theme.light' } as const;

export function MoreScreen() {
  const { colors, preference, choose } = useTheme();
  const panel = [styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }];

  return (
    <ScrollView style={{ backgroundColor: colors.canvas }} contentContainerStyle={styles.content}>
      <View style={panel}>
        {links.map(({ href, label }) => (
          <Link key={label} href={href} asChild>
            <Pressable style={styles.row}>
              <Text style={[styles.text, { color: colors.accentText }]}>{t(label)}</Text>
            </Pressable>
          </Link>
        ))}
      </View>

      <View style={panel} accessibilityRole="radiogroup" accessibilityLabel={t('theme.label')}>
        <Text style={[styles.heading, { color: colors.textMuted }]}>{t('theme.label')}</Text>
        {themePreferences.map((value) => {
          const checked = preference === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              onPress={() => choose(value)}
              style={styles.row}
            >
              <View style={[styles.radio, { borderColor: checked ? colors.focus : colors.borderStrong }]}>
                {checked && <View style={[styles.radioDot, { backgroundColor: colors.focus }]} />}
              </View>
              <Text style={[styles.text, { color: colors.text }]}>{t(themeLabels[value])}</Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.l, gap: spacing.l },
  panel: { paddingHorizontal: spacing.l, paddingVertical: spacing.s, borderWidth: 1, borderRadius: radius.panel },
  heading: { fontSize: fontSize.small, paddingTop: spacing.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.m, minHeight: touchTarget },
  text: { fontSize: fontSize.body },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
});
