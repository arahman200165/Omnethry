import { inject, Injectable } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import {
  estimateMessage,
  ProjectMember,
  ProjectState,
  ProjectSummary,
  RecordPlanning,
  TaskState,
} from '@omnethry/contracts/planning';
import { call } from './api';
import { API_CLIENT } from './api-client';
import { translate } from './i18n';

/** Reading tasks and projects. Every change to one is a command. */
@Injectable({ providedIn: 'root' })
export class Planning {
  private readonly client = inject(API_CLIENT);

  record(id: string): Promise<RecordPlanning> {
    return call(this.client.GET('/api/v1/records/{id}/planning', { params: { path: { id } } }));
  }

  projects(): Promise<ProjectSummary[]> {
    return call(this.client.GET('/api/v1/projects')).then((list) => list.items);
  }

  members(id: string): Promise<ProjectMember[]> {
    return call(this.client.GET('/api/v1/projects/{id}/items', { params: { path: { id } } })).then(
      (list) => list.items,
    );
  }
}

export const statusKey = (status: TaskState): MessageKey => `task.status.${status}`;

export const projectStatusKey = (status: ProjectState): MessageKey => `project.status.${status}`;

export const priorityKey = (priority: number | null | undefined): MessageKey =>
  priority ? (`priority.p${priority}` as MessageKey) : 'priority.none';

export function estimateText(minutes: number): string {
  const { key, values } = estimateMessage(minutes);
  return translate(key, values);
}

/** Those that can still be given something, and the one a record is already in. */
export function choosable(projects: ProjectSummary[], current?: string | null): ProjectSummary[] {
  return projects.filter(
    (project) =>
      project.id === current || (!project.archived && (project.status === 'active' || project.status === 'onHold')),
  );
}

export function projectName(project: ProjectSummary): string {
  return project.status === 'active'
    ? project.title
    : translate('project.current', { title: project.title, status: translate(projectStatusKey(project.status)) });
}
