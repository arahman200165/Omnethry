import { fontSize, radius, spacing, type MessageKey } from '@omnethry/design';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { t } from './i18n';
import { useTheme } from './theme';

/** The empty state of a view whose features arrive in later milestones. */
export function PlaceholderScreen({ message }: { message: MessageKey }) {
  const { colors } = useTheme();
  return (
    <ScrollView style={{ backgroundColor: colors.canvas }} contentContainerStyle={styles.content}>
      <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.text, { color: colors.textMuted }]}>{t(message)}</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.l },
  panel: { padding: spacing.l, borderWidth: 1, borderRadius: radius.panel },
  text: { fontSize: fontSize.body },
});
