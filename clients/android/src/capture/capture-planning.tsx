import { choosable } from '@omnethry/contracts/planning';
import { useOwner } from '../format';
import { t } from '../i18n';
import { day, isDate } from '../records/dates';
import { projectName } from '../records/planning-text';
import { useProjects } from '../records/use-projects';
import { Body, Checkbox, Field, Select } from '../ui';

/** Where a new capture belongs and when it is due, both optional. */
export interface CapturePlan {
  project: string;
  due: string;
  restricted: boolean;
}

export const noPlan: CapturePlan = { project: '', due: '', restricted: false };

/** Whether what was typed for the date can be sent. */
export const planReady = ({ due }: CapturePlan): boolean => !due.trim() || isDate(due.trim());

/** What of a plan goes with the capture. */
export const planFields = ({ project, due, restricted }: CapturePlan) => ({
  projectId: project || undefined,
  due: due.trim() || undefined,
  restricted: restricted || undefined,
});

/**
 * The optional fields. The projects are those last read from the computer, so they can be chosen while it
 * is away; the computer decides on arrival whether the chosen one still takes anything.
 */
export function CapturePlanFields({ plan, onChange }: { plan: CapturePlan; onChange: (plan: CapturePlan) => void }) {
  const owner = useOwner();
  const { projects } = useProjects();
  const offered = choosable(projects ?? [], plan.project);
  const due = plan.due.trim();

  return (
    <>
      {offered.length > 0 && (
        <Select
          label={t('capture.project')}
          value={plan.project}
          options={[
            { value: '', label: t('project.none') },
            ...offered.map((project) => ({ value: project.id, label: projectName(project) })),
          ]}
          onChange={(project) => onChange({ ...plan, project })}
        />
      )}
      <Field
        label={t('capture.due')}
        value={plan.due}
        onChangeText={(typed) => onChange({ ...plan, due: typed })}
        placeholder={t('phone.task.datePlaceholder')}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
      />
      {due.length === 10 && <Body muted>{isDate(due) ? day(due, owner?.region) : t('error.date')}</Body>}
      <Checkbox
        label={t('capture.restricted')}
        checked={plan.restricted}
        onChange={(restricted) => onChange({ ...plan, restricted })}
      />
    </>
  );
}
