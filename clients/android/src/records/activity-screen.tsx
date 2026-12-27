import {
  actionGroupNames,
  actionGroups,
  type ActionGroupName,
  type HistoryDevice,
  type HistoryEntry,
  type HistoryFilter,
} from '@omnethry/contracts/history';
import { spacing, type MessageKey } from '@omnethry/design';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Field, Panel, Select, styles } from '../ui';
import { fetchHistory, fetchHistoryDevices } from './api';
import { HistoryRowView } from './history';
import { LastContact } from './inbox-screen';

/** A typed day, once it is a whole one. */
const whole = (text: string) => (/^\d{4}-\d{2}-\d{2}$/.test(text.trim()) ? text.trim() : undefined);

/** Everything that happened to any record, with filters by day, kind, action and device. */
export function ActivityScreen() {
  const { link, host, retry } = useDevice();
  const { colors } = useTheme();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [action, setAction] = useState('');
  const [device, setDevice] = useState('');
  const [devices, setDevices] = useState<HistoryDevice[]>([]);
  const [filtering, setFiltering] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);

  const filter: HistoryFilter = {
    from: whole(from),
    to: whole(to),
    kind: kind ? [kind] : undefined,
    action: action ? [...actionGroups[action as ActionGroupName]] : undefined,
    device: device || undefined,
  };
  const asked = JSON.stringify(filter);

  const read = useCallback(
    (cursor?: string) => {
      if (!link) return;
      const mine = ++request.current;
      void fetchHistory(link, JSON.parse(asked), cursor)
        .then((page) => {
          if (mine !== request.current) return;
          setEntries((old) => (cursor && old ? [...old, ...page.items] : page.items));
          setNext(page.nextCursor ?? null);
          setError('');
        })
        .catch((failure: unknown) => {
          if (mine === request.current) setError(describe(failure));
        });
    },
    [link, asked],
  );

  useEffect(() => read(), [read]);
  useFollow(['record'], () => read());
  useFollow([], () => {
    if (link) void fetchHistoryDevices(link).then(setDevices, () => undefined);
  });

  if (host !== 'ready' && host !== 'checking') {
    return (
      <View style={[own.content, styles.fill, { backgroundColor: colors.canvas }]}>
        <Panel>
          <Body>{t('phone.offline')}</Body>
          <LastContact />
          <Button label={t('common.retry')} onPress={retry} />
        </Panel>
      </View>
    );
  }

  const any = { value: '', label: t('activity.any') };

  return (
    <FlatList
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[own.content, styles.clear]}
      data={entries ?? []}
      keyExtractor={(entry) => entry.id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={own.header}>
          <Button label={t('phone.activity.filters')} onPress={() => setFiltering(!filtering)} />
          {filtering && (
            <Panel>
              <Field
                label={t('activity.from')}
                value={from}
                onChangeText={setFrom}
                placeholder="2026-01-31"
                keyboardType="numbers-and-punctuation"
                maxLength={10}
              />
              <Field
                label={t('activity.to')}
                value={to}
                onChangeText={setTo}
                placeholder="2026-01-31"
                keyboardType="numbers-and-punctuation"
                maxLength={10}
              />
              <Select
                label={t('activity.kind')}
                value={kind}
                onChange={setKind}
                options={[
                  any,
                  ...(['capture', 'note', 'task', 'project'] as const).map((value) => ({
                    value: value as string,
                    label: t(`record.kind.${value}`),
                  })),
                ]}
              />
              <Select
                label={t('activity.action')}
                value={action}
                onChange={setAction}
                options={[
                  any,
                  ...actionGroupNames.map((value) => ({
                    value: value as string,
                    label: t(`activity.${value}` as MessageKey),
                  })),
                ]}
              />
              <Select
                label={t('activity.device')}
                value={device}
                onChange={setDevice}
                options={[
                  any,
                  ...devices.map((item) => ({
                    value: item.id ?? '',
                    label:
                      item.type === 'browser' ? t('history.device.browser') : (item.name ?? t('history.device.phone')),
                  })),
                ]}
              />
            </Panel>
          )}
          {error ? (
            <>
              <Body error>{error}</Body>
              <Button label={t('common.retry')} onPress={() => read()} />
            </>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        entries ? (
          <Body muted>{t('activity.empty')}</Body>
        ) : error ? undefined : (
          <Body muted>{t('common.loading')}</Body>
        )
      }
      ListFooterComponent={next ? <Button label={t('list.loadMore')} onPress={() => read(next)} /> : undefined}
      renderItem={({ item }) => <HistoryRowView entry={item} showRecord />}
    />
  );
}

const own = StyleSheet.create({
  content: { padding: spacing.l, gap: spacing.s },
  header: { gap: spacing.s },
});
