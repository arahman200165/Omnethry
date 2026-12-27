import { choosable, type ProjectSummary, type RecordPlanning } from '@omnethry/contracts/planning';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { t } from '../i18n';
import { Body, Button, Panel, Select } from '../ui';
import { fetchPlanning, fetchProjects, type RecordDetail } from './api';
import { DateField } from './date-field';
import { usePlanningChanges } from './planning-changes';
import { projectName } from './planning-text';
import { ProjectPanel } from './project-panel';
import { TaskPanel } from './task-panel';

/**
 * Everything planning knows about one record: the task or project it is, the project it belongs to,
 * and the due date a capture was given.
 */
export function RecordPlanningPanel({
  record,
  offline,
  reload,
}: {
  record: RecordDetail;
  offline: boolean;
  reload: () => void;
}) {
  const { link } = useDevice();
  const changes = usePlanningChanges();
  const { id, kind } = record;
  const revision = Number(record.revision);
  const trashed = !!record.trashedAt;
  const disabled = offline || trashed;
  const [planning, setPlanning] = useState<RecordPlanning | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    void Promise.all([fetchPlanning(link, id), fetchProjects(link)])
      .then(([found, all]) => {
        if (mine !== request.current) return;
        setPlanning(found);
        setProjects(choosable(all, found.project?.id));
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(describe(failure));
      });
  }, [link, id]);

  useFollow(['record'], load);
  // A new revision means something was changed, here or elsewhere.
  useEffect(load, [load, revision, kind]);

  const after = () => {
    reload();
    load();
  };

  if (error && !planning) {
    if (offline) return null;
    return (
      <Panel>
        <Body error>{error}</Body>
        <Button label={t('common.retry')} onPress={load} />
      </Panel>
    );
  }

  if (!planning) return null;

  return (
    <>
      {planning.task && (
        <TaskPanel
          recordId={id}
          revision={revision}
          task={planning.task}
          due={planning.due ?? null}
          disabled={disabled}
          changed={after}
        />
      )}
      {planning.contents && (
        <ProjectPanel
          recordId={id}
          revision={revision}
          project={planning.contents}
          archived={!!record.archivedAt}
          disabled={disabled}
          changed={after}
        />
      )}
      {kind !== 'project' && !trashed && (
        <Panel>
          {kind === 'capture' && (
            <DateField
              label={t('task.due')}
              value={planning.due ?? null}
              disabled={disabled || changes.busy}
              onSave={async (due) => {
                const saved = await changes.update(id, revision, { due }, { due: planning.due ?? null });
                after();
                return saved;
              }}
            />
          )}
          <Select
            label={t('project.field')}
            value={planning.project?.id ?? ''}
            options={[
              { value: '', label: t('project.none') },
              ...projects.map((project) => ({ value: project.id, label: projectName(project) })),
            ]}
            onChange={(value) => {
              const before = planning.project?.id ?? null;
              if (disabled || changes.busy || value === (before ?? '')) return;
              void changes.assign(id, revision, value || null, before).then(after);
            }}
          />
        </Panel>
      )}
    </>
  );
}
