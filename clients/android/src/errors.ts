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
  'commitment.past': 'error.commitmentPast',
  'commitment.full': 'error.commitmentFull',
  'commitment.changed': 'error.changedElsewhere',
  'commitment.unavailable': 'error.changedElsewhere',
  'reminder.restricted': 'error.reminderRestricted',
  'reminder.changed': 'error.changedElsewhere',
  'reminder.past': 'error.reminderPast',
  'reminder.no_due': 'error.reminderNoDue',
  'reminder.full': 'error.reminderFull',
  'time.invalid': 'error.time',
  'time.required': 'error.time',
  'date.required': 'error.required',
  'hours.order': 'error.hoursOrder',
  'hours.buffer': 'error.buffer',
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
  // The clock jumps over that time, and the computer says which one comes next.
  if (error instanceof ApiError && code === 'time.skipped' && error.suggestion) {
    return t('error.timeSkipped', { time: error.suggestion.slice(11) });
  }
  const field = error instanceof ApiError ? Object.values(error.fields)[0]?.[0] : undefined;
  return t(messages[field ?? ''] ?? messages[code ?? ''] ?? 'error.unexpected');
}
