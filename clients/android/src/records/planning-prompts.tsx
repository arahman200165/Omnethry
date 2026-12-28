import {
  choosable,
  type Ending,
  type OpenTasksChoice,
  type PlanningQuestions,
  type ProjectSummary,
} from '@omnethry/contracts/planning';
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { Body, Button, Checkbox, Field, Select, Sheet, styles } from '../ui';
import { fetchProjects } from './api';
import { projectName } from './planning-text';

type Question =
  | { kind: 'reason'; current: string; answer(value: string | null): void }
  | { kind: 'unfinished'; answer(value: boolean): void }
  | {
      kind: 'openTasks';
      ending: Ending;
      /** Projects the open tasks could move to. */
      others: ProjectSummary[];
      answer(value: OpenTasksChoice | null): void;
    };

export interface Prompts extends PlanningQuestions {
  /** What a task is waiting for, or null if the owner gave up. */
  reason(current?: string): Promise<string | null>;
}

const PromptsContext = createContext<Prompts | null>(null);

/** Asks what the computer will not guess. One question is on screen at a time. */
export function PlanningPromptsProvider({ children }: { children: ReactNode }) {
  const { link } = useDevice();
  const [question, setQuestion] = useState<Question | null>(null);

  const ask = useCallback(
    <T,>(make: (answer: (value: T) => void) => Question) =>
      new Promise<T>((resolve) => {
        setQuestion(
          make((value) => {
            setQuestion(null);
            resolve(value);
          }),
        );
      }),
    [],
  );

  const prompts = useMemo<Prompts>(
    () => ({
      reason: (current = '') => ask<string | null>((answer) => ({ kind: 'reason', current, answer })),
      confirmUnfinished: () => ask<boolean>((answer) => ({ kind: 'unfinished', answer })),
      async openTasks(projectId, ending) {
        // Moving is offered only where there is somewhere to move to; the other two always are.
        const all = link ? await fetchProjects(link).catch(() => []) : [];
        const others = choosable(all).filter((project) => project.id !== projectId);
        return ask<OpenTasksChoice | null>((answer) => ({ kind: 'openTasks', ending, others, answer }));
      },
    }),
    [ask, link],
  );

  return (
    <PromptsContext value={prompts}>
      {children}
      {question && <Asking question={question} />}
    </PromptsContext>
  );
}

function Asking({ question }: { question: Question }) {
  const { restricted } = useDevice();
  if (question.kind === 'reason') return <Reason question={question} />;
  if (question.kind === 'openTasks') {
    const others = question.others.filter((project) => restricted || project.sensitivity !== 'restricted');
    return <OpenTasks question={{ ...question, others }} />;
  }

  return (
    <Sheet title={t('task.unfinished.title')} onClose={() => question.answer(false)}>
      <Body>{t('task.unfinished.body')}</Body>
      <View style={styles.actions}>
        <Button label={t('task.unfinished.confirm')} primary onPress={() => question.answer(true)} />
        <Button label={t('common.cancel')} onPress={() => question.answer(false)} />
      </View>
    </Sheet>
  );
}

function Reason({ question }: { question: Question & { kind: 'reason' } }) {
  const [typed, setTyped] = useState(question.current);
  const reason = typed.trim();

  return (
    <Sheet title={t('task.wait')} onClose={() => question.answer(null)}>
      <Field
        label={t('task.waitingFor')}
        value={typed}
        onChangeText={setTyped}
        maxLength={500}
        autoFocus
        autoCapitalize="sentences"
        autoCorrect
      />
      <View style={styles.actions}>
        <Button label={t('capture.save')} primary disabled={!reason} onPress={() => question.answer(reason)} />
        <Button label={t('common.cancel')} onPress={() => question.answer(null)} />
      </View>
    </Sheet>
  );
}

function OpenTasks({ question }: { question: Question & { kind: 'openTasks' } }) {
  const [choice, setChoice] = useState<OpenTasksChoice['openTasks']>('detach');
  const [target, setTarget] = useState(question.others[0]?.id ?? '');
  const choices: { value: OpenTasksChoice['openTasks']; label: string }[] = [
    { value: 'detach', label: t('project.ending.detach') },
    ...(question.others.length ? [{ value: 'move' as const, label: t('project.ending.move') }] : []),
    { value: 'close', label: t(`project.ending.${question.ending}`) },
  ];

  return (
    <Sheet title={t('project.ending.title')} onClose={() => question.answer(null)}>
      <Body>{t('project.ending.body')}</Body>
      <View>
        {choices.map((option) => (
          <Checkbox
            key={option.value}
            radio
            label={option.label}
            checked={choice === option.value}
            onChange={() => setChoice(option.value)}
          />
        ))}
      </View>
      {choice === 'move' && (
        <Select
          label={t('project.ending.moveTo')}
          value={target}
          options={question.others.map((project) => ({ value: project.id, label: projectName(project) }))}
          onChange={setTarget}
        />
      )}
      <View style={styles.actions}>
        <Button
          label={t('project.ending.confirm')}
          primary
          onPress={() =>
            question.answer(choice === 'move' ? { openTasks: choice, moveTo: target } : { openTasks: choice })
          }
        />
        <Button label={t('common.cancel')} onPress={() => question.answer(null)} />
      </View>
    </Sheet>
  );
}

export function usePlanningPrompts(): Prompts {
  const prompts = use(PromptsContext);
  if (!prompts) throw new Error('PlanningPromptsProvider is missing.');
  return prompts;
}
