import { checkHost, createApiClient, type HostState } from '@omnethry/contracts';
import { fontSize, spacing, touchTarget, type MessageKey } from '@omnethry/design';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { hostUrl } from './host-url';
import { t } from './i18n';
import { useTheme } from './theme';

const intervalMs = 15_000;
const timeoutMs = 5_000;

type State = HostState | 'checking';

const messages = {
  checking: 'host.checking',
  ready: 'host.ready',
  unavailable: 'host.unavailable',
  unreachable: 'host.unreachable',
} as const satisfies Record<State, MessageKey>;

const HostContext = createContext<{ state: State; retry: () => void } | null>(null);

export function HostStatusProvider({ children, baseUrl = hostUrl }: { children: ReactNode; baseUrl?: string | null }) {
  const [state, setState] = useState<State>('checking');
  const client = useMemo(() => (baseUrl ? createApiClient({ baseUrl }) : null), [baseUrl]);

  const check = useCallback(async () => {
    if (!client) return;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      setState(await checkHost(client, abort.signal));
    } finally {
      clearTimeout(timer);
    }
  }, [client]);

  useEffect(() => {
    void check();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background') void check();
    }, intervalMs);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [check]);

  const value = useMemo(
    () =>
      client
        ? {
            state,
            retry: () => {
              setState('checking');
              void check();
            },
          }
        : null,
    [client, state, check],
  );

  return <HostContext value={value}>{children}</HostContext>;
}

/** Colour repeats what the words already say. Renders nothing when there is no host to call. */
export function HostIndicator() {
  const host = use(HostContext);
  const { colors } = useTheme();
  if (!host) return null;

  const dot = {
    checking: colors.textMuted,
    ready: colors.success,
    unavailable: colors.warning,
    unreachable: colors.danger,
  }[host.state];

  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text accessibilityLiveRegion="polite" style={[styles.label, { color: colors.textMuted }]}>
        {t(messages[host.state])}
      </Text>
      {(host.state === 'unavailable' || host.state === 'unreachable') && (
        <Pressable accessibilityRole="button" onPress={host.retry} style={styles.retry}>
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
