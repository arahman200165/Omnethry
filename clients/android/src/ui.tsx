import { fontSize, radius, spacing, touchTarget } from '@omnethry/design';
import { useState, type ReactNode, type Ref } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { activity } from './device/activity';
import { t } from './i18n';
import { useTheme } from './theme';

export function Screen({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <ScrollView
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[styles.content, styles.clear]}
      keyboardShouldPersistTaps="handled"
      onScrollBeginDrag={activity.touch}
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
  destructive,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  /** For what cannot be taken back. */
  destructive?: boolean;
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
      onPress={() => {
        activity.touch();
        onPress();
      }}
      style={[
        styles.button,
        {
          backgroundColor: primary ? colors.accent : colors.surfaceRaised,
          borderColor: primary ? colors.accent : destructive ? colors.danger : colors.borderStrong,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <Text style={[styles.body, { color: primary ? colors.onAccent : destructive ? colors.danger : colors.text }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({
  label,
  error,
  ...input
}: { label: string; error?: string; ref?: Ref<TextInputInstance> } & TextInputProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.textMuted }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.textMuted}
        {...input}
        onChangeText={(text) => {
          // Typing is doing something, though nothing is touched.
          activity.touch();
          input.onChangeText?.(text);
        }}
        style={[
          styles.input,
          input.multiline && styles.multiline,
          { color: colors.text, borderColor: error ? colors.danger : colors.borderStrong },
        ]}
      />
      {error ? <Body error>{error}</Body> : null}
    </View>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  radio,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** One of several of which only one can be chosen: drawn round, and read out as such. */
  radio?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'checkbox'}
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={styles.check}
    >
      <View style={[styles.box, radio && styles.round, { borderColor: checked ? colors.focus : colors.borderStrong }]}>
        {checked && <View style={[styles.tick, radio && styles.round, { backgroundColor: colors.focus }]} />}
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

/** A few views of one screen, one shown at a time. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={styles.segments}>
      {options.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="tab"
          accessibilityState={{ selected: option.value === value }}
          onPress={() => onChange(option.value)}
          style={[
            styles.segment,
            {
              borderColor: option.value === value ? colors.focus : colors.border,
              backgroundColor: option.value === value ? colors.surfaceRaised : colors.surface,
            },
          ]}
        >
          <Text style={[styles.body, { color: colors.text }]}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A screen of its own over the current one, closed by its buttons or the back gesture. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.fill, { backgroundColor: colors.canvas }]}>
        <Screen>
          <Panel title={title}>{children}</Panel>
        </Screen>
      </SafeAreaView>
    </Modal>
  );
}

export const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: spacing.l, gap: spacing.l },
  // Room for the capture button, which floats over the bottom of a tab.
  clear: { paddingBottom: touchTarget * 2 },
  multiline: { minHeight: touchTarget * 3, paddingVertical: spacing.s, textAlignVertical: 'top' },
  segments: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.s },
  segment: {
    flexGrow: 1,
    // Up to three in a row, so that more of them wrap rather than squeeze.
    flexBasis: '30%',
    minHeight: touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.control,
  },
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
  round: { borderRadius: 10 },
});
