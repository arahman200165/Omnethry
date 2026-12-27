import { ApiError } from '@omnethry/contracts';
import type { MessageKey } from '@omnethry/design';
import { t } from './i18n';

const messages: Partial<Record<string, MessageKey>> = {
  'host.unreachable': 'error.unreachable',
  'host.changed': 'phone.error.changed',
  'pairing.code_invalid': 'phone.error.code',
  'pairing.proof_invalid': 'phone.error.code',
  // Not the web's wording with a countdown: Hermes has no plural rules to format it with.
  rate_limited: 'phone.error.tooMany',
  revision_conflict: 'phone.preferences.conflict',
  epoch_mismatch: 'phone.error.hostChanged',
  'command.expired': 'error.commandExpired',
  'device.label_invalid': 'error.deviceName',
  'password.incorrect': 'error.passwordIncorrect',
  camera_denied: 'phone.error.camera',
  'record.not_note': 'note.blocked.notNote',
  'record.not_task': 'error.changedElsewhere',
  'record.not_project': 'error.changedElsewhere',
  'project.closed': 'error.projectClosed',
  'project.not_nested': 'error.changedElsewhere',
  'project.has_open_tasks': 'error.projectOpenTasks',
  'task.reopen_first': 'error.reopenFirst',
  'checklist.full': 'error.checklistFull',
  'estimate.invalid': 'error.estimate',
  'date.invalid': 'error.date',
  'text.too_long': 'error.tooLong',
  'text.required': 'error.required',
  'task.reason_required': 'error.required',
  'tag.invalid': 'error.tagInvalid',
  'tag.too_long': 'error.tagTooLong',
  'tag.exists': 'error.tagExists',
  'tag.inside_itself': 'error.tagInside',
  'relation.self': 'error.linkSelf',
  'files.quota_exceeded': 'error.quota',
  'files.disk_reserve': 'error.diskReserve',
  'storage.critical': 'error.storageCritical',
  'files.storage_failed': 'error.storageFailed',
};

/** What to tell the owner, or nothing when they cancelled and already know. */
export function describe(error: unknown): string {
  const code = error instanceof ApiError ? error.code : (error as { code?: string } | null)?.code;
  if (code === 'auth.cancelled') return '';
  const field = error instanceof ApiError ? Object.values(error.fields)[0]?.[0] : undefined;
  return t(messages[field ?? ''] ?? messages[code ?? ''] ?? 'error.unexpected');
}
