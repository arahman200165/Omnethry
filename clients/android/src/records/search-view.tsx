import { ApiError } from '@omnethry/contracts';
import {
  criteriaOf,
  definitionOf,
  requestOf,
  sourceMessage,
  type Criteria,
  type SavedView,
  type SearchItem,
  type SearchPage,
  type ViewColumn,
} from '@omnethry/contracts/search';
import { fontSize, isMessageKey, radius, spacing, touchTarget, type MessageKey } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice, useFollow } from '../device/context';
import { native } from '../device/native';
import { describe } from '../errors';
import { useFormat, useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Checkbox, Field, Panel, Sheet, styles } from '../ui';
import { fetchTags, fetchViews, searchRecords, type TagInfo } from './api';
import { Excerpt } from './excerpt';
import { factsLine, priorityKey, statusLabelKey } from './planning-text';
import { useRecentSearches } from './recent-searches';
import { kindLabel } from './record-row';
import { SearchOptions } from './search-options';
import { useRecordMenu } from './record-menu';
import { useProjects } from './use-projects';

/** The search in progress. The Library keeps it, so that it is still there on coming back. */
export interface Searching {
  criteria: Criteria;
  includeRestricted: boolean;
  /** The saved view the criteria came from. */
  viewId: string | null;
}

/** A message that may name something this version does not know. */
const known = (key: string) => (isMessageKey(key) ? t(key) : null);

/** A refused search says what was wrong with what was asked. */
function refusal(error: unknown): string {
  if (error instanceof ApiError) {
    const code = error.fields['query']?.[0] ?? error.fields['filter']?.[0] ?? error.code;
    const key = `search.error.${code}`;
    if (isMessageKey(key)) return t(key);
  }

  return describe(error);
}

