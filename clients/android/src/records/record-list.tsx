import { spacing, type MessageKey } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useFormat, useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, styles } from '../ui';
import type { ListName } from './api';
import { day } from './dates';
import { DeferChoice } from './defer-choice';
import { RecordRow } from './record-row';
import { useTriage, type Target } from './triage';
import { useRecords } from './use-records';

/** What one command may change at once. */
const most = 100;

type Asking = { action: 'archive' } | { action: 'defer'; until?: string };

/**
 * A list from the computer. Where bulk changes are offered, a long press or the Select button starts
 * choosing, and each change says what it will do before doing it.
 */
export function RecordList({
  list,
  empty,
  actions = [],
  header,
}: {
  list: ListName;
  empty: MessageKey;
  actions?: ('archive' | 'defer')[];
  header?: ReactNode;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const format = useFormat();
  const owner = useOwner();
  const { bulk, busy } = useTriage();
  const records = useRecords(list);
  // The revision each had when it was chosen: what changed since is left alone.
  const [chosen, setChosen] = useState<Map<string, number> | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);

  const items = records.items ?? [];
  const targets: Target[] = items.flatMap((item) => {
    const revision = chosen?.get(item.id);
    return revision === undefined ? [] : [{ id: item.id, revision }];
  });

  const stop = () => {
    setChosen(null);
    setAsking(null);
  };

  const toggle = (id: string, revision: number) => {
    const next = new Map(targets.map((target) => [target.id, target.revision]));
    if (!next.delete(id) && next.size < most) next.set(id, revision);
    setChosen(next);
    setAsking(null);
  };

  const apply = async (action: 'archive' | 'defer', until?: string) => {
    if (await bulk(action, targets, until)) stop();
    records.reload();
  };

  const selection = chosen && (
    <Panel>
      <Body>{t('list.selected', { count: targets.length })}</Body>
      {targets.length === most && <Body muted>{t('list.limit', { limit: most })}</Body>}
      {!asking && (
        <View style={styles.actions}>
          {actions.includes('archive') && (
            <Button
              label={t('triage.archive')}
              disabled={busy || targets.length === 0}
              onPress={() => setAsking({ action: 'archive' })}
            />
          )}
          {actions.includes('defer') && (
            <Button
              label={t('triage.defer')}
              disabled={busy || targets.length === 0}
              onPress={() => setAsking({ action: 'defer' })}
            />
          )}
          <Button
            label={t('list.selectAll')}
            onPress={() => setChosen(new Map(items.slice(0, most).map((item) => [item.id, item.revision])))}
          />
          <Button label={t('common.cancel')} onPress={stop} />
        </View>
      )}
      {asking?.action === 'defer' && !asking.until && (
        <>
          <DeferChoice busy={busy} onChoose={(until) => setAsking({ action: 'defer', until })} />
          <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
        </>
      )}
      {asking && (asking.action === 'archive' || asking.until) && (
        <>
          <Body>
            {asking.action === 'archive'
              ? t('phone.bulk.previewArchive', { count: targets.length })
              : t('phone.bulk.previewDefer', { count: targets.length, date: day(asking.until!, owner?.region) })}
          </Body>
          <View style={styles.actions}>
            <Button
              label={t('bulk.apply')}
              primary
              disabled={busy || targets.length === 0}
              onPress={() => void apply(asking.action, asking.action === 'defer' ? asking.until : undefined)}
            />
            <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
          </View>
        </>
      )}
    </Panel>
  );

  return (
    <FlatList
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[own.content, styles.clear]}
      data={items}
      keyExtractor={(item) => item.id}
      refreshing={false}
      onRefresh={records.reload}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={own.header}>
          {header}
          {records.error && records.updatedAt ? (
            <Body error>{t('list.stale', { when: format(records.updatedAt) })}</Body>
          ) : null}
          {records.error && !records.updatedAt ? (
            <>
              <Body error>{records.error}</Body>
              <Button label={t('common.retry')} onPress={records.reload} />
            </>
          ) : null}
          {actions.length > 0 && !chosen && items.length > 0 && (
            <Button label={t('phone.select')} onPress={() => setChosen(new Map())} />
          )}
          {selection}
        </View>
      }
      ListEmptyComponent={
        records.items ? (
          <Body muted>{t(empty)}</Body>
        ) : records.error ? undefined : (
          <Body muted>{t('common.loading')}</Body>
        )
      }
      ListFooterComponent={
        records.hasMore ? (
          <Button label={t('list.loadMore')} disabled={records.busy} onPress={records.more} />
        ) : undefined
      }
      renderItem={({ item }) => (
        <RecordRow
          record={item}
          when={format(item.at)}
          region={owner?.region}
          selected={chosen ? targets.some((target) => target.id === item.id) : undefined}
          onPress={() =>
            chosen ? toggle(item.id, item.revision) : router.push({ pathname: '/record/[id]', params: { id: item.id } })
          }
          onLongPress={actions.length > 0 && !chosen ? () => toggle(item.id, item.revision) : undefined}
        />
      )}
    />
  );
}

const own = StyleSheet.create({
  content: { padding: spacing.l, gap: spacing.s },
  header: { gap: spacing.s },
});
