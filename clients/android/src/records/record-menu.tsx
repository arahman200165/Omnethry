import { choosable, type ProjectSummary } from '@omnethry/contracts/planning';
import {
  menuActions,
  taskFields,
  type MenuAction,
  type RecordPlanning,
  type TaskFields,
  type TodayTask,
} from '@omnethry/contracts/today';
import type { MessageKey } from '@omnethry/design';
import * as Clipboard from 'expo-clipboard';
import { usePathname, useRouter } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { describe } from '../errors';
import { useOwner } from '../format';
import { t } from '../i18n';
import { ReminderForm } from '../today/reminder-form';
import { useTodayChanges } from '../today/today-changes';
import { Body, Button, Checkbox, Select, Sheet, styles } from '../ui';
import { fetchPlanning, fetchProjects, fetchRecord, fetchToday, type RecordDetail } from './api';
import { addDays, today } from './dates';
import { DueEditor } from './due-editor';
import { usePlanningChanges } from './planning-changes';
import { projectName } from './planning-text';
import { PurgeSheet } from './purge-sheet';
import { UndoBar, useTriage } from './triage';

export type MenuStep = 'menu' | 'due' | 'remind' | 'project' | 'sensitivity' | 'swap' | 'purge';

const levels = ['ordinary', 'private', 'restricted'] as const;
type Level = (typeof levels)[number];

const levelWords: Record<Level, { label: MessageKey; help: MessageKey }> = {
  ordinary: { label: 'sensitivity.ordinary', help: 'sensitivity.ordinaryHelp' },
  private: { label: 'sensitivity.private', help: 'sensitivity.privateHelp' },
  restricted: { label: 'sensitivity.restricted', help: 'sensitivity.restrictedHelp' },
};

interface Asked {
  /** The drawing of the screens it was asked over: a menu does not outlast it. */
  drawing: number;
  id: string;
  step: MenuStep;
  /** The day a task is being committed to, while asking which to give up. */
  date?: string;
}

interface Menu {
  open(id: string, step?: MenuStep, date?: string): void;
}

const MenuContext = createContext<Menu | null>(null);

const labels: Record<MenuAction, MessageKey> = {
  open: 'menu.openRecord',
  complete: 'task.complete',
  reopen: 'task.reopen',
  start: 'task.start',
  pin: 'menu.pin',
  unpin: 'menu.unpin',
  planToday: 'menu.planToday',
  planTomorrow: 'menu.planTomorrow',
  unplan: 'menu.unplan',
  due: 'menu.due',
  remind: 'menu.remind',
  project: 'menu.project',
  file: 'triage.file',
  toTask: 'triage.toTask',
  toNote: 'triage.toNote',
  sensitivity: 'menu.sensitivity',
  copyLink: 'action.copyLink',
  archive: 'triage.archive',
  unarchive: 'triage.unarchive',
  trash: 'triage.trash',
  restore: 'triage.restore',
  purge: 'purge.action',
};

/** The one menu of actions, opened on any record from any list. */
export function RecordMenuProvider({ children }: { children: ReactNode }) {
  const { link, drawing } = useDevice();
  const [asked, setAsked] = useState<Asked | null>(null);
  const menu = useMemo<Menu>(
    () => ({ open: (id, step = 'menu', date) => setAsked({ drawing: drawing ?? 0, id, step, date }) }),
    [drawing],
  );
  const close = useCallback(() => setAsked(null), []);
  const router = useRouter();
  const path = usePathname();
  const purged = (id: string) => {
    close();
    // There is nothing left to look at on its own screen.
    if (path === `/record/${id}`) router.back();
  };

  return (
    <MenuContext value={menu}>
      {children}
      {asked &&
        link &&
        asked.drawing === drawing &&
        (asked.step === 'purge' ? (
          <PurgeSheet key={asked.id} ids={[asked.id]} onClose={close} onPurged={() => purged(asked.id)} />
        ) : (
          <MenuSheet key={asked.id} asked={asked} step={menu.open} close={close} />
        ))}
    </MenuContext>
  );
}

