import { choosable } from '@omnethry/contracts/planning';
import { spacing } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useFormat, useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, Select, styles } from '../ui';
import type { LensName, ListName } from './api';
import { day } from './dates';
import { DeferChoice } from './defer-choice';
import { usePlanningChanges } from './planning-changes';
import { projectName } from './planning-text';
import { PurgeSheet } from './purge-sheet';
import { RecordRow } from './record-row';
import { TagField } from './tag-field';
import { useTriage, type BulkAction, type Target } from './triage';
import { useProjects } from './use-projects';
import { useRecords } from './use-records';

/** What one command may change at once. */
const most = 100;

type Asking =
  | { action: 'archive' }
  | { action: 'purge' }
  | { action: 'defer'; until?: string }
  /** `typed` while choosing, `tag` once chosen and previewed. */
  | { action: 'tag' | 'untag'; typed: string; tag?: string }
  /** `project` is set once chosen, and empty for no project. */
  | { action: 'project'; project?: string };

/**
 * A list from the computer. Where bulk changes are offered, a long press or the Select button starts
 * choosing, and each change says what it will do before doing it.
 */
export function RecordList({
  list,
  empty,
  actions = [],
  header,
  lens,
}: {
  list: ListName;
  /** What to say when there is nothing to show. */
  empty: string;
  actions?: (BulkAction | 'project' | 'purge')[];
  header?: ReactNode;
  lens?: LensName | null;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const format = useFormat();
  const owner = useOwner();
  const { bulk, busy } = useTriage();
  const records = useRecords(list, lens);
  const planning = usePlanningChanges();
  const { projects } = useProjects();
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

  const apply = async (action: BulkAction, extra?: { until?: string; tag?: string }) => {
    if (await bulk(action, targets, extra)) stop();
    records.reload();
  };

  const move = async (project: string) => {
    if (await planning.bulk('project', targets, { projectId: project || null })) stop();
    records.reload();
  };

  // The computer says what deleting would take with it, over the list.
  const preview = (chosenAction: Asking): string | null => {
    const count = targets.length;
    if (chosenAction.action === 'purge') return null;
    if (chosenAction.action === 'project') {
      return chosenAction.project === undefined ? null : t('phone.bulk.previewProject', { count });
    }
    if (chosenAction.action === 'archive') return t('phone.bulk.previewArchive', { count });
    if (chosenAction.action === 'defer') {
      return chosenAction.until
        ? t('phone.bulk.previewDefer', { count, date: day(chosenAction.until, owner?.region) })
        : null;
    }

    if (!chosenAction.tag) return null;
    const key = chosenAction.action === 'tag' ? 'phone.bulk.previewTag' : 'phone.bulk.previewUntag';
    return t(key, { count, tag: chosenAction.tag });
  };
  const question = asking && preview(asking);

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
          {(['tag', 'untag'] as const).map(
            (action) =>
              actions.includes(action) && (
                <Button
                  key={action}
                  label={t(`bulk.${action}`)}
                  disabled={busy || targets.length === 0}
                  onPress={() => setAsking({ action, typed: '' })}
                />
              ),
          )}
          {actions.includes('purge') && (
            <Button
              label={t('purge.action')}
              destructive
              disabled={busy || targets.length === 0}
              onPress={() => setAsking({ action: 'purge' })}
            />
          )}
          {actions.includes('project') && (
            <Button
              label={t('bulk.project')}
              disabled={busy || targets.length === 0}
              onPress={() => setAsking({ action: 'project' })}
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
      {asking && (asking.action === 'tag' || asking.action === 'untag') && !asking.tag && (
        <>
          <Body>{t('phone.bulk.chooseTag', { count: targets.length })}</Body>
          <TagField value={asking.typed} onChange={(typed) => setAsking({ ...asking, typed })} />
          <View style={styles.actions}>
            <Button
              label={t('bulk.next')}
              primary
              disabled={!asking.typed.trim()}
              onPress={() => setAsking({ ...asking, tag: asking.typed.trim() })}
            />
            <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
          </View>
        </>
      )}
      {asking?.action === 'project' && asking.project === undefined && (
        <>
          <Select
            label={t('project.field')}
            value="-"
            options={[
              { value: '-', label: t('filter.choose') },
              { value: '', label: t('project.none') },
              ...choosable(projects ?? []).map((each) => ({ value: each.id, label: projectName(each) })),
            ]}
            onChange={(project) => {
              if (project !== '-') setAsking({ action: 'project', project });
            }}
          />
          <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
        </>
      )}
      {asking && asking.action !== 'purge' && question && (
        <>
          <Body>{question}</Body>
          <View style={styles.actions}>
            <Button
              label={t('bulk.apply')}
              primary
              disabled={busy || targets.length === 0}
              onPress={() =>
                void (asking.action === 'project'
                  ? move(asking.project!)
                  : apply(asking.action, {
                      until: asking.action === 'defer' ? asking.until : undefined,
                      tag: asking.action === 'tag' || asking.action === 'untag' ? asking.tag : undefined,
                    }))
              }
            />
            <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
          </View>
        </>
      )}
    </Panel>
  );

  const purging = asking?.action === 'purge' && (
    <PurgeSheet
      ids={targets.map((target) => target.id)}
      onClose={() => setAsking(null)}
      onPurged={() => {
        stop();
        records.reload();
      }}
    />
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
          {purging}
        </View>
      }
      ListEmptyComponent={
        records.items ? (
          <Body muted>{empty}</Body>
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
  header: { gap: spacing.s, alignItems: 'flex-start' },
});