export function SearchView({
  searching,
  setSearching,
  fresh,
  header,
}: {
  searching: Searching;
  setSearching: (change: (old: Searching) => Searching) => void;
  /** What a cleared search looks like. */
  fresh: () => Searching;
  header: ReactNode;
}) {
  const { link, showRestricted } = useDevice();
  const router = useRouter();
  const menu = useRecordMenu();
  const { colors } = useTheme();
  const owner = useOwner();
  const format = useFormat();
  const recent = useRecentSearches();
  const { criteria, includeRestricted, viewId } = searching;
  const [page, setPage] = useState<SearchPage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [views, setViews] = useState<SavedView[]>([]);
  const [tags, setTags] = useState<TagInfo[]>([]);
  const { projects } = useProjects();
  const [options, setOptions] = useState(false);
  const [naming, setNaming] = useState<{ as: 'new' | 'rename'; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const request = useRef(0);
  const view = views.find((candidate) => candidate.id === viewId) ?? null;

  const change = (patch: Partial<Criteria>) =>
    setSearching((old) => ({ ...old, criteria: { ...old.criteria, ...patch } }));

  /** A search that reached into restricted records is not remembered. */
  const remember = (query: string) => {
    if (!includeRestricted) recent.add(query);
  };

  const asked = JSON.stringify(requestOf(criteria, includeRestricted));
  const run = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    void searchRecords(link, JSON.parse(asked))
      .then((found) => {
        if (mine !== request.current) return;
        setPage(found);
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine !== request.current) return;
        setPage(null);
        setError(refusal(failure));
      });
  }, [link, asked]);

  // A moment after the typing stops.
  useEffect(() => {
    const timer = setTimeout(run, 300);
    return () => clearTimeout(timer);
  }, [run]);
  useFollow(['record', 'search'], run);

  const readViews = () => {
    if (link) void fetchViews(link).then(setViews, (failure: unknown) => setError(describe(failure)));
  };
  useFollow(['views'], readViews);
  useFollow(['tags'], () => {
    if (link)
      void fetchTags(link).then(
        (found) => setTags(found.items),
        () => undefined,
      );
  });

  const more = () => {
    if (!link || !page?.nextCursor) return;
    const mine = ++request.current;
    setBusy(true);
    void searchRecords(link, requestOf(criteria, includeRestricted, page.nextCursor))
      .then((next) => {
        if (mine !== request.current) return;
        const known = new Set(page.items.map((item) => item.id));
        setPage({
          ...next,
          pinned: page.pinned,
          items: [...page.items, ...next.items.filter((item) => !known.has(item.id))],
        });
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(refusal(failure));
      })
      .finally(() => setBusy(false));
  };

  const command = async (type: string, payload: object, subjectId: string, revision?: number | string) => {
    try {
      await link!.command(type, payload, {
        subjectId,
        expectedRevision: revision === undefined ? undefined : Number(revision),
      });
      return true;
    } catch (failure) {
      setError(refusal(failure));
      return false;
    } finally {
      readViews();
    }
  };

  const open = (next: SavedView | null) => {
    if (!next?.definition) {
      setSearching((old) => ({ ...old, viewId: next?.id ?? null }));
      return;
    }

    setSearching(() => ({ criteria: criteriaOf(next.definition!), includeRestricted: false, viewId: next.id }));
  };

  const saveNamed = async () => {
    if (!naming?.name.trim()) return;
    const { as, name } = naming;
    setNaming(null);
    if (as === 'rename' && view?.definition) {
      // A new name only: what the view holds stays as saved.
      await command('view.save', { name, definition: view.definition }, view.id, view.revision);
      return;
    }

    const id = native.randomUuid();
    if (await command('view.create', { name, definition: definitionOf(criteria) }, id)) {
      setSearching((old) => ({ ...old, viewId: id }));
    }
  };

  const changedView =
    !!view?.definition &&
    JSON.stringify(definitionOf(criteria)) !== JSON.stringify(definitionOf(criteriaOf(view.definition)));

  const heading = (group: string) => {
    if (criteria.group === 'kind') return t(kindLabel(group));
    if (criteria.group === 'state') return t(`filter.value.state.${group}` as MessageKey);
    if (criteria.group === 'tag') return group || t('search.untagged');
    if (criteria.group === 'status') return group ? t(statusLabelKey(group)) : t('record.kind.other');
    if (criteria.group === 'priority') {
      return !group || group === 'none' ? t('search.noPriority') : t(priorityKey(Number(group.slice(1))));
    }
    if (criteria.group === 'project') return group || t('search.noProject');
    return new Intl.DateTimeFormat(owner?.region, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${group}-01T00:00:00Z`),
    );
  };

  // What is pinned comes first; a heading goes above the first record of each group.
  const rows: { item: SearchItem; heading?: string; pinnedRow?: boolean }[] = [
    ...(page?.pinned ?? []).map((item, index) => ({
      item,
      heading: index === 0 ? t('search.pinned') : undefined,
      pinnedRow: true,
    })),
    ...(page?.items ?? []).map((item, index, all) => {
      const starts = criteria.group !== 'none' && item.group !== all[index - 1]?.group;
      return { item, heading: starts ? heading(item.group ?? '') : undefined };
    }),
  ];

  /** The task details among the chosen columns. */
  const planFacts = ({ plan }: SearchItem) => {
    if (!plan) return null;
    const shown = <T,>(column: ViewColumn, value: T) => (criteria.columns.includes(column) ? value : null);
    return factsLine(
      {
        status: shown('status', plan.status),
        priority: shown('priority', plan.priority),
        estimateMinutes: shown('estimate', plan.estimateMinutes),
        due: shown('due', plan.due),
        planned: shown('planned', plan.planned),
        projectTitle: shown('project', plan.projectTitle),
      },
      owner?.region,
    );
  };

  const meta = (item: SearchItem) =>
    [
      criteria.columns.includes('kind') ? t(kindLabel(item.kind)) : null,
      criteria.columns.includes('state') || item.state !== 'active'
        ? t(`filter.value.state.${item.state}` as MessageKey)
        : null,
      item.sensitivity === 'restricted' ? t('search.restricted') : null,
      criteria.columns.includes('source') && item.source ? known(sourceMessage(item.source)) : null,
      planFacts(item),
      criteria.columns.includes('created') ? t('search.createdAt', { when: format(item.createdAt) }) : null,
      criteria.columns.includes('updated') ? t('search.updatedAt', { when: format(item.updatedAt) }) : null,
      item.match === 'listed' ? null : t(`search.match.${item.match}` as MessageKey),
    ]
      .filter(Boolean)
      .join(' · ');

  const pin = (id: string) =>
    change({
      pinned: criteria.pinned.includes(id) ? criteria.pinned.filter((other) => other !== id) : [...criteria.pinned, id],
    });

  const controls = (
    <View style={own.header}>
      {header}
      {views.length > 0 && (
        <View style={styles.actions} accessibilityLabel={t('views.title')}>
          {views.map((saved) => (
            <Button key={saved.id} label={saved.name} primary={saved.id === viewId} onPress={() => open(saved)} />
          ))}
        </View>
      )}
      {view && (
        <Panel title={view.name}>
          {view.problem ? <Body error>{t('views.unreadable')}</Body> : null}
          <View style={styles.actions}>
            {changedView && (
              <Button
                label={t('views.save')}
                primary
                onPress={() =>
                  void command(
                    'view.save',
                    { name: view.name, definition: definitionOf(criteria) },
                    view.id,
                    view.revision,
                  )
                }
              />
            )}
            {view.definition && (
              <Button label={t('views.rename')} onPress={() => setNaming({ as: 'rename', name: view.name })} />
            )}
            <Button label={t('views.delete')} onPress={() => setDeleting(true)} />
            <Button label={t('views.close')} onPress={() => setSearching(fresh)} />
          </View>
        </Panel>
      )}
      <Field
        label={t('search.label')}
        value={criteria.query}
        onChangeText={(query) => change({ query })}
        returnKeyType="search"
        onSubmitEditing={() => {
          remember(criteria.query);
          run();
        }}
        maxLength={500}
      />
      <View>
        <Checkbox label={t('search.literal')} checked={criteria.literal} onChange={(literal) => change({ literal })} />
        <Checkbox
          label={t('search.includeRestricted')}
          checked={includeRestricted}
          onChange={(on) =>
            // Including them means showing them, which asks for proof.
            void (on ? showRestricted() : Promise.resolve(true)).then(
              (allowed) => allowed && setSearching((old) => ({ ...old, includeRestricted: on })),
            )
          }
        />
        <Checkbox label={t('phone.search.remember')} checked={recent.list !== null} onChange={recent.enable} />
      </View>
      <View style={styles.actions}>
        <Button label={t('search.filtersAndLayout')} onPress={() => setOptions(true)} />
        <Button
          label={t(view ? 'views.saveCopy' : 'views.saveNew')}
          onPress={() => setNaming({ as: 'new', name: '' })}
        />
        {!view && <Button label={t('search.clear')} onPress={() => setSearching(fresh)} />}
      </View>
      {!criteria.query && recent.list?.length ? (
        <Panel title={t('search.recent')}>
          <View style={styles.actions}>
            {recent.list.map((query) => (
              <Button key={query} label={query} onPress={() => change({ query })} />
            ))}
          </View>
        </Panel>
      ) : null}
      {page?.index.building ? <Body muted>{t('search.rebuilding')}</Body> : null}
      {page?.index.failed ? <Body error>{t('index.failed')}</Body> : null}
      {error ? (
        <>
          <Body error>{error}</Body>
          <Button label={t('common.retry')} onPress={run} />
        </>
      ) : null}
    </View>
  );

  return (
    <>
      <FlatList
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[own.content, styles.clear]}
        data={rows}
        keyExtractor={(row) => `${row.pinnedRow ? 'pinned' : 'found'}:${row.item.id}`}
        keyboardShouldPersistTaps="handled"
        // An element, not a component: a component made anew on each letter would drop the keyboard.
        ListHeaderComponent={controls}
        ListEmptyComponent={
          page ? <Body muted>{t('search.none')}</Body> : error ? undefined : <Body muted>{t('common.loading')}</Body>
        }
        ListFooterComponent={
          page?.nextCursor ? <Button label={t('list.loadMore')} disabled={busy} onPress={more} /> : undefined
        }
        renderItem={({ item: row }) => (
          <>
            {row.heading ? (
              <Text accessibilityRole="header" style={[own.heading, { color: colors.textMuted }]}>
                {row.heading}
              </Text>
            ) : null}
            <View style={[own.result, { backgroundColor: colors.surface, borderColor: colors.surface }]}>
              <Pressable
                accessibilityRole="button"
                style={own.words}
                onPress={() => {
                  remember(criteria.query);
                  router.push({ pathname: '/record/[id]', params: { id: row.item.id } });
                }}
              >
                <Excerpt value={row.item.title} numberOfLines={2} style={[own.title, { color: colors.text }]} />
                {row.item.snippet ? (
                  <Excerpt value={row.item.snippet} numberOfLines={3} style={[own.meta, { color: colors.textMuted }]} />
                ) : null}
                <Text style={[own.meta, { color: colors.textMuted }]}>{meta(row.item)}</Text>
                {criteria.columns.includes('tags') && row.item.tags.length > 0 ? (
                  <Text style={[own.meta, { color: colors.textMuted }]}>{row.item.tags.join(', ')}</Text>
                ) : null}
              </Pressable>
              <Button
                label={t(criteria.pinned.includes(row.item.id) ? 'search.unpinShort' : 'search.pinShort')}
                accessibilityLabel={t(criteria.pinned.includes(row.item.id) ? 'search.unpin' : 'search.pin', {
                  title: row.item.title.text,
                })}
                onPress={() => pin(row.item.id)}
              />
              <Button
                label="⋯"
                accessibilityLabel={t('menu.open', { title: row.item.title.text })}
                onPress={() => menu.open(row.item.id)}
              />
            </View>
          </>
        )}
      />
      {options && (
        <SearchOptions
          criteria={criteria}
          tags={tags}
          projects={projects ?? []}
          change={change}
          onClose={() => setOptions(false)}
        />
      )}
      {naming && (
        <Sheet title={t(naming.as === 'rename' ? 'views.rename' : 'views.saveNew')} onClose={() => setNaming(null)}>
          <Field
            label={t('views.name')}
            value={naming.name}
            onChangeText={(name) => setNaming({ ...naming, name })}
            maxLength={100}
            autoFocus
          />
          <View style={styles.actions}>
            <Button label={t('capture.save')} primary disabled={!naming.name.trim()} onPress={() => void saveNamed()} />
            <Button label={t('common.cancel')} onPress={() => setNaming(null)} />
          </View>
        </Sheet>
      )}
      {deleting && view && (
        <Sheet title={t('views.confirmDelete')} onClose={() => setDeleting(false)}>
          <Body>{view.name}</Body>
          <View style={styles.actions}>
            <Button
              label={t('views.delete')}
              primary
              onPress={() => {
                setDeleting(false);
                void command('view.delete', {}, view.id, view.revision).then((done) => done && setSearching(fresh));
              }}
            />
            <Button label={t('common.cancel')} onPress={() => setDeleting(false)} />
          </View>
        </Sheet>
      )}
    </>
  );
}

const own = StyleSheet.create({
  content: { padding: spacing.l, gap: spacing.s },
  header: { gap: spacing.m },
  heading: { fontSize: fontSize.small, paddingVertical: spacing.xs },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s,
    padding: spacing.m,
    borderWidth: 1,
    borderRadius: radius.panel,
  },
  words: { flex: 1, gap: spacing.xs, minHeight: touchTarget, justifyContent: 'center' },
  title: { fontSize: fontSize.body },
  meta: { fontSize: fontSize.small },
});
