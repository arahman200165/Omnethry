import {
  choosable,
  finished,
  priorities,
  taskFilter,
  taskStates,
  type BulkPlanningAction,
  type BulkRecord,
  type BulkValues,
  type TaskState,
} from '@omnethry/contracts/planning';
import type { SearchGroup, SearchItem, SearchRequest } from '@omnethry/contracts/search';
import { type MessageKey, fontSize, hueOf, radius, spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Checkbox, Panel, Select, styles, IconButton, Tick } from '../ui';
import { DateField } from './date-field';
import { today } from './dates';
import { NewTask } from './new-task';
import { usePlanningChanges } from './planning-changes';
import { factsLine, priorityKey, projectName, statusKey } from './planning-text';
import { useRecordMenu } from './record-menu';
import { useProjects } from './use-projects';
import { useTaskSearch } from './use-task-search';

/** What one command may change at once. */
const most = 100;

/** How the list is shown. The Library keeps it, so that it is still there on coming back. */
export interface TaskChoice {
  group: SearchGroup;
  /** A project's ID, `none`, or nothing for all. */
  project: string;
  finished: boolean;
  onHold: boolean;
}

export const taskChoice = (): TaskChoice => ({ group: 'status', project: '', finished: false, onHold: false });

/** A bulk change being asked about. `value` is set once it has been chosen and can be previewed. */
interface Asking {
  action: BulkPlanningAction;
  value?: string;
}

const actions: { action: BulkPlanningAction; label: MessageKey; preview: MessageKey }[] = [
  { action: 'project', label: 'bulk.project', preview: 'phone.bulk.previewProject' },
  { action: 'status', label: 'bulk.status', preview: 'phone.bulk.previewStatus' },
  { action: 'priority', label: 'bulk.priority', preview: 'phone.bulk.previewPriority' },
  { action: 'planned', label: 'bulk.planned', preview: 'phone.bulk.previewPlanned' },
];

const valuesFor = (action: BulkPlanningAction, value: string): BulkValues =>
  ({
    project: { projectId: value || null },
    status: { status: value as TaskState },
    priority: { priority: value ? Number(value) : null },
    planned: { planned: value || null },
  })[action];

const record = (item: SearchItem): BulkRecord => ({
  id: item.id,
  revision: Number(item.revision),
  status: item.plan?.status as TaskState | undefined,
  waitingReason: item.plan?.note,
  priority: item.plan?.priority ? Number(item.plan.priority) : null,
  planned: item.plan?.planned,
});

/**
 * The owner's tasks. A long press or the Select button starts choosing, and each change to what is
 * chosen says what it will do before doing it.
 */