export function useRecordMenu(): Menu {
  const menu = use(MenuContext);
  if (!menu) throw new Error('RecordMenuProvider is missing.');
  return menu;
}

interface Subject {
  record: RecordDetail;
  planning: RecordPlanning;
  projects: ProjectSummary[];
  /** What the day already holds, when one of them has to make way. */
  pinned: TodayTask[];
}

function MenuSheet({ asked, step, close }: { asked: Asked; step: Menu['open']; close: () => void }) {
  const { link, restricted } = useDevice();
  const router = useRouter();
  const owner = useOwner();
  const triage = useTriage();
  const planningChanges = usePlanningChanges();
  const changes = useTodayChanges();
  const [subject, setSubject] = useState<Subject | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [hidden, setHidden] = useState(false);
  const { id, date } = asked;
  const busy = triage.busy || planningChanges.busy || changes.busy;

  const load = useCallback(() => {
    void Promise.all([
      fetchRecord(link!, id),
      fetchPlanning(link!, id),
      fetchProjects(link!),
      date ? fetchToday(link!, date).then((view) => view.commitments) : [],
    ])
      .then(([record, planning, projects, pinned]) => {
        setSubject({ record, planning, projects, pinned });
        setError('');
      })
      // Nothing can be changed without the computer, and this says so.
      .catch((failure: unknown) => setError(describe(failure)));
  }, [link, id, date]);

  useEffect(load, [load]);

  if (!subject) {
    return (
      <Sheet title={t('menu.more')} onClose={close}>
        {error ? <Body error>{error}</Body> : <Body muted>{t('common.loading')}</Body>}
        {error ? <Button label={t('common.retry')} onPress={load} /> : null}
        <Button label={t('capture.close')} onPress={close} />
      </Sheet>
    );
  }

  const { record, planning, projects, pinned } = subject;
  const revision = Number(record.revision);
  const target = { id, revision };
  const day = today(owner?.timeZone);
  const task = {
    ...target,
    status: planning.task?.status ?? 'open',
    waitingReason: planning.task?.waitingReason,
  };

  const finish = async (work: Promise<unknown>) => {
    await work;
    close();
  };

  const update = (patch: Partial<TaskFields>) => {
    const before = taskFields(planning);
    return planningChanges.update(id, revision, { ...before, ...patch }, before);
  };

  const pin = async () => {
    if ((await changes.pin(id, day)) === 'full') step(id, 'swap', day);
    else close();
  };

  const run = (action: MenuAction) => {
    switch (action) {
      case 'open':
        close();
        router.push({ pathname: '/record/[id]', params: { id } });
        break;
      case 'complete':
        void finish(planningChanges.status(task, 'done'));
        break;
      case 'reopen':
        void finish(planningChanges.status(task, 'open'));
        break;
      case 'start':
        void finish(planningChanges.status(task, 'doing'));
        break;
      case 'pin':
        void pin();
        break;
      case 'unpin':
        void finish(changes.unpin(id, day));
        break;
      case 'planToday':
        void finish(update({ planned: day }));
        break;
      case 'planTomorrow':
        void finish(update({ planned: addDays(day, 1) }));
        break;
      case 'unplan':
        void finish(update({ planned: null }));
        break;
      case 'due':
      case 'remind':
      case 'project':
      case 'sensitivity':
      case 'purge':
        step(id, action);
        break;
      case 'file':
        void finish(triage.file(target));
        break;
      case 'toTask':
        void finish(triage.convert(target, 'task', record.kind));
        break;
      case 'toNote':
        void finish(triage.convert(target, 'note', record.kind));
        break;
      case 'copyLink':
        void Clipboard.setStringAsync(`omnethry://record/${id}`).then(() => setCopied(true));
        break;
      case 'archive':
        void finish(triage.archive(target));
        break;
      case 'unarchive':
        void finish(triage.unarchive(target));
        break;
      case 'trash':
        void finish(triage.trash(target));
        break;
      case 'restore':
        void finish(triage.restore(target));
        break;
    }
  };

  const actions = menuActions({
    kind: record.kind,
    trashed: !!record.trashedAt,
    archived: !!record.archivedAt,
    restricted: record.sensitivity === 'restricted',
    inInbox: record.inbox?.state === 'open' || record.inbox?.state === 'deferred',
    captured: !!record.capture,
    status: planning.task?.status,
    pinnedToday: planning.pinnedOn.includes(day),
    planned: planning.task?.planned,
    today: day,
    tomorrow: addDays(day, 1),
  });

  return (
    <Sheet title={record.title} onClose={close}>
      {/* A refusal is said over the sheet, where it can be seen. */}
      <UndoBar />
      {asked.step === 'menu' &&
        actions.map((action) => (
          <Button
            key={action}
            label={t(action === 'copyLink' && copied ? 'record.linkCopied' : labels[action])}
            disabled={busy}
            onPress={() => run(action)}
          />
        ))}
      {asked.step === 'due' && (
        <DueEditor
          value={taskFields(planning)}
          repeats={planning.dueTime?.repeats ?? false}
          disabled={busy}
          onSave={async (due) => {
            const saved = await update(due);
            load();
            return saved;
          }}
        />
      )}
      {asked.step === 'remind' && (
        <ReminderForm
          dated={!!planning.due}
          busy={busy}
          onAdd={(when) => void changes.addReminder(id, revision, when).then((done) => done && close())}
        />
      )}
      {asked.step === 'project' && (
        <Select
          label={t('project.field')}
          value={planning.project?.id ?? ''}
          options={[
            { value: '', label: t('project.none') },
            ...choosable(projects, planning.project?.id).map((each) => ({ value: each.id, label: projectName(each) })),
          ]}
          onChange={(value) => {
            const before = planning.project?.id ?? null;
            if (!busy && value !== (before ?? ''))
              void finish(planningChanges.assign(id, revision, value || null, before));
          }}
        />
      )}
      {asked.step === 'sensitivity' && (
        <SensitivityChoice
          value={record.ownSensitivity ?? 'ordinary'}
          inherited={record.sensitivity !== record.ownSensitivity}
          disabled={busy}
          onChoose={(level) =>
            void triage.setSensitivity(target, level, record.ownSensitivity ?? 'ordinary').then((done) => {
              if (!done) return;
              // Restricting while restricted records are hidden takes it out of view, which is said.
              if (level === 'restricted' && !restricted) setHidden(true);
              else close();
            })
          }
        />
      )}
      {hidden && <Body>{t('sensitivity.restrictedDone')}</Body>}
      {asked.step === 'swap' && (
        <>
          <Body>{t('today.swap')}</Body>
          {pinned.map((other) => (
            <Button
              key={other.id}
              label={t('today.replace', { title: other.title })}
              disabled={busy}
              onPress={() => void finish(changes.pin(id, date!, other.id))}
            />
          ))}
        </>
      )}
      <Button label={t('capture.close')} onPress={close} />
    </Sheet>
  );
}

function SensitivityChoice({
  value,
  inherited,
  disabled,
  onChoose,
}: {
  value: string;
  inherited: boolean;
  disabled: boolean;
  onChoose: (level: Level) => void;
}) {
  const [chosen, setChosen] = useState(value as Level);

  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t('sensitivity.field')} style={styles.field}>
      {levels.map((level) => (
        <View key={level}>
          <Checkbox
            radio
            label={t(levelWords[level].label)}
            checked={chosen === level}
            onChange={() => setChosen(level)}
          />
          <Body muted>{t(levelWords[level].help)}</Body>
        </View>
      ))}
      {inherited && <Body muted>{t('sensitivity.inherited')}</Body>}
      <Button
        label={t('planning.save')}
        primary
        disabled={disabled || chosen === value}
        onPress={() => onChoose(chosen)}
      />
    </View>
  );
}
