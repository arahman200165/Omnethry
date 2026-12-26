import { fontSize, radius, spacing, touchTarget } from '@omnethry/design';
import { useState, type ReactNode } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from './i18n';
import { useTheme } from './theme';

export function Screen({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <ScrollView
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function Panel({ title, children }: { title?: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {title && (
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {title}
        </Text>
      )}
      {children}
    </View>
  );
}

export function Body({ children, muted, error }: { children: ReactNode; muted?: boolean; error?: boolean }) {
  const { colors } = useTheme();
  const color = error ? colors.danger : muted ? colors.textMuted : colors.text;
  return (
    <Text accessibilityRole={error ? 'alert' : undefined} style={[styles.body, { color }]}>
      {children}
    </Text>
  );
}

/** A value to be read and compared character by character. */
export function Code({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text selectable style={[styles.code, { color: colors.text }]}>
      {children}
    </Text>
  );
}

export function Button({
  label,
  onPress,
  primary,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        {
          backgroundColor: primary ? colors.accent : colors.surfaceRaised,
          borderColor: primary ? colors.accent : colors.borderStrong,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <Text style={[styles.body, { color: primary ? colors.onAccent : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, error, ...input }: { label: string; error?: string } & TextInputProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.textMuted }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        {...input}
        style={[styles.input, { color: colors.text, borderColor: error ? colors.danger : colors.borderStrong }]}
      />
      {error ? <Body error>{error}</Body> : null}
    </View>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={styles.check}
    >
      <View style={[styles.box, { borderColor: checked ? colors.focus : colors.borderStrong }]}>
        {checked && <View style={[styles.tick, { backgroundColor: colors.focus }]} />}
      </View>
      <Text style={[styles.body, styles.checkLabel, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

/** A choice from a list too long to show in place, such as the time zones. */
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const current = options.find((option) => option.value === value)?.label ?? value;
  const shown = options.filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()));
  const close = () => {
    setOpen(false);
    setSearch('');
  };

  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.textMuted }]}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current}`}
        onPress={() => setOpen(true)}
        style={[styles.input, styles.select, { borderColor: colors.borderStrong }]}
      >
        <Text style={[styles.body, { color: colors.text }]}>{current}</Text>
      </Pressable>
      {open && (
        <Modal visible animationType="slide" onRequestClose={close}>
          <SafeAreaView style={[styles.fill, { backgroundColor: colors.canvas }]}>
            <View style={styles.content}>
              <Field label={t('phone.search')} value={search} onChangeText={setSearch} />
            </View>
            <FlatList
              data={shown}
              keyExtractor={(option) => option.value}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: item.value === value }}
                  onPress={() => {
                    onChange(item.value);
                    close();
                  }}
                  style={[styles.option, item.value === value && { backgroundColor: colors.surfaceRaised }]}
                >
                  <Text style={[styles.body, { color: colors.text }]}>{item.label}</Text>
                </Pressable>
              )}
            />
            <View style={styles.content}>
              <Button label={t('common.cancel')} onPress={close} />
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}

export const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: spacing.l, gap: spacing.l },
  panel: { padding: spacing.l, gap: spacing.m, borderWidth: 1, borderRadius: radius.panel },
  title: { fontSize: fontSize.title },
  body: { fontSize: fontSize.body },
  code: { fontSize: fontSize.title, fontFamily: 'monospace' },
  label: { fontSize: fontSize.small },
  button: {
    minHeight: touchTarget,
    paddingHorizontal: spacing.l,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.control,
  },
  field: { gap: spacing.xs },
  input: {
    minHeight: touchTarget,
    paddingHorizontal: spacing.m,
    borderWidth: 1,
    borderRadius: radius.control,
    fontSize: fontSize.body,
  },
  select: { justifyContent: 'center' },
  option: { minHeight: touchTarget, justifyContent: 'center', paddingHorizontal: spacing.l },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.s },
  check: { flexDirection: 'row', alignItems: 'center', gap: spacing.m, minHeight: touchTarget },
  checkLabel: { flexShrink: 1 },
  box: { width: 20, height: 20, borderWidth: 2, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  tick: { width: 10, height: 10, borderRadius: 2 },
});