export function TaskList({
  choice,
  setChoice,
  header,
}: {
  choice: TaskChoice;
  setChoice: (choice: TaskChoice) => void;
  header: ReactNode;
}) {
  const router = useRouter();
  const menu = useRecordMenu();
  const { colors } = useTheme();
  const owner = useOwner();
  const changes = usePlanningChanges();
  const { projects } = useProjects();
  const request: SearchRequest = {
    filter: taskFilter({ finished: choice.finished, onHold: choice.onHold, project: choice.project || undefined }),
    sort: 'priority',
    group: choice.group,
    literal: false,
    includeRestricted: true,
  };
  const tasks = useTaskSearch(request);
  // What was chosen, as it was then: what changed since is left alone.
  const [chosen, setChosen] = useState<Map<string, BulkRecord> | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [creating, setCreating] = useState(false);
  const items = tasks.items ?? [];
  const open = choosable(projects ?? []);
  const targets = chosen ? [...chosen.values()] : [];

  const show = (next: Partial<TaskChoice>) => {
    setChosen(null);
    setAsking(null);
    setChoice({ ...choice, ...next });
  };

  const toggle = (item: SearchItem) => {
    const next = new Map(chosen ?? []);
    if (!next.delete(item.id) && next.size < most) next.set(item.id, record(item));
    setChosen(next);
    setAsking(null);
  };

  const stop = () => {
    setChosen(null);
    setAsking(null);
  };

  const apply = async (action: BulkPlanningAction, value: string) => {
    setAsking(null);
    if (await changes.bulk(action, targets, valuesFor(action, value))) stop();
    tasks.reload();
  };

  const finish = (item: SearchItem) => {
    const status = (item.plan?.status ?? 'open') as TaskState;
    void changes
      .status(
        { id: item.id, revision: Number(item.revision), status, waitingReason: item.plan?.note },
        finished(status) ? 'open' : 'done',
      )
      .then(tasks.reload);
  };

  const heading = (group: string) => {
    if (choice.group === 'status') return t(statusKey(group as TaskState));
    if (choice.group === 'priority') {
      return !group || group === 'none' ? t('search.noPriority') : t(priorityKey(Number(group.slice(1))));
    }
    return group || t('search.noProject');
  };

  const rows = items.map((item, index) => ({
    item,
    heading: choice.group !== 'none' && item.group !== items[index - 1]?.group ? heading(item.group ?? '') : undefined,
  }));

  const facts = (item: SearchItem) =>
    factsLine(
      {
        ...item.plan,
        // Already said by the heading above.
        status: choice.group === 'status' ? null : item.plan?.status,
        priority: choice.group === 'priority' ? null : item.plan?.priority,
        projectTitle: choice.group === 'project' ? null : item.plan?.projectTitle,
      },
      owner?.region,
      owner?.timeZone,
      today(owner?.timeZone),
    );

  const options = (action: BulkPlanningAction) =>
    action === 'project'
      ? [
          { value: '', label: t('project.none') },
          ...open.map((project) => ({ value: project.id, label: projectName(project) })),
        ]
      : action === 'status'
        ? taskStates.map((state) => ({ value: state as string, label: t(statusKey(state)) }))
        : [
            { value: '', label: t('priority.none') },
            ...priorities.map((level) => ({ value: String(level), label: t(priorityKey(level)) })),
          ];

  const asked = actions.find((each) => each.action === asking?.action);
  const selection = chosen && (
    <Panel>
      <Body>{t('list.selected', { count: targets.length })}</Body>
      {targets.length === most && <Body muted>{t('list.limit', { limit: most })}</Body>}
      {!asking && (
        <View style={styles.actions}>
          {actions.map(({ action, label }) => (
            <Button
              key={action}
              label={t(label)}
              disabled={changes.busy || targets.length === 0}
              onPress={() => setAsking({ action })}
            />
          ))}
          <Button
            label={t('list.selectAll')}
            onPress={() => setChosen(new Map(items.slice(0, most).map((item) => [item.id, record(item)])))}
          />
          <Button label={t('common.cancel')} onPress={stop} />
        </View>
      )}
      {asked && asking && asking.value === undefined && (
        <>
          {asking.action === 'planned' ? (
            <DateField
              label={t('task.planned')}
              value={null}
              onSave={(date) => setAsking({ action: 'planned', value: date ?? '' })}
            />
          ) : (
            <Select
              label={t(asked.label)}
              value="-"
              options={[{ value: '-', label: t('filter.choose') }, ...options(asking.action)]}
              onChange={(value) => {
                if (value !== '-') setAsking({ action: asking.action, value });
              }}
            />
          )}
          <View style={styles.actions}>
            {asking.action === 'planned' && (
              <Button label={t('phone.task.clearDate')} onPress={() => setAsking({ action: 'planned', value: '' })} />
            )}
            <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
          </View>
        </>
      )}
      {asked && asking?.value !== undefined && (
        <>
          <Body>{t(asked.preview, { count: targets.length })}</Body>
          <View style={styles.actions}>
            <Button
              label={t('bulk.apply')}
              primary
              disabled={changes.busy || targets.length === 0}
              onPress={() => void apply(asking.action, asking.value!)}
            />
            <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
          </View>
        </>
      )}
    </Panel>
  );

  const filtered = choice.project !== '' || choice.finished || choice.onHold;

  return (
    <>
      <FlatList
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[own.content, styles.clear]}
        data={rows}
        keyExtractor={(row) => row.item.id}
        keyboardShouldPersistTaps="handled"
        refreshing={false}
        onRefresh={tasks.reload}
        ListHeaderComponent={
          <View style={own.header}>
            {header}
            <Button label={t('task.new')} primary onPress={() => setCreating(true)} />
            <View style={own.filters}>
              <View style={own.filter}>
                <Select
                  label={t('project.field')}
                  value={choice.project}
                  options={[
                    { value: '', label: t('task.anyProject') },
                    { value: 'none', label: t('task.noProject') },
                    ...(projects ?? []).map((project) => ({ value: project.id, label: projectName(project) })),
                  ]}
                  onChange={(project) => show({ project })}
                />
              </View>
              <View style={own.filter}>
                <Select
                  label={t('task.groupBy')}
                  value={choice.group}
                  options={(['status', 'priority', 'project', 'none'] as const).map((value) => ({
                    value,
                    label: t(`search.group.${value}`),
                  }))}
                  onChange={(group) => show({ group: group as SearchGroup })}
                />
              </View>
            </View>
            <View>
              <Checkbox
                label={t('task.showFinished')}
                checked={choice.finished}
                onChange={(on) => show({ finished: on })}
              />
              <Checkbox label={t('task.showOnHold')} checked={choice.onHold} onChange={(on) => show({ onHold: on })} />
            </View>
            {tasks.error ? (
              <>
                <Body error>{tasks.error}</Body>
                <Button label={t('common.retry')} onPress={tasks.reload} />
              </>
            ) : null}
            {!chosen && items.length > 0 && <Button label={t('phone.select')} onPress={() => setChosen(new Map())} />}
            {selection}
          </View>
        }
        ListEmptyComponent={
          tasks.items ? (
            <Body muted>{t(filtered ? 'task.emptyFiltered' : 'task.empty')}</Body>
          ) : tasks.error ? undefined : (
            <Body muted>{t('common.loading')}</Body>
          )
        }
        ListFooterComponent={
          tasks.hasMore ? <Button label={t('list.loadMore')} disabled={tasks.busy} onPress={tasks.more} /> : undefined
        }
        renderItem={({ item: { item, heading: title } }) => {
          const status = (item.plan?.status ?? 'open') as TaskState;
          const selected = chosen ? chosen.has(item.id) : undefined;
          const line = facts(item);
          return (
            <>
              {title ? (
                <Text accessibilityRole="header" style={[own.heading, { color: colors.textMuted }]}>
                  {title}
                </Text>
              ) : null}
              <View
                style={[
                  own.row,
                  { backgroundColor: colors.surface, borderColor: selected ? colors.focus : colors.surface },
                ]}
              >
                {!chosen && (
                  <Tick
                    label={t(finished(status) ? 'task.reopenNamed' : 'task.completeNamed', { title: item.title.text })}
                    done={finished(status)}
                    hue={item.plan?.projectId ? hueOf(item.plan.projectId) : null}
                    disabled={changes.busy}
                    onPress={() => finish(item)}
                  />
                )}
                <Pressable
                  accessibilityRole={chosen ? 'checkbox' : 'button'}
                  accessibilityState={chosen ? { checked: selected } : undefined}
                  accessibilityLabel={[item.title.text, line].filter(Boolean).join('. ')}
                  onPress={() =>
                    chosen ? toggle(item) : router.push({ pathname: '/record/[id]', params: { id: item.id } })
                  }
                  onLongPress={chosen ? undefined : () => toggle(item)}
                  style={own.words}
                >
                  <Text style={[own.title, { color: colors.text }, finished(status) && own.done]}>
                    {item.title.text}
                  </Text>
                  {line ? <Text style={[own.meta, { color: colors.textMuted }]}>{line}</Text> : null}
                </Pressable>
                {!chosen && (
                  <IconButton
                    icon="dots"
                    quiet
                    label={t('menu.open', { title: item.title.text })}
                    onPress={() => menu.open(item.id)}
                  />
                )}
              </View>
            </>
          );
        }}
      />
      {creating && (
        <NewTask
          projectId={choice.project && choice.project !== 'none' ? choice.project : undefined}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            tasks.reload();
            router.push({ pathname: '/record/[id]', params: { id } });
          }}
        />
      )}
    </>
  );
}

const own = StyleSheet.create({
  content: { padding: spacing.l, gap: spacing.s },
  header: { gap: spacing.s, alignItems: 'flex-start' },
  filters: { alignSelf: 'stretch', flexDirection: 'row', gap: spacing.s },
  filter: { flex: 1 },
  heading: { fontSize: fontSize.small, paddingVertical: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
    borderWidth: 2,
    borderRadius: radius.card,
  },
  words: { flex: 1, minHeight: touchTarget, justifyContent: 'center', gap: spacing.xs },
  title: { fontSize: fontSize.body },
  done: { textDecorationLine: 'line-through' },
  meta: { fontSize: fontSize.small },
});
